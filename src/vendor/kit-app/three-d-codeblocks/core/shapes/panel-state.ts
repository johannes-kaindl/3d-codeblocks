// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/core/shapes/panel-state.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Zustand des Prompt-Panels, pure (Spec § 6.3, § 4.1). Runden über den Runden-Kern des Kits (code-kit `review-rounds`, wie SVG Studio):
// jede Verfeinerung ist eine Liste von Einträgen (ein Eintrag je betroffenem Teil), die einzeln angenommen oder abgelehnt werden; ein neues Modell ist eine Runde „ganz“.
// Verfeinern baut auf der AKTIVEN Runde auf, Rückwahl verwirft nichts. Übernehmen wendet die angenommenen Einträge aller Runden bis zur aktiven auf den AKTUELLEN Text an:
// Handänderungen dazwischen bleiben erhalten, ein Teil, den die Liste anfasst und der sich seither geändert hat, bricht ab (alles oder nichts). Keine Uhr, keine Mutation, wirft nie.
import { applyTrsChanges, type TrsChange } from "../gltf-prompt";
import { applyChanges } from "./changes";
import { diffParts, formatDiff, type Field, type PartDiff } from "./diff";
import { parseShapes } from "./parse";
import type { RawChange } from "./protocol";
import type { ShapeDraft } from "./types";
import { chainOf as kitChainOf, followTarget as kitFollowTarget, sameTarget, type ChainIssue, type Target } from "../../../../kit/panel-session";
import {
  acceptText as acceptRounds, refineBaseText, type ReviewRound, type ReviewSession, type RoundEngine, type RoundProblem,
} from "../../../../kit/review-rounds";
import { EMPTY_ROUNDS, type Rounds } from "../../../../kit/rounds";
import { t } from "../../strings";

/** Das Ziel des Panels ist der Kit-Typ (code-kit `panel-session`): `block` = ein ```shapes-Block einer Notiz, `file` = eine .shapes-Datei. */
export type PanelTarget = Target;

export type ShapesArt = "create" | "prompt";

/** Ein Eintrag der Prüfliste: alles, was die Antwort an EINEM Teil ändert. `changes` trägt die Position in der Antwort, damit eine Auswahl in der Reihenfolge des Modells läuft;
 *  `before` ist der Stand der angefassten Teile, den die Runde sah (Schutz vor Handänderungen). */
export interface ShapesEntry {
  diffs: PartDiff[];
  changes: { index: number; change: RawChange }[];
  before: ShapeDraft[];
  /** Nur bei glTF/GLB: die Änderung an EINEM Knoten; dann ist der Text der Runde das glTF-JSON. */
  trs?: TrsChange;
}

export type ShapesRound = ReviewRound<ShapesEntry, ShapesArt>;
export type PanelState = ReviewSession<ShapesEntry, ShapesArt>;

export const INITIAL_PANEL: PanelState = { target: { kind: "new" }, rounds: EMPTY_ROUNDS, startText: null };

/** Strukturell gleich? Das Kit (`panel-session`) entscheidet: Block = Pfad + Zeilen + Blocktext (die Beschriftung zählt nicht; ein anderer Text ist ein
 *  frischer Fingerabdruck, also ein ANDERES Ziel). */
export { sameTarget };

/** Solange Runden offen sind, bleibt das Ziel; `kept` meldet, dass ein ANDERES Ziel angeboten wurde. */
export function followTarget(s: PanelState, t: PanelTarget): { state: PanelState; kept: boolean } {
  // Das Kit kopiert oder gibt `s` zurück: die übrigen Felder (`startText`) bleiben.
  const state = kitFollowTarget(s, t) as PanelState;
  // Das Kit gibt dasselbe Objekt zurück, wenn das Ziel bleibt (Runden offen); nur dann zählt ein ANDERES Angebot als zurückgehalten.
  return { state, kept: state === s && !sameTarget(s.target, t) };
}

// ---- Einträge ----------------------------------------------------------------------------------

const fold = (name: string): string => name.normalize("NFC").toLowerCase().replace(/[\s_-]+/g, "");

export function entryLabel(e: ShapesEntry): string {
  return e.diffs.map(formatDiff).join("; ");
}

