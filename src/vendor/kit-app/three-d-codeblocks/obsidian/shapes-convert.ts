// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/shapes-convert.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Umwandeln ```shapes-Block <-> .shapes-Datei (Spec Modell per Prompt § 5.2). Beide Richtungen sind
// ein UMZUG, keine Kopie: hinterher gibt es den Text genau einmal. Datenschutz geht vor Komfort:
// jede Unsicherheit ist eine Ablehnung MIT Meldung, nie ein stilles Nichts und nie ein Schreibversuch.
//
// Block -> Datei: erst die Datei anlegen (nummerierter freier Pfad, nie ueberschreiben), dann den Zaun
//   ersetzen. Scheitert das Ersetzen, wird die eben angelegte Datei wieder entfernt.
// Datei -> Block: erst die Notiz aendern (replaceLines prueft den erwarteten Text), DANACH die Datei in
//   den Papierkorb. Scheitert das Ersetzen, bleibt die Datei unberuehrt; scheitert der Papierkorb, bleibt
//   die Datei stehen (nie ein Rollback durch Neuanlegen).
import { TFile, type App, type MarkdownView } from "obsidian";
import { parseBlockConfig } from "../core/block-config";
import { findFenceAt, listFences, type Fence } from "../../../kit/fences";
import { exportBaseName } from "../core/shapes/export";
import { parseShapes } from "../core/shapes/parse";
import {
  findModelReferences,
  referenceBlock,
  shapesBlock,
  unaccountedMentions,
  type AloneReason,
  type ModelReference,
  type NoteText,
} from "../core/shapes/references";
import { BlockChangedError, replaceLines, type WritePorts, placeInNote } from "../../../kit/block-writer";
import { NoteAlteredError, NoteBusyError, readNoteText } from "../../../kit/note-edit";
import { quietMarks, unquietMarks } from "../../../kit/quiet-marks";
import { resolveModelPath } from "./file-source";
import { ShapesFileView, VIEW_TYPE_SHAPES } from "./shapes-file-view";
import { t } from "../strings";
import { errorMessage } from "../../../kit/error-message";
import { createAttachmentFile } from "../../../kit-obsidian/panel-accept";
import { CONFIRMED, NoteNotSavedError } from "../../../kit-obsidian/edit-note";
import { flushNote } from "../../../kit-obsidian/note-flush";
import { readUtf8 } from "../../../kit-obsidian/read-utf8";
import { noteNotUtf8Text } from "../../../kit-obsidian/write-ports";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";

export interface ConvertEnv {
  app: App;
  ports: WritePorts;
  notice: (message: string) => void;
}

