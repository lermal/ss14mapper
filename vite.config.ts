import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { serveDir } from "./tools/dev-assets.ts";
import { configuredSiteOrigin, siteOrigin } from "./tools/site-origin.mjs";
import { defineConfig } from "vitest/config";

const corpus = process.env.SS14MAPPER_CORPUS ?? path.resolve(import.meta.dirname, "../ss14mapper-corpus");
const packs = process.env.SS14MAPPER_PACKS ?? path.join(corpus, "packs");

const contentApi = process.env.SS14MAPPER_DEV_API;

/** Local packs and the map corpus for the development server. */
function localData(): Plugin {
    return {
        name: "ss14mapper-local-data",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url !== "/packs/index.json") return next();
                const forks = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "tools/forks.json"), "utf8")) as Array<{ id: string; name: string; repo?: string }>;
                const available = forks.filter((f) => fs.existsSync(path.join(packs, f.id, "manifest.json"))).map(({ id, name, repo }) => ({ id, name, repo }));
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(available));
            });
            server.middlewares.use(serveDir("/packs/", packs));
            server.middlewares.use(serveDir("/corpus/", corpus));
        },
    };
}

/** Render public metadata using the same origin in HTML, robots.txt and the sitemap. */
function discovery(): Plugin {
    let origin: string;
    const routes = ["/", "/ru/", "/guide/", "/guide/ru/"];
    function files() {
        return {
            "/robots.txt": `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
            "/sitemap.xml": `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
                routes.map(route => `  <url><loc>${origin}${route}</loc></url>`).join("\n") + "\n</urlset>\n",
        };
    }
    return {
        name: "mapper-public-metadata",
        configResolved(config) {
            const configured = configuredSiteOrigin(config.mode, config.envDir);
            origin = siteOrigin(configured || (config.command === "serve" ? "http://127.0.0.1:8767" : undefined));
        },
        transformIndexHtml: {
            order: "pre",
            handler: html => html.replaceAll("__MAPPER_SITE_ORIGIN__", origin),
        },
        generateBundle() {
            for (const [pathname, source] of Object.entries(files())) {
                this.emitFile({ type: "asset", fileName: pathname.slice(1), source });
            }
        },
        configureServer(server) {
            for (const [pathname, body] of Object.entries(files())) {
                if (pathname === "/sitemap.xml" && contentApi) continue;
                server.middlewares.use((req, res, next) => {
                    if (req.url?.split("?")[0] !== pathname) return next();
                    res.setHeader("Content-Type", pathname.endsWith(".xml") ? "application/xml" : "text/plain; charset=utf-8");
                    res.end(body);
                });
            }
        },
    };
}

export default defineConfig({
    appType: "mpa",
    plugins: [localData(), discovery()],
    build: {
        target: "es2022",
        sourcemap: true,
        rolldownOptions: {
            input: [path.resolve(import.meta.dirname, "admin/content/index.html"), path.resolve(import.meta.dirname, "index.html"), path.resolve(import.meta.dirname, "ru/index.html"), path.resolve(import.meta.dirname, "guide/index.html"), path.resolve(import.meta.dirname, "guide/ru/index.html")],
        },
    },
    server: {
        host: "127.0.0.1",
        port: 8767,
        strictPort: true,
        proxy: contentApi ? {
            '/api': { target: contentApi, changeOrigin: true, rewrite: (url) => url.replace(/^\/api/, ''), cookieDomainRewrite: '' },
            '^/(guide|faq)(/|$)': { target: contentApi },
            '/content-media/': { target: contentApi },
            '/sitemap.xml': { target: contentApi },
        } : undefined,
    },
    test: {
        include: ["tests/**/*.test.ts"],
        // tests over the whole map corpus take minutes when they run in parallel
        testTimeout: 600_000,
    },
});
