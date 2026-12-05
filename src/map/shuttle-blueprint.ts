// Grid lines use tile coordinates. A deck character labels the area between two
// lines. Equal labels merge across a line; different labels share one bulkhead.
import { MapDocument, type TileEdit } from "./document";
import { newMapText } from "./new-map";
import { cabins, furnish, type Room } from "./shuttle-layout";
import type { Pack } from "../pack/loader";

interface Blueprint { version: 2; x: number[]; y: number[]; deck: string[]; rooms: Room[] }
export class BlueprintError extends Error {}

function validAxis(value: unknown): value is number[] {
    return Array.isArray(value) && value.length >= 2 && value.length <= 17 && value[0] === 0 &&
        value.every((n, i) => Number.isInteger(n) && n <= 63 && (i === 0 || n >= value[i - 1] + 2));
}
function readPlan(value: unknown): Blueprint {
    const p = value as Partial<Blueprint> | null;
    if (!p || p.version !== 2 || !validAxis(p.x) || !validAxis(p.y) || !Array.isArray(p.rooms) ||
        p.rooms.length < 1 || p.rooms.length > 8 || !p.rooms.every(r => typeof r === "string" && Object.hasOwn(cabins, r)) ||
        !Array.isArray(p.deck) || p.deck.length !== p.y.length - 1) throw new BlueprintError("dimensions");
    const width = p.x.length - 1;
    const allowed = ".+*12345678".slice(0, 3 + p.rooms.length);
    if (!p.deck.every(row => typeof row === "string" && row.length === width && [...row].every(c => allowed.includes(c)))) {
        throw new BlueprintError("deck");
    }
    const rows = p.deck;
    if ([rows[0]!, rows.at(-1)!, rows.map(r => r[0]).join(""), rows.map(r => r.at(-1)).join("")].some(s => /^\.+$/.test(s))) {
        throw new BlueprintError("empty margin");
    }
    return p as Blueprint;
}

const HALL = 9, ENGINE = 10;
const roomNumber = (c: string) => c === "." ? 0 : c === "+" ? HALL : c === "*" ? ENGINE : Number(c);

/** Check cardinal connectivity. The arrays have a one-tile empty margin. */
function connected(tiles: Uint8Array, start: number, stride: number, expected: number): boolean {
    if (!tiles[start]) return false;
    const seen = new Uint8Array(tiles.length);
    const queue = [start];
    seen[start] = 1;
    for (let i = 0; i < queue.length; i++) {
        const pos = queue[i]!;
        for (const next of [pos - 1, pos + 1, pos - stride, pos + stride]) {
            if (tiles[next] && !seen[next]) { seen[next] = 1; queue.push(next); }
        }
    }
    return queue.length === expected;
}

