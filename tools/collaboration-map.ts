import { readFileSync } from "node:fs";
import { MapDocument, formatSaveTime } from "../src/map/document";
import { serializeDocument } from "../src/map/yaml";
import { applyPatch, inverse, validatePatch, type Patch } from "../src/collab/patch";
import { UID_STRIDE } from "../src/collab/protocol";

interface Input { text: string; patch?: Patch; history?: boolean; firstUid: number; seat: number }

function render(input: Input) {
    const doc = new MapDocument(input.text);
    if (!input.patch) {
        const firstUid = doc.uids().reduce((max, id) => Math.max(max, id), 0) + 1;
        if (![6, 7].includes(doc.format) || !doc.grids().length || !Number.isSafeInteger(firstUid) ||
            firstUid + UID_STRIDE > 2147483647) throw new Error("Invalid map");
        return { result: "ok", text: serializeDocument(doc.yaml), firstUid };
    }
    validatePatch(input.patch);
    const patch = input.history ? inverse(input.patch) : input.patch;
    if (!input.history) {
        const owns = (uid: number) => uid >= input.firstUid && (uid - input.firstUid) % UID_STRIDE === input.seat - 1;
        for (const f of patch.fields) {
            if (f.at[0] === "entity" && f.before === null && !owns(f.at[1])) throw new Error("Invalid entity ID");
            if (f.chunkUid !== undefined && doc.proto(f.chunkUid) === undefined && !owns(f.chunkUid)) throw new Error("Invalid chunk ID");
        }
    }
    applyPatch(doc, patch);
    const stamp = formatSaveTime(new Date());
    doc.stampRevision(stamp);
    return { result: "ok", text: serializeDocument(doc.yaml), stamp, patch };
}

try {
    process.stdout.write(JSON.stringify(render(JSON.parse(readFileSync(0, "utf8")))));
} catch (error) {
    process.stdout.write(JSON.stringify({ result: error instanceof Error && error.message === "Conflict" ? "conflict" : "invalid" }));
}
