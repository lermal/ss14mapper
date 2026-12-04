import { t } from "../i18n";
import { readMapResponse } from "../map/import";
import { listShuttles, type ShuttleFile } from "../pack/shuttles";
import { dialog } from "./dialog";
import { button, h } from "./icons";
import type { Fork } from "./shell";

/** Downloads a working copy while the picker is open. Closing it cancels pending requests. */
export async function chooseShuttle(build: Fork): Promise<{ name: string; text: string } | null> {
    const request = new AbortController();
    const search = h("input");
    search.type = "text";
    search.dataset.autofocus = "";
    const label = h("label", "dlg-field", t("Search by filename or folder"));
    label.append(search);
    const status = h("p", "shuttle-status", t("Loading shuttles…"));
    status.setAttribute("role", "status");
    const list = h("div", "shuttle-list");
    let files: ShuttleFile[] = [];
    let loaded = false;
    let downloading = false;

    type Choice = { name: string; text: string } | null;
    let close: (choice: Choice) => void;
    const download = async (file: ShuttleFile) => {
        if (downloading) return;
        downloading = true;
        const name = file.path.split("/").at(-1)!;
        status.textContent = t("Downloading {{1}}…", { 1: name });
        list.inert = true;
        search.disabled = true;
        try {
            const response = await fetch(file.url, { signal: request.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            close({ name, text: await readMapResponse(response) });
        } catch (error) {
            if (!request.signal.aborted) status.textContent = t("Could not load {{1}}: {{2}}", { 1: name, 2: (error as Error).message });
        } finally {
            downloading = false;
            list.inert = false;
            search.disabled = false;
        }
    };

    const render = () => {
        if (!loaded) return;
        const query = search.value.trim().toLowerCase();
        const matches = files.filter(file => file.path.toLowerCase().includes(query));
        status.textContent = matches.length ? "" : files.length ? t("No matching shuttles.") : t("This build has no shuttle files.");
        list.replaceChildren(...matches.map(file => {
            const split = file.path.lastIndexOf("/");
            const row = button("shuttle-row", h("span", "", file.path.slice(split + 1)), file.path, () => void download(file));
            row.append(h("small", "", file.path.slice(0, split)));
            return row;
        }));
    };
    const load = async () => {
        list.replaceChildren();
        status.textContent = t("Loading shuttles…");
        try {
            files = await listShuttles(build, request.signal);
            loaded = true;
            render();
        } catch (error) {
            if (request.signal.aborted) return;
            status.textContent = t("Could not load {{1}}: {{2}}", { 1: build.name, 2: (error as Error).message });
            list.append(button("btn", t("Try again"), "", () => void load()));
        }
    };
    search.addEventListener("input", render);
    const choice = dialog<Choice>(t("Shuttles in {{1}}", { 1: build.name }), [
        t("Choose a shuttle to edit a copy in this browser."), label, status, list,
    ], [{ label: t("Cancel"), value: null }], null, { width: 540, bind: done => { close = done; } });
    void load();
    try {
        return await choice;
    } finally {
        request.abort();
    }
}
