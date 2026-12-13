// vendored from obsidian-kit@0.151.0, src/apps/three-d-codeblocks/obsidian/cli.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Befehle des Plugins am Obsidian-CLI (`three-d-codeblocks:<name>`) unter dem Vertrag des Kits (`cli-actions`). Jede Aktion uebersetzt
// Parameter in den Aufruf, den auch die Oberflaeche macht, und das Ergebnis in eine Antwort; die Arbeit liegt in `shapes-export.ts`,
// `shapes-convert.ts`, `core/block-edit.ts` und im Block-Schreiber des Kits. Die Antworten sind englisch.
import type { App, TFile } from "obsidian";
import { applyViewKey } from "../core/block-edit";
import type { PluginSettings } from "../core/settings-types";
import { buildGltfExport } from "../core/shapes/export";
import { parseShapes } from "../core/shapes/parse";
import { getLang, setLang } from "../strings";
import { BlockChangedError, writeBlockBody } from "../../../kit/block-writer";
import { CliActionError, cliNumberParam, cliStateText, type CliOutcome } from "../../../kit/cli-contract";
import { findFenceAt, type Fence } from "../../../kit/fences";
import { peekAttachmentPath } from "../../../kit-obsidian/attachment-path";
import { cliTargetNote, type CliAction, type CliCall } from "../../../kit-obsidian/cli-actions";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import { moveShapesFence, planFileToBlock, shapesFenceAtLine, shapesFileName, unpackShapesFile } from "./shapes-convert";
import { createExportFile, exportFileName, locateExportTarget } from "./shapes-export";

const ISSUE_LIMIT = 50;
const ISSUE_LIMIT_MAX = 500;

function attachmentFolderSetting(app: App): string {
  const vault = app.vault as unknown as { getConfig?: (key: string) => unknown };
  const value = typeof vault.getConfig === "function" ? vault.getConfig("attachmentFolderPath") : undefined;
  if (typeof value !== "string") return "unknown";
  return value === "" ? "/" : cliStateText(value);
}

/** Was `three-d-codeblocks:status` zeigt: Schalter und Einstellungen, nichts ueber Endpunkte, Modelle oder Inhalte. */
export function cliState(app: App, s: PluginSettings): Record<string, unknown> {
  return {
    view_mode: s.viewMode,
    default_height: s.defaultHeight,
    auto_rotate: s.autoRotate,
    show_grid: s.showGrid,
    max_live_views: s.maxContexts,
    controls_placement: s.panelPlacement,
    lighting: s.lighting,
    model_lights: s.modelLights,
    external_resources: s.allowExternalResources,
    accept_as: s.acceptAs,
    status_bar: s.showStatusBar,
    attachment_folder: attachmentFolderSetting(app),
  };
}

