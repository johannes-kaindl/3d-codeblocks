// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/obsidian/accept.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Uebernehmen im Prompt-Panel (Spec Modell per Prompt § 6.3/§ 5). Seit K9 Etappe 3 schreibt der Kit-Rahmen (`buildPromptPanel`, Station 7) ueber `acceptPanel`
// des Kits und setzt den Schnappschuss vor jedem Ueberschreiben selbst; hier steht nur die Beschreibung (`acceptSpecFor`): Zaun-Sprache, die Kette aus den
// Runden (`acceptText`), Dateiname und Verweis einer neuen .shapes-Datei, Beschriftung eines neu eingefuegten Blocks, und die offene ShapesFileView,
// deren ungespeicherter Puffer vor dem Schreiben auf die Platte muss (`prepare`; das Kit kennt keine Plugin-Ansichten).
// Lesemodus: `readingMode: "refuse"` (der Block geht nur in den Quellmodus); `acceptPanel` wirft nie.
import { type App, type MarkdownView } from "obsidian";
import { exportBaseName } from "../core/shapes/export";
import { acceptText, chainOf, type PanelState, type PanelTarget } from "../core/shapes/panel-state";
import { parseShapes } from "../core/shapes/parse";
import { referenceBlock, shapesBlock } from "../core/shapes/references";
import { acceptStrings } from "../ui-texts";
import { t } from "../strings";
import type { WritePorts } from "../../../kit/block-writer";
import { quietHashBlock } from "../../../kit/quiet-code";
import { NoteNotUtf8Error } from "../../../kit/note-edit";
import { noteNotUtf8Text } from "../../../kit-obsidian/write-ports";
import { readTargetText, type AcceptEnv, type AcceptOutcome, type AcceptSpec } from "../../../kit-obsidian/panel-accept";
import { isGltfTarget } from "../core/gltf-prompt";
import { vaultEditIo } from "./edit-mode";
import { readGltfSource } from "./gltf-prompt-accept";
import { ShapesFileView, VIEW_TYPE_SHAPES } from "./shapes-file-view";
import { errorMessage } from "../../../kit/error-message";

export type { AcceptEnv, AcceptOutcome };

/** Sprache des Zauns, in dem ein shapes-Modell in der Notiz steht. */
export const SHAPES_LANG = "shapes";


/** Der Kit-`AcceptEnv` fuer dieses Plugin ohne Einstellung und Wahl (der Rahmen waehlt nie; beide Wege sind Knoepfe): Meldungen aus `src/i18n`, Lesemodus lehnt ab. */
export function buildAcceptEnv(d: { app: App; ports: WritePorts; lastEditor: () => MarkdownView | null }): Omit<AcceptEnv, "settings" | "choose"> {
  return { app: d.app, ports: d.ports, lastEditor: d.lastEditor, strings: acceptStrings(), readingMode: "refuse" };
}

/** Offene Ansichten einer .shapes-Datei (wie `convertFileToBlock`): ihr Puffer kann neuer sein als die Platte. Ein noch nicht geladenes Blatt (Deferred View) hat keinen Puffer. */
function openShapesViews(app: App, path: string): ShapesFileView[] {
  return app.workspace
    .getLeavesOfType(VIEW_TYPE_SHAPES)
    .map((l) => l.view)
    .filter((v): v is ShapesFileView => v instanceof ShapesFileView && v.file?.path === path);
}