/** Die Änderungsliste einer Antwort als Einträge je Teil. `before`/`after` sind die Stände aus `applyChanges`; ein Teil, an dem sich nichts ändert, wird kein Eintrag. */
export function entriesOf(changes: readonly RawChange[], before: readonly ShapeDraft[], after: readonly ShapeDraft[]): ShapesEntry[] {
  const groups = new Map<string, ShapesEntry>();
  const group = (key: string): ShapesEntry => {
    let e = groups.get(key);
    if (e === undefined) {
      e = { diffs: [], changes: [], before: before.filter((p) => fold(p.name) === key) };
      groups.set(key, e);
    }
    return e;
  };
  const added = after.filter((p) => !before.some((b) => b.name === p.name));
  let next = 0;
  changes.forEach((change, index) => {
    // Ein `add` ohne Namen bekommt ihn erst beim Anwenden: die neuen Teile stehen in der Reihenfolge der Antwort.
    const given = change.op === "add" ? (change.part as { name?: unknown }).name : change.name;
    const own = typeof given === "string" && given.trim() !== "" ? given.trim() : null;
    const name = own ?? (change.op === "add" ? added[next]?.name ?? "" : "");
    if (change.op === "add") next++;
    group(fold(name)).changes.push({ index, change });
  });
  for (const d of diffParts(before, after)) groups.get(fold(d.name))?.diffs.push(d);
  return [...groups.values()].filter((e) => e.diffs.length > 0);
}

// ---- Die shapes-Seite des Runden-Kerns ---------------------------------------------------------

/** Was beim Anwenden schiefging: `apply-failed` trägt die fertigen Sätze (die Liste der Änderungen kann mehrfach scheitern). */
type ShapesProblem = RoundProblem;
const failed = (lines: readonly string[]): { ok: false; problem: ShapesProblem } => ({ ok: false, problem: { code: "apply-failed", params: lines } });

const fieldOf = (p: ShapeDraft, field: Exclude<Field, "translation" | "scale">): unknown => (field === "shape" ? p.kind : p[field]);

const FIELDS = ["shape", "size", "at", "rot", "color"] as const;

/** Ein Teil, das die Liste ändert oder entfernt, darf seit der Runde nicht von Hand so geändert worden sein, dass das Übernehmen es zurücksetzte (eine Handänderung geht nie verloren). Gemessen am Ergebnis
 *  `after` des Anwendens, über alle Felder (auch eines, das das Modell unverändert mitschickt), das Teil gefaltet gesucht wie in `applyChanges`. Fehlt das Teil, meldet das `applyChanges`. */
function handEdits(text: string, entries: readonly ShapesEntry[], after: readonly ShapeDraft[]): string[] {
  const now = parseShapes(text).parts;
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const out: string[] = [];
  for (const e of entries) {
    for (const d of e.diffs) {
      const key = fold(d.name);
      const was = e.before.find((p) => fold(p.name) === key);
      const is = now.find((p) => fold(p.name) === key);
      if (was === undefined || is === undefined) continue;
      if (d.change === "removed") {
        if (FIELDS.some((f) => !same(fieldOf(is, f), fieldOf(was, f)))) out.push(t("core.rounds.handRemoved", d.name));
        continue;
      }
      const goal = after.find((p) => fold(p.name) === key);
      for (const field of FIELDS) {
        if (same(fieldOf(is, field), fieldOf(was, field)) || (goal !== undefined && same(fieldOf(is, field), fieldOf(goal, field)))) continue;
        out.push(t("core.rounds.handChanged", d.name, field));
      }
    }
  }
  return out;
}

function applyEntries(text: string, entries: readonly ShapesEntry[], accepted: ReadonlySet<number>): { ok: true; text: string } | { ok: false; problem: ShapesProblem } {
  const chosen = entries.filter((_, i) => accepted.has(i));
  if (chosen.length === 0) return { ok: true, text };
  try {
    const trs = chosen.flatMap((e) => (e.trs === undefined ? [] : [e.trs]));
    if (trs.length > 0) {
      const g = applyTrsChanges(text, trs);
      return g.ok ? g : failed(g.problems);
    }
    const changes = chosen.flatMap((e) => e.changes).sort((a, b) => a.index - b.index).map((c) => c.change);
    const r = applyChanges(text, changes);
    // Erst die Sätze der Änderungsliste (Teil weg, mehrdeutig), dann die Handänderungen: sie greifen nur, wo sonst still überschrieben würde.
    if (!r.ok) return failed(r.problems);
    const hand = handEdits(text, chosen, r.after);
    return hand.length > 0 ? failed(hand) : { ok: true, text: r.text };
  } catch {
    return { ok: false, problem: { code: "unreadable", params: [] } };
  }
}

