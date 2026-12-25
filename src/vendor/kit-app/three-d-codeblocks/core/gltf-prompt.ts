// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/core/gltf-prompt.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// glTF/GLB per Prompt ändern (Spec Modell per Prompt § 6.2, § 7.2). Pure. Geändert werden nur `translation`/`scale` nicht gesperrter Top-Level-Knoten.
// Die Runden laufen durch denselben Kit-Kern wie `shapes`: der „Text“ einer Runde ist das glTF-JSON, ein Eintrag je Knoten (`ShapesEntry.trs`).
import { editFormatFor } from "./edit-target";
import { analyzeTopLevelNodes, patchGltfJson, type NodeTrs, type TrsEdit, type Vec3 } from "./gltf-patch";
import { extractJsonCandidates } from "../../../kit/llm-json";
import { isPlainObject as isRecord } from "../../../kit/settings_schema";
import type { PanelTarget, ShapesEntry } from "./shapes/panel-state";
import type { PromptMessage } from "./shapes/protocol";
import { feedbackBlock, type Feedback } from "../../../kit/round-protocol";
import { formatNumber } from "./shapes/format";
import { t } from "../strings";

export interface GltfPart {
  index: number;
  name: string;
  trs: NodeTrs;
}

export interface TrsChange {
  name: string;
  before: NodeTrs;
  after: NodeTrs;
}

export interface PromptEdit {
  name: string;
  translation?: Vec3;
  scale?: Vec3;
}

const same = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const sameTrs = (a: NodeTrs, b: NodeTrs): boolean => same(a.translation, b.translation) && same(a.scale, b.scale);

/** Ein Ziel, das als glTF/GLB geändert wird (alle anderen Ziele sind `shapes`). */
export const isGltfTarget = (target: PanelTarget): boolean => target.kind === "file" && editFormatFor(target.path) !== null;

/** Die Knoten, die das Modell sehen und ändern darf (dieselbe Sperre wie im Bearbeitungsmodus). Wirft bei kaputtem JSON. */
export function gltfInventory(text: string, lockedPrefixes: string[]): GltfPart[] {
  return analyzeTopLevelNodes(JSON.parse(text), lockedPrefixes)
    .filter((n) => n.lock === null)
    .map((n) => ({ index: n.index, name: n.name, trs: n.base }));
}

// System-Prompt wörtlich aus Spike B (2026-10-01). Eine Änderung braucht vor einer Messzeile einen neuen Lauf.
export function buildGltfMessages(parts: readonly GltfPart[], instruction: string, feedback: readonly Feedback[] = []): PromptMessage[] {
  const inventory = parts.map((n) => `- ${n.name}: translation ${JSON.stringify(n.trs.translation)}, scale ${JSON.stringify(n.trs.scale)}`).join("\n");
  return [
    {
      role: "system",
      content: `Du bearbeitest die Anordnung eines 3D-Modells. Achsen: +X = rechts, +Y = oben, +Z = vorne (zum Betrachter), −Z = hinten; Einheit Meter. Das Modell besteht aus diesen Top-Level-Objekten (Name, Position "translation", Größenfaktor "scale"):
${inventory}
Antworte NUR mit JSON: {"edits":[{"name":"<Objektname>","translation":[x,y,z],"scale":[sx,sy,sz]}]} — immer mit den kompletten neuen Werten (alle 6 Zahlen) für jedes geänderte Objekt, unveränderte Objekte weglassen.`,
    },
    { role: "user", content: `${instruction === "" ? "Ordne die Objekte so an, wie das Bild es zeigt." : instruction}${feedbackBlock(feedback)}` },
  ];
}

const vec = (v: unknown): Vec3 | null =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)) ? [v[0] as number, v[1] as number, v[2] as number] : null;

const EDIT_KEYS: ReadonlySet<string> = new Set(["name", "translation", "scale"]);

/** `{edits:[…]}` oder eine nackte Liste. Ein Eintrag mit unbekanntem Schlüssel oder kaputten Zahlen fällt weg, statt halb zu gelten. */
export function readEditsAnswer(answer: string): { ok: true; edits: PromptEdit[] } | { ok: false; reason: string } {
  const found = extractJsonCandidates(answer);
  if (!found.ok) return { ok: false, reason: found.reason === "no-json" ? t("core.proto.noJson") : t("core.proto.broken") };
  let list: unknown[] | null = null;
  for (const v of found.values) {
    if (isRecord(v) && Array.isArray(v.edits)) list = v.edits as unknown[];
    else if (Array.isArray(v) && v.every(isRecord)) list = v;
    if (list !== null) break;
  }
  if (list === null) return { ok: false, reason: found.truncated ? t("core.proto.broken") : t("core.proto.noList", "edits") };
  const edits: PromptEdit[] = [];
  for (const item of list) {
    if (!isRecord(item) || typeof item.name !== "string" || item.name.trim() === "") continue;
    if (Object.keys(item).some((k) => !EDIT_KEYS.has(k))) continue;
    const edit: PromptEdit = { name: item.name };
    const translation = vec(item.translation);
    const scale = vec(item.scale);
    if ((item.translation !== undefined && translation === null) || (item.scale !== undefined && scale === null)) continue;
    if (translation !== null) edit.translation = translation;
    if (scale !== null) edit.scale = scale;
    edits.push(edit);
  }
  return { ok: true, edits };
}

