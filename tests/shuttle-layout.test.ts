import { describe, expect, it } from "vitest";
import { MapDocument } from "../src/map/document";
import { isShuttlePlan, shuttleLayout } from "../src/map/shuttle-layout";
import { packFor } from "./pack-files";

it("rejects empty, oversized and unknown room lists", () => {
    for (const rooms of [[], Array(9).fill("cargo"), ["constructor"], ["lab"]]) {
        expect(isShuttlePlan({ size: "small", rooms })).toBe(false);
    }
});

describe.each(["upstream", "frontier", "goob"])("generated shuttle for %s", fork => {
    const pack = packFor(fork);
    it.skipIf(!pack)("reopens with valid prototypes and doors connecting all compartments in the requested order", () => {
        const text = shuttleLayout(pack!, "Медэвак", {
            size: "small", rooms: ["bridge", "quarters", "engineering", "passenger", "medical", "cargo", "airlock"],
        });
        const doc = new MapDocument(text);
        expect(doc.serialize()).toBe(text);
        const grid = doc.grids()[0]!;
        const rooms = new Map<string, number>();
        const positions = new Set<string>();
        const centre: string[] = [];
        for (const uid of doc.uids().filter(uid => uid !== grid)) {
            const id = doc.proto(uid)!;
            const { x, y, parent } = doc.transform(uid);
            expect(parent).toBe(grid);
            expect(pack!.prototypes.entities[id]).toBeDefined();
            expect(positions.has(`${x},${y}`)).toBe(false);
            positions.add(`${x},${y}`);
            rooms.set(id, y);
            if (x === 0.5) centre.push(id);
        }
        expect(centre.filter(id => id.startsWith("Airlock"))).toHaveLength(7);
        expect(centre.filter(id => id.startsWith("Wall"))).toHaveLength(1);
        expect(rooms.get("ComputerShuttle")!).toBeGreaterThan(rooms.get("MedicalBed")!);
        expect(rooms.get("MedicalBed")!).toBeGreaterThan(rooms.get("CrateGenericSteel")!);
    });
});
