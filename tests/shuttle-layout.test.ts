import { describe, expect, it } from "vitest";
import { MapDocument } from "../src/map/document";
import { isShuttlePlan, shuttleLayout } from "../src/map/shuttle-layout";
import { Scene } from "../src/render/scene";
import { packFor } from "./pack-files";

it("accepts existing plans and rejects unsupported shapes and rooms", () => {
    expect(isShuttlePlan({ size: "small", rooms: ["bridge"] })).toBe(true);
    expect(isShuttlePlan({ size: "small", hull: "unknown", rooms: ["bridge"] })).toBe(false);
    for (const rooms of [[], Array(9).fill("cargo"), ["constructor"], ["lab"]]) {
        expect(isShuttlePlan({ size: "small", rooms })).toBe(false);
    }
});

const key = (x: number, y: number) => `${x},${y}`;
const neighbours = (x: number, y: number) => [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const;

function checkDiagonalJoints(doc: MapDocument): void {
    const anchors = new Set<string>();
    const diagonals = [];
    for (const uid of doc.uids()) {
        const id = doc.proto(uid);
        const t = doc.transform(uid);
        if (id === "WallShuttleDiagonal") diagonals.push(t);
        if (id && ["WallShuttle", "WallSolid", "ShuttleWindow", "ReinforcedWindow", "Airlock", "AirlockGlass", "AirlockExternal", "AirlockShuttle"].includes(id))
            anchors.add(key(Math.floor(t.x), Math.floor(t.y)));
    }
    expect(diagonals.length).toBeGreaterThan(0);
    for (const { x, y, rotation } of diagonals) {
        // Rotate the game's default east and south contact faces independently.
        const c = Math.round(Math.cos(rotation)), s = Math.round(Math.sin(rotation));
        for (const [dx, dy] of [[c, s], [s, -c]] as const) {
            const pos = key(Math.floor(x) + dx, Math.floor(y) + dy);
            expect(anchors.has(pos), `unconnected bevel at ${x},${y} facing ${pos}`).toBe(true);
        }
    }
}

describe.each(["upstream", "frontier", "goob"])("generated shuttle for %s", fork => {
    const pack = packFor(fork);
    it.skipIf(!pack).each(["wedge", "barge", "twin-boom"] as const)("reopens a %s with traversable cabins and supported fixtures", hull => {
        const text = shuttleLayout(pack!, "Медэвак", {
            size: "medium", hull, rooms: ["bridge", "quarters", "engineering", "passenger", "medical", "cargo", "airlock"],
        });
        const doc = new MapDocument(text);
        expect(doc.serialize()).toBe(text);
        checkDiagonalJoints(doc);
        const grid = doc.grids()[0]!;
        const tiles = doc.tiles(grid);
        const floor = new Set(tiles.map(t => key(t.x, t.y)));
        const objects = new Map<string, string>();
        for (const uid of doc.uids().filter(uid => uid !== grid)) {
            const id = doc.proto(uid)!;
            const { x, y, parent } = doc.transform(uid);
            const pos = key(Math.floor(x), Math.floor(y));
            expect(parent).toBe(grid);
            expect(pack!.prototypes.entities[id]).toBeDefined();
            expect(floor.has(pos)).toBe(true);
            expect(objects.get(pos), `${id} overlaps at ${pos}`).toBeUndefined();
            objects.set(pos, id);
        }
        expect(new Set(tiles.map(t => t.tile.id)).size).toBeGreaterThanOrEqual(6);
        const ids = [...objects.values()];
        expect(ids.filter(id => id.startsWith("Airlock"))).toHaveLength(7);
        expect(ids).toEqual(expect.arrayContaining(["ChairPilotSeat", "ComputerShuttle", "ComputerRadar", "MedicalBed", "Gyroscope", "ShuttleWindow", "Thruster"]));
        const scene = new Scene(doc, pack!);
        for (const uid of doc.uids().filter(uid => doc.proto(uid) === "ComputerShuttle" || doc.proto(uid) === "ComputerRadar")) {
            expect(scene.layersOf(uid).some(layer => layer.power !== 2)).toBe(true);
            expect(scene.layersOf(uid).some(layer => layer.power !== 1)).toBe(true);
        }
        expect(ids.filter(id => id === "ComfyChair" || id === "Chair").length).toBeGreaterThanOrEqual(6);
        // Treat every furnishing as solid. Starting at the aft hatch, the crew must be
        // able to reach each door and stand beside every piece of equipment.
        const queue = [[0, 0]];
        const reached = new Set(["0,0"]);
        for (let i = 0; i < queue.length; i++) {
            const [x, y] = queue[i]!;
            for (const [nx, ny] of neighbours(x!, y!)) {
                const pos = key(nx, ny);
                const id = objects.get(pos);
                if (reached.has(pos) || !floor.has(pos) || (id && !id.startsWith("Airlock"))) continue;
                reached.add(pos);
                queue.push([nx, ny]);
            }
        }
        for (const [pos, id] of objects) {
            if (id.startsWith("Airlock")) expect(reached.has(pos)).toBe(true);
            if (/^(Wall|ShuttleWindow|Thruster|Grille|Airlock)/.test(id)) continue;
            const [x, y] = pos.split(",").map(Number);
            expect(neighbours(x!, y!).some(([nx, ny]) => reached.has(key(nx, ny))), `${id} at ${pos}`).toBe(true);
        }
    });
});

it("gives the same ferry three distinct hull footprints", () => {
    const pack = packFor("upstream");
    if (!pack) return;
    const outlines = (["wedge", "barge", "twin-boom"] as const).map(hull => {
        const doc = new MapDocument(shuttleLayout(pack, "Ferry", { size: "small", rooms: ["bridge", "passenger", "airlock"], hull }));
        checkDiagonalJoints(doc);
        return doc.tiles(doc.grids()[0]!).map(t => key(t.x, t.y)).sort().join(" ");
    });
    expect(new Set(outlines).size).toBe(3);
});