/** Schlusszeile passend zum Oeffner: gleiches Zeichen, mindestens so lang (`~~~` schliesst keinen Backtick-Zaun). */
function closesFence(openLine: string, closeLine: string): boolean {
  const open = /^\s*(`{3,}|~{3,})/.exec(openLine.replace(/^\uFEFF/, ""));
  if (!open) return false;
  const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(closeLine);
  return close !== null && close[1]![0] === open[1]![0] && close[1]!.length >= open[1]!.length;
}

function sourceEditor(app: App): { view: MarkdownView; file: TFile } | null {
  const main = mainMarkdownView(app);
  if (!main?.editor) return null;
  return { view: main.view, file: main.file };
}

/** Prueft einen gefundenen ```shapes-Zaun auf alles, was einen Umzug unmoeglich macht. */
export function checkedFence(text: string, fence: Fence): { fence: Fence; lines: string[] } | { problem: string } {
  const lines = text.split(/\r?\n/);
  // BOM auf Zeile 0 gehoert nicht zur Einrueckung.
  const open = lines[fence.openLine]!.replace(/^\uFEFF/, "");
  // Eingerückt oder hinter einem Listen-/Zitatmarker (`- ```shapes`, seit code-kit 0.78.0 als Zaun gefunden): die Öffnungszeile beginnt nicht mit dem Zaun.
  if (/^\s/.test(open) || !/^(`{3,}|~{3,})/.test(open)) {
    return { problem: t("conv.indented") };
  }
  if (fence.closeLine <= fence.openLine || !closesFence(lines[fence.openLine]!, lines[fence.closeLine]!)) {
    return { problem: t("conv.noClose") };
  }
  if (fence.body.trim() === "") {
    return { problem: t("conv.empty") };
  }
  return { fence, lines };
}

/** Der ```shapes-Block unter dem Cursor, oder der Grund, warum er nicht umgezogen werden kann. */
function shapesFenceAtCursor(src: { view: MarkdownView }): { fence: Fence; lines: string[] } | { problem: string } | null {
  return shapesFenceAtLine(src.view.editor.getValue(), src.view.editor.getCursor().line);
}

/** Der ```shapes-Block, in dem die Zeile `line` (0-basiert, Zaunzeilen eingeschlossen) steht, oder der Grund, warum er nicht umgezogen werden
 *  kann; `null`, wenn dort keiner ist. */
export function shapesFenceAtLine(text: string, line: number): { fence: Fence; lines: string[] } | { problem: string } | null {
  const fence = findFenceAt(text, line);
  if (fence?.lang !== "shapes") return null;
  return checkedFence(text, fence);
}

/** Billig und ohne Nebenwirkung: steht der Cursor in einem ```shapes-Block (im Quellmodus)? */
export function canConvertBlockToFile(app: App): boolean {
  const src = sourceEditor(app);
  return src !== null && shapesFenceAtCursor(src) !== null;
}

export async function convertBlockToFile(env: ConvertEnv): Promise<boolean> {
  const { app, notice } = env;
  const src = sourceEditor(app);
  const found = src ? shapesFenceAtCursor(src) : null;
  if (!src || !found) {
    notice(t("conv.placeCursor"));
    return false;
  }
  if ("problem" in found) {
    notice(found.problem);
    return false;
  }
  return moveFenceToFile(env, src.file, found.fence, found.lines);
}

/** Name der Datei, in die ein Block zieht: der Titel aus dem Kopf, sonst der Name der Notiz. */
export function shapesFileName(fence: Fence, noteName: string): string {
  return `${exportBaseName(parseShapes(fence.body).header, noteName)}.shapes`;
}

/** Ausgang eines Umzugs Block -> Datei, ohne Text der Oberfläche: der Befehl meldet ihn als Notice, das CLI als Antwort. */
export type MoveResult =
  | { ok: true; path: string }
  | { ok: false; step: "exists"; path: string }
  /** Anlegen gescheitert; `path` ist leer, wenn schon die Pfadvergabe scheiterte. */
  | { ok: false; step: "create"; path: string; error: string }
  /** Das Ersetzen im Block gescheitert, die neue Datei wieder entfernt. `error` ist `null`, wenn sich die Notiz geändert hatte. */
  | { ok: false; step: "replace"; path: string; error: string | null; removeError: string | null }
  /** Die Notiz trägt danach einen anderen Text als geplant, oder die Änderung steht im Editor und ist nicht gesichert. Sie kann schon auf die Datei verweisen, also bleibt sie. */
  | { ok: false; step: "altered"; path: string; error: string };

/** Der gemeinsame Umzug: erst die Datei anlegen, dann den Zaun ersetzen, bei Scheitern die Datei zurueck. `seen` ist der Text, aus dem die Zeilen des Zauns stammen: Steht derselbe Block
 *  mehrmals in der Notiz, belegt er, welcher gemeint ist. */
export async function moveShapesFence(app: App, ports: WritePorts, file: TFile, fence: Fence, lines: string[], seen: string = lines.join("\n")): Promise<MoveResult> {
  const expected = lines.slice(fence.openLine, fence.closeLine + 1).join("\n");

  let created: TFile | null = null;
  let path = "";
  try {
    const name = shapesFileName(fence, file.basename);
    // Anhang über den Kit-Baustein (obsidian-kit `createAttachmentFile`): Pfad von Obsidian, nie überschreiben, auch nicht bei einer Schreibweise, die die
    // Pfadvergabe übersieht (der Adapter kennt Groß/Klein). Die Datei endet mit genau einem Zeilenumbruch, LF.
    const r = await createAttachmentFile(app, { name, notePath: file.path, content: `${unquietMarks(fence.body)}\n` });
    path = r.path;
    if (!r.ok) {
      if (r.code === "exists") return { ok: false, step: "exists", path };
      return { ok: false, step: "create", path, error: r.message };
    }
    created = r.file;
  } catch (error) {
    return { ok: false, step: "create", path, error: errorMessage(error) };
  }

  try {
    const linktext = app.metadataCache.fileToLinktext(created, file.path, false);
    await replaceLines(ports, file.path, fence.openLine, fence.closeLine, expected, referenceBlock(linktext), seen, CONFIRMED);
  } catch (error) {
    if (error instanceof NoteNotSavedError || (error instanceof NoteAlteredError && error.changed)) return { ok: false, step: "altered", path, error: error.message };
    const why = error instanceof BlockChangedError ? null : errorMessage(error);
    try {
      await app.fileManager.trashFile(created);
      return { ok: false, step: "replace", path, error: why, removeError: null };
    } catch (removeError) {
      return { ok: false, step: "replace", path, error: why, removeError: errorMessage(removeError) };
    }
  }
  return { ok: true, path };
}

function moveMessage(r: MoveResult): string {
  if (r.ok) return t("conv.moved", r.path);
  if (r.step === "exists") return t("conv.exists", r.path);
  if (r.step === "altered") return t("conv.altered", r.error, r.path);
  if (r.step === "create") return r.path ? t("conv.createFailed", r.path, r.error) : t("conv.createFailedAnon", r.error);
  const why = r.error === null ? t("conv.whyNoteChanged") : t("conv.whyUpdateFailed", r.error);
  return r.removeError === null ? t("conv.rolledBack", why) : t("conv.rollbackFailed", why, r.path, r.removeError);
}

async function moveFenceToFile(env: ConvertEnv, file: TFile, fence: Fence, lines: string[], seen?: string): Promise<boolean> {
  const result = await moveShapesFence(env.app, env.ports, file, fence, lines, seen);
  env.notice(moveMessage(result));
  return result.ok;
}


/**
 * Wie `convertBlockToFile`, aber ohne Cursor: der Block wird ueber die Zeilen aus dem Markdown-
 * Nachbearbeiter (`lineStart`/`lineEnd` = die Zaunzeilen, 0-basiert) gefunden. Die Notiz wird neu gelesen
 * und der Zaun an `lineStart` geprueft (Sprache, Schlusszeile); stimmt etwas nicht, ist der Block gewandert
 * und nichts wird geaendert. Ein Zaun in einem Zitat/Callout ist von hier aus nicht auffindbar: dieselbe Ablehnung. `expectedBody` ist der gerenderte Blocktext, `seen` der
 * Notiztext, zu dem die Zeilen gehoeren: ohne ihn wird ein Block, der mehrmals in der Notiz steht, nur nach dem frisch gelesenen Text gewaehlt.
 */
export async function convertBlockAt(env: ConvertEnv, path: string, lineStart: number, lineEnd: number, expectedBody: string, seen?: string): Promise<boolean> {
  const { app, ports, notice } = env;
  const file = app.vault.getFileByPath(path);
  let text: string;
  try {
    text = await readNoteText(ports, path);
  } catch (error) {
    notice(t("conv.readFailed", path, errorMessage(error)));
    return false;
  }
  if (file === null || typeof text !== "string") {
    notice(t("conv.notFound", path));
    return false;
  }
  // Aus einer Einbettung zählen die Zeilen im Ausschnitt.
  const at = placeInNote(text, seen, lineStart, lineEnd);
  const fence = at === null ? null : locateShapesFence(text, at.from, at.to);
  if (at === null || !fence) {
    notice(t("conv.blockMoved"));
    return false;
  }
  // Zeilennummern allein tragen nicht: nach einer Aenderung darueber trifft eine veraltete Position einen ANDERN,
  // gleich langen shapes-Block. Der Inhalt muss der sein, den der Nachbearbeiter gerendert hat. `source` kann ein
  // abschliessendes Zeilenende tragen (siehe ModelBlock.stripTrailingNewline) — beide Seiten ohne eines vergleichen.
  const norm = (t: string) => t.replace(/\r\n/g, "\n").replace(/\n$/, "");
  if (norm(fence.body) !== norm(expectedBody)) {
    notice(t("conv.blockMoved"));
    return false;
  }
  const checked = checkedFence(text, fence);
  if ("problem" in checked) {
    notice(checked.problem);
    return false;
  }
  return moveFenceToFile(env, file, checked.fence, checked.lines, at.seen);
}

/** Der ```shapes-Zaun, der GENAU an `lineStart` oeffnet und an `lineEnd` schliesst (Zeilen aus dem Nachbearbeiter,
 *  0-basiert, beide inklusive) — sonst `null` (Block gewandert, andere Sprache, andere Laenge). Streng auf die Zeilen:
 *  das Prompt-Panel findet seinen Block ueber das Kit (`readBlockText`/`acceptPanel`) auch nach einer Zeile darueber wieder. */
export function locateShapesFence(text: string, lineStart: number, lineEnd: number): Fence | null {
  const fence = listFences(text).find((f) => f.openLine === lineStart);
  return fence && fence.lang === "shapes" && fence.closeLine === lineEnd ? fence : null;
}


/** Welche .shapes-Datei ist gemeint? Cursor auf ```3d-Block oder Embed-Zeile, sonst die aktive Datei. */
function targetFile(app: App): TFile | null {
  // Eine aktive .shapes-Datei geht vor: liegt sie in der Seitenleiste, darf der Cursor der Notiz daneben keine andere Datei wählen.
  const current = app.workspace.getActiveFile();
  if (current instanceof TFile && current.extension === "shapes") return current;
  const src = sourceEditor(app);
  if (src) {
    const text = src.view.editor.getValue();
    const line = src.view.editor.getCursor().line;
    const fence = findFenceAt(text, line);
    if (fence?.lang === "3d") {
      const link = parseBlockConfig(fence.body).config?.file;
      const file = link ? resolveModelPath(app, link, src.file.path) : null;
      if (file?.extension === "shapes") return file;
    }
    const embed = /!\[\[([^\]|#^]+)/.exec(text.split(/\r?\n/)[line] ?? "");
    if (embed) {
      const file = resolveModelPath(app, embed[1]!.trim(), src.file.path);
      if (file?.extension === "shapes") return file;
    }
  }
  const active = app.workspace.getActiveFile();
  return active instanceof TFile && active.extension === "shapes" ? active : null;
}

export function canConvertFileToBlock(app: App): boolean {
  return targetFile(app) !== null;
}

const SCANNED_EXTENSIONS = new Set(["md", "canvas", "base"]);

const reasonText = (reason: AloneReason): string => t(`conv.reason.${reason}`);

const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*)\s*:/;

/** Schluessel (oder Zeilentext) jeder Zeile des ```3d-Blocks ausser der EINEN Datei-Zeile, dazu ob `#`-Kommentare
 *  darin stehen (sie gingen mit dem Block verloren). Leerzeilen zaehlen nicht, eine unbekannte Schluesselzeile schon. */
function extraBlockKeys(blockText: string): { keys: string[]; comments: boolean } {
  const lines = blockText.split(/\r?\n/);
  const body = lines.slice(1, /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1] ?? "") ? -1 : undefined);
  const extras: string[] = [];
  let fileSeen = false;
  let comments = false;
  for (const raw of body) {
    const line = raw.trim();
    if (line === "") continue;
    if (line.startsWith("#")) {
      comments = true;
      continue;
    }
    const key = KEY_LINE.exec(line)?.[1]!.toLowerCase();
    if (key === "file" || key === undefined) {
      // `key === undefined` ist die Pfad-Kurzform; die erste Datei-Zeile ist der Verweis selbst.
      if (!fileSeen) {
        fileSeen = true;
        continue;
      }
      extras.push(key ?? line);
    } else extras.push(key);
  }
  return { keys: [...new Set(extras)], comments };
}

function refusal(file: TFile, refs: ModelReference[]): string | null {
  const name = file.name;
  const where = (list: ModelReference[]) => [...new Set(list.map((r) => r.notePath))].join(", ");
  if (refs.length === 0) return t("conv.unused", name);
  if (refs.length > 1) {
    return t("conv.multiple", name, refs.length, where(refs));
  }
  const ref = refs[0];
  const at = t("conv.at", ref!.notePath, ref!.from + 1);
  if (ref!.kind === "link") {
    return t("conv.onlyLinked", name, at);
  }
  if (ref!.kind === "block" && ref!.nested) {
    return t("conv.nested3d", name, at);
  }
  if (ref!.kind === "block") {
    const extras = extraBlockKeys(ref!.text);
    if (extras.keys.length > 0) {
      return t("conv.extraKeys", name, at, extras.keys.join(", "));
    }
    if (extras.comments) {
      return t("conv.comments", name, at);
    }
  }
  if (ref!.kind === "embed" && !ref!.alone) {
    if (ref!.aloneReason === "markdown-embed") {
      return t("conv.embedMarkdown", name, at, reasonText("markdown-embed"));
    }
    const reason = ref!.aloneReason ? reasonText(ref!.aloneReason) : t("conv.reason.notAlone");
    return t("conv.embedReason", name, at, reason);
  }
  if (ref!.kind === "embed" && ref!.options) {
    return t("conv.embedOptions", name, at, ref!.options);
  }
  return null;
}

export async function convertFileToBlock(env: ConvertEnv): Promise<boolean> {
  const { app, ports, notice } = env;
  const file = targetFile(app);
  if (!file) {
    notice(t("conv.placeRef"));
    return false;
  }
  try {
    const result = await unpackShapesFile(app, ports, file, (notes) => notice(t("conv.checking", notes)));
    notice(result.message());
    return result.ok;
  } catch (error) {
    notice(error instanceof NoteAlteredError && error.changed ? t("conv.altered", error.message, file.path) : t("conv.convertFailed", file.name, errorMessage(error)));
    return false;
  }
}

function mentionNotice(file: TFile, mentions: { notePath: string; line: number }[]): string {
  const list = mentions.slice(0, 3).map((m) => t("conv.at", m.notePath, m.line + 1)).join("; ");
  const more = mentions.length > 3 ? t("conv.andMore", mentions.length - 3) : "";
  return t("conv.mention", file.name, `${list}${more}`);
}

/** Was mit der Datei passiert, sagt die Obsidian-Einstellung "Deleted files" (trashOption), nicht wir. */
function trashOutcome(app: App): string {
  let option: unknown;
  try {
    option = (app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("trashOption");
  } catch {
    // Eine werfende Einstellungsabfrage darf eine gelungene Umwandlung nicht in eine Fehlermeldung verwandeln.
    option = undefined;
  }
  if (option === "local") return t("conv.trash.local");
  if (option === "system") return t("conv.trash.system");
  return t("conv.trash.other");
}

/** Was der Rueckweg Datei -> Block taete, ohne etwas zu schreiben: der eine Verweis, an dessen Stelle der Block tritt, oder
 *  die Ablehnung. `message` baut den Text erst beim Aufruf, damit das CLI ihn englisch lesen kann. */
export type UnpackPlan = { ok: true; ref: ModelReference } | { ok: false; message: () => string };

/** Der Text zieht um und die Datei verschwindet: mit Ersatzzeichen gelesen, wären ihre Umlaute danach nirgends mehr. */
const notUtf8 = (path: string): { ok: false; message: () => string } => ({ ok: false, message: () => noteNotUtf8Text(path) });

const linkResolver = (app: App) => (link: string, sourcePath: string): string | null => resolveModelPath(app, link, sourcePath)?.path ?? null;

/** `onScan` meldet einen grossen Vault (ueber 300 gelesene Notizen), bevor gelesen wird. */
export async function planFileToBlock(app: App, ports: WritePorts, file: TFile, onScan?: (notes: number) => void): Promise<UnpackPlan> {
  if ((await readUtf8(app, file)) === null) return notUtf8(file.path);
  // Markdown UND Canvas/Base: eine Canvas-Datei oder eine Base kann die Datei einbetten. Gelesen wird
  // von der Platte (read), nicht aus dem Cache: ein veralteter Cache liesse einen Verweis verschwinden.
  const scanned = app.vault.getFiles().filter((f) => SCANNED_EXTENSIONS.has(f.extension.toLowerCase()));
  if (scanned.length > 300) onScan?.(scanned.length);
  // Ungespeichertes Tippen in einer offenen Notiz steht nur im Editor-Puffer, nicht auf der Platte.
  const notes: NoteText[] = await Promise.all(
    scanned.map(async (f) => ({ path: f.path, text: await readNoteText(ports, f.path) })),
  );
  const markdown = notes.filter((n) => /\.md$/i.test(n.path));
  const refs = findModelReferences(markdown, file.path, linkResolver(app));

  const mentions = unaccountedMentions(notes, file.path, refs);
  // Ohne strukturierten Verweis, aber mit einer Erwaehnung (Canvas, Base, Text): "nicht verwendet" waere falsch.
  const refused = (): string | null => (refs.length === 0 && mentions.length > 0 ? mentionNotice(file, mentions) : refusal(file, refs));
  if (refused() !== null) return { ok: false, message: () => refused() ?? "" };

  // Sicherheitsnetz: jede Erwaehnung des Dateinamens, die kein gefundener Verweis ist (Text, gleichnamige
  // Datei woanders, Canvas, Base). Im Zweifel bleibt die Datei, wo sie ist.
  if (mentions.length > 0) return { ok: false, message: () => mentionNotice(file, mentions) };
  const ref = refs[0]!;
  // Auch die Notiz muss UTF-8 sein. Der Schreiber prüft das selbst; hier sagt es schon der Probelauf der CLI.
  if (notes.some((n) => n.path === ref.notePath && n.text.includes("\uFFFD")) && (await ports.isUtf8?.(ref.notePath)) === false) return notUtf8(ref.notePath);
  return { ok: true, ref };
}

/** Ausgang des Rueckwegs. `ok`: die Notiz traegt den Block; `trashed` false, wenn die Datei trotzdem stehen blieb. */
export type UnpackResult =
  | { ok: false; message: () => string }
  | { ok: true; trashed: boolean; ref: ModelReference; message: () => string };

/** Der gemeinsame Rueckweg von Befehl und CLI: planen, den Verweis durch den Block ersetzen, dann die Datei in den Papierkorb. */
export async function unpackShapesFile(app: App, ports: WritePorts, file: TFile, onScan?: (notes: number) => void): Promise<UnpackResult> {
  const plan = await planFileToBlock(app, ports, file, onScan);
  if (!plan.ok) return plan;
  const { ref } = plan;
  // Offene Ansichten der Datei: ungespeicherte Eingaben zuerst auf die Platte (save), sonst zoege der
  // Umzug den veralteten Plattentext in die Notiz und die Eingaben gingen mit dem Papierkorb verloren.
  const leaves = app.workspace.getLeavesOfType(VIEW_TYPE_SHAPES).filter((l) => l.view instanceof ShapesFileView && l.view.file?.path === file.path);
  const views = leaves.map((l) => l.view as ShapesFileView);
  for (const view of views) await view.save();
  const text = await readUtf8(app, file);
  if (text === null) return notUtf8(file.path);
  // Unmittelbar vor dem Schreiben: hat sich die Datei seit dem Lesen geaendert, wuerde der Umzug
  // fremde Aenderungen verlieren.
  if ((await app.vault.read(file)) !== text) return { ok: false, message: () => t("conv.fileChanged", file.name) };
  // Woher die Datei kommt, weiß hier niemand: In der Notiz bleibt ihr Text Text, wie bei „Als Block“ im Fenster.
  const block = shapesBlock(quietMarks(text.replace(/\r\n?/g, "\n")));
  try {
    await replaceLines(ports, ref.notePath, ref.from, ref.to, ref.text, block, undefined, CONFIRMED);
  } catch (error) {
    if (error instanceof BlockChangedError) return { ok: false, message: () => t("conv.noteChangedKept", ref.notePath, file.name) };
    // Nicht bestätigt: Der Block kann trotzdem im Editor stehen. Unten zählt, was auf der Platte steht.
    if (!(error instanceof NoteNotSavedError)) throw error;
  }

  const kept = (message: () => string): UnpackResult => ({ ok: true, trashed: false, ref, message });
  // Die Notiz mit dem neuen Block muss auf der Platte stehen, bevor die Datei geht (ein offener Editor
  // sichert verzoegert). Scheitert das Sichern, bleibt die Datei. Gelesen wird danach die Platte selbst, und der
  // Verweis auf die Datei muss fort sein: Ein gleicher Block weiter unten in der Notiz belegt den Umzug nicht.
  let onDisk: string;
  try {
    await flushNote(app, ref.notePath);
    onDisk = await ports.vault.read(ref.notePath);
  } catch (error) {
    // Die Fehler von `flushNote` sind ganze Sätze über eine Notiz, in die nichts geschrieben wurde; hier steht der Block schon im Editor, es zählt nur der Grund.
    const why = (): string => (error instanceof NoteBusyError ? t("conv.noteBusy") : errorMessage(error instanceof NoteNotSavedError ? (error.cause ?? error) : error));
    return kept(() => t("conv.doneNoteNotSaved", file.name, ref.notePath, why(), file.path));
  }
  const moved = onDisk.replace(/\r\n/g, "\n").includes(block) && findModelReferences([{ path: ref.notePath, text: onDisk }], file.path, linkResolver(app)).length === 0;
  if (!moved) return { ok: false, message: () => t("conv.blockNotInNote", ref.notePath, file.path) };

  // Die Notiz traegt den Block. Aenderte sich die Datei seit dem Lesen, bleibt sie stehen (sonst gingen
  // die Aenderungen mit dem Papierkorb verloren).
  try {
    // Auch Tippen waehrend des Umzugs zaehlt: der Ansichtspuffer muss noch dem gelesenen Text entsprechen.
    if ((await app.vault.read(file)) !== text || views.some((v) => v.getViewData().replace(/^\uFEFF/, "") !== text.replace(/^\uFEFF/, ""))) {
      return kept(() => t("conv.doneFileChanged", file.name, ref.notePath, file.path));
    }
    // Offene Ansicht schliessen, solange die Datei noch existiert: ihr Schlusssichern schreibt dann
    // denselben Text, und kein veralteter Puffer kann die Datei nach dem Papierkorb neu anlegen.
    // Vorher sichern: das Schlusssichern beim Schließen wird nicht abgewartet und darf nach dem Papierkorb nichts mehr zu schreiben haben.
    for (const view of views) await view.save();
    for (const leaf of leaves) leaf.detach();
    await app.fileManager.trashFile(file);
  } catch (error) {
    return kept(() => t("conv.doneTrashFailed", file.name, ref.notePath, errorMessage(error), file.path));
  }
  return { ok: true, trashed: true, ref, message: () => t("conv.done", file.name, ref.notePath, trashOutcome(app)) };
}
