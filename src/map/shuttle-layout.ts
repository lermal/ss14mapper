import { MapDocument, type TileEdit } from "./document";
import { newMapText } from "./new-map";
import type { Pack } from "../pack/loader";

export const cabins = {
    bridge:      { floor: "FloorSteelMono", depth: 5, essential: ["ComputerShuttle"] },
    cargo:       { floor: "FloorSteelPavement", depth: 7, essential: ["CrateGenericSteel", "CargoPallet"] },
    medical:     { floor: "FloorWhite", depth: 6, essential: ["MedicalBed", "Bed"] },
    engineering: { floor: "FloorTechMaintDark", depth: 6, essential: ["Gyroscope", "LockerEngineer"] },
    quarters:    { floor: "FloorWood", depth: 5, essential: ["Bed"] },
    passenger:   { floor: "FloorCarpetOffice", depth: 7, essential: ["ComfyChair", "Chair"] },
    airlock:     { floor: "FloorTechMaint2", depth: 4, essential: ["SuitStorageEVA", "ClosetEmergency"] },
};
export type Room = keyof typeof cabins;
type Hull = "wedge" | "barge" | "twin-boom";
interface ShuttlePlan { rooms: Room[]; size: "small" | "medium" | "large"; hull?: Hull }

export function isShuttlePlan(value: unknown): value is ShuttlePlan {
    if (!value || typeof value !== "object") return false;
    const plan = value as Partial<ShuttlePlan>;
    return (plan.size === "small" || plan.size === "medium" || plan.size === "large") &&
        (plan.hull === undefined || plan.hull === "wedge" || plan.hull === "barge" || plan.hull === "twin-boom") &&
        Array.isArray(plan.rooms) && plan.rooms.length >= 1 && plan.rooms.length <= 8 &&
        plan.rooms.every(room => typeof room === "string" && Object.hasOwn(cabins, room));
}

interface Section {
    rooms: Room[]; // in physical order from port to starboard
    aft: number;
    bow: number;
    entry: number;
    exit: number;
}

function sections(rooms: Room[], scale: number): Section[] {
    const aftFirst = [...rooms].reverse();
    const compact = (room: Room) => room === "quarters" || room === "engineering" || room === "medical";
    const result: Section[] = [];
    let side = -1;
    let aft = 0;
    for (let i = 0; i < aftFirst.length; i++) {
        const first = aftFirst[i]!;
        const group = [first];
        const next = aftFirst[i + 1];
        // Pair accommodation and service cabins amidships. Consecutive pairs share a door
        // on the same side so the requested room order remains directly traversable.
        if (i > 0 && i + 2 < aftFirst.length && next && compact(first) && compact(next)) {
            group.push(next);
            if (side > 0) group.reverse();
            i++;
        }
        const bow = aft + Math.max(...group.map(room => cabins[room].depth)) + scale;
        const entry = group.length === 2 ? side * 2 : 0;
        result.push({ rooms: group, aft, bow, entry, exit: -entry });
        if (entry) side *= -1;
        aft = bow;
    }
    return result;
}

type Place = (x: number, y: number, rotation: number, ...ids: string[]) => void;

/** Side benches, workstations and racks are placed relative to the cabin walls. Keep
 * the central aisle and a transverse passage clear, including the door between paired cabins. */
