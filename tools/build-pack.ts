// Builds the asset pack of one SS14 fork from a checkout.
//
//   build-pack --checkout <dir> --out <dir> --id <fork id> [--repo <url>] [--branch <name>] [--commit <sha>] [--engine <dir>]
//
// The checkout needs Resources/{Prototypes,Textures,Locale} and, from the RobustToolbox submodule,
// Resources/EnginePrototypes and Robust.Shared.Maths/Color.cs. Engine components' fields come from the submodule's
// `Robust.*` sources, or from another engine checkout given with --engine. Nothing in either is executed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PACK_FORMAT, type PackManifest } from "../src/pack/format";
import { Checkout } from "./pack/game";
import { buildPrototypes } from "./pack/prototypes";
import { ParallaxPacker } from "./pack/parallax";
import { hashName, packTextures } from "./pack/textures";

function args(argv: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
        if (argv[i]!.startsWith("--")) out[argv[i]!.slice(2)] = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
    }
    return out;
}

function git(dir: string, ...a: string[]): string | null {
    try {
        return execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
    } catch {
        return null;
    }
}

async function main(): Promise<void> {
    const opt = args(process.argv.slice(2));
    if (!opt.checkout || !opt.out || !opt.id) {
        throw new Error("usage: build-pack --checkout <dir> --out <dir> --id <fork id> [--repo <url>] [--branch <name>] [--commit <sha>] [--engine <dir>]");
    }
    const t0 = Date.now();
    const game = new Checkout(path.resolve(opt.checkout), opt.engine ? { engine: path.resolve(opt.engine) } : {});
    const outDir = path.resolve(opt.out);
    fs.mkdirSync(outDir, { recursive: true });
    const problems = game.problems;

    const { plain, entities, tiles, decals, placeable, prototypesName, indexName, schemasName, fullName, rulesName, paletteLocales, rules, schemaStats } = buildPrototypes(game, (name, data) => {
        const json = JSON.stringify(data);
        const file = hashName(name, "json", json);
        fs.writeFileSync(path.join(outDir, file), json);
        return file;
    });
    const tProtos = Date.now();

    // ---- textures
    const { index, frames } = await packTextures(game.textures, plain, outDir, problems);
    const texturesJson = JSON.stringify(index);
    const texturesName = hashName("textures", "json", texturesJson);
    fs.writeFileSync(path.join(outDir, texturesName), texturesJson);

    // ---- parallax backgrounds, loaded by the editor when shown
    const tParallax = Date.now();
    const parallax = new ParallaxPacker(game, outDir, problems);
    const parallaxData = await parallax.build();
    const parallaxJson = JSON.stringify(parallaxData);
    const parallaxName = hashName("parallax", "json", parallaxJson);
    fs.writeFileSync(path.join(outDir, parallaxName), parallaxJson);

    const checkoutDir = path.resolve(opt.checkout);
    const manifest: PackManifest = {
        format: PACK_FORMAT,
        fork: {
            id: opt.id,
            repo: opt.repo ?? "",
            branch: String(opt.branch ?? git(checkoutDir, "rev-parse", "--abbrev-ref", "HEAD") ?? ""),
            commit: opt.commit ?? git(checkoutDir, "rev-parse", "HEAD") ?? "",
            engineCommit: git(checkoutDir, "ls-tree", "HEAD", "RobustToolbox")?.split(/\s+/)[2] ?? null,
        },
        builtAt: new Date().toISOString(),
        files: { prototypes: prototypesName, textures: texturesName, componentSchemas: schemasName, prototypeData: fullName, parallax: parallaxName, containerRules: rulesName, index: indexName, paletteLocales },
        stats: {
            entities: Object.keys(entities).length,
            placeable,
            tiles: Object.keys(tiles).length,
            decals: Object.keys(decals).length,
            rsi: Object.keys(index.rsi).length,
            frames,
            pages: index.pages.length,
        },
    };

    // remove files of earlier builds that this pack no longer references
    const keep = new Set(["manifest.json", prototypesName, texturesName, schemasName, fullName, parallaxName, rulesName, indexName, ...index.pages, ...parallax.files]);
    for (const f of fs.readdirSync(outDir)) if (!keep.has(f) && /^(page|prototypes|textures|components|prototype-data|container-rules|index|parallax|parallax-thumb)\.[0-9a-f]{12}\./.test(f)) fs.unlinkSync(path.join(outDir, f));
    const tmp = path.join(outDir, `.manifest.${process.pid}.json`);
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2));
    fs.renameSync(tmp, path.join(outDir, "manifest.json"));

    const size = fs.readdirSync(outDir).reduce((sum, f) => sum + fs.statSync(path.join(outDir, f)).size, 0);
    console.log(
        `${opt.id}: ${manifest.stats.entities} entities (${placeable} placeable), ${manifest.stats.tiles} tiles, ` +
            `${manifest.stats.decals} decals, ${manifest.stats.rsi} RSI, ${frames} frames in ${index.pages.length} pages, ` +
            `${(size / 1048576).toFixed(1)} MB; prototypes ${((tProtos - t0) / 1000).toFixed(1)} s, total ${((Date.now() - t0) / 1000).toFixed(1)} s`,
    );
    const kb = (s: string) => `${(fs.statSync(path.join(outDir, s)).size / 1024).toFixed(0)} KB`;
    console.log(
        `prototypes ${kb(prototypesName)}, full prototype data ${kb(fullName)}, container rules ${kb(rulesName)} (${Object.keys(rules.bounds).length} bounds, ${Object.values(entities).filter((e) => e.fills).length} filling, ${Object.values(entities).filter((e) => e.plainBase).length} with a plain base), component fields ${kb(schemasName)}: ` +
            `${schemaStats.components} components (${schemaStats.withFields} with fields), ${schemaStats.fields} fields, ` +
            `kinds ${JSON.stringify(schemaStats.kinds)}; base classes not found: ${schemaStats.unresolvedBases.length ? schemaStats.unresolvedBases.join(", ") : "none"}`,
    );
    console.log(
        `parallax: ${Object.keys(parallaxData.parallaxes).length} prototypes (default ${parallaxData.default}), ${parallax.files.size} images ` +
            `(${parallax.generated} generated in ${(parallax.generateMs / 1000).toFixed(1)} s), ${(parallax.bytes / 1048576).toFixed(2)} MB; ${((Date.now() - tParallax) / 1000).toFixed(1)} s`,
    );
    if (problems.length) console.log(`${problems.length} problem(s), first: ${problems.slice(0, 5).join("; ")}`);
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
