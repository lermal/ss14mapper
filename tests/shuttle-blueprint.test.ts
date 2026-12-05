import { describe, expect, it } from "vitest";
import { BlueprintError, blueprintLayout } from "../src/map/shuttle-blueprint";
import { MapDocument } from "../src/map/document";
import { packFor } from "./pack-files";

const catamaran = { version: 2, x: [0, 6, 12, 18], y: [0, 5, 10, 15],
    deck: ["2.3", "2+3", "111"], rooms: ["bridge", "cargo", "engineering"] };
const key = (x: number, y: number) => `${x},${y}`;
const neighbors = (x: number, y: number) => [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const;

describe.each(["upstream", "frontier", "goob"])("AI-drawn decks on %s", fork => {
    const pack = packFor(fork);
    it.skipIf(!pack)("preserves the dimensions, stern notch and room sides through export; doors, fixtures and bevels connect", () => {
        const text = blueprintLayout(pack!, "Rescue", catamaran);
        const doc = new MapDocument(text);
        expect(doc.serialize()).toBe(text);
        const grid = doc.grids()[0]!;
        const tiles = doc.tiles(grid);
        const floor = new Set(tiles.map(t => key(t.x, t.y)));
        expect(Math.max(...tiles.map(t => t.x))).toBe(18);
        expect(Math.max(...tiles.map(t => t.y))).toBe(15);
        expect(floor.has("9,2")).toBe(false);
        expect(floor.has("9,8")).toBe(true);
        const solid = new Map<string, string>();
        let entrance = "";
        const doors: string[] = [];
        const fixtures: string[] = [];
        const braces: string[] = [];
        for (const uid of doc.uids().filter(u => u !== grid)) {
            const id = doc.proto(uid)!;
            const t = doc.transform(uid), x = Math.floor(t.x), y = Math.floor(t.y), pos = key(x,y);
            expect(pack!.prototypes.entities[id]).toBeDefined();
            expect(floor.has(pos)).toBe(true);
            expect(solid.has(pos)).toBe(false);
            solid.set(pos, id);
            if (id.startsWith("Airlock")) doors.push(pos);
            else if (!/^(ShuttleWindow|ReinforcedWindow|Wall)/.test(id)) fixtures.push(pos);
            if (id === "AirlockShuttle") entrance = pos;
            if (id === "WallShuttleDiagonal") {
                const c = Math.round(Math.cos(t.rotation)), s = Math.round(Math.sin(t.rotation));
                braces.push(key(x + c, y + s), key(x + s, y - c));
            }
        }
        expect(braces.length).toBeGreaterThan(0);
        for (const pos of braces) expect(solid.get(pos)).toMatch(/^(WallShuttle$|WallSolid$|ShuttleWindow|ReinforcedWindow|Airlock)/);
        expect([...solid.values()]).toEqual(expect.arrayContaining(["CrateGenericSteel", "Gyroscope", "ComputerShuttle"]));
        for (const [pos, id] of solid) {
            const [x,y] = pos.split(",").map(Number);
            if (id === "CrateGenericSteel") expect(x!).toBeLessThan(6);
            if (id === "Gyroscope") expect(x!).toBeGreaterThan(12);
            if (id === "ComputerShuttle") expect(y!).toBeGreaterThan(10);
        }
        expect(entrance).not.toBe("");
        const queue = [entrance], reached = new Set(queue);
        for (let i=0; i<queue.length; i++) {
            const [x,y] = queue[i]!.split(",").map(Number);
            for (const [nx,ny] of neighbors(x!,y!)) {
                const pos = key(nx,ny);
                if (!reached.has(pos) && floor.has(pos) && (!solid.has(pos) || doors.includes(pos))) {
                    reached.add(pos);
                    queue.push(pos);
                }
            }
        }
        for (const door of doors) expect(reached.has(door)).toBe(true);
        for (const pos of fixtures) {
            const [x,y] = pos.split(",").map(Number);
            expect(neighbors(x!,y!).some(([a,b]) => reached.has(key(a,b)))).toBe(true);
        }
    });
});

const pack = packFor("upstream");
it.skipIf(!pack)("changes actual tile and equipment coordinates for a second plan with the same room list", () => {
    const other = { ...catamaran, x: [0, 5, 13, 23], y: [0, 7, 17], deck: ["*32", ".12"] };
    const doc = new MapDocument(blueprintLayout(pack!, "Freighter", other));
    const grid = doc.grids()[0]!;
    expect(Math.max(...doc.tiles(grid).map(t => t.x))).toBe(23);
    expect(doc.tiles(grid).some(t => t.x === 2 && t.y === 12)).toBe(false);
    expect(doc.uids().some(u => doc.proto(u) === "Thruster")).toBe(true);
    const crate = doc.uids().find(u => doc.proto(u) === "CrateGenericSteel")!;
    expect(doc.transform(crate).x).toBeGreaterThan(13);
});

it.skipIf(!pack)("keeps the short entrance of an asymmetric freighter usable", () => {
    const plan = { version: 2, x: [0, 2, 7, 9, 20, 22], y: [0, 2, 8, 12, 16],
        deck: ["*1+34", ".1+3.", ".1...", ".2..."], rooms: ["engineering", "bridge", "cargo", "airlock"] };
    const doc = new MapDocument(blueprintLayout(pack!, "Freighter", plan));
    const tiles = doc.tiles(doc.grids()[0]!);
    expect(Math.max(...tiles.map(t => t.x)) + 1).toBe(23);
    expect(Math.max(...tiles.map(t => t.y)) + 1).toBe(17);
    expect(doc.uids().some(u => doc.proto(u) === "AirlockShuttle")).toBe(true);
});

it.skipIf(!pack).each([
    { x: [0, 3, 64] }, { x: [0, 3, 3, 8] }, { deck: ["2.3","2+3","11"] },
    { deck: ["2.3","...","111"] }, { deck: ["2.3","2+3","121"] },
    { deck: ["2.3","2*3","2*1"] }, { deck: ["2.3","2+3","222"] },
    { deck: ["2.3","2+3","119"] }, { deck: [".23",".+3",".11"] },
])("rejects malformed, detached or inaccessible geometry %j", override => {
    expect(() => blueprintLayout(pack!, "Invalid", { ...catamaran, ...override })).toThrow(BlueprintError);
});
