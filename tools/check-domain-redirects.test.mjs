import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { checkRedirects } from "./check-domain-redirects.mjs";

async function serve(t, handler) {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    return `http://127.0.0.1:${server.address().port}`;
}

async function destination(t) {
    const target = await serve(t, (req, res) => {
        res.end(req.url === "/sitemap.xml"
            ? `<urlset><url><loc>${target}/guide/ru/published-article/</loc></url></urlset>`
            : "page");
    });
    return target;
}

test("checks CMS article URLs and preserves encoded editor query parameters", async (t) => {
    const target = await destination(t);
    const requested = [];
    const source = await serve(t, (req, res) => {
        requested.push(req.url);
        res.writeHead(301, { Location: target + req.url }).end();
    });
    await checkRedirects(source, target, () => {});
    assert.ok(requested.includes("/guide/ru/published-article/"));
    assert.ok(requested.includes("/ru/?fork=upstream&map=station%20one"));
});

test("rejects a redirect that sends every page to the homepage", async (t) => {
    const target = await destination(t);
    const source = await serve(t, (_req, res) => res.writeHead(301, { Location: target + "/" }).end());
    await assert.rejects(checkRedirects(source, target, () => {}), /redirect must preserve path/);
});

test("rejects redirects that drop editor query parameters", async (t) => {
    const target = await destination(t);
    const source = await serve(t, (req, res) => res.writeHead(301, { Location: target + req.url.split("?")[0] }).end());
    await assert.rejects(checkRedirects(source, target, () => {}), /redirect must preserve path/);
});

test("rejects a sitemap still pointing at the previous domain", async (t) => {
    const target = await serve(t, (_req, res) => res.end('<urlset><url><loc>https://old.example/</loc></url></urlset>'));
    await assert.rejects(checkRedirects("https://old.example", target, () => {}), /different origin/);
});

test("rejects a destination that adds another redirect", async (t) => {
    const target = await serve(t, (req, res) => {
        if (req.url === "/sitemap.xml") {
            res.end(`<urlset><url><loc>${target}/</loc></url></urlset>`);
        } else {
            res.writeHead(301, { Location: target + "/" }).end();
        }
    });
    const source = await serve(t, (req, res) => res.writeHead(301, { Location: target + req.url }).end());
    await assert.rejects(checkRedirects(source, target, () => {}), /without another redirect/);
});
