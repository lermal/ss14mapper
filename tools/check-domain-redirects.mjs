// Read-only post-deployment check, including published CMS URLs from the new sitemap.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

function origin(value) {
    const url = new URL(value);
    assert.ok(["http:", "https:"].includes(url.protocol), "expected an HTTP(S) origin");
    assert.ok(url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password,
        "pass an origin without a path, query, fragment or credentials");
    return url.origin;
}

async function get(url) {
    return fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
}

export async function checkRedirects(source, target, log = console.log) {
    source = origin(source);
    target = origin(target);
    assert.notEqual(source, target, "source and target must differ");
    const sitemap = await get(`${target}/sitemap.xml`);
    assert.equal(sitemap.status, 200, "new sitemap must return HTTP 200");
    const xml = await sitemap.text();
    assert.match(xml, /<urlset\b/, "expected a URL sitemap, not an index or HTML");
    const pages = new Set(["/", "/ru/", "/guide/", "/guide/ru/"]);
    const locations = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)];
    assert.ok(locations.length, "new sitemap is empty");
    for (const [, value] of locations) {
        const url = new URL(value.replaceAll("&amp;", "&").replaceAll("&quot;", '"')
            .replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">"));
        assert.equal(url.origin, target, `sitemap contains a different origin: ${url.origin}`);
        assert.equal(url.hash, "", "sitemap URL contains a fragment");
        pages.add(url.pathname + url.search);
    }
    // Probes also cover URLs that must preserve editor state or should remain missing.
    const probes = ["/robots.txt", "/sitemap.xml", "/social-card.png",
        "/?fork=upstream&open=https%3A%2F%2Fexample.org%2Fmap.yml%3Fa%3D1%26b%3D2",
        "/ru/?fork=upstream&map=station%20one", "/__migration_missing_page__"];
    const failures = [];
    for (const path of new Set([...pages, ...probes])) {
        try {
            const old = await get(source + path);
            await old.body?.cancel();
            assert.ok([301, 308].includes(old.status), `expected 301/308, received ${old.status}`);
            assert.equal(old.headers.get("location"), target + path, "redirect must preserve path and query in one hop");
            if (pages.has(path)) {
                const destination = await get(target + path);
                await destination.body?.cancel();
                assert.equal(destination.status, 200, "destination must return 200 without another redirect");
                assert.doesNotMatch(destination.headers.get("x-robots-tag") ?? "", /noindex/i,
                    "sitemap page is blocked by X-Robots-Tag");
            }
            log(`OK ${path}`);
        } catch (error) {
            failures.push(`${path}: ${error.message}`);
        }
    }
    assert.equal(failures.length, 0, failures.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [source, target, ...extra] = process.argv.slice(2);
    if (!source || !target || extra.length) {
        console.error("Usage: npm run check-redirects -- <old-origin> <new-origin>");
        process.exitCode = 1;
    } else {
        try {
            await checkRedirects(source, target);
        } catch (error) {
            console.error(error.message);
            process.exitCode = 1;
        }
    }
}