export function blueprintLayout(pack: Pack, name: string, value: unknown): string {
    const plan = readPlan(value);
    const width = plan.x.at(-1)! + 1, height = plan.y.at(-1)! + 1;
    const stride = width + 2, count = stride * (height + 2);
    const at = (x: number, y: number) => (y + 1) * stride + x + 1;
    const xy = (p: number) => [p % stride - 1, Math.floor(p / stride) - 1] as const;
    // Faces are the square areas between grid lines. Tile centres lie on the
    // vertices: four adjoining faces determine a floor, shared wall or corner.
    const faces = new Uint8Array(count);
    for (const [j, row] of plan.deck.entries()) {
        for (let i = 0; i < row.length; i++) {
            for (let y = plan.y[j]!; y < plan.y[j + 1]!; y++) {
                faces.fill(roomNumber(row[i]!), at(plan.x[i]!, y), at(plan.x[i + 1]!, y));
            }
        }
    }
    const occupied = faces.map(v => Number(v > 0));
    if (!connected(occupied, occupied.indexOf(1), stride, occupied.reduce((a, b) => a + b, 0))) throw new BlueprintError("detached hull");
    // Exterior hatches must open into reachable space, including concave bays.
    const outside = new Uint8Array(count);
    const space = [0];
    outside[0] = 1;
    for (let i = 0; i < space.length; i++) {
        const p = space[i]!;
        for (const n of [p - stride, p + stride, p % stride ? p - 1 : -1, p % stride < stride - 1 ? p + 1 : -1]) {
            if (n >= 0 && n < count && !faces[n] && !outside[n]) { outside[n] = 1; space.push(n); }
        }
    }

    const find = (...ids: string[]) => ids.find(id => pack.prototypes.entities[id] && !pack.prototypes.entities[id]!.hidden);
    const wall = find("WallShuttle", "WallSolid"), hatch = find("AirlockShuttle", "AirlockExternal", "Airlock");
    const base = ["FloorSteel", "Plating"].find(id => pack.tile(id));
    if (!wall || !hatch || !base) throw new Error("Missing hull materials");
    const inner = find("AirlockGlass", "Airlock") ?? hatch;
    const glass = find("ShuttleWindow", "ReinforcedWindow") ?? wall;
    const bevel = find("WallShuttleDiagonal");
    const floors: TileEdit[] = [];
    const objects = new Map<number, { id: string; rotation: number }>();
    const put = (p: number, id: string, rotation = 0) => objects.set(p, { id, rotation });
    const owner = new Uint8Array(count), walk = new Uint8Array(count);
    const corners: Array<{ p: number; dx: number; dy: number }> = [];
    interface Seam { p: number; a: number; b: number; along: number; rotation: number }
    const seams = new Map<number, Seam>();
    const motors = new Map<number, number>();
    const pads: number[] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const p = at(x, y);
        const indices = [p - stride - 1, p - stride, p - 1, p]; // SW, SE, NW, NE
        const raw = indices.map(n => faces[n]!);
        if (!raw.some(Boolean)) continue;
        const q = raw.map(v => v === ENGINE ? 0 : v);
        const region = q.find(Boolean) ?? 0;
        let material = "Plating";
        if (!region) {
            material = "FloorTechMaintDark";
            // Mount on an exposed straight edge of a model-specified engine pad.
            // One nozzle per facing, per connected run, is enough for the draft.
            pads.push(p);
            for (const [i, j, rotation] of [[0, 1, Math.PI], [2, 3, 0], [0, 2, Math.PI / 2], [1, 3, -Math.PI / 2]] as const) {
                if (outside[indices[i]!] && outside[indices[j]!] && raw.filter(v => v === ENGINE).length === 2) motors.set(p, rotation);
            }
        } else if (q.every(v => v === region)) {
            walk[p] = 1;
            owner[p] = region;
            material = region === HALL ? "FloorSteelPavementVertical" : cabins[plan.rooms[region - 1]!].floor;
        } else {
            const horizontal = q[0] === q[1] && q[2] === q[3];
            const vertical = q[0] === q[2] && q[1] === q[3];
            const exterior = q.includes(0);
            const role = plan.rooms[region - 1];
            put(p, exterior && (horizontal || vertical) && (role === "bridge" || role === "passenger") ? glass : wall);
            if (q.filter(Boolean).length === 1) {
                const index = q.findIndex(Boolean);
                corners.push({ p, dx: index % 2 ? 1 : -1, dy: index >= 2 ? 1 : -1 });
            }
            if ((horizontal || vertical) && (!exterior || indices.some(n => outside[n]) && !raw.includes(ENGINE))) {
                seams.set(p, { p, a: Math.min(...q), b: Math.max(...q), along: horizontal ? 1 : stride, rotation: vertical ? Math.PI / 2 : 0 });
            }
        }
        floors.push({ x, y, name: pack.tile(material) ? material : base });
    }
    // Pick the middle of the longest straight wall shared by each pair of rooms.
    const same = (s: Seam | undefined, t: Seam) => s?.along === t.along && s.a === t.a && s.b === t.b;
    const doors = new Map<string, { seam: Seam; length: number }>();
    for (const s of seams.values()) {
        if (same(seams.get(s.p - s.along), s)) continue;
        let length = 1;
        while (same(seams.get(s.p + length * s.along), s)) length++;
        const key = s.a ? [s.a, s.b].join("/") : "exterior";
        const previous = doors.get(key);
        const airlock = !s.a && plan.rooms[s.b - 1] === "airlock";
        const priority = length + (airlock ? count : 0);
        if (!previous || priority > previous.length) {
            doors.set(key, { seam: seams.get(s.p + Math.floor(length / 2) * s.along)!, length: priority });
        }
    }
    const exit = doors.get("exterior")?.seam.p;
    if (exit === undefined) throw new BlueprintError("exterior hatch");
    for (const { seam } of doors.values()) {
        put(seam.p, seam.a ? inner : hatch, seam.rotation);
        walk[seam.p] = 1;
    }
    const structural = new Set([wall, glass, inner, hatch]);
    if (bevel) for (const { p, dx, dy } of corners) {
        if (!structural.has(objects.get(p + dx)?.id ?? "") || !structural.has(objects.get(p + dy * stride)?.id ?? "")) continue;
        put(p, bevel, dy < 0 ? (dx > 0 ? 0 : -Math.PI / 2) : (dx > 0 ? Math.PI / 2 : Math.PI));
    }

    let free = walk.reduce((a, v) => a + v, 0);
    if (!connected(walk, exit, stride, free)) throw new BlueprintError("unreachable compartment");
    const furniture: number[] = [];
    const accessible = (p: number) => walk[p - 1] || walk[p + 1] || walk[p - stride] || walk[p + stride];
    for (const [index, room] of plan.rooms.entries()) {
        const mask = owner.map(v => Number(v === index + 1));
        const cells = Array.from(mask.keys()).filter(p => mask[p]);
        if (!cells.length || !connected(mask, cells[0]!, stride, cells.length)) {
            throw new BlueprintError(`Digit ${index + 1} (${room}) must form one nonempty edge-connected room. Remove or reconnect isolated occurrences.`);
        }
        const coords = cells.map(xy);
        const xs = coords.map(([x]) => x), ys = coords.map(([, y]) => y);
        const left = Math.min(...xs), right = Math.max(...xs), aft = Math.min(...ys) - 1, bow = Math.max(...ys) + 1;
        const centre = Math.floor((left + right) / 2);
        const fit = (p: number, id: string, rotation: number) => {
            if (!mask[p] || !walk[p]) return false;
            walk[p] = 0;
            if (!accessible(p) || !connected(walk, exit, stride, free - 1) || !furniture.every(accessible)) {
                walk[p] = 1;
                return false;
            }
            free--;
            put(p, id, rotation);
            furniture.push(p);
            return true;
        };
        const essential = cabins[room].essential;
        const primary = find(...essential);
        if (!primary && room !== "airlock") throw new Error("Missing room equipment");
        furnish({ rooms: [room], aft, bow, entry: 0, exit: 0 }, room, true, () => centre - left + 1,
            (x, y, rot, ...ids) => {
                const id = find(...ids);
                if (id && centre + x >= left && centre + x <= right && y > aft && y < bow) fit(at(centre + x, y), id, rot);
            });
        // A compact airlock works with its two doors; a locker must never fill its only passage.
        if (primary && room !== "airlock" && !cells.some(p => essential.includes(objects.get(p)?.id ?? "")) && !cells.some(p => fit(p, primary, 0))) {
            throw new BlueprintError("insufficient usable room");
        }
    }
    const thruster = find("Thruster");
    if (thruster) for (const p of pads) {
        const rot = motors.get(p);
        if (rot === undefined) continue;
        const step = rot === 0 || rot === Math.PI ? 1 : stride;
        if (motors.get(p - step) !== rot) put(p, thruster, rot);
    }

    const doc = new MapDocument(newMapText({ kind: "shuttle", name, pack }));
    const grid = doc.grids()[0]!;
    doc.setTiles(grid, floors);
    for (const [p, object] of objects) {
        const [x, y] = xy(p);
        doc.addEntity(object.id, grid, x + 0.5, y + 0.5, object.rotation);
    }
    return doc.serialize();
}
