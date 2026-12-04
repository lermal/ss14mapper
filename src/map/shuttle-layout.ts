import { MapDocument, type TileEdit } from "./document";
import { newMapText } from "./new-map";
import type { Pack } from "../pack/loader";

// Each list is ordered from the preferred fixture to a compatible fallback.
const fixtures = {
    bridge: ["ComputerShuttle"],
    cargo: ["CrateGenericSteel", "CargoPallet"],
    medical: ["MedicalBed", "Bed"],
    engineering: ["Gyroscope", "LockerEngineer"],
    quarters: ["Bed"],
    passenger: ["Chair"],
    airlock: ["SuitStorageEVA", "ClosetEmergency"],
};
type Room = keyof typeof fixtures;
type Size = "small" | "medium" | "large";
interface ShuttlePlan { rooms: Room[]; size: Size }

export function isShuttlePlan(value: unknown): value is ShuttlePlan {
    if (!value || typeof value !== "object") return false;
    const plan = value as Partial<ShuttlePlan>;
    return (plan.size === "small" || plan.size === "medium" || plan.size === "large") &&
        Array.isArray(plan.rooms) && plan.rooms.length >= 1 && plan.rooms.length <= 8 &&
        plan.rooms.every(room => typeof room === "string" && Object.hasOwn(fixtures, room));
}

/** Rooms run from bow (+Y) to stern. A central aisle joins every bulkhead door to the aft exit. */
export function shuttleLayout(pack: Pack, name: string, plan: ShuttlePlan): string {
    if (!isShuttlePlan(plan)) throw new Error("Invalid shuttle plan");
    const find = (ids: string[]) => ids.find(id => {
        const entity = pack.prototypes.entities[id];
        return entity && !entity.hidden;
    });
    const wall = find(["WallShuttle", "WallSolid"]);
    const door = find(["AirlockShuttle", "AirlockExternal", "Airlock"]);
    const innerDoor = find(["AirlockGlass", "Airlock"]) ?? door;
    const floor = ["FloorSteel", "Plating"].find(id => pack.tile(id));
    if (!wall || !door || !innerDoor || !floor) throw new Error("Build lacks shuttle hull materials");
    const doc = new MapDocument(newMapText({ kind: "shuttle", name, pack }));
    const grid = doc.grids()[0]!;
    const halfWidth = { small: 3, medium: 4, large: 5 }[plan.size];
    const tiles: TileEdit[] = [];
    let aft = 0;
    const place = (id: string, x: number, y: number) => doc.addEntity(id, grid, x + 0.5, y + 0.5);
    // Lay out aft first, sharing the previous room's forward bulkhead.
    for (const [i, room] of [...plan.rooms].reverse().entries()) {
        const depth = halfWidth + (room === "cargo" || room === "passenger" ? 3 : 1);
        const bow = aft + depth;
        const last = i === plan.rooms.length - 1;
        for (let y = aft + (i ? 1 : 0); y <= bow; y++) {
            const taper = last ? Math.max(0, 2 - (bow - y)) : 0;
            const edge = halfWidth - taper;
            for (let x = -edge; x <= edge; x++) {
                tiles.push({ x, y, name: floor });
                if (y === 0 || y === bow) {
                    if (x === 0 && y === 0) place(door, x, y);
                    else if (x === 0 && !last) place(innerDoor, x, y);
                    else place(wall, x, y);
                } else if (Math.abs(x) === edge) place(wall, x, y);
            }
        }
        const fixture = find(fixtures[room]);
        if (!fixture) throw new Error("Build lacks room equipment");
        place(fixture, -1, aft + 2);
        if (room === "cargo" || room === "passenger" || room === "quarters") place(fixture, 1, aft + 2);
        aft = bow;
    }
    doc.setTiles(grid, tiles);
    return doc.serialize();
}
