import { describe, expect, it } from "vitest";
import { buildLocalPack } from "../src/pack/local-worker";
import type { PrototypeIndex } from "../src/pack/format";

// The browser worker uses FileReaderSync. Supply the same bytes from memory in Node.
function localFixture(name: string, reverse = false) {
    const bytes = new Map<Blob, ArrayBuffer>();
    function file(text: string | Uint8Array): File {
        const data = typeof text === "string" ? new TextEncoder().encode(text) : text;
        const buffer = new Uint8Array(data).buffer;
        const value = new File([buffer], "fixture");
        bytes.set(value, buffer);
        value.slice = (from, to) => {
            const slice = buffer.slice(from, to);
            const blob = new Blob([slice]);
            bytes.set(blob, slice);
            return blob;
        };
        return value;
    }
    const header = new Uint8Array(24);
    const view = new DataView(header.buffer);
    for (const [offset, value] of [[0, 0x89504e47], [12, 0x49484452], [16, 64], [20, 32]] as const) view.setUint32(offset, value);
    const entries: [string, File][] = [
        ["Resources/Prototypes/item.yml", file("- type: entity\n  id: Item\n  name: " + name)],
        ["Resources/Textures/item.rsi/meta.json", file('{"size":{"x":32,"y":32},"states":[{"name":"idle","directions":2}]}')],
        ["Resources/Textures/item.rsi/idle.png", file(header)],
    ];
    return buildLocalPack(new Map(reverse ? entries.reverse() : entries), {
        readAsText: f => new TextDecoder().decode(bytes.get(f)),
        readAsArrayBuffer: f => bytes.get(f)!,
    });
}

describe("local build", () => {
    it("resolves checkout prototypes and points RSI directions into the original PNG", async () => {
        const { manifest, textures, data } = await localFixture("Wrench");
        const index = data.get(manifest.files.prototypes) as PrototypeIndex;
        expect(index.entities.Item?.name).toBe("Wrench");
        expect(textures.pages).toEqual(["item.rsi/idle.png"]);
        expect(textures.rsi["item.rsi"]?.states.idle).toEqual([[0, 0, 0], [0, 32, 0]]);
    });

    it("matches independent folder selections and detects a changed resource", async () => {
        const id = (await localFixture("First")).manifest.fork.id;
        expect((await localFixture("First", true)).manifest.fork.id).toBe(id);
        expect((await localFixture("Other")).manifest.fork.id).not.toBe(id);
    });
});
