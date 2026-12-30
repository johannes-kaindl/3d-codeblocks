// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/obsidian/history.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Auftrags-Verlauf des Prompt-Fensters (Kit `prompt-history`): Ablage, Aufbewahrung und Dialog trägt das Kit, hier steht nur, was `shapes` ist. Aufbewahrung 0 heißt aus.
import type { App } from "obsidian";
import { isGltfTarget } from "../core/gltf-prompt";
import { convertShapesText } from "../core/shapes/convert";
import type { PanelState, PanelTarget, ShapesRound } from "../core/shapes/panel-state";
import { getLang } from "../strings";
import { createPromptHistory, type PromptHistory, type PromptHistoryEntry } from "../../../kit-obsidian/prompt-history";
import type { PanelSession } from "../../../kit/panel-session";

export const HISTORY_FOLDER = "3D Codeblocks/History";

/** Ein früheres Ergebnis als neue Runde „ganz“ (Ausgangslage, baut auf der aktiven auf). `null`, wenn der Text kein gültiges Modell (mehr) ist, bei glTF/GLB
 *  (dort sind Runden Änderungen an Knoten, kein `shapes`-Text) und bei einem bestehenden Ziel ohne gelesenen Stand: das Übernehmen überschriebe eine fremde Änderung. */
export function roundFromHistory(entry: PromptHistoryEntry, session: PanelSession<ShapesRound>): ShapesRound | null {
  if (isGltfTarget(session.target) || !convertShapesText(entry.text).ok) return null;
  if (session.target.kind !== "new" && ((session as Partial<PanelState>).startText ?? null) === null) return null;
  return {
    // Auf ein bestehendes Modell angewendet ist ein früheres Ergebnis eine Änderung: als `create` lehnte der Schreibweg es ab („ein neues Modell ersetzt kein vorhandenes“).
    art: session.target.kind === "new" ? "create" : "prompt",
    instruction: entry.instruction,
    basedOn: session.rounds.active >= 0 ? session.rounds.active : null,
    result: entry.text,
    body: { form: "whole", text: entry.text, decision: "accepted" },
  };
}

export function createShapesHistory(d: { app: App; pluginId: string; folder: () => string; keep: () => number; readTarget: (target: PanelTarget) => Promise<string | null> }): PromptHistory<ShapesRound> {
  return createPromptHistory<ShapesRound>({
    ...d,
    lang: getLang() === "de" ? "de" : "en",
    defaultFolder: HISTORY_FOLDER,
    roundText: (r) => r.result,
    toRound: roundFromHistory,
  });
}
