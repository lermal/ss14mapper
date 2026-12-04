import { t } from "../i18n";

export const MAX_MAP_BYTES = 20 * 1024 * 1024;
const tooLarge = () => new Error(t("Maps must be 20 MiB or smaller."));

/** URL delimiters may still be present in names saved by older editor versions. */
export function cleanMapName(name: string): string {
    return name.split(/[?#]/, 1)[0] || "map.yml";
}

export function remoteMapName(url: URL): string {
    if (url.protocol !== "http:" && url.protocol !== "https:") return "map.yml";
    return cleanMapName(url.pathname.split("/").pop() ?? "");
}

export async function readMapFile(file: File): Promise<string> {
    if (file.size > MAX_MAP_BYTES) throw tooLarge();
    return file.text();
}

export async function readMapResponse(response: Response, limit = MAX_MAP_BYTES): Promise<string> {
    const body = response.body;
    if (!body) return "";
    if (Number(response.headers.get("Content-Length")) > limit) {
        await body.cancel();
        throw tooLarge();
    }
    const reader = body.getReader();
    let buffer = new Uint8Array(0);
    let bytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const needed = bytes + value.byteLength;
            if (needed > limit) {
                await reader.cancel();
                throw tooLarge();
            }
            if (needed > buffer.length) {
                const capacity = Math.min(limit, Math.max(needed, 4096, 2 * buffer.length));
                const grown = new Uint8Array(capacity);
                grown.set(buffer);
                buffer = grown;
            }
            buffer.set(value, bytes);
            bytes = needed;
        }
        return new TextDecoder().decode(buffer.subarray(0, bytes));
    } finally {
        reader.releaseLock();
    }
}
