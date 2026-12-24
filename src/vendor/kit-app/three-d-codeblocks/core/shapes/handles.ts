// vendored from obsidian-kit@0.167.0, src/apps/three-d-codeblocks/core/shapes/handles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Anfasser für `shapes` (Spec Modell per Prompt § 6.5): Ziehen → `at`, Skalieren → `size`. Pure.
// Knoten `i` des Modells ist Teil `i` (`shapesToGltf` legt die Knoten in Teil-Reihenfolge an). Jedes Loslassen ist ein `change`,
// der durch `applyChanges` läuft; nicht berührte Zeilen bleiben byte-gleich. Geschrieben wird erst beim Speichern.
import type { NodeTrs } from "../gltf-patch";
import { applyChanges } from "./changes";
import { formatNumber } from "./format";
import { isUnknownWordWarning, parseShapes } from "./parse";
import type { RawChange } from "./protocol";
import type { ShapeKind, ShapePart, Vec3 } from "./types";

export type ReleaseResult = { ok: true; trs: NodeTrs } | { ok: false; trs: NodeTrs; problems: string[] };

/** Die Achse, die am weitesten gezogen wurde, gilt für alle gekoppelten Achsen. */
function dominant(...factors: number[]): number {
  return factors.map(Math.abs).reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a));
}

function scaledSize(kind: ShapeKind, size: readonly number[], [x, y, z]: Vec3): number[] {
  if (kind === "box") return [size[0]! * Math.abs(x), size[1]! * Math.abs(y), size[2]! * Math.abs(z)];
  if (kind === "sphere") return [size[0]! * dominant(x, y, z)];
  return [size[0]! * dominant(x, z), size[1]! * Math.abs(y)];
}

const sameNumbers = (a: readonly number[], b: readonly number[]): boolean => a.map(formatNumber).join(" ") === b.map(formatNumber).join(" ");

export class ShapeHandleSession {
  /** Die Teile, wie das Modell sie zeigt: Bezug für die Skalierungsfaktoren. */
  private readonly rendered: ShapePart[];
  private readonly unknownLines: ReadonlySet<number>;
  private work: string;

  constructor(readonly base: string) {
    const parsed = parseShapes(base);
    this.rendered = parsed.parts;
    this.unknownLines = new Set(parsed.warnings.filter(isUnknownWordWarning).map((w) => w.line));
    this.work = base;
  }

  get text(): string {
    return this.work;
  }

  get dirty(): boolean {
    return this.work !== this.base;
  }

  name(index: number): string {
    return this.rendered[index]?.name ?? `#${index}`;
  }

  /** Eine Zeile mit unbekannten Wörtern wird nie umgeschrieben (`changes.ts`), ihr Teil ist deshalb nicht greifbar. */
  locked(index: number): boolean {
    const part = this.rendered[index];
    return !part || this.unknownLines.has(part.line);
  }

  /** Stand eines Teils als Transform des gezeigten Knotens. */
  trs(index: number): NodeTrs {
    const shown = this.rendered[index]!;
    const now = this.current(shown.name);
    // Gerundet: 0.3 / 0.1 wäre sonst 2.9999999999999996 in den Zahlenfeldern der Seitenleiste.
    const f = (i: number): number => Number((now.size[i]! / shown.size[i]!).toFixed(6));
    const scale: Vec3 =
      shown.kind === "box" ? [f(0), f(1), f(2)] : shown.kind === "sphere" ? [f(0), f(0), f(0)] : [f(0), f(1), f(0)];
    return { translation: [...now.at], scale };
  }

  reset(index: number): ReleaseResult {
    return this.release(index, { translation: [...this.rendered[index]!.at], scale: [1, 1, 1] });
  }

  release(index: number, trs: NodeTrs): ReleaseResult {
    const shown = this.rendered[index];
    if (!shown) return { ok: false, trs, problems: [] };
    const now = this.current(shown.name);
    // Unveraenderte Faktoren (etwa beim Verschieben) lassen `size` in Ruhe: der gerundete Faktor mal grosse Zahl ergaebe sonst einen neuen Wert.
    const held = this.trs(index).scale;
    const scaled = trs.scale.some((v, i) => Math.abs(v - held[i]!) > 1e-9);
    const size = scaled ? scaledSize(shown.kind, shown.size, trs.scale) : now.size;
    const change: RawChange = { op: "change", name: shown.name };
    if (!sameNumbers(trs.translation, now.at)) change.at = [...trs.translation];
    if (!sameNumbers(size, now.size)) change.size = size;
    if (change.at || change.size) {
      const result = applyChanges(this.work, [change]);
      if (!result.ok) return { ok: false, trs: this.trs(index), problems: result.problems };
      // Alles wieder wie gezeigt: die Ausgangs-Bytes statt der kanonisch umgeschriebenen Zeile.
      const before = applyChanges(this.base, []);
      this.work = before.ok && JSON.stringify(before.after) === JSON.stringify(result.after) ? this.base : result.text;
    }
    return { ok: true, trs: this.trs(index) };
  }

  private current(name: string): ShapePart {
    return parseShapes(this.work).parts.find((p) => p.name === name)!;
  }
}
