// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/core/shapes/quality.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Messtabelle (Spec § 7.3): das Panel sagt nur, was gemessen ist. Pure.
// Kein Raten aus Familie oder Namen: endpoint-source liefert die Familie, nicht die Größe,
// und Aliasnamen sagen nichts. Neue Zeilen kommen NUR aus einem Messlauf (Protokoll: docs/LAB.md). `measuredAt` ist je Eintrag das Datum des aufgezeichneten Laufs;
// die Zahlen leitet quality.test.ts bei jedem Lauf aus den Fixtures neu ab.
// Die Messungen liefen mit temperature 0.2, max_tokens 14000 und ohne response_format; das Panel muss
// dasselbe Sampling senden oder neu messen. `promptSha` bindet jede Zeile an den gemessenen Prompt
// (Regel: tests/helpers/prompt-sha.ts, Kit-`promptFingerprint`: System + NUL + Vorlage); ändert sich der Prompt, wird die Zeile ungültig und gehört nach
// docs/LAB.md in die Liste der zurückgezogenen Zeilen.
import {
  failureHint as kitFailureHint,
  findMeasurement as kitFindMeasurement,
  qualityLine as kitQualityLine,
  resolveQualityTexts,
  type QualityOptions,
  type QualityTexts,
} from "../../../../kit/measured-quality";
import type { FamilyId } from "../../../../kit/sampling-profiles";
import { getLang, t } from "../../strings";

/** `arrange`: glTF/GLB per Prompt (Lage und Größe der Objekte), mit eigenem Prompt und eigener Messung. */
export type QualityTask = "create" | "refine" | "arrange";

export interface Measurement {
  model: string;
  /**
   * mode = the sampling mode the panel sends (spec § 7.1: structured, temperature 0.2 like the spike).
   * The spike itself sent only temperature 0.2 and max_tokens 14000, no response_format; JSON-only came
   * from its system prompt. The measurement used the spike's system prompt — if the panel's prompt
   * differs, the numbers describe the spike prompt.
   */
  mode: "structured";
  task: QualityTask;
  good: number;
  of: number;
  measuredAt: string;
  /** Fingerabdruck des gemessenen Prompts (System + Vorlage), siehe tests/helpers/prompt-sha.ts. */
  promptSha: string;
  source: string;
  /** Läufe je Auftrag, wenn es mehr als einer war; die Zeile sagt es statt „n = 1“. */
  runs?: number;
}

export const MEASUREMENTS: readonly Measurement[] = [
  {
    model: "qwen/qwen3.8-27b", mode: "structured", task: "create", good: 9, of: 10, measuredAt: "2026-10-01", promptSha: "7822186a04037e50",
    source: "Spike A 2026-10-01, tests/fixtures/shapes-spike/a-q27-dsl.jsonl (+ tests/fixtures/shapes-spike/a-q27-dsl-rerun.jsonl for A04), evaluated via tests/helpers/shapes-spike-eval.ts (golden-spike.test.ts). The lab control run on 2026-10-03 through the production code reproduced 9 of 10 (A07 bad again): tests/fixtures/shapes-lab/qwen3.8-27b-create-2026-10-03.jsonl",
  },
  {
    model: "google/gemma-4-e4b", mode: "structured", task: "create", good: 4, of: 10, measuredAt: "2026-10-01", promptSha: "7822186a04037e50",
    source: "Spike A 2026-10-01, tests/fixtures/shapes-spike/a-e4b-dsl.jsonl, evaluated via tests/helpers/shapes-spike-eval.ts (golden-spike.test.ts). The spike recorded 5/10 without the hole check; 4/10 is re-derived (2026-10-03) with the stricter hole check on A01",
  },
  // Verfeinern: gemessen mit dem Prompt nach dem Formwechsel (REFINE_SYSTEM sha16 959905acad152013). Die Zeilen vom
  // 2026-10-03 mit dem alten Prompt (qwen 8/8, gemma 6/8, promptSha 8bd865943b3454d1) sind zurückgezogen (docs/LAB.md).
  {
    model: "qwen/qwen3.8-27b", mode: "structured", task: "refine", good: 8, of: 8, measuredAt: "2026-10-03", promptSha: "875cdf88016d175c",
    source: "Lab run 2026-10-03 (n=1 per case, temperature 0.2), tests/fixtures/shapes-lab/qwen3.8-27b-refine-2026-10-03-71051822.jsonl, replayed through the production path (quality-refine-replay.test.ts)",
  },
  {
    model: "google/gemma-4-e4b", mode: "structured", task: "refine", good: 6, of: 8, measuredAt: "2026-10-03", promptSha: "875cdf88016d175c",
    source: "Lab run 2026-10-03 (n=1 per case, temperature 0.2), tests/fixtures/shapes-lab/gemma-4-e4b-refine-2026-10-03-71051822.jsonl, replayed through the production path (quality-refine-replay.test.ts)",
  },
  {
    model: "qwen/qwen3.8-27b", mode: "structured", task: "arrange", good: 15, of: 18, runs: 3, measuredAt: "2026-12-24", promptSha: "354bfa00ba2650a0",
    source: "Lab run 2026-12-24 (six requests, three runs each, sampling profile `structured`: temperature 0.1, thinking off), tests/fixtures/gltf-lab/qwen3.8-27b-arrange-2026-12-24.jsonl, re-derived in gltf-quality.test.ts. All three misses are the same request (put the lamp on the table at 0.75 m: height set, x kept)",
  },
];

