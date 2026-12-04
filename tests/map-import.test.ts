import { describe, expect, it, vi } from "vitest";
import { MAX_MAP_BYTES, readMapFile, readMapResponse, remoteMapName } from "../src/map/import";
import { reportContext, reportForm } from "../src/api/feedback-images";

describe("map import and feedback", () => {
    const source = new URL("https://maps.example/station.yml?signature=private#section");
    const page = new URL("https://editor.example/ru/?open=local#feedback");

    it("keeps a filename without the source query or fragment", () => {
        expect(remoteMapName(source)).toBe("station.yml");
        expect(remoteMapName(new URL("https://maps.example/?version=1"))).toBe("map.yml");
    });

    it("omits map metadata without an attachment and cleans names from older libraries", () => {
        const context = reportContext(page);
        expect(context).toEqual({ page_url: "https://editor.example/ru/" });
        const fields = { kind: "bug" as const, title: "title", description: "detail", build: "fork", user_agent: "test" };
        expect(Object.fromEntries(reportForm({ ...fields, ...context }))).toEqual({ ...fields, ...context });
        expect(reportContext(page, { name: "station.yml?signature=private", text: "map" }))
            .toEqual({ ...context, map_name: "station.yml", map: "map" });
    });

    it("checks a local file's size before invoking its reader", async () => {
        const file = new File(["map"], "map.yml");
        expect(await readMapFile(file)).toBe("map");
        Object.defineProperty(file, "size", { value: MAX_MAP_BYTES + 1 });
        const read = vi.spyOn(file, "text");
        await expect(readMapFile(file)).rejects.toThrow("20 MiB");
        expect(read).not.toHaveBeenCalled();
    });

    it("decodes a UTF-8 character split across chunks exactly at the byte limit", async () => {
        const bytes = new TextEncoder().encode("aЯ");
        const body = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 2)); c.enqueue(new Uint8Array()); c.enqueue(bytes.slice(2)); c.close(); } });
        expect(await readMapResponse(new Response(body), bytes.length)).toBe("aЯ");
    });

    it.each([undefined, "1", "9"])("cancels oversized responses with declared length %s", async length => {
        const cancel = vi.fn();
        const body = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(2)); }, cancel });
        const headers = length ? { "Content-Length": length } : undefined;
        await expect(readMapResponse(new Response(body, { headers }), 3)).rejects.toThrow("20 MiB");
        expect(cancel).toHaveBeenCalledOnce();
    });
});