export function furnish(section: Section, room: Room, left: boolean, widthAt: (y: number) => number, place: Place): void {
    const { aft, bow } = section;
    const paired = section.rooms.length === 2;
    const aisle = paired ? (left ? -2 : 2) : 0;
    const cross = Math.floor((aft + bow) / 2);
    function fixture(y: number, side: -1 | 1, rotation: number, ...ids: string[]) {
        const edge = widthAt(y) - 1;
        const x = side < 0 ? (paired && !left ? 1 : -edge) : (paired && left ? -1 : edge);
        if (x !== aisle && !(paired && y === cross)) place(x, y, rotation, ...ids);
    }
    const fwd = bow - 1;
    const rear = aft + 1;
    const north = Math.PI;
    switch (room) {
        case "bridge":
            // Keep each pilot's seat directly behind its console, even under a tapered canopy.
            for (const side of [-1, 1] as const) {
                place(side, fwd, 0, ...(side < 0 ? ["ComputerShuttle"] : ["ComputerRadar", "ComputerShuttle"]));
                place(side, fwd - 1, north, "ChairPilotSeat", "Chair");
            }
            fixture(rear, -1, 0, "Table", "Rack");
            fixture(rear, 1, 0, "ClosetEmergency", "Rack");
            break;
        case "passenger":
            for (let y = rear + 1; y < bow; y += 2) {
                for (const side of [-1, 1] as const) {
                    const edge = widthAt(y) - 1;
                    place(side, y, north, "ComfyChair", "Chair");
                    if (edge >= 2) place(side * 2, y, north, "ComfyChair", "Chair");
                    if (edge >= 5) place(side * 3, y, north, "ComfyChair", "Chair");
                }
            }
            fixture(rear, -1, 0, "Rack");
            fixture(rear, 1, 0, "PottedPlant0", "Rack");
            break;
        case "cargo":
            for (let y = rear; y < bow; y += 2) {
                fixture(y, -1, 0, "CrateGenericSteel", "CargoPallet");
                fixture(y, 1, 0, ...(y === rear ? ["Rack", "CargoPallet"] : ["CratePlastic", "CrateGenericSteel"]));
                if (widthAt(y) >= 5) place(2, y, 0, "CargoPallet");
            }
            break;
        case "medical":
            fixture(fwd, -1, 0, "MedicalScanner", "MedicalBed", "Bed");
            fixture(fwd, 1, 0, "ComputerMedicalRecords", "Table");
            fixture(rear, -1, 0, "MedicalBed", "Bed");
            fixture(rear, 1, 0, "LockerMedicineFilled", "Rack");
            if (!paired && widthAt(cross) >= 4) {
                place(-2, cross, 0, "StasisBed", "MedicalBed", "Bed");
                place(2, cross, 0, "Table", "Rack");
            }
            break;
        case "engineering":
            fixture(fwd, -1, 0, "Gyroscope");
            fixture(fwd, 1, 0, "SubstationBasic", "LockerEngineer");
            fixture(rear, -1, 0, "PortableGeneratorJrPacman", "LockerEngineer");
            fixture(rear, 1, 0, "Rack", "Table");
            break;
        case "quarters":
            fixture(fwd, -1, 0, "Bed");
            fixture(rear, -1, 0, "Bed");
            fixture(fwd, 1, 0, "Dresser", "Rack");
            fixture(rear, 1, 0, "Table");
            break;
        case "airlock":
            fixture(fwd, -1, 0, "SuitStorageEVA", "ClosetEmergency");
            fixture(rear, 1, 0, "ClosetEmergency", "Rack");
            break;
    }
}