/** Bezugszahl für ungemessene Modelle: das eine gemessene kleine Modell, nie als dessen eigenes Ergebnis gezeigt. */
const SMALL_MODEL = "google/gemma-4-e4b";

/** Die Sätze kommen aus dem Kit (code-kit 0.96.0, K19 `resolveQualityTexts`, Wortlaut wie svg-studio); eigen sind nur die Wörter je Aufgabe. Erst beim
 *  Aufruf gebaut: die Sprache steht beim Laden des Moduls noch nicht fest. */
const texts = (): QualityTexts => {
  const base = kitTexts();
  // Der Satz des Kits nennt fest „n = 1“; eine Zeile mit mehreren Läufen je Auftrag bekommt ihren eigenen.
  return { ...base, measured: (m) => { const runs = (m as Measurement).runs; return runs === undefined ? base.measured(m) : t("quality.arrange.line", m.good, m.of, m.model, m.measuredAt, m.of / runs, runs); } };
};
const kitTexts = (): QualityTexts => resolveQualityTexts({
  lang: getLang() === "de" ? "de" : "en",
  tasks: {
    create: { counted: t("quality.create.measured"), unit: t("quality.perPrompt"), failure: t("quality.failCreate") },
    refine: { counted: t("quality.refine.measured"), unit: t("quality.perRequest"), failure: t("quality.failRefine") },
    arrange: { counted: "", unit: t("quality.perRequest"), failure: t("quality.failRefine") },
  },
});

// Die Cloud-Familie bekommt die schlichten Sätze: die Tabelle misst lokale Modelle, die Zahl des kleinen Referenzmodells sagt über ein Cloud-Modell nichts
// und „ein größeres Modell“ ist dort kein Rat, den der Nutzer umsetzen kann (die Familie gewinnt vor einem Modellnamen aus der Tabelle).
const options = (family: FamilyId | null | undefined): QualityOptions => ({
  texts: texts(),
  smallModel: SMALL_MODEL,
  family: family ?? null,
  unmeasuredFamilies: ["claude"],
});

export function findMeasurement(model: string, task: QualityTask, table: readonly Measurement[] = MEASUREMENTS): Measurement | null {
  return (kitFindMeasurement(model, task, table) as Measurement | null);
}

export function qualityLine(model: string, task: QualityTask, table: readonly Measurement[] = MEASUREMENTS, opts?: { family?: FamilyId | null }): { measured: boolean; text: string } {
  return kitQualityLine(model, task, table, options(opts?.family));
}

export function failureHint(model: string, task: QualityTask = "create", table: readonly Measurement[] = MEASUREMENTS, opts?: { family?: FamilyId | null }): string {
  return kitFailureHint(model, task, table, options(opts?.family));
}
