import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serveDir } from "../tools/dev-assets";
import { Checkout } from "../tools/pack/game";
import { ParallaxPacker } from "../tools/pack/parallax";
import { packTextures, tileVariants } from "../tools/pack/textures";

describe("asset file boundaries", () => {
    let temp: string, root: string, other: string, out: string;
    beforeEach(() => {
        temp = fs.mkdtempSync(path.join(os.tmpdir(), "mapper-assets-"));
        root = path.join(temp, "assets");
        other = path.join(temp, "assets-other");
        out = path.join(temp, "output");
        for (const dir of [root, other, out]) fs.mkdirSync(dir);
        fs.writeFileSync(path.join(other, "sample.yml"), "fixture");
        fs.symlinkSync(other, path.join(root, "linked"), "dir");
    });
    afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

    it("refuses out-of-tree textures, including a symlinked directory", async () => {
        for (const name of ["../assets-other/sample.yml", "linked/sample.yml"]) {
            await expect(packTextures(root, new Map([[name, 1]]), out, [])).rejects.toThrow("leaves its root");
        }
        expect(fs.readdirSync(out)).toEqual([]);
    });

    it.each(["ImageParallaxTextureSource", "GeneratedParallaxTextureSource"])("confines %s references", async type => {
        const resources = path.join(root, "Resources");
        fs.mkdirSync(path.join(resources, "Prototypes"), { recursive: true });
        fs.symlinkSync(path.join(other, "sample.yml"), path.join(resources, "sample"), "file");
        const field = type.startsWith("Image") ? "path" : "configPath";
        const yaml = `- type: parallax\n  id: Default\n  layers:\n  - texture: !type:${type}\n      ${field}: /sample\n`;
        fs.writeFileSync(path.join(resources, "Prototypes", "sky.yml"), yaml);
        await expect(new ParallaxPacker(new Checkout(root), out, []).build()).rejects.toThrow("leaves its root");
    });

    it("checks texture metadata independently of the image and allows ordinary in-tree links", async () => {
        const resources = path.join(root, "Resources");
        fs.mkdirSync(path.join(resources, "Prototypes"), { recursive: true });
        const png = await sharp({ create: { width: 1, height: 1, channels: 4, background: "blue" } }).png().toBuffer();
        fs.writeFileSync(path.join(resources, "sky.png"), png);
        fs.symlinkSync("sky.png", path.join(resources, "alias.png"));
        fs.symlinkSync(path.join(other, "sample.yml"), path.join(resources, "alias.png.yml"));
        fs.writeFileSync(path.join(resources, "Prototypes", "sky.yml"),
            "- type: parallax\n  id: Default\n  layers:\n  - texture: !type:ImageParallaxTextureSource\n      path: /alias.png\n");
        const game = new Checkout(root);
        await expect(new ParallaxPacker(game, out, []).build()).rejects.toThrow("leaves its root");
        fs.unlinkSync(path.join(resources, "alias.png.yml"));
        const result = await new ParallaxPacker(game, out, []).build();
        expect(result.parallaxes.Default!.layers[0]!.file).toMatch(/\.webp$/);
    });

    it("refuses a strip wider in variants than in pixels and enforces a cumulative frame budget", async () => {
        const png = await sharp({ create: { width: 3, height: 1, channels: 4, background: "red" } }).png().toBuffer();
        for (const name of ["a.png", "b.png"]) fs.writeFileSync(path.join(root, name), png);
        await expect(packTextures(root, new Map([["a.png", 4]]), out, [])).rejects.toThrow("image columns");
        const strips = new Map([["a.png", 2], ["b.png", 2]]);
        await expect(packTextures(root, strips, out, [], 3)).rejects.toThrow("frame limit");
        expect((await packTextures(root, strips, out, [], 4)).frames).toBe(4);
    });

    it("only accepts representable tile variant counts", () => {
        for (const count of [0, -1, 1.5, 257, NaN, Infinity, true]) expect(() => tileVariants(count)).toThrow();
        expect(tileVariants("256")).toBe(256);
    });

    it("serves files from the configured dev root and denies sibling and symlink targets", async () => {
        fs.writeFileSync(path.join(root, "map file.yml"), "allowed");
        const serve = serveDir("/corpus/", root);
        for (const [url, expected] of [
            ["/corpus/map%20file.yml?lang=en", "allowed"],
            ["/corpus/../assets-other/sample.yml", ""],
            ["/corpus/linked/sample.yml", ""],
            ["/corpus/%", ""],
        ] as const) {
            const stream = Object.assign(new PassThrough(), { setHeader: vi.fn(), statusCode: 200 });
            let body = "";
            stream.on("data", chunk => { body += chunk.toString(); });
            const next = vi.fn();
            serve({ url } as IncomingMessage, stream as unknown as ServerResponse, next);
            await finished(stream);
            expect(next).not.toHaveBeenCalled();
            expect(stream.statusCode).toBe(expected ? 200 : 404);
            expect(body).toBe(expected);
        }
    });
});
