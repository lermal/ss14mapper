import { afterEach, describe, expect, it, vi } from "vitest";
import { SharedSession } from "../src/collab/client";
import { applyPatch, capture, inverse, type Patch } from "../src/collab/patch";
import type { Joined, Revision } from "../src/collab/protocol";
import { MapDocument } from "../src/map/document";
import { serializeDocument } from "../src/map/yaml";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../src/api/client", async importOriginal => ({
    ...await importOriginal<typeof import("../src/api/client")>(), api: { client: { request } },
}));
afterEach(() => request.mockReset());

const source = `meta:
  format: 7
  entityCount: 1
grids:
- 1
nullspace: []
tilemap:
  0: Space
entities:
- proto: ""
  entities:
  - uid: 1
    components:
    - type: Transform
    - type: MapGrid
      chunks: {}
...
`;
function recorded(text: string, change: (doc: MapDocument) => void) {
    const doc = new MapDocument(text), mirror = new MapDocument(text);
    let patch: Patch | undefined;
    doc.journal.committed = e => { patch = capture(mirror, doc, e); };
    doc.batch("Brush", () => change(doc));
    expect(serializeDocument(mirror.yaml)).toBe(serializeDocument(doc.yaml));
    return patch!;
}
describe("shared map protocol", () => {
    it("replays object placement, component edits, tiles and decals through the document journal", () => {
        const add = recorded(source, doc => { doc.addEntity("Chair", 1, 1, 2); doc.setTile(1, 1, 1, "Plating"); doc.addDecal(1, "Line", 2, 3); });
        const doc = new MapDocument(source);
        applyPatch(doc, add);
        const more = recorded(serializeDocument(doc.yaml), d => {
            d.moveEntity(2, 4, 5); d.rotateEntity(2, Math.PI); d.setComponent(2, "MetaData", "name: Pilot");
            d.moveDecal(1, d.decals(1)[0]!.id, 3, 2);
        });
        applyPatch(doc, more);
        expect(doc.transform(2).x).toBe(4);
        expect(doc.decals(1)[0]!.x).toBe(3);
        const remove = recorded(serializeDocument(doc.yaml), d => { d.deleteEntity(2); });
        applyPatch(doc, remove);
        expect(doc.uids()).toEqual([1]);
    });
    it("merges two participants' decals in a newly created chunk, including selective undo", () => {
        const initial = source.replace("      chunks: {}", "      chunks: {}\n    - type: ChunkContainer\n      chunkEntities: []");
        function place(seat: number) {
            return recorded(initial, d => {
                d.shared = { allocateUid: () => seat + 10, decalId: () => seat, history() {}, markSaved() {}, canUndo: false, canRedo: false, modified: false };
                d.addDecal(1, "Line", seat, 1);
            });
        }
        const a = place(1), b = place(2);
        expect(a.fields.map(f => f.at[0])).toEqual(["decal"]);
        const server = new MapDocument(initial);
        applyPatch(server, a);
        applyPatch(server, b);
        expect(server.decals(1).map(d => d.id)).toEqual(["0,0:1", "0,0:2"]);
        applyPatch(server, inverse(a));
        expect(server.decals(1).map(d => d.id)).toEqual(["0,0:2"]);
        applyPatch(server, inverse(b));
        expect(server.uids()).toEqual([1]);
    });
    it("retries the same sequence after a lost response and merges intervening changes", async () => {
        const join: Joined = { invite: "link", member: "one", seat: 1, revision: 0, firstUid: 2,
            text: source, name: "test.yml", build: "upstream" };
        const events: Revision[] = [];
        const sequences: number[] = [];
        request.mockImplementation(async (_method, _route, { body }) => {
            if (body.action) {
                sequences.push(body.action.seq);
                if (!events.length) {
                    const stamp = "2026-01-01T00:00:00Z";
                    events.push({ seat: 1, seq: 1, patch: body.action.patch, stamp });
                    events.push({ seat: 2, seq: 1, patch: recorded(source, doc => doc.setTile(1, 2, 0, "Plating")), stamp });
                    throw new Error("Lost response");
                }
            }
            return { result: "ok", events: events.slice(body.since), revision: events.length,
                peers: [], canUndo: true, canRedo: false };
        });
        const alice = new SharedSession(new MapDocument(source), join, () => {});
        try {
            alice.doc.setTile(1, 1, 0, "Plating");
            await vi.waitFor(() => expect(alice.online).toBe(false));
            expect(alice.pending).toBe(1);
            expect(alice.exportText()).toBeNull();
            alice.retry();
            await vi.waitFor(() => expect(alice.revision).toBe(2));
            expect(alice.pending).toBe(0);
            expect(sequences).toEqual([1, 1]);
            expect(alice.doc.tiles(1)).toHaveLength(2);
            expect(alice.exportText()).toBe(serializeDocument(alice.doc.yaml));
        } finally { alice.close(); }
    });
});