/** Aktueller Text des Ziels fuers Panel (Kit `readTargetText`): eine Datei aus dem Puffer der offenen Ansicht, sonst von der Platte (Ungespeichertes Tippen steht nur im Puffer). */
export async function readShapesTarget(env: Pick<AcceptEnv, "app" | "ports">, target: PanelTarget): Promise<string | null> {
  if (target.kind === "file" && isGltfTarget(target)) {
    return readGltfSource(vaultEditIo(env.app), target.path).then((s) => s?.json ?? null, (error: unknown) => {
      // „Das Modell ist nicht mehr da“ wäre bei einer Datei, die nicht UTF-8 ist, der falsche Grund.
      if (error instanceof NoteNotUtf8Error) throw error;
      return null;
    });
  }
  const text = await readTargetText(env.app, target, SHAPES_LANG, { ports: env.ports, buffer: (path) => openShapesViews(env.app, path)[0]?.getViewData() });
  // Vor der Anfrage an das Modell: Übernehmen lehnt eine solche Datei ohnehin ab, die Wartezeit wäre umsonst. Am Text allein ist es nicht zu sehen, das Zeichen kann neben dem Block stehen.
  if (text !== null && (target.kind === "file" || target.kind === "block") && (await env.ports.isUtf8?.(target.path)) === false) {
    throw new NoteNotUtf8Error(target.path, noteNotUtf8Text(target.path));
  }
  return text;
}

/** Was das Panel schreibt, als Beschreibung fuer den Kit-Rahmen (ohne `beforeWrite`: den Schnappschuss setzt der Rahmen). */
export function acceptSpecFor(state: PanelState): Omit<AcceptSpec, "beforeWrite"> {
  return {
    fenceLang: SHAPES_LANG,
    wrap: shapesBlock,
    newFile: (text) => ({
      name: `${exportBaseName(parseShapes(text).header, "model")}.shapes`,
      // Die Datei endet mit genau einem Zeilenumbruch, LF, ohne BOM (wie `shapesBlock`).
      content: `${text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n+$/, "")}\n`,
      reference: referenceBlock,
    }),
    // Der Titel der Form, wie ihn der Block selbst nennt (`gltf-block.ts: label()`).
    blockLabel: (_path, _openLine, body) => parseShapes(body).header.title ?? t("view.shapesBlock"),
    compute: (current) => {
      const r = acceptText(state, current);
      if (!r.ok) return { ok: false, problem: r.problems.join("; ") };
      // Alles abgelehnt: nicht als Erfolg melden, sonst leert der Halter die Sitzung samt Kommentaren.
      if (r.unchanged) return allRejected(state) ? { ok: false, problem: t("core.rounds.nothing") } : { ok: true, text: r.text };
      return { ok: true, text: inBlock(state, r.text) };
    },
    settle: (text) => inBlock(state, text),
  };
}

/** Ein bestehender Block bekommt nur einen neuen Rumpf, ohne `shapesBlock`: der Anfang wird hier zu Text. Zeilenenden zuerst, wie sie der Rahmen schreibt. */
const inBlock = (state: PanelState, text: string): string => (state.target.kind === "block" ? quietHashBlock(text.replace(/\r\n?/g, "\n")) : text);

/** Es gab etwas zu entscheiden, und nichts davon wurde angenommen. Eine Änderung ohne Wirkung (keine Einträge) zählt nicht. */
function allRejected(state: PanelState): boolean {
  const decisions = chainOf(state.rounds).flatMap(({ body }) =>
    body.form === "list" ? body.entries.map((_, i) => body.decisions[i]?.state) : body.form === "whole" ? [body.decision] : []);
  return decisions.length > 0 && decisions.every((d) => d === "rejected");
}

/** `create`, wenn die Kette mit einem Erzeugen beginnt, sonst `refine`. */
export function acceptKind(state: PanelState): "create" | "refine" {
  return chainOf(state.rounds)[0]?.art === "create" ? "create" : "refine";
}

/** Ungespeichertes Tippen einer offenen Ansicht zuerst auf die Platte (Haken `prepare` des Schreibwegs, nur beim Ziel `file`): sonst wuerde die Kette auf den
 *  veralteten Plattentext angewendet und der Puffer die Datei danach wieder ueberschreiben. Wirft eine Ansicht beim Speichern, wird nichts geschrieben. */
export async function saveOpenShapesViews(app: App, state: PanelState): Promise<void> {
  const target = state.target;
  if (target.kind !== "file") return;
  try {
    for (const view of openShapesViews(app, target.path)) await view.save();
  } catch (error) {
    throw new Error(errorMessage(error));
  }
}
