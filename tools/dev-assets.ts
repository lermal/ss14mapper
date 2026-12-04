import fs from "node:fs";
import path from "node:path";
import type { Connect } from "vite";
import { confinedFile } from "./confined-path.ts";

const TYPES: Record<string, string> = { ".json": "application/json", ".webp": "image/webp", ".yml": "text/yaml; charset=utf-8" };

export function serveDir(prefix: string, root: string): Connect.NextHandleFunction {
    return (req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0]!;
        if (!pathname.startsWith(prefix)) return next();
        let file: string | null;
        try {
            file = confinedFile(root, decodeURIComponent(pathname.slice(prefix.length)));
        } catch {
            res.statusCode = 404;
            res.end();
            return;
        }
        if (!file) return next();
        res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
        fs.createReadStream(file).on("error", next).pipe(res);
    };
}
