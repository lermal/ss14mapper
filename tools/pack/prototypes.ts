import { type ContainerRules, type DecalDefinition, type EntityPrototype, type BuildIndex, type PaletteLocale, type PaletteText, type PrototypeData, type PrototypeDefinition, type PrototypeIndex, type TileDefinition } from "../../src/pack/format";
import { ContainerData } from "./containers";
import { DeviceData } from "./devices";
import { GameCheckout, truthy, type Raw } from "./checkout";
import { bodyMass, gridPhysics } from "./physics";
import { componentSchemas } from "./schemas";
import { tileVariants } from "./tile-variants";

/** Components whose data drawing and placing need; everything else stays out of the pack. */
const KEPT_COMPONENTS: Record<string, ((c: Raw) => Raw) | true> = {
    Sprite: true,
    Icon: true,
    IconSmooth: true,
    CableVisualizer: true,
    AtmosPipeLayers: true,
    // a pipe whose nodes overlap another's on its tile (same layer, a shared direction) does not stay anchored
    PipeRestrictOverlap: () => ({}),
    PipeAppearance: true,
    AtmosPipeColor: true,
    GenericVisualizer: true,
    EntityStorageVisuals: true,
    Stack: true,
    StackLayerThreshold: true,
    ApcVisuals: true,
    SubFloorHide: true,
    Marker: () => ({}),
    DisposalTube: () => ({}),
    MapGrid: () => ({}),
    Transform: (c) => pick(c, ["anchored", "noRot"]),
    EntityStorage: (c) => pick(c, ["open"]),
    Foldable: (c) => pick(c, ["folded"]),
    Thruster: (c) => pick(c, ["enabled", "requireSpace"]),
    VendingMachine: (c) => pick(c, ["offState", "normalState", "screenState"]),
    // placing an entity deletes the anchored entities on its tile with the same key (PlacementManager)
    PlacementReplacement: (c) => pick(c, ["key"]),
    Door: (c) => pick(c, ["state", "openSpriteState", "closedSpriteState", "openDrawDepth", "closedDrawDepth"]),
    // device linking: which entities are sources, sinks, configurators (device lists) and networked devices
    DeviceLinkSource: (c) => pick(c, ["ports", "range"]),
    DeviceLinkSink: (c) => pick(c, ["ports"]),
    DeviceList: (c) => pick(c, ["deviceLimit", "isAllowList"]),
    DeviceNetwork: (c) => pick(c, ["deviceNetId", "savableAddress", "receiveFrequencyId", "transmitFrequencyId"]),
    Paper: (c) => ({ ...pick(c, ["stampState"]), ...(String(c.content ?? "").trim() ? { content: "…" } : {}) }),
    NodeContainer: (c) => {
        // only pipe nodes matter for drawing (pipe connectors)
        const nodes: Raw = {};
        for (const [name, node] of Object.entries((c.nodes as Raw) ?? {})) {
            if (node && typeof node === "object" && "pipeDirection" in node) {
                nodes[name] = pick(node as Raw, ["nodeGroupID", "pipeDirection", "pipeLayer", "connectionsEnabled", "rotationsEnabled"]);
            }
        }
        return Object.keys(nodes).length ? { nodes } : {};
    },
};

/** Rounds a mass to 6 significant digits, so float noise does not change the pack between builds. */
const round = (v: number) => Number(v.toPrecision(6));

function pick(c: Raw, keys: string[]): Raw {
    const out: Raw = {};
    for (const k of keys) if (c[k] !== undefined) out[k] = c[k];
    return out;
}

