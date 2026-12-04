import { MapDocument, type TileEdit } from "../map/document";
import type { Edit } from "../map/journal";

export type Address = ["entity" | "nullspace", number] | ["component" | "decal", number, string] | ["tile", number, number, number];
export interface Field {
    at: Address;
    before: string | null;
    after: string | null;
    position?: number;
    oldPosition?: number;
    chunkUid?: number;
}
export interface Patch { label: string; fields: Field[]; requires?: number[] }

export function inverse(patch: Patch): Patch {
    return { label: patch.label, requires: patch.requires, fields: patch.fields.map(f => ({ ...f, before: f.after, after: f.before, position: f.oldPosition, oldPosition: f.position })).reverse() };
}

function reader(doc: MapDocument) {
    const tileAt = doc.tileReader();
    let names: Map<number, string> | undefined;
    return (at: Address): string | null => {
        const [kind, uid] = at;
        if (kind === "entity") return doc.entitySource(uid);
        if (kind === "nullspace") return doc.nullspaceHas(uid) ? "1" : null;
        if (kind === "decal") {
            const decal = doc.decal(uid, at[2]);
            return decal ? JSON.stringify(decal) : null;
        }
        if (kind === "component") return doc.componentSource(uid, at[2]);
        if (at[0] !== "tile") throw new Error("Unknown field");
        const tile = tileAt(uid, at[2], at[3]);
        names ??= doc.tilemap();
        return JSON.stringify([names.get(tile.id) ?? "Space", tile.flags, tile.variant, tile.rotationMirroring]);
    };
}

const integer = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
export function validatePatch(patch: Patch): void {
    if (!patch || typeof patch.label !== "string" || patch.label.length > 200 || !Array.isArray(patch.fields) ||
        !patch.fields.length || patch.fields.length > 100000) throw new Error("Invalid action");
    const addresses = new Set<string>();
    if (patch.requires && (!Array.isArray(patch.requires) || patch.requires.length > 100000 ||
        !patch.requires.every(uid => integer(uid, 0, 2147483647)))) throw new Error("Invalid entity dependency");
    for (const f of patch.fields) {
        if (!f || !Array.isArray(f.at) || !integer(f.at[1], 0, 2147483647)) throw new Error("Invalid address");
        const [kind] = f.at;
        if (kind === "component") {
            if (f.at.length !== 3 || typeof f.at[2] !== "string" || !f.at[2] || f.at[2].length > 256 ||
                !integer(f.position, 0, 100000) || !integer(f.oldPosition, 0, 100000)) throw new Error("Invalid component");
        } else if (kind === "decal") {
            if (f.at.length !== 3 || typeof f.at[2] !== "string" || !/^(?:-?\d{1,8},-?\d{1,8}:)?\d{1,10}$/.test(f.at[2]) ||
                (f.chunkUid !== undefined && !integer(f.chunkUid, 1, 2147483647))) throw new Error("Invalid decal");
        } else if (kind === "tile") {
            if (f.at.length !== 4 || !f.at.slice(2).every(n => integer(n, -10000000, 10000000))) throw new Error("Invalid cell");
        } else if ((kind !== "entity" && kind !== "nullspace") || f.at.length !== 2) throw new Error("Invalid field");
        const key = JSON.stringify(f.at);
        if (addresses.has(key)) throw new Error("Duplicate field");
        addresses.add(key);
        for (const v of [f.before, f.after]) {
            if (v !== null && typeof v !== "string") throw new Error("Invalid value");
            if (kind === "nullspace" && v !== null && v !== "1") throw new Error("Invalid membership");
            if (kind === "tile") {
                const cell = JSON.parse(v ?? "null");
                if (!Array.isArray(cell) || cell.length !== 4 || typeof cell[0] !== "string" || !cell[0] ||
                    cell[0].length > 256 || !cell.slice(1).every(n => integer(n, 0, 255))) throw new Error("Invalid tile");
            }
        }
    }
}