const nums = (v: Vec3): string => v.map(formatNumber).join(" ");

/** Ein Eintrag je Knoten, fehlende Werte aus dem Bestand (Auffüll-Adapter). Ein unbekannter oder gesperrter Name verwirft die ganze Antwort. */
export function gltfEntries(base: string, edits: readonly PromptEdit[], lockedPrefixes: string[]): { ok: true; entries: ShapesEntry[] } | { ok: false; problems: string[] } {
  const parts = new Map(gltfInventory(base, lockedPrefixes).map((p) => [p.name, p]));
  const after = new Map<string, NodeTrs>();
  const problems: string[] = [];
  for (const edit of edits) {
    // Erst der Name, wie er im Modell steht; das Sprachmodell hängt manchmal Leerzeichen an.
    const part = parts.get(edit.name) ?? parts.get(edit.name.trim());
    if (part === undefined) {
      problems.push(t("core.gltf.nodeGone", edit.name));
      continue;
    }
    const was = after.get(part.name) ?? part.trs;
    after.set(part.name, { translation: edit.translation ?? was.translation, scale: edit.scale ?? was.scale });
  }
  if (problems.length > 0) return { ok: false, problems };
  const entries: ShapesEntry[] = [];
  for (const [name, goal] of after) {
    const before = parts.get(name)!.trs;
    const fields = (["translation", "scale"] as const)
      .filter((f) => !same(before[f], goal[f]))
      .map((field) => ({ field, from: nums(before[field]), to: nums(goal[field]) }));
    if (fields.length > 0) entries.push({ diffs: [{ name, change: "changed", fields }], changes: [], before: [], trs: { name, before, after: goal } });
  }
  return { ok: true, entries };
}

/** Änderungen per Name auf den AKTUELLEN Text. Ein Knoten, der seit der Runde von Hand anders gestellt wurde, bricht alles ab (nie still überschreiben).
 *  Sperren aus den Einstellungen sind hier nicht nötig: die Einträge entstanden nur für freie Knoten. */
export function applyTrsChanges(text: string, changes: readonly TrsChange[]): { ok: true; text: string } | { ok: false; problems: string[] } {
  const parts = new Map(gltfInventory(text, []).map((p) => [p.name, p]));
  const problems: string[] = [];
  const edits: TrsEdit[] = [];
  for (const c of changes) {
    const part = parts.get(c.name);
    if (part === undefined) {
      problems.push(t("core.gltf.nodeGone", c.name));
      continue;
    }
    for (const f of ["translation", "scale"] as const) {
      if (!same(part.trs[f], c.before[f]) && !same(part.trs[f], c.after[f])) problems.push(t("core.rounds.handChanged", c.name, f));
    }
    // Zwei Runden am selben Knoten: die spätere gilt, ihr Vorher ist das Ergebnis der früheren.
    edits.push({ index: part.index, translation: c.after.translation, scale: c.after.scale });
    parts.set(c.name, { ...part, trs: c.after });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, text: patchGltfJson(text, edits) };
}

/** Eine Zeile je freiem Knoten für den Prüf-Dialog (das minifizierte glTF-JSON wäre eine einzige unlesbare Zeile). */
export function nodeLines(text: string, lockedPrefixes: string[]): string {
  return gltfInventory(text, lockedPrefixes).map((p) => JSON.stringify({ name: p.name, translation: p.trs.translation, scale: p.trs.scale })).join("\n");
}

/** Rückweg aus dem Dialog; `null` bei jeder Zeile, die nicht mehr lesbar ist (dort lässt sich wortweise annehmen). */
export function trsFromNodeLines(lines: string): Map<string, NodeTrs> | null {
  const out = new Map<string, NodeTrs>();
  for (const line of lines.split("\n").filter((l) => l.trim() !== "")) {
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      return null;
    }
    if (!isRecord(row) || typeof row.name !== "string") return null;
    const translation = vec(row.translation);
    const scale = vec(row.scale);
    if (translation === null || scale === null) return null;
    out.set(row.name, { translation, scale });
  }
  return out;
}

/** Die Knoten, an denen sich `after` von `text` unterscheidet, als Patch-Liste. */
export function editsToward(text: string, after: ReadonlyMap<string, NodeTrs>, lockedPrefixes: string[]): TrsEdit[] {
  return gltfInventory(text, lockedPrefixes).flatMap((p) => {
    const goal = after.get(p.name);
    return goal === undefined || sameTrs(goal, p.trs) ? [] : [{ index: p.index, translation: goal.translation, scale: goal.scale }];
  });
}
