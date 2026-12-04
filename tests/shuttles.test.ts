import { afterEach, expect, it, vi } from "vitest";
import { listShuttles } from "../src/pack/shuttles";

const fork = { id: "sample", name: "Sample", repo: "https://github.com/example/sample", pack: "/packs/sample/" };
const maps = [{ name: "Maps", type: "dir", sha: "a".repeat(40) }];
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

it("lists root and nested map YAMLs from the pack revision and preserves distinct paths", async () => {
    const commit = "b".repeat(40);
    const tree = [
        { mode: "100644", path: "Shuttles/pod.yml" },
        { mode: "100644", path: "_NF/Shuttles/Test #1/pod.yml" },
        { mode: "100755", path: "_Goob/Shuttle/Pod.YAML" },
        { mode: "100644", path: "Stations/pod.yml" },
        { mode: "100644", path: "_Reserve/atlas.yml" },
        { mode: "100644", path: "root.yaml" },
        { mode: "100644", path: "Shuttles/pod.png" },
        { mode: "120000", path: "Shuttles/link.yml" },
    ];
    const fetch = vi.fn()
        .mockResolvedValueOnce(Response.json({ fork: { repo: "", commit } }))
        .mockResolvedValueOnce(Response.json(maps))
        .mockResolvedValueOnce(Response.json({ tree, truncated: false }));
    vi.stubGlobal("fetch", fetch);
    const files = await listShuttles(fork, signal);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        "/packs/sample/manifest.json",
        `https://api.github.com/repos/example/sample/contents/Resources?ref=${commit}`,
        `https://api.github.com/repos/example/sample/git/trees/${maps[0]!.sha}?recursive=1`,
    ]);
    expect(files.map(f => f.path).sort()).toEqual(["Shuttles/pod.yml", "_NF/Shuttles/Test #1/pod.yml", "_Goob/Shuttle/Pod.YAML",
        "Stations/pod.yml", "_Reserve/atlas.yml", "root.yaml"].sort());
    expect(files.find(f => f.path.startsWith("_NF"))?.url).toBe(
        `https://raw.githubusercontent.com/example/sample/${commit}/Resources/Maps/_NF/Shuttles/Test%20%231/pod.yml`);
    expect(await listShuttles({ ...fork, commit }, signal)).toEqual(files);
    expect(fetch).toHaveBeenCalledTimes(3);
});

it("retries a failed catalog request and accepts builds without maps", async () => {
    const build = { ...fork, commit: "c".repeat(40) };
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", fetch);
    await expect(listShuttles(build, signal)).rejects.toThrow("HTTP 503");
    await expect(listShuttles(build, signal)).resolves.toEqual([]);
});