/** Check every precondition before changing any field. Group cell writes by grid. */
export function applyPatch(doc: MapDocument, patch: Patch): void {
    if (patch.requires?.some(uid => doc.proto(uid) === undefined)) throw new Error("Conflict");
    const value = reader(doc);
    for (const f of patch.fields) if (value(f.at) !== f.before) throw new Error("Conflict");
    doc.batch(patch.label, () => {
        const tiles = new Map<number, TileEdit[]>();
        for (const f of patch.fields) {
            const [kind, uid] = f.at;
            if (kind === "entity") doc.replaceEntity(uid, f.after);
            if (kind === "component") doc.replaceComponent(uid, f.at[2], f.after, f.position!);
            if (kind === "nullspace") doc.setNullspace(uid, f.after !== null);
            if (kind === "decal") doc.replaceDecal(uid, f.at[2], f.after === null ? null : JSON.parse(f.after), f.chunkUid);
            if (kind === "tile") {
                const [name, flags, variant, rotationMirroring] = JSON.parse(f.after!);
                let cells = tiles.get(uid);
                if (!cells) tiles.set(uid, cells = []);
                cells.push({ x: f.at[2], y: f.at[3], name, flags, variant, rotationMirroring });
            }
        }
        for (const [grid, cells] of tiles) doc.setTiles(grid, cells);
        // A concurrent placement must not lose its parent to a deletion, including undo.
        for (const f of patch.fields) {
            const [kind, uid] = f.at;
            if (kind !== "entity" && !(kind === "component" && f.at[2] === "Transform")) continue;
            if (doc.proto(uid) === undefined) {
                if (doc.hasChildren(uid)) throw new Error("Conflict");
                continue;
            }
            const seen = new Set([uid]);
            const transform = doc.transform(uid);
            if (![transform.x, transform.y, transform.rotation].every(Number.isFinite)) throw new Error("Invalid transform");
            let parent = transform.parent;
            while (parent !== null) {
                if (doc.proto(parent) === undefined || seen.has(parent)) throw new Error("Invalid parent");
                seen.add(parent);
                parent = doc.transform(parent).parent;
            }
        }
    });
}

/** Extract the final values of just the resources touched during a local gesture.
 * Advance the mirror at the same time so a second unacknowledged gesture sees the first. */
export function capture(mirror: MapDocument, live: MapDocument, edit: Edit): Patch {
    const participants = new Set(edit.entities);
    for (const uid of edit.entities) {
        for (const ref of mirror.sharedReferences(uid)) participants.add(ref);
        for (const ref of live.sharedReferences(uid)) participants.add(ref);
    }
    const requires = [...participants].filter(uid => mirror.proto(uid) !== undefined && live.proto(uid) !== undefined);
    const oldValue = reader(mirror), newValue = reader(live);
    const cells: Field[] = [];
    for (const [grid, x, y] of edit.tiles.values()) {
        const at: Address = ["tile", grid, x, y];
        const before = oldValue(at), after = newValue(at);
        if (before !== after) cells.push({ at, before, after });
    }
    for (const [grid, id] of edit.decals.values()) {
        const at: Address = ["decal", grid, id];
        const before = oldValue(at), after = newValue(at);
        if (before !== after) cells.push({ at, before, after, chunkUid: live.decalChunkUid(grid, id) ?? mirror.decalChunkUid(grid, id) });
    }
    const label = edit.label;
    if (cells.length) applyPatch(mirror, { label, fields: cells });
    const fields: Field[] = [];
    for (const uid of new Set([...edit.owners, ...edit.entities])) {
        if (live.proto(uid) !== mirror.proto(uid)) {
            fields.push({ at: ["entity", uid], before: mirror.entitySource(uid), after: live.entitySource(uid) });
        } else {
            const was = mirror.componentSources(uid), now = live.componentSources(uid);
            const oldOrder = [...was.keys()], order = [...now.keys()];
            for (const type of new Set([...oldOrder, ...order])) {
                const before = was.get(type) ?? null, after = now.get(type) ?? null;
                if (before !== after) fields.push({ at: ["component", uid, type], before, after,
                    position: Math.max(0, order.indexOf(type)), oldPosition: Math.max(0, oldOrder.indexOf(type)) });
            }
        }
        if (mirror.nullspaceHas(uid) !== live.nullspaceHas(uid))
            fields.push({ at: ["nullspace", uid], before: mirror.nullspaceHas(uid) ? "1" : null, after: live.nullspaceHas(uid) ? "1" : null });
    }
    if (fields.length) applyPatch(mirror, { label, fields });
    mirror.journal.clearHistory();
    return { label, fields: [...cells, ...fields], requires };
}