/** Meldungen aus dem Kern (Zeilenfehler, Ablehnungsgruende) auf Englisch lesen. Nur fuer synchrone Aufrufe: die Sprache gilt fuer das ganze Plugin. */
function inEnglish<T>(read: () => T): T {
  const before = getLang();
  setLang("en");
  try {
    return read();
  } finally {
    setLang(before);
  }
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function targetFile(call: CliCall): TFile {
  if (call.target?.kind !== "file") throw new CliActionError("usage", "this action needs one file", "Give path= or file=.");
  return call.target.file;
}

/** `line=` zaehlt ab 1, wie der Editor; `null`, wenn nicht gegeben. */
function givenLine(call: CliCall): number | null {
  return call.values["line"] === undefined ? null : cliNumberParam(call.values, "line", { fallback: 1, min: 1, whole: true });
}

function noteWithLine(call: CliCall): { file: TFile; line: number } {
  const file = cliTargetNote(call);
  const line = givenLine(call);
  if (line === null) throw new CliActionError("usage", "this action needs line=", "line= is a line of the block, counted from 1.");
  return { file, line };
}

/** Der Text einer Notiz, wie ihn die Oberflaeche sieht: der offene Editor, sonst die Datei. */
async function noteText(app: App, file: TFile): Promise<string> {
  return obsidianWritePorts(app).editorFor(file.path)?.getValue() ?? (await app.vault.read(file));
}

const noBlock = (lang: string, path: string, line: number): CliActionError => new CliActionError(
  "not-found",
  `no ${lang} code block at line ${line} of ${path}`,
  "line= is any line of the block, fences included, counted from 1; a block in a quote or callout is not reached.",
);

/** Die shapes-Quelle, auf die ein Aufruf zeigt: eine `.shapes`-Datei, oder ein shapes-Block einer Notiz. */
interface ShapesSource {
  file: TFile;
  text: string;
  block: Fence | null;
  label: string;
}

async function shapesSource(call: CliCall): Promise<ShapesSource> {
  const file = targetFile(call);
  if (file.extension === "shapes") {
    if (givenLine(call) !== null) throw new CliActionError("usage", "line= applies to a note, not to a .shapes file", "Leave line= out.");
    return { file, text: await call.app.vault.read(file), block: null, label: file.path };
  }
  if (file.extension !== "md") throw new CliActionError("usage", `${file.path} is neither a .shapes file nor a Markdown note`, "Give a .shapes file, or a note with line=.");
  const { line } = noteWithLine(call);
  const block = findFenceAt(await noteText(call.app, file), line - 1);
  if (block?.lang !== "shapes") throw noBlock("shapes", file.path, line);
  return { file, text: block.body, block, label: `the shapes block at line ${block.openLine + 1} of ${file.path}` };
}

const blockLines = (block: Fence): Record<string, number> => ({ first_line: block.openLine + 1, last_line: block.closeLine + 1 });

async function checkShapes(call: CliCall): Promise<CliOutcome> {
  const limit = cliNumberParam(call.values, "limit", { fallback: ISSUE_LIMIT, min: 1, max: ISSUE_LIMIT_MAX, whole: true });
  const source = await shapesSource(call);
  const parsed = inEnglish(() => parseShapes(source.text));
  const all = [
    ...parsed.errors.map((i) => ({ ...i, severity: "error" })),
    ...parsed.warnings.map((i) => ({ ...i, severity: "warning" })),
  ].sort((a, b) => a.line - b.line);
  const issues = all.slice(0, limit).map((i) => ({
    line: i.line,
    ...(source.block === null ? {} : { note_line: source.block.openLine + 1 + i.line }),
    severity: i.severity,
    message: i.message,
  }));
  return {
    summary: `Checked ${source.label}: ${plural(parsed.parts.length, "part")}, ${plural(parsed.errors.length, "error")}, ${plural(parsed.warnings.length, "warning")}.`,
    details: [
      ...issues.map((i) => `line ${i.line}${i.note_line === undefined ? "" : ` (note line ${i.note_line})`}, ${i.severity}: ${i.message}`),
      ...(all.length > issues.length ? [`${all.length - issues.length} more not shown (limit=${limit})`] : []),
    ],
    effect: "none",
    data: {
      source_path: source.file.path,
      source: source.block === null ? "file" : "block",
      ...(source.block === null ? {} : { block: blockLines(source.block) }),
      parts: parsed.parts.length,
      errors: parsed.errors.length,
      warnings: parsed.warnings.length,
      issues,
      issues_total: all.length,
    },
  };
}

const NOTES_SHOWN = 20;

/** Beide Haelften des Exports: `write` unterscheidet nur die Pfadvergabe (der Probelauf legt keinen Anhangordner an) und das Anlegen. */
async function exportGltf(call: CliCall, write: boolean): Promise<CliOutcome> {
  const { app } = call;
  const source = await shapesSource(call);
  const generatedFrom = source.block === null ? source.file.path : `${source.file.path} (shapes code block)`;
  const built = inEnglish(() => buildGltfExport(source.text, generatedFrom));
  if (!built.ok) {
    throw new CliActionError("refused", `${source.label} has nothing to export: ${built.messages.slice(0, 5).join(" ")}`, "three-d-codeblocks:check-shapes lists every line that is wrong.");
  }
  const fileName = exportFileName(built.title, source.file.basename);
  const target = await locateExportTarget(app, fileName, source.file.path, write
    ? (name, from) => app.fileManager.getAvailablePathForAttachment(name, from)
    : (name, from) => peekAttachmentPath(app, name, from));
  if (target.kind === "unknown") {
    throw new CliActionError("refused", "the path in the attachment folder cannot be told without Obsidian creating it: the attachment setting cannot be read, or the folder is missing and Obsidian would rewrite the file name", "Run without dry-run, or create the attachment folder first.");
  }
  if (target.kind === "folder") throw new CliActionError("refused", `a folder is in the way at ${target.path}`, "Rename the folder or change the title of the model.");
  if (target.kind === "taken") throw new CliActionError("refused", `the name ${target.path} is taken`, "Change the title of the model, or rename what is there.");

  const path = target.kind === "new" ? target.path : target.file.path;
  const data = {
    source_path: source.file.path,
    source: source.block === null ? "file" : "block",
    target: path,
    skipped_lines: built.notes.slice(0, NOTES_SHOWN),
    skipped_lines_total: built.notes.length,
  };
  const details = built.notes.slice(0, NOTES_SHOWN).map((n) => `left out or changed: ${n}`);
  if (target.kind === "exists") {
    if ((await app.vault.read(target.file)) === built.json) return { summary: `${path} already holds this export of ${source.label}.`, details, effect: "unchanged", data };
    // Die Oberflaeche fragt vor dem Ueberschreiben; der Vertrag kennt keine Rueckfrage nur fuer diesen Fall: das CLI laesst die Datei stehen.
    return {
      summary: `${path} exists with other content; the app asks before it overwrites it, so nothing was written.`,
      details, effect: "unchanged", needsReview: [path], data,
    };
  }
  if (write && !(await createExportFile(app, path, built.json))) {
    throw new CliActionError("refused", `the name ${path} is taken`, "Run it again.");
  }
  return { summary: `${write ? "Exported" : "Would export"} ${source.label} to ${path}.`, details, effect: "created", paths: [path], data };
}

async function plannedMove(call: CliCall): Promise<{ file: TFile; found: { fence: Fence; lines: string[] } }> {
  const { file, line } = noteWithLine(call);
  const text = await noteText(call.app, file);
  const found = inEnglish(() => shapesFenceAtLine(text, line - 1));
  if (found === null) throw noBlock("shapes", file.path, line);
  if ("problem" in found) throw new CliActionError("refused", `${file.path}, line ${line}: ${found.problem}`, "Nothing was written.");
  return { file, found };
}

function moveOutcome(note: TFile, fence: Fence, path: string, done: boolean): CliOutcome {
  return {
    summary: `${done ? "Moved" : "Would move"} the shapes block at line ${fence.openLine + 1} of ${note.path} into ${path}.`,
    effect: "changed",
    paths: [path, note.path],
    data: { note: note.path, created: path, block: blockLines(fence) },
  };
}

async function previewMove(call: CliCall): Promise<CliOutcome> {
  const { file, found } = await plannedMove(call);
  const path = await peekAttachmentPath(call.app, shapesFileName(found.fence, file.basename), file.path);
  if (path === null) {
    throw new CliActionError("refused", "the path in the attachment folder cannot be told without Obsidian creating it: the attachment setting cannot be read, or the folder is missing and Obsidian would rewrite the file name", "Run without dry-run, or create the attachment folder first.");
  }
  if (await call.app.vault.adapter.exists(path)) throw new CliActionError("refused", `${path} already exists`, "Change the title of the model, or rename what is there.");
  return moveOutcome(file, found.fence, path, false);
}

async function doMove(call: CliCall): Promise<CliOutcome> {
  const { file, found } = await plannedMove(call);
  const result = await moveShapesFence(call.app, obsidianWritePorts(call.app), file, found.fence, found.lines);
  if (result.ok) return moveOutcome(file, found.fence, result.path, true);
  if (result.step === "exists") throw new CliActionError("refused", `${result.path} already exists`, "Nothing was written.");
  if (result.step === "create") throw new CliActionError("failed", `the file ${result.path === "" ? "for the model" : result.path} could not be created: ${result.error}`);
  const why = result.error ?? "the note changed while the command ran";
  if (result.removeError === null) throw new CliActionError("failed", `${file.path} was not changed (${why}); the new file ${result.path} was moved to the trash again`);
  throw new CliActionError("failed", `${file.path} was not changed (${why}) and the new file ${result.path} could not be removed: ${result.removeError}`, "Delete that file by hand.", { effect: "created", paths: [result.path] });
}

function shapesFileTarget(call: CliCall): TFile {
  const file = targetFile(call);
  if (file.extension !== "shapes") throw new CliActionError("usage", `${file.path} is not a .shapes file`, "Give a .shapes file.");
  return file;
}

const unpackRefused = (file: TFile, message: () => string): CliActionError => new CliActionError("refused", `${file.path}: ${inEnglish(message)}`);

const unpackData = (file: TFile, note: string, line: number): Record<string, unknown> => ({ removed: file.path, note, line: line + 1 });

async function previewUnpack(call: CliCall): Promise<CliOutcome> {
  const file = shapesFileTarget(call);
  const plan = await planFileToBlock(call.app, obsidianWritePorts(call.app), file);
  if (!plan.ok) throw unpackRefused(file, plan.message);
  const { notePath, from } = plan.ref;
  return {
    summary: `Would move ${file.path} into a shapes block at line ${from + 1} of ${notePath} and remove the file.`,
    effect: "deleted",
    paths: [file.path],
    data: unpackData(file, notePath, from),
  };
}

async function doUnpack(call: CliCall): Promise<CliOutcome> {
  const file = shapesFileTarget(call);
  const result = await unpackShapesFile(call.app, obsidianWritePorts(call.app), file);
  if (!result.ok) throw unpackRefused(file, result.message);
  const { notePath, from } = result.ref;
  if (!result.trashed) throw new CliActionError("failed", inEnglish(result.message), "The note holds the block; remove the file by hand once the note is as you want it.", { effect: "changed", paths: [notePath] });
  return { summary: inEnglish(result.message), effect: "deleted", paths: [file.path], data: unpackData(file, notePath, from) };
}

/** Opens a fence on its own line (not behind a list marker), which is what the block writer of the kit finds again. */
const OWN_FENCE_LINE = /^\s*(`{3,}|~{3,})/;

async function plannedClear(call: CliCall): Promise<{ file: TFile; block: Fence; next: string }> {
  const { file, line } = noteWithLine(call);
  const text = await noteText(call.app, file);
  const block = findFenceAt(text, line - 1);
  if (block?.lang !== "3d") throw noBlock("3d", file.path, line);
  if (!block.closed) throw new CliActionError("refused", `the 3d block at line ${block.openLine + 1} of ${file.path} is not closed`, "Close the block first.");
  if (!OWN_FENCE_LINE.test(text.split(/\r?\n/)[block.openLine] ?? "")) {
    throw new CliActionError("refused", `the 3d block at line ${block.openLine + 1} of ${file.path} opens behind a list marker`, "Put the fence on a line of its own.");
  }
  return { file, block, next: applyViewKey(block.body, null) };
}

function clearOutcome(file: TFile, block: Fence, changes: boolean, done: boolean): CliOutcome {
  const data = { note: file.path, block: blockLines(block) };
  const where = `the 3d block at line ${block.openLine + 1} of ${file.path}`;
  if (!changes) return { summary: `No saved view in ${where}.`, effect: "unchanged", data };
  return { summary: `${done ? "Removed" : "Would remove"} the saved view from ${where}.`, effect: "changed", paths: [file.path], data };
}

async function previewClear(call: CliCall): Promise<CliOutcome> {
  const { file, block, next } = await plannedClear(call);
  return clearOutcome(file, block, next !== block.body, false);
}

async function doClear(call: CliCall): Promise<CliOutcome> {
  const { file, block, next } = await plannedClear(call);
  if (next === block.body) return clearOutcome(file, block, false, true);
  try {
    await writeBlockBody(obsidianWritePorts(call.app), { path: file.path, lineStart: block.openLine, lineEnd: block.closeLine, fence: "3d" }, block.body, next);
  } catch (error) {
    if (error instanceof BlockChangedError) throw new CliActionError("refused", `${file.path} changed while the command ran; nothing was written`, "Run it again.");
    throw error;
  }
  return clearOutcome(file, block, true, true);
}

const LINE_DESCRIPTION = "A line of the code block, counted from 1 (fences included)";
const ATTACHMENT_PLACE = "The attachment folder for the note, as the setting of Obsidian names it.";

/** Die Aktionen dieses Plugins. */
export function shapesCliActions(): CliAction[] {
  return [
    {
      name: "check-shapes",
      description: "Check a shapes model (a .shapes file, or a shapes block of a note) and list the lines with errors or warnings. Reads only.",
      writes: false,
      scope: ["path", "file"],
      params: [
        { name: "line", value: "<number>", description: `${LINE_DESCRIPTION}; needed for a note` },
        { name: "limit", value: "<number>", description: `Most issues listed (default ${ISSUE_LIMIT}, at most ${ISSUE_LIMIT_MAX})` },
      ],
      run: checkShapes,
    },
    {
      name: "export-shapes-gltf",
      description: "Export a shapes model (a .shapes file, or a shapes block of a note) as a .gltf file in the attachment folder. An existing file with other content is left as it is and named under needs_review: the app asks before it overwrites.",
      writes: true,
      dryRun: true,
      scope: ["path", "file"],
      writesTo: { description: ATTACHMENT_PLACE, state: "attachment_folder" },
      params: [{ name: "line", value: "<number>", description: `${LINE_DESCRIPTION}; needed for a note` }],
      preview: (call) => exportGltf(call, false),
      run: (call) => exportGltf(call, true),
    },
    {
      name: "shapes-block-to-file",
      description: "Move a shapes block of a note into a new .shapes file in the attachment folder and put a 3d block that refers to it in its place. Never overwrites a file.",
      writes: true,
      dryRun: true,
      scope: ["path", "file"],
      writesTo: { description: ATTACHMENT_PLACE, state: "attachment_folder" },
      params: [{ name: "line", value: "<number>", description: LINE_DESCRIPTION, required: true }],
      preview: previewMove,
      run: doMove,
    },
    {
      name: "shapes-file-to-block",
      description: "Move the model of a .shapes file back into a shapes block, in place of the one reference to the file, then remove the file as the Deleted files setting of Obsidian says. Refuses when the file is used in several places or mentioned elsewhere.",
      writes: true,
      dryRun: true,
      confirm: "delete",
      scope: ["path", "file"],
      params: [],
      preview: previewUnpack,
      run: doUnpack,
    },
    {
      name: "clear-view",
      description: "Remove the saved view (the view: line) from a 3d code block of a note.",
      writes: true,
      dryRun: true,
      confirm: "delete",
      scope: ["path", "file"],
      params: [{ name: "line", value: "<number>", description: LINE_DESCRIPTION, required: true }],
      preview: previewClear,
      run: doClear,
    },
  ];
}