export const shapesEngine: RoundEngine<ShapesEntry> = {
  // Die Einträge entstehen aus der Änderungsliste des Modells (`entriesOf`), nie aus zwei Texten; den Diff braucht der Kern nur für Regelrunden, die es hier nicht gibt.
  diff: () => ({ decomposable: false, why: "shapes rounds are built from the change list" }),
  apply: applyEntries,
  sameStand: (a, b) => a === b,
};

// ---- Kette und Übernehmen ----------------------------------------------------------------------

/** Die Meldung zu einem Fehler der Kette, in der Sprache des Plugins (das Kit liefert den Code mit den Listennummern, `issue.code`). */
function chainMessage(issue: ChainIssue): string {
  switch (issue.code) {
    case "missing-round": return t("core.rounds.missing", issue.round);
    case "missing-ref": return t("core.rounds.refers", issue.round, issue.ref);
    case "self-ref": return t("core.rounds.self", issue.round);
    case "forward-ref": return t("core.rounds.forward", issue.round, issue.ref);
    case "nothing-to-apply": return t("core.rounds.nothing");
    case "round-failed": return issue.problem;
  }
}

const basedOnOf = (r: ShapesRound): number | null => r.basedOn;

/** Runden von der Wurzel bis zur aktiven, entlang `basedOn` (Kit `chainOf`). Eine Runde mit `basedOn === null` verfeinert
 *  den Ziel-Text und beendet die Kette; bei einer kaputten Kette kommt eine leere Liste (`acceptText` nennt den Grund). */
export function chainOf(rounds: Rounds<ShapesRound>): ShapesRound[] {
  const r = kitChainOf(rounds, basedOnOf);
  return r.ok ? r.chain.map((i) => rounds.rounds[i]!) : [];
}

/** Ein Problem des Runden-Kerns als Sätze, je Fehler eine Zeile; `round` (Listennummer) steht davor. */
export function problemLines(p: RoundProblem): string[] {
  const label = p.round === undefined ? "" : t("core.rounds.label", p.round);
  const prefix = (line: string): string => (label === "" ? line : `${label}: ${line}`);
  switch (p.code) {
    case "apply-failed": return p.params.map((x) => prefix(String(x)));
    case "unreadable": return [t("core.rounds.unreadable", label)];
    case "no-base": return [t("core.rounds.gone")];
    case "target-changed": return [prefix(t("core.rounds.targetChanged"))];
    case "round-locked": return [t("core.rounds.locked", Number(p.params[0]))];
    case "nothing-to-apply": return [prefix(t("core.rounds.nothing"))];
    default: return [prefix(t("core.rounds.invalid", p.code))];
  }
}

export type AcceptResult = { ok: true; text: string; unchanged: boolean } | { ok: false; problems: string[] };

/** Text, der beim Übernehmen geschrieben würde. Beginnt die Kette mit einem neuen Modell, ist dessen Text der Ausgangspunkt; sonst braucht sie den
 *  aktuellen Zieltext (`null` = das Modell ist weg). */
export function acceptText(s: Pick<PanelState, "rounds" | "startText" | "target">, currentTargetText: string | null): AcceptResult {
  const chain = kitChainOf(s.rounds, basedOnOf);
  if (!chain.ok) return { ok: false, problems: [chainMessage(chain.issue)] };
  const rootIndex = chain.chain[0];
  if (rootIndex === undefined) return { ok: false, problems: [t("core.rounds.nothing")] };
  if (s.rounds.rounds[rootIndex]?.body.form !== "whole" && currentTargetText === null) return { ok: false, problems: [t("core.rounds.gone")] };
  const r = acceptRounds(shapesEngine, s, currentTargetText);
  if (!r.ok) return { ok: false, problems: problemLines(r.problem) };
  return { ok: true, text: r.text, unchanged: currentTargetText !== null && r.text === currentTargetText };
}

/** Grundlage der nächsten Verfeinerung: der Stand der aktiven Runde (das, was der Nutzer sieht), sonst der
 *  aktuelle Zieltext; für Ziel „neu“ ohne Runden gibt es nichts zu verfeinern (`null`). */
export function baseTextForRefine(s: PanelState, currentTargetText: string | null): string | null {
  return refineBaseText(s, currentTargetText);
}