export function buildPrototypes(game: GameCheckout, write: (name: string, data: unknown) => string) {
    // ---- prototypes
    const devices = new DeviceData(game);
    const physics = gridPhysics(game);
    const containers = new ContainerData(game);
    const entities: Record<string, EntityPrototype> = {};
    const plain = new Map<string, number>();
    let placeable = 0;
    for (const id of [...game.all("entity").keys()].sort()) {
        const e = game.entity(id);
        if (e.abstract) continue;
        const components: Record<string, Raw> = {};
        for (const [type, data] of Object.entries(e.components)) {
            const keep = KEPT_COMPONENTS[type];
            if (!keep) continue;
            const { type: _type, ...fields } = data;
            components[type] = keep === true ? fields : keep(fields);
        }
        const proto: EntityPrototype = { name: game.displayName(id), components };
        const suffix = game.displaySuffix(id);
        if (suffix) proto.suffix = suffix;
        if (game.hidden(id)) proto.hidden = true;
        else placeable++;
        if (e.placement) proto.placement = e.placement;
        const variants = game.variantCollection(id);
        if (variants) proto.variants = variants;
        const ports = devices.ports(e);
        if (ports.source.length || ports.sink.length) {
            proto.ports = {};
            if (ports.source.length) proto.ports.source = ports.source;
            if (ports.sink.length) proto.ports.sink = ports.sink;
        }
        const body = bodyMass(game, id);
        if (body) {
            proto.mass = round(body.mass);
            const centre = body.centre.map((v) => Math.round(v * 1e6) / 1e6 || 0) as [number, number];
            if (centre[0] || centre[1]) proto.massCentre = centre;
        }
        const fill = containers.fills(id);
        if (fill.fills) {
            proto.fills = true;
            if (fill.plainBase) proto.plainBase = fill.plainBase;
        }
        entities[id] = proto;

        // sprite layers may use plain textures instead of RSI states
        const sprite = components.Sprite as Raw | undefined;
        for (const layer of [sprite, ...(((sprite?.layers as Raw[]) ?? []).filter((l) => l && typeof l === "object"))]) {
            if (layer && typeof layer.texture === "string" && !layer.state) plain.set(game.texturePath(layer.texture), 1);
        }
    }

    const tiles: Record<string, TileDefinition> = {};
    const tileIds = [...game.all("tile").keys()].sort();
    const tilePrototypes = tileIds.map(id => [id, game.tile(id)] as const);
    for (const [id, t] of tilePrototypes) {
        const sprite = typeof t.sprite === "string" ? game.texturePath(t.sprite) : null;
        const variants = tileVariants(t.variants ?? 1);
        if (sprite) plain.set(sprite, Math.max(plain.get(sprite) ?? 1, variants));
        const name = t.name === undefined ? undefined : game.localize(String(t.name));
        tiles[id] = { name: name ?? id, sprite, variants, isSubfloor: truthy(t.isSubfloor ?? false) };
        // ContentTileDefinition.MapAtmosphere: the game treats such tiles (space, lattice) as open space
        if (truthy(t.isSpace)) tiles[id].isSpace = true;
        const mass = t.mass !== undefined ? Number(t.mass) : physics.tileMass;
        if (mass !== null && !Number.isNaN(mass)) tiles[id].mass = mass;
    }

    const decals: Record<string, DecalDefinition> = {};
    for (const [id, d] of [...game.all("decal")].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const s = d.sprite as Raw | string | undefined;
        let sprite: DecalDefinition["sprite"] = null;
        if (s && typeof s === "object" && s.sprite) sprite = { rsi: game.texturePath(String(s.sprite)), state: String(s.state ?? "") };
        else if (typeof s === "string") {
            sprite = { texture: game.texturePath(s) };
            if (!plain.has(sprite.texture)) plain.set(sprite.texture, 1);
        }
        decals[id] = {
            sprite,
            ...(String(d.showMenu ?? true).toLowerCase() === "false" ? { hidden: true as const } : {}),
            ...(String(d.defaultSnap ?? true).toLowerCase() === "false" ? { defaultSnap: false as const } : {}),
            ...(truthy(d.defaultCleanable ?? false) ? { defaultCleanable: true as const } : {}),
            ...(truthy(d.defaultCustomColor ?? false) ? { defaultCustomColor: true as const } : {}),
        };
    }

    const stacks: Record<string, number> = {};
    for (const [id, s] of game.all("stack")) if (s.maxCount !== undefined) stacks[id] = Number(s.maxCount);

    const prototypes: PrototypeIndex = {
        entities,
        tiles,
        decals,
        stacks,
        colors: Object.fromEntries([...game.colors].sort()),
        migrations: game.migrations(),
        tileAliases: Object.fromEntries(
            [...game.all("tileAlias")].filter(([, a]) => a.target !== undefined).map(([id, a]) => [id, String(a.target)]).sort(),
        ),
        ports: { source: devices.portPrototypes("sourcePort"), sink: devices.portPrototypes("sinkPort") },
        devices: devices.storage,
        componentNames: game.componentNames(),
        ...(physics.tileDensity !== null ? { tileDensity: physics.tileDensity } : {}),
    };
    const prototypesName = write("prototypes", prototypes);

    // ---- small index for choosing a build without loading the prototypes
    const sorted = (ids: string[]) => ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const buildIndex: BuildIndex = { entities: sorted(Object.keys(entities)), tiles: sorted(Object.keys(tiles)), migrations: prototypes.migrations };
    const indexName = write("index", buildIndex);

    // ---- full prototype data and component fields, loaded by the editor on demand
    const full: PrototypeData = { entities: {} };
    for (const [id, p] of [...game.all("entity")].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const def: PrototypeDefinition = { components: {} };
        const parents = p.parent === undefined || p.parent === null ? [] : Array.isArray(p.parent) ? p.parent.map(String) : [String(p.parent)];
        if (parents.length) def.parents = parents;
        if (truthy(p.abstract ?? false)) def.abstract = true;
        else {
            const description = game.displayDescription(id);
            if (description) def.description = description;
        }
        for (const c of (p.components as unknown[]) ?? []) {
            if (!c || typeof c !== "object" || !(c as Raw).type) continue;
            const { type, ...fields } = c as Raw;
            def.components[String(type)] = { ...(def.components[String(type)] ?? {}), ...fields };
        }
        full.entities[id] = def;
    }
    const fullName = write("prototype-data", full);

    const paletteLocales: Record<string, string> = {};
    const writePaletteLocale = (code: string, fields: PaletteLocale) => {
        const file = write(`palette-${code}`, fields);
        paletteLocales[code] = file;
    };
    const english: PaletteText = {};
    for (const id of Object.keys(entities)) {
        const description = full.entities[id]?.description;
        if (description) english[id] = { description };
    }
    writePaletteLocale("en", { format: 1, entities: english });
    for (const code of game.translationLocales) {
        const fields: PaletteText = {};
        for (const [id, proto] of Object.entries(entities)) {
            const key = game.entityLocId(id);
            const name = game.localize(key, code);
            const description = game.localize(`${key}.desc`, code);
            const suffix = game.displaySuffix(id, code);
            const text: PaletteText[string] = {};
            if (name && name !== proto.name) text.name = name;
            if (description && description !== english[id]?.description) text.description = description;
            if (suffix && suffix !== proto.suffix) text.suffix = suffix;
            if (Object.keys(text).length) fields[id] = text;
        }
        const tileNames: Record<string, string> = {};
        for (const [id, tile] of tilePrototypes) {
            const name = typeof tile.name === "string" ? game.localize(tile.name, code) : undefined;
            if (name && name !== tiles[id]?.name) tileNames[id] = name;
        }
        if (Object.keys(fields).length || Object.keys(tileNames).length) writePaletteLocale(code, { format: 1, entities: fields, tiles: tileNames });
    }

    const { schemas, stats: schemaStats } = componentSchemas([...game.csharp(), ...game.engineCsharp()], game.colors);
    for (const type of schemaStats.protoTypes) {
        const ids = [...game.all(type).keys()].sort();
        if (ids.length) schemas.prototypeIds[type] = ids;
    }
    const schemasName = write("components", schemas);
    if (!game.engineCsharp().length) game.problems.push("no engine sources: fields of engine components (MetaData, Transform, PointLight...) are unknown");
    const rules: ContainerRules = containers.rules();
    const rulesName = write("container-rules", rules);
    return { plain, entities, tiles, decals, placeable, prototypesName, indexName, schemasName, fullName, rulesName, paletteLocales, rules, schemaStats };
}
