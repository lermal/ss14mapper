import type { ParallaxLayer, ParallaxTexture } from "../../src/pack/format";
import { TYPE_FIELD, truthy, type GameCheckout, type Raw } from "./checkout";

function vec(v: unknown, def: [number, number]): [number, number] {
    if (v === undefined || v === null || v === "") return def;
    if (typeof v === "number") return [v, v];
    const parts = String(v).split(",").map((s) => Number(s.trim()));
    if (parts.length !== 2 || parts.some((n) => Number.isNaN(n))) return def;
    return [parts[0]!, parts[1]!];
}

/** The id of the parallax maps without a `Parallax` component get (`ParallaxSystem.Fallback`). */
export function fallbackId(game: GameCheckout): string {
    for (const { file, text } of game.csharp()) {
        if (!/[\\/]ParallaxSystem\.cs$/.test(file)) continue;
        const m = /ProtoId<ParallaxPrototype>\s+Fallback\s*=\s*"([^"]+)"/.exec(text) ?? /\bFallback\s*=\s*"([^"]+)"/.exec(text);
        if (m) return m[1]!;
    }
    return "Default";
}

export function layerTexture(raw: Raw): ParallaxTexture | null {
    const t = raw.texture as Raw | undefined;
    let texture: ParallaxTexture;
    if (t && t[TYPE_FIELD] === "ImageParallaxTextureSource" && typeof t.path === "string") texture = { kind: "image", path: t.path };
    else if (t && t[TYPE_FIELD] === "GeneratedParallaxTextureSource") {
        texture = { kind: "generated", id: t.id === undefined || t.id === null ? "other" : String(t.id), configPath: String(t.configPath ?? "/parallax_config.toml") };
    } else {
        return null;
    }
    return texture;
}

export function parallaxLayer(raw: Raw, texture: ParallaxTexture, file: string | null, size: [number, number]): ParallaxLayer {
    const shader = raw.shader === undefined ? "unshaded" : raw.shader === null ? null : String(raw.shader);
    return {
        texture,
        file,
        size,
        scale: vec(raw.scale, [1, 1]),
        tiled: raw.tiled === undefined ? true : truthy(raw.tiled),
        slowness: raw.slowness === undefined ? 0.5 : Number(raw.slowness),
        scrolling: vec(raw.scrolling, [0, 0]),
        worldHomePosition: vec(raw.worldHomePosition, [0, 0]),
        worldAdjustPosition: vec(raw.worldAdjustPosition, [0, 0]),
        controlHomePosition: vec(raw.controlHomePosition, [0, 0]),
        shader: shader === "" ? null : shader,
    };
}
