// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/obsidian/gltf-prompt-accept.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Übernehmen für glTF/GLB (Spec Modell per Prompt § 6.2): geschrieben wird nur `name.edit.gltf`/`.edit.glb` (`core/edit-target`), nie das Original.
// Grundlage ist die `.edit.`-Datei, wenn es sie gibt (Handänderungen darin bleiben), sonst das Original.
//
// Warum ein eigener Weg statt `acceptPanel` des Kits: der schreibt nur Text und nur in das Ziel selbst. Was dort der Rahmen leistet, steht deshalb hier:
// Prüfung vor dem Schreiben, neu Lesen (ein inzwischen geändertes Ziel wird nicht überschrieben) und Schnappschuss vor jedem Überschreiben.
import { editFormatFor, editTargetPath } from "../core/edit-target";
import { glbJsonText } from "../core/gltf-inspect";
import { patchGltfJson, withGlbJson } from "../core/gltf-patch";
import { editsToward, nodeLines, trsFromNodeLines } from "../core/gltf-prompt";
import { acceptText, type PanelState } from "../core/shapes/panel-state";
import { t } from "../strings";
import type { EditIo } from "./edit-mode";
import { errorMessage } from "../../../kit/error-message";
import type { ChangeFeedback, ChangeReviewHook } from "../../../kit/change-review";

/** Der gelesene Stand eines glTF-Ziels: `json` aus der `.edit.`-Datei (`fromEdit`) oder dem Original; `bytes` nur bei GLB. */
export interface GltfSource {
  out: string;
  source: string;
  json: string;
  bytes: ArrayBuffer | null;
}

export async function readGltfSource(io: EditIo, path: string): Promise<GltfSource | null> {
  const target = editTargetPath(path);
  if (target === null) return null;
  const source = !target.inPlace && io.exists(target.path) ? target.path : path;
  if (!io.exists(source)) return null;
  if (editFormatFor(source) === "gltf-json") return { out: target.path, source, json: await io.readText(source), bytes: null };
  const bytes = await io.readBinary(source);
  const json = glbJsonText(bytes);
  return json === null ? null : { out: target.path, source, json, bytes };
}

export interface GltfAcceptDeps {
  io: EditIo;
  lockedPrefixes(): string[];
  /** Sichert den Stand, der gleich überschrieben wird; `false` heißt: nicht schreiben. */
  snapshot(path: string, content: { text: string } | { data: ArrayBuffer }): Promise<boolean>;
  review?: ChangeReviewHook;
  /** Meldungen der Prüfung (Kit-Texte in der Sprache der Oberfläche). */
  strings: { reviewCancelled: string; reviewRevise: string };
  /** Abgelehntes und Kommentare aus dem Prüf-Dialog, wenn nichts geschrieben wurde. */
  onFeedback?(feedback: ChangeFeedback[], action: "cancel" | "revise"): void;
  /** `false` nach dem Entladen des Plugins: dann wird nicht mehr geschrieben. */
  alive?(): boolean;
}

export type GltfAcceptOutcome = { ok: true; message: string } | { ok: false; message: string };

const fail = (message: string): GltfAcceptOutcome => ({ ok: false, message });

export async function acceptGltfEdits(deps: GltfAcceptDeps, state: PanelState): Promise<GltfAcceptOutcome> {
  if (state.target.kind !== "file") return fail(t("core.rounds.gone"));
  const path = state.target.path;
  try {
    const seen = await readGltfSource(deps.io, path);
    if (seen === null) return fail(t("core.rounds.gone"));
    const result = acceptText(state, seen.json);
    if (!result.ok) return fail(result.problems.join("; "));
    if (result.unchanged) return fail(t("core.rounds.nothing"));

    const locked = deps.lockedPrefixes();
    const before = nodeLines(seen.json, locked);
    let after = nodeLines(result.text, locked);
    if (deps.review !== undefined && before !== after) {
      const verdict = await deps.review({
        before, after, label: state.target.label, path: seen.out, scope: { kind: "file" }, savesBefore: true,
        check: (text) => (trsFromNodeLines(text) === null ? t("panel.gltfReviewUnreadable") : null),
      });
      if (verdict.action !== "apply") {
        deps.onFeedback?.(verdict.feedback, verdict.action);
        return fail(verdict.action === "revise" ? deps.strings.reviewRevise : deps.strings.reviewCancelled);
      }
      after = verdict.text;
    }
    const goal = trsFromNodeLines(after);
    if (goal === null) return fail(t("panel.gltfReviewUnreadable"));
    const edits = editsToward(seen.json, goal, locked);
    if (edits.length === 0) return fail(t("core.rounds.nothing"));
    const json = patchGltfJson(seen.json, edits);

    // Die Prüfung dauert: Grundlage und Ziel werden neu gelesen. Alles, was sich bewegt hat, bricht ab.
    const existed = deps.io.exists(seen.out);
    if (existed) {
      // Bei `inPlace` und bei vorhandener `.edit.`-Datei ist das Ziel die Grundlage selbst.
      if (seen.out !== seen.source) return fail(t("panel.gltfStale", seen.out));
      const content = seen.bytes === null ? { text: seen.json } : { data: seen.bytes };
      if (!(await deps.snapshot(seen.out, content))) return fail(t("panel.gltfSnapshotFailed", seen.out));
    }
    const now = await readGltfSource(deps.io, path);
    if (now === null || now.source !== seen.source || now.json !== seen.json || deps.io.exists(seen.out) !== existed) return fail(t("panel.gltfStale", seen.out));

    if (deps.alive?.() === false) return fail(t("core.rounds.gone"));
    const data = now.bytes === null ? json : withGlbJson(now.bytes, json);
    if (!existed) {
      if (!(await deps.io.createExclusive(seen.out, data))) return fail(t("panel.gltfStale", seen.out));
    } else if (typeof data === "string") await deps.io.writeText(seen.out, data);
    else await deps.io.writeBinary(seen.out, data);
    return { ok: true, message: t("panel.gltfSaved", seen.out) };
  } catch (error) {
    return fail(t("edit.saveFailed", errorMessage(error)));
  }
}
