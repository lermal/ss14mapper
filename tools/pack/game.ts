// Reads a checkout of any SS14 fork: prototypes (including the engine's), localisation, engine colours.
// Nothing in the checkout is executed or modified.
import fs from "node:fs";
import path from "node:path";
import { confinedFile, confinedPath } from "../confined-path";
import { GameCheckout, parsePrototypeYaml } from "./checkout";
export * from "./checkout";

export function readYaml(file: string): unknown {
    return parsePrototypeYaml(fs.readFileSync(file, "utf8"));
}

export function walk(dir: string, ext: string, out: string[] = [], root = dir): string[] {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, ext, out, root);
        else if (entry.name.endsWith(ext) &&
            (entry.isFile() || (entry.isSymbolicLink() && confinedFile(root, path.relative(root, full))))) out.push(full);
    }
    return out;
}

export class Checkout extends GameCheckout {
    constructor(root: string, options: { engine?: string } = {}) {
        super(root, {
            join: path.join,
            relative: path.relative,
            directory: confinedPath,
            file: confinedFile,
            read: file => fs.readFileSync(file, "utf8"),
            directories: dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [],
            names: dir => fs.readdirSync(dir),
            walk,
        }, options);
    }
}
