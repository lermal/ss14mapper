import { Pack } from "./loader";
import type { PrototypeIndex } from "./format";
import type { LocalPackData } from "./local-worker";
import { t } from "../i18n";
import type { Fork } from "../ui/shell";

export const isLocalBuild = (id: string) => /^local-[a-f0-9]{64}$/.test(id);

export function pickFolder(): Promise<File[]> {
    const input = document.createElement("input");
    input.type = "file";
    input.webkitdirectory = true;
    return new Promise(resolve => {
        input.oncancel = () => resolve([]);
        input.onchange = () => resolve(Array.from(input.files ?? []));
        input.click();
    });
}

const resourcePatterns = [
    /^Resources\/Prototypes\/.*\.yml$/,
    /^Resources\/Locale\/.*\.ftl$/,
    /^Resources\/.*(?:\.png(?:\.yml)?|\.toml)$/,
    /^Resources\/Textures\/.*\.rsi\/meta\.json$/,
    /^Resources\/[^/]*migration[^/]*\.ya?ml$/,
    /^RobustToolbox\/Resources\/EnginePrototypes\/.*\.yml$/,
    /^(?:Content\.[^/]+|RobustToolbox\/Robust\.[^/]+)\/.*\.cs$/,
];

function isBuildResource(path: string): boolean {
    if (/(?:^|\/)(?:obj|bin)\//.test(path) && path.endsWith(".cs")) return false;
    return resourcePatterns.some(pattern => pattern.test(path));
}

export async function readLocalFolder(selected: File[]): Promise<{ fork: Fork; pack: Pack }> {
    const files = new Map<string, File>();
    const maps = new Map<string, File>();
    const name = selected[0]?.webkitRelativePath.split("/")[0] ?? "";
    for (const file of selected) {
        const path = file.webkitRelativePath.slice(name.length + 1);
        if (path.startsWith("Resources/Maps/") && /\.ya?ml$/i.test(path)) maps.set(path.slice("Resources/Maps/".length), file);
        if (isBuildResource(path)) files.set(path, file);
    }
    if (![...files.keys()].some(path => path.startsWith("Resources/Prototypes/"))) throw new Error(t("Choose the build folder containing Resources/Prototypes."));
    const worker = new Worker(new URL("./local-worker.ts", import.meta.url), { type: "module" });
    try {
        const result = await new Promise<LocalPackData>((resolve, reject) => {
            worker.onerror = event => reject(new Error(event.message));
            worker.onmessage = ({ data }) => {
                if ("error" in data) reject(new Error(data.error === "empty" ? t("No entities or tiles found in this build.") : data.error));
                else resolve(data);
            };
            worker.postMessage(files);
        });
        const { manifest, textures, data } = result;
        async function readImage(key: string) {
            const file = files.get(key);
            if (!file) throw new Error(key);
            if (key.endsWith(".png")) return createImageBitmap(file);
            const generator = new Worker(new URL("./local-background.ts", import.meta.url), { type: "module" });
            try {
                return await new Promise<ImageBitmap>((resolve, reject) => {
                    generator.onerror = event => reject(new Error(event.message));
                    generator.onmessage = event => event.data instanceof ImageBitmap ? resolve(event.data) : reject(new Error(event.data));
                    generator.postMessage(file);
                });
            } finally { generator.terminate(); }
        }
        const pack = Pack.fromData(manifest, data.get(manifest.files.prototypes) as PrototypeIndex, textures,
            async key => data.get(key), key => readImage("Resources/Textures/" + key), readImage);
        return { pack, fork: { id: manifest.fork.id, name, pack: "", localMaps: maps } };
    } finally { worker.terminate(); }
}
