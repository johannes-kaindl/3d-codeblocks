// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/core/shapes/floorplan.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Grundriss aus einem SVG (etwa aus SVG Studio) → shapes-Text. Pure, ohne Kopplung an ein anderes Plugin: gelesen wird das SVG selbst.
// Wände sind Linien und Rechtecke, deren id mit `wand-` beginnt oder die `data-role="wall"` tragen. Aus jeder wird ein Quader (Höhe `data-height`, sonst 250 cm; Dicke mindestens
// 10 cm). Liegt ein Element `tuer…`/`tür…`/`fenster…` auf einer Wand, wird sie dort geteilt. x bleibt x, die y-Achse des Plans wird z. Maße nach `data-unit` (Vorgabe cm).
// Nicht übersetzt: Kurven, Polygone, Türblätter, Stürze und Brüstungen. Wirft nie.
import { scanHtml, type HtmlTag } from "../../../../kit/html-scan";
import { formatShapes, partsFromLlm } from "./format";

const WALL_HEIGHT_CM = 250;
const WALL_MIN_THICKNESS_CM = 10;
/** Kürzere Reststücke neben einer Öffnung entfallen (cm). */
const MIN_PIECE_CM = 1;

type Point = [number, number];
/** SVG-Matrix [a b c d e f]. */
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function transformOf(value: string): Matrix {
  let out = IDENTITY;
  for (const [, name, args] of value.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const n = args!.split(/[\s,]+/).filter((s) => s !== "").map(Number);
    if (n.some((v) => !Number.isFinite(v))) continue;
    let m: Matrix | null = null;
    if (name === "translate" && n.length >= 1) m = [1, 0, 0, 1, n[0]!, n[1] ?? 0];
    else if (name === "scale" && n.length >= 1) m = [n[0]!, 0, 0, n[1] ?? n[0]!, 0, 0];
    else if (name === "matrix" && n.length === 6) m = n as Matrix;
    else if (name === "rotate" && n.length >= 1) {
      const a = (n[0]! * Math.PI) / 180;
      const [cx, cy] = [n[1] ?? 0, n[2] ?? 0];
      m = mul(mul([1, 0, 0, 1, cx, cy], [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
    }
    if (m !== null) out = mul(out, m);
  }
  return out;
}

interface Element {
  tag: string;
  attr(name: string): string | undefined;
  matrix: Matrix;
}

/** Elemente, deren Inhalt nicht gezeichnet wird. */
const HIDDEN = new Set(["defs", "symbol", "clippath", "marker", "mask", "pattern"]);

function elementsOf(tags: readonly HtmlTag[]): Element[] {
  const out: Element[] = [];
  const stack: { name: string; matrix: Matrix; hidden: boolean }[] = [];
  for (const tag of tags) {
    if (tag.closing) {
      const at = stack.map((s) => s.name).lastIndexOf(tag.name);
      if (at >= 0) stack.length = at;
      continue;
    }
    const parent = stack[stack.length - 1] ?? { matrix: IDENTITY, hidden: false };
    const attr = (name: string): string | undefined => tag.attributes.find((a) => a.name === name)?.value.trim();
    const matrix = mul(parent.matrix, transformOf(attr("transform") ?? ""));
    const hidden = parent.hidden || HIDDEN.has(tag.name);
    if (!hidden) out.push({ tag: tag.name, attr, matrix });
    if (!tag.selfClosing) stack.push({ name: tag.name, matrix, hidden });
  }
  return out;
}

const num = (e: Element, name: string): number => {
  const v = Number.parseFloat(e.attr(name) ?? "0");
  return Number.isFinite(v) ? v : 0;
};

/** Die Eckpunkte eines Elements in Planeinheiten; `null`: keine Linie und kein Rechteck. */
function cornersOf(e: Element): Point[] | null {
  if (e.tag === "line") return [apply(e.matrix, [num(e, "x1"), num(e, "y1")]), apply(e.matrix, [num(e, "x2"), num(e, "y2")])];
  if (e.tag !== "rect") return null;
  const [x, y, w, h] = [num(e, "x"), num(e, "y"), num(e, "width"), num(e, "height")];
  if (w <= 0 || h <= 0) return null;
  return ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Point[]).map((p) => apply(e.matrix, p));
}

interface Wall {
  name: string;
  from: Point;
  to: Point;
  thickness: number;
  height: number;
}

const mid = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const distance = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Eine Wand als Mittellinie mit Dicke, alles in cm (`scale`: cm je Planeinheit). */
function wallOf(e: Element, name: string, scale: number): Wall | null {
  const corners = cornersOf(e);
  if (corners === null) return null;
  const p = corners.map(([x, y]): Point => [x * scale, y * scale]);
  let from: Point, to: Point, thickness: number;
  if (p.length === 2) {
    [from, to] = [p[0]!, p[1]!];
    thickness = (Number.parseFloat(e.attr("stroke-width") ?? "0") || 0) * scale;
  } else {
    const [across, along] = [distance(p[0]!, p[1]!), distance(p[1]!, p[2]!)];
    // Die Mittellinie läuft längs der längeren Seite.
    [from, to] = across >= along ? [mid(p[0]!, p[3]!), mid(p[1]!, p[2]!)] : [mid(p[0]!, p[1]!), mid(p[3]!, p[2]!)];
    thickness = Math.min(across, along);
  }
  if (distance(from, to) < MIN_PIECE_CM) return null;
  const height = Number.parseFloat(e.attr("data-height") ?? "") * scale;
  return { name, from, to, thickness: Math.max(WALL_MIN_THICKNESS_CM, thickness), height: height > 0 ? height : WALL_HEIGHT_CM };
}

/** Die Stücke der Wand (Abstände vom Anfang), die nach den Öffnungen stehen bleiben. */
function piecesOf(wall: Wall, openings: readonly Point[][]): [number, number][] {
  const length = distance(wall.from, wall.to);
  const dir: Point = [(wall.to[0] - wall.from[0]) / length, (wall.to[1] - wall.from[1]) / length];
  const cuts: [number, number][] = [];
  for (const corners of openings) {
    const along = corners.map(([x, y]) => (x - wall.from[0]) * dir[0] + (y - wall.from[1]) * dir[1]);
    const across = corners.map(([x, y]) => (y - wall.from[1]) * dir[0] - (x - wall.from[0]) * dir[1]);
    const [lo, hi] = [Math.min(...across), Math.max(...across)];
    // „Liegt auf der Wand“: quer zur Wand überlappt die Öffnung ihren Körper, längs hat sie eine Breite (eine Querwand zählt nicht als Öffnung).
    const width = Math.max(...along) - Math.min(...along);
    if (lo > wall.thickness / 2 || hi < -wall.thickness / 2 || width <= Math.max(MIN_PIECE_CM, hi - lo)) continue;
    cuts.push([Math.min(...along), Math.max(...along)]);
  }
  cuts.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [a, b] of cuts) {
    if (a - at >= MIN_PIECE_CM) out.push([at, Math.min(a, length)]);
    at = Math.max(at, b);
  }
  if (length - at >= MIN_PIECE_CM) out.push([at, length]);
  return out;
}

export type FloorplanResult = { ok: true; text: string; walls: number } | { ok: false; reason: "no-svg" | "no-walls" };

export function floorplanToShapes(svg: string, title?: string): FloorplanResult {
  const elements = elementsOf(scanHtml(svg).tags);
  const root = elements.find((e) => e.tag === "svg");
  if (root === undefined) return { ok: false, reason: "no-svg" };
  const unit = root.attr("data-unit")?.toLowerCase();
  const scale = unit === "m" ? 100 : unit === "mm" ? 0.1 : 1;
  const walls: Wall[] = [];
  const openings: Point[][] = [];
  elements.forEach((e, i) => {
    const id = (e.attr("id") ?? "").normalize("NFC").toLowerCase();
    if (id.startsWith("wand-") || e.attr("data-role") === "wall") {
      const wall = wallOf(e, e.attr("id") || `wand-${i + 1}`, scale);
      if (wall !== null) walls.push(wall);
    } else if (/^(tuer|tür|fenster)/.test(id)) {
      const corners = cornersOf(e);
      if (corners !== null) openings.push(corners.map(([x, y]): Point => [x * scale, y * scale]));
    }
  });

  const raw: unknown[] = [];
  const m = (cm: number): number => cm / 100;
  for (const wall of walls) {
    const length = distance(wall.from, wall.to);
    const dir: Point = [(wall.to[0] - wall.from[0]) / length, (wall.to[1] - wall.from[1]) / length];
    // Um die y-Achse gedreht zeigt +x nach (cos, -sin) in (x, z): darum das Vorzeichen.
    const turn = (-Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
    piecesOf(wall, openings).forEach(([a, b], k) => {
      const centre = (a + b) / 2;
      raw.push({
        shape: "box",
        name: k === 0 ? wall.name : `${wall.name}-${k + 1}`,
        size: [m(b - a), m(wall.height), m(wall.thickness)],
        position: [m(wall.from[0] + dir[0] * centre), m(wall.height / 2), m(wall.from[1] + dir[1] * centre)],
        rotation_deg: [0, turn, 0],
      });
    });
  }
  const { parts } = partsFromLlm(raw);
  if (parts.length === 0) return { ok: false, reason: "no-walls" };
  return { ok: true, text: formatShapes(title === undefined ? {} : { title }, parts), walls: walls.length };
}
