import fs from "node:fs";
import path from "node:path";

/** Resolve an existing checkout or development asset, including its symlink targets. */
export function confinedPath(root: string, relative: string): string | null {
    function check(base: string, target: string): void {
        const part = path.relative(base, target);
        if (part === ".." || part.startsWith(".." + path.sep) || path.isAbsolute(part)) {
            throw new Error("Asset path leaves its root");
        }
    }

    const candidate = path.resolve(root, relative);
    check(root, candidate);
    try {
        const canonical = fs.realpathSync(candidate);
        check(fs.realpathSync(root), canonical);
        return canonical;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") return null;
        throw error;
    }
}

export function confinedFile(root: string, relative: string): string | null {
    const file = confinedPath(root, relative);
    return file && fs.statSync(file).isFile() ? file : null;
}
