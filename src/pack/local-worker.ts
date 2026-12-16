import { fallbackId, layerTexture, parallaxLayer } from "../../tools/pack/parallax-layer";
import { GameCheckout, parsePrototypeYaml, truthy, type Raw, type CheckoutFiles } from "../../tools/pack/checkout";
import { buildPrototypes } from "../../tools/pack/prototypes";
import { PACK_FORMAT, type PackManifest, type ParallaxData, type TextureIndex, type RsiEntry, type FrameRef } from "./format";

interface LocalReader {
    readAsText(blob: Blob): string;
    readAsArrayBuffer(blob: Blob): ArrayBuffer;
}

export interface LocalPackData {
    manifest: PackManifest;
    textures: TextureIndex;
    data: Map<string, unknown>;
}

export async function buildLocalPack(files: Map<string, File>, reader: LocalReader): Promise<LocalPackData> {
    const paths = [...files.keys()].sort();
    const dirs = new Map<string, Set<string>>();
    for (const file of paths) {
        const parts = file.split("/");
        let dir = "";
        for (const part of parts) {
            if (!dirs.has(dir)) dirs.set(dir, new Set());
            dirs.get(dir)!.add(part);
            dir += part + "/";
        }
    }
    const join = (dir: string, name: string) => dir ? dir + "/" + name : name;
    const names = (dir: string) => [...(dirs.get(dir ? dir + "/" : "") ?? [])];
    const io: CheckoutFiles = {
        join, names,
        relative: (dir, file) => dir ? file.slice(dir.length + 1) : file,
        directory: (dir, name) => dirs.has(join(dir, name) + "/") ? join(dir, name) : null,
        file: (dir, name) => files.has(join(dir, name)) ? join(dir, name) : null,
        directories: dir => names(dir).filter(name => dirs.has(join(dir, name) + "/")),
        read: path => reader.readAsText(files.get(path)!),
        walk: (dir, suffix) => paths.filter(path => path.startsWith(dir + "/") && path.endsWith(suffix)),
    };
    const game = new GameCheckout("", io);
    const data = new Map<string, unknown>();
    const proto = buildPrototypes(game, (name, value) => { data.set(name, value); return name; });
    if (!Object.keys(proto.entities).length && !Object.keys(proto.tiles).length) throw new Error("empty");
    const textures: TextureIndex = { pages: [], rsi: Object.create(null), textures: Object.create(null) };
    const prefix = "Resources/Textures/";
    function pngSize(path: string) {
        const file = files.get(path);
        if (!file || file.size < 24) return;
        const header = new DataView(reader.readAsArrayBuffer(file.slice(0, 24)));
        if (header.getUint32(0) !== 0x89504e47 || header.getUint32(12) !== 0x49484452) return;
        return { width: header.getUint32(16), height: header.getUint32(20) };
    }
    function png(path: string) {
        const size = pngSize(prefix + path);
        return size && { ...size, page: textures.pages.push(path) - 1 };
    }
    let frames = 0;
    for (const path of paths.filter(p => p.startsWith(prefix) && p.endsWith(".rsi/meta.json"))) {
        const key = path.slice(prefix.length, -"/meta.json".length);
        type Meta = { size: { x: number; y: number }; states: { name: string; directions?: number; delays?: number[][] }[]; license?: string; copyright?: string };
        let meta: Meta;
        try { meta = JSON.parse(io.read(path).replace(/^\uFEFF/, "")); } catch { continue; }
        const { x, y } = meta.size ?? {};
        if (![x, y].every(n => Number.isSafeInteger(n) && n > 0) || !Array.isArray(meta.states)) continue;
        const entry: RsiEntry = { size: [x, y], states: Object.create(null), license: meta.license, copyright: meta.copyright };
        for (const state of meta.states) {
            const img = png(key + "/" + state.name + ".png");
            if (!img) continue;
            const cols = Math.floor(img.width / x);
            const refs: FrameRef[] = [];
            let index = 0;
            for (let d = 0; cols && d < (state.directions ?? 1); d++) {
                const top = Math.floor(index / cols) * y;
                if (top + y > img.height) break;
                refs.push([img.page, (index % cols) * x, top]);
                index += Math.max(1, state.delays?.[d]?.length ?? 1);
            }
            if (refs.length) entry.states[state.name] = refs;
            frames += refs.length;
        }
        textures.rsi[key] = entry;
    }
    for (const [path, variants] of proto.plain) {
        const img = png(path);
        if (!img || img.width < variants) continue;
        const width = Math.floor(img.width / variants);
        textures.textures[path] = Array.from({ length: variants }, (_, v) => [img.page, v * width, 0, width, img.height]);
        frames += variants;
    }
    const backgrounds: ParallaxData = { default: fallbackId(game), parallaxes: Object.create(null) };
    function layers(list: unknown) {
        return (Array.isArray(list) ? list : []).flatMap(raw => {
            if (!raw || typeof raw !== "object") return [];
            const texture = layerTexture(raw);
            if (!texture) return [];
            const file = "Resources/" + (texture.kind === "image" ? texture.path : texture.configPath).replace(/^\/+/, "");
            const size = texture.kind === "image" ? pngSize(file) : { width: 1920, height: 1080 };
            const layer = parallaxLayer(raw, texture, files.has(file) ? file : null, [size?.width ?? 0, size?.height ?? 0]);
            if (texture.kind === "image" && files.has(file + ".yml")) {
                try {
                    const meta = parsePrototypeYaml(io.read(file + ".yml")) as Raw;
                    if (truthy((meta?.sample as Raw)?.filter)) layer.filter = true;
                } catch { /* Optional sampling metadata. */ }
            }
            return [layer];
        });
    }
    for (const [id, raw] of game.all("parallax")) {
        backgrounds.parallaxes[id] = { layers: layers(raw.layers), layersLQ: layers(raw.layersLQ),
            layersLQUseHQ: raw.layersLQUseHQ === undefined || truthy(raw.layersLQUseHQ), thumbnail: null };
    }
    data.set("parallax", backgrounds);
    // Room members can have different folder names and file timestamps. Match actual asset bytes.
    const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
    const hashes: string[][] = [];
    for (const path of paths) {
        const hash = await crypto.subtle.digest("SHA-256", reader.readAsArrayBuffer(files.get(path)!));
        hashes.push([path, hex(hash)]);
    }
    const digest = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(hashes))));
    const manifest: PackManifest = {
        format: PACK_FORMAT, fork: { id: "local-" + digest, repo: "", branch: "", commit: digest, engineCommit: null },
        builtAt: "", files: { prototypes: proto.prototypesName, textures: "textures", parallax: "parallax", prototypeData: proto.fullName,
            paletteLocales: proto.paletteLocales, containerRules: proto.rulesName, componentSchemas: proto.schemasName, index: proto.indexName },
        stats: { entities: Object.keys(proto.entities).length, tiles: Object.keys(proto.tiles).length, decals: Object.keys(proto.decals).length,
            placeable: proto.placeable, rsi: Object.keys(textures.rsi).length, frames, pages: textures.pages.length },
    };
    return { manifest, textures, data };
}

if (typeof document === "undefined" && typeof self !== "undefined") {
    self.onmessage = async (event: MessageEvent<Map<string, File>>) => {
        try {
            const { FileReaderSync } = globalThis as unknown as { FileReaderSync: new () => LocalReader };
            self.postMessage(await buildLocalPack(event.data, new FileReaderSync()));
        } catch (error) { self.postMessage({ error: (error as Error).message }); }
    };
}
