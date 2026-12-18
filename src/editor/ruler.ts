import { language, t as translate } from "../i18n";
import type { Point } from "./shapes";
import type { OverlayContext } from "./selection-overlay";
import type { ShapeTiles } from "./tools";
import type { Scene } from "../render/scene";

export type RulerSnap = "centers" | "corners" | "free";
export interface RulerPoint {
    world: Point;
    grid: number | null;
}

type GridCoordinates = Pick<Scene, "gridAt" | "toLocal" | "toWorld">;

export function rulerPoint(scene: GridCoordinates, world: Point, snap: RulerSnap): RulerPoint {
    const grid = scene.gridAt(...world);
    if (snap === "free") return { world, grid };
    const [x, y] = grid === null ? world : scene.toLocal(grid, ...world);
    // Inverting a rotated grid transform can put an integer just below the cell boundary.
    const center = (n: number) => Math.floor(n + 1e-9) + 0.5;
    const at: Point = snap === "centers" ? [center(x), center(y)] : [Math.round(x), Math.round(y)];
    return { world: grid === null ? at : scene.toWorld(grid, ...at), grid };
}

export function rulerMeasurement(scene: Pick<Scene, "toLocal">, from: RulerPoint, to: RulerPoint) {
    const grid = from.grid === to.grid ? from.grid : null;
    const a = grid === null ? from.world : scene.toLocal(grid, ...from.world);
    const b = grid === null ? to.world : scene.toLocal(grid, ...to.world);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    return { grid, dx, dy, distance: Math.hypot(dx, dy) };
}

export function rulerLabel(scene: Pick<Scene, "toLocal">, from: RulerPoint, to: RulerPoint): string {
    const { grid, dx, dy, distance } = rulerMeasurement(scene, from, to);
    const decimal = new Intl.NumberFormat(language(), { maximumFractionDigits: 2, useGrouping: false });
    const number = (n: number) => decimal.format(Number(n.toFixed(2)) || 0);
    const unit = translate("distance.tiles", { count: Number(distance.toFixed(2)), distance: number(distance) });
    const axes = grid === null ? translate("World axes") : translate("Grid #{{1}}", { 1: grid });
    return translate("{{distance}} · ΔX {{dx}} · ΔY {{dy}} · {{axes}}", { distance: unit, dx: number(dx), dy: number(dy), axes });
}

export function drawRuler(c: OverlayContext, from: RulerPoint, to: RulerPoint, fixed: boolean): void {
    const { g, map } = c;
    const a = map.screenAt(...from.world), b = map.screenAt(...to.world);
    g.save();
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(...a);
    g.lineTo(...b);
    g.lineWidth = 5;
    g.strokeStyle = "#142431";
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = "#7ee2ff";
    if (!fixed) g.setLineDash([5, 4]);
    g.stroke();
    g.setLineDash([]);
    for (const point of [a, b]) {
        g.beginPath();
        g.arc(...point, 4, 0, Math.PI * 2);
        g.fillStyle = "#7ee2ff";
        g.fill();
        g.strokeStyle = "#142431";
        g.stroke();
    }
    g.font = "600 12px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const label = rulerLabel(c.scene, from, to);
    const half = Math.min(c.width / 2 - 4, g.measureText(label).width / 2 + 8);
    const x = Math.max(half + 4, Math.min(c.width - half - 4, (a[0] + b[0]) / 2));
    const y = Math.max(15, Math.min(c.height - 15, (a[1] + b[1]) / 2 - 17));
    g.fillStyle = "#142431";
    g.fillRect(x - half, y - 11, half * 2, 22);
    g.fillStyle = "#dcf7ff";
    if (half > 8) g.fillText(label, x, y, half * 2 - 16);
    g.restore();
}

/** Dimension the outer tile edges, including the empty corners of lines and ellipses. */
export function drawShapeRulers(c: OverlayContext, { grid, x, y, width, height }: ShapeTiles, controls: Point): void {
    const { g, map, scene } = c;
    const screen = (u: number, v: number) => map.screenAt(...scene.toWorld(grid, u, v));
    const topLeft = screen(x, y + height), topRight = screen(x + width, y + height);
    const bottomRight = screen(x + width, y);
    g.save();
    g.font = "bold 15px monospace";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    drawDimension(c, topLeft, topRight, width, height, controls);
    drawDimension(c, topRight, bottomRight, height, width, controls);
    g.restore();
}

/** Edges run clockwise on screen. Offset along their outward normal, even on rotated grids. */
function drawDimension(c: OverlayContext, a: Point, b: Point, count: number, depth: number, controls: Point): void {
    const { g } = c;
    const dx = (b[0] - a[0]) / count, dy = (b[1] - a[1]) / count;
    const step = Math.hypot(dx, dy);
    const nx = dy / step, ny = -dx / step;
    const label = String(count), half = g.measureText(label).width / 2;
    const gap = 18, padding = 7 + Math.abs(nx) * half + Math.abs(ny) * 8;
    const at = (i: number, offset: number): Point => [a[0] + i * dx + nx * offset, a[1] + i * dy + ny * offset];
    const bottom = (x: number) => (x + half + 4 >= controls[0] ? controls[1] : c.height) - 12;
    const fits = ([x, y]: Point) => x >= half + 4 && x <= c.width - half - 4 && y >= 12 && y <= bottom(x);

    // Prefer top/right, then the opposite edge. If both are tight, draw just inside.
    let offset = gap, direction = 1;
    if (!fits(at(count / 2, gap + padding))) {
        direction = -1;
        offset = fits(at(count / 2, -depth * step - gap - padding)) ? -depth * step - gap : -gap;
    }

    g.beginPath();
    g.moveTo(...at(0, offset));
    g.lineTo(...at(count, offset));
    for (const i of [0, count]) {
        g.moveTo(...at(i, offset - 6));
        g.lineTo(...at(i, offset + 6));
    }
    g.strokeStyle = "rgba(10, 17, 24, 0.8)";
    g.lineWidth = 3;
    g.stroke();
    g.strokeStyle = "#b9dff5";
    g.lineWidth = 1.5;
    g.stroke();

    const [x, y] = at(count / 2, offset + direction * padding);
    const cx = Math.max(half + 4, Math.min(x, c.width - half - 4));
    const cy = Math.max(12, Math.min(y, bottom(cx)));
    g.strokeStyle = "#101b26";
    g.lineWidth = 4;
    g.strokeText(label, cx, cy);
    g.fillStyle = "#edf5fa";
    g.fillText(label, cx, cy);
}