export function shuttleLayout(pack: Pack, name: string, plan: ShuttlePlan): string {
    if (!isShuttlePlan(plan)) throw new Error("Invalid shuttle plan");
    const find = (...ids: string[]) => ids.find(id => {
        const entity = pack.prototypes.entities[id];
        return entity && !entity.hidden;
    });
    const wall = find("WallShuttle", "WallSolid");
    const hatch = find("AirlockShuttle", "AirlockExternal", "Airlock");
    const floor = ["FloorSteel", "Plating"].find(id => pack.tile(id));
    if (!wall || !hatch || !floor) throw new Error("Build lacks shuttle hull materials");
    for (const room of plan.rooms) {
        if (!find(...cabins[room].essential)) throw new Error("Build lacks room equipment");
    }
    const tile = (id: string) => pack.tile(id) ? id : floor;
    const glazing = find("ShuttleWindow", "ReinforcedWindow") ?? wall;
    const bevel = find("WallShuttleDiagonal");
    const innerDoor = find("AirlockGlass", "Airlock") ?? hatch;
    const doc = new MapDocument(newMapText({ kind: "shuttle", name, pack }));
    const grid = doc.grids()[0]!;
    const anchors = new Set<string>();
    const corners: Array<{ x: number; y: number; inwardX: number; inwardY: number }> = [];
    const place = (id: string, x: number, y: number, rotation = 0) => {
        if (id === wall || id === glazing || id === hatch || id === innerDoor) anchors.add(`${x},${y}`);
        doc.addEntity(id, grid, x + 0.5, y + 0.5, rotation);
    };
    const equip: Place = (x, y, rotation, ...ids) => {
        const id = find(...ids);
        if (id) place(id, x, y, rotation);
    };
    const scale = { small: 0, medium: 1, large: 2 }[plan.size];
    const hull = plan.hull ?? (plan.rooms.includes("cargo") ? "barge" : plan.rooms.includes("engineering") ? "twin-boom" : "wedge");
    const decks = sections(plan.rooms, scale);
    const nose = decks.at(-1)!.bow;
    const widths: number[] = [];
    for (const deck of decks) {
        const beam = 4 + scale + Number(deck.rooms[0] === "cargo" || deck.rooms[0] === "passenger") +
            Number(hull === "barge") + (deck.rooms.length === 2 ? 2 : 0);
        for (let y = deck.aft; y <= deck.bow; y++) {
            // Different forebody lengths, a narrow stern collar, and wider midship holds.
            const fore = nose - y;
            const stem = hull === "wedge" ? 2 + Math.floor(fore / 2) : hull === "barge" ? 3 + fore : 2 + fore;
            const target = Math.min(beam, stem, 2 + scale + y);
            widths[y] = widths[y - 1] === undefined ? target : Math.min(widths[y - 1]! + 1, target);
        }
    }
    // Fair sudden reductions in beam back into the previous compartment so an interior
    // workstation never lands on an exposed shoulder.
    for (let y = nose - 1; y >= 0; y--) widths[y] = Math.min(widths[y]!, widths[y + 1]! + 1);
    // At a change in beam, carry the wider row onto the narrow row as a solid
    // shoulder. This gives a bevel a horizontal landing without taking cabin space.
    const rim = widths.map((w, y) => Math.max(w, widths[y - 1] ?? w, widths[y + 1] ?? w));
    const tiles: TileEdit[] = [];
    for (const [i, deck] of decks.entries()) {
        const cross = Math.floor((deck.aft + deck.bow) / 2);
        // Where adjacent sections narrow suddenly, close the exposed shoulder with hull.
        for (let y = i ? deck.aft + 1 : 0; y <= deck.bow; y++) {
            const edge = rim[y]!;
            for (let x = -edge; x <= edge; x++) {
                const ax = Math.abs(x);
                const room = deck.rooms[x > 0 && deck.rooms.length === 2 ? 1 : 0]!;
                const aisle = deck.rooms.length === 2 ? ax === 2 : x === 0;
                const exposedFore = ax > (rim[y + 1] ?? -1);
                const exposedAft = ax > (rim[y - 1] ?? -1);
                const skin = ax >= widths[y]! || exposedFore || exposedAft;
                const divider = deck.rooms.length === 2 && x === 0;
                let material = cabins[room].floor;
                if (skin || y === deck.bow || divider) material = "Plating";
                else if (aisle) {
                    const threshold = y === deck.aft + 1 || y === deck.bow - 1;
                    material = threshold && (room === "airlock" || room === "cargo") ? "FloorShuttleOrange" : "FloorSteelPavementVertical";
                } else if (room === "bridge" && y >= deck.bow - 2) material = "FloorShuttleBlue";
                tiles.push({ x, y, name: tile(material) });
                if (y === 0 && x === 0) place(hatch, x, y);
                else if (skin) {
                    const corner = ax === edge && (exposedFore || exposedAft);
                    if (corner) {
                        corners.push({ x, y, inwardX: -Math.sign(x), inwardY: exposedFore ? -1 : 1 });
                    } else {
                        const canopy = room === "bridge" && (y === nose || y >= deck.bow - 2);
                        const viewport = (room === "passenger" || room === "quarters" || room === "medical") &&
                            y > deck.aft + 1 && y < deck.bow - 1;
                        place(canopy || viewport ? glazing : wall, x, y);
                    }
                } else if (y === deck.bow) {
                    const doorX = deck.exit || decks[i + 1]?.entry || 0;
                    place(x === doorX ? innerDoor : wall, x, y);
                } else if (divider) {
                    place(y === cross ? innerDoor : wall, x, y, y === cross ? Math.PI / 2 : 0);
                }
            }
        }
        deck.rooms.forEach((room, j) => furnish(deck, room, j === 0, y => widths[y]!, equip));
    }

    // External nacelles sit on their own plating, linked to the hull by a transverse spar.
    const tip = Math.min(nose - 1, hull === "twin-boom" ? Math.ceil(nose * 0.55) : 4 + scale);
    const tail = hull === "twin-boom" ? -3 : -1;
    const mount = Math.max(1, Math.min(tip - 1, Math.floor(tip / 2)));
    const podX = Math.max(...rim.slice(0, tip + 1)) + (hull === "twin-boom" ? 3 : 2);
    for (const side of [-1, 1]) {
        for (const y of [mount, mount + 1]) {
            for (let x = rim[y]! + 1; x < podX; x++)
                tiles.push({ x: side * x, y, name: tile("FloorShuttleBlack") });
        }
        for (let y = tail; y <= tip; y++) {
            tiles.push({ x: side * podX, y, name: tile(y === tail + 1 ? "FloorShuttleOrange" : "FloorTechMaintDark") });
            if (y === tail) equip(side * podX, y, Math.PI, "Thruster");
            else if (y === tip) equip(side * podX, y, 0, "Thruster", wall);
            else if (y === mount) equip(side * podX, y, -side * Math.PI / 2, "Thruster");
            else if (y === tail + 1 || y === tip - 1) place(wall, side * podX, y);
            else equip(side * podX, y, 0, "Grille");
            // Leave the lateral exhaust clear.
            if (y > tail && y < tip && y !== mount) {
                const outer = side * (podX + 1);
                tiles.push({ x: outer, y, name: tile("Plating") });
                if (y === tail + 1 || y === tip - 1) {
                    corners.push({ x: outer, y, inwardX: -side, inwardY: y === tail + 1 ? 1 : -1 });
                } else place(wall, outer, y);
            }
        }
    }
    // The unrotated WallShuttleDiagonal has solid south and east faces. Only
    // accept a bevel whose two ends meet full hull pieces on those faces.
    for (const { x, y, inwardX, inwardY } of corners) {
        const joined = anchors.has(`${x + inwardX},${y}`) && anchors.has(`${x},${y + inwardY}`);
        const rotation = inwardY < 0 ? (inwardX > 0 ? 0 : -Math.PI / 2) : (inwardX > 0 ? Math.PI / 2 : Math.PI);
        place(joined && bevel ? bevel : wall, x, y, joined && bevel ? rotation : 0);
    }
    doc.setTiles(grid, tiles);
    return doc.serialize();
}
