/** Tile variants are indexed by an unsigned byte in a map. */
export function tileVariants(value: unknown): number {
    const n = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 256) throw new Error("Tile variants must be an integer between 1 and 256");
    return n;
}
