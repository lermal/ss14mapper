import { t } from "../i18n";
import type { Fork } from "../ui/shell";
import type { PackManifest } from "./format";

export interface ShuttleFile {
    /** Relative to Resources/Maps, including any fork-specific directories. */
    path: string;
    url: string;
}

const catalogs = new Map<string, ShuttleFile[]>();
const sha = /^[a-f0-9]{40}$/i;

async function json<T>(url: string, signal: AbortSignal): Promise<T> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
        if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
            throw new Error(t("GitHub’s request limit was reached. Try again later."));
        }
        throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
}

/** Look up only the maps subtree of the exact revision used to build the pack. */
export async function listShuttles(build: Fork, signal: AbortSignal): Promise<ShuttleFile[]> {
    let { repo, commit } = build;
    if (!commit) {
        const manifest = await json<PackManifest>(build.pack.replace(/\/?$/, "/manifest.json"), signal);
        commit = manifest.fork.commit;
        repo = manifest.fork.repo || repo;
    }
    const project = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(repo ?? "")?.[1];
    if (!project || !sha.test(commit)) throw new Error(t("This build has no public GitHub revision."));
    const key = `${project}/${commit}`;
    const cached = catalogs.get(key);
    if (cached) return cached;

    const api = `https://api.github.com/repos/${project}`;
    const resources = await json<Array<{ name: string; type: string; sha: string }>>(`${api}/contents/Resources?ref=${commit}`, signal);
    const maps = resources.find(entry => entry.type === "dir" && entry.name === "Maps");
    const files: ShuttleFile[] = [];
    if (maps) {
        if (!sha.test(maps.sha)) throw new Error(t("Invalid map directory."));
        const tree = await json<{ truncated: boolean; tree: Array<{ mode: string; path: string }> }>(`${api}/git/trees/${maps.sha}?recursive=1`, signal);
        if (tree.truncated) throw new Error(t("GitHub returned an incomplete map list."));
        for (const { mode, path } of tree.tree) {
            if (!/^100(644|755)$/.test(mode) || !/(^|\/)shuttles?\/.*\.ya?ml$/i.test(path)) continue;
            const parts = path.split("/");
            if (parts.some(part => !part || part === "." || part === "..")) continue;
            files.push({ path, url: `https://raw.githubusercontent.com/${key}/Resources/Maps/${parts.map(encodeURIComponent).join("/")}` });
        }
        files.sort((a, b) => a.path.localeCompare(b.path));
    }
    catalogs.set(key, files);
    return files;
}
