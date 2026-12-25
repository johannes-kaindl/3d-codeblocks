// vendored from obsidian-kit@0.171.0, src/apps/three-d-codeblocks/obsidian/shapes-export.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl "Export shapes model as glTF": Quelle ist der ```shapes-Block unter dem Cursor
// oder die aktive .shapes-Datei. Ziel ist der Attachment-Ordner; eine vorhandene Datei
// wird nur nach Rückfrage überschrieben — nie still, und nie als "Tisch 1.gltf"-Kette.
import { joinVaultPath, vaultDirname } from "../../../kit/vault-path";
import { Notice, TFile, type App } from "obsidian";
import { buildGltfExport, exportBaseName } from "../core/shapes/export";
import { capList } from "../core/shapes/convert";
import { findFenceAt } from "../../../kit/fences";
import { t } from "../strings";
import { errorMessage } from "../../../kit/error-message";
import { createExclusive } from "../../../kit-obsidian/path-reservation";
import { readUtf8 } from "../../../kit-obsidian/read-utf8";
import { noteNotUtf8Text } from "../../../kit-obsidian/write-ports";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";

interface Source {
  text: string;
  fallbackName: string;
  sourcePath: string;
  generatedFrom: string;
}

async function findSource(app: App): Promise<Source | null> {
  // Eine aktive .shapes-Datei geht vor dem Block unter dem Cursor der Notiz daneben.
  const main = app.workspace.getActiveFile()?.extension === "shapes" ? null : mainMarkdownView(app);
  if (main?.editor) {
    const fence = findFenceAt(main.editor.getValue(), main.editor.getCursor().line);
    if (fence?.lang === "shapes") {
      if ((await readUtf8(app, main.file, main.editor.getValue())) === null) throw new Error(noteNotUtf8Text(main.file.path));
      return {
        text: fence.body,
        fallbackName: main.file.basename,
        sourcePath: main.file.path,
        generatedFrom: `${main.file.path} (shapes code block)`,
      };
    }
  }
  const file = app.workspace.getActiveFile();
  if (file instanceof TFile && file.extension === "shapes") {
    const text = await readUtf8(app, file);
    if (text === null) throw new Error(noteNotUtf8Text(file.path));
    return { text, fallbackName: file.basename, sourcePath: file.path, generatedFrom: file.path };
  }
  return null;
}

// Zeilen, die der Export weggelassen oder nur teilweise uebernommen hat, gehoeren in die
// Erfolgsmeldung — sonst haelt man ein unvollstaendiges Modell fuer das ganze.
function exportedNotice(path: string, notes: string[]): string {
  if (notes.length === 0) return t("export.done", path);
  return t("export.doneWithNotes", path, notes.length, capList(notes, 3).join("; "));
}

export async function exportShapesAsGltf(app: App, confirm: (message: string) => Promise<boolean>): Promise<void> {
  try {
    await runExport(app, confirm);
  } catch (error) {
    new Notice(t("export.failed", errorMessage(error)));
  }
}

/** Wohin der Export ginge, ohne etwas zu schreiben. `pathFor` ist die Pfadvergabe fuer Anhaenge: die Oberflaeche fragt Obsidian
 *  (`getAvailablePathForAttachment`, legt den Anhangordner an), ein Probelauf fragt ohne diese Nebenwirkung (Kit `peekAttachmentPath`);
 *  `null` heisst, der Pfad ist so nicht zu sagen. */
export type ExportTarget =
  | { kind: "new"; path: string }
  | { kind: "exists"; file: TFile }
  /** Am Zielpfad liegt ein Ordner. */
  | { kind: "folder"; path: string }
  /** Der Name ist belegt, aber keine Datei dazu zu finden. */
  | { kind: "taken"; path: string }
  | { kind: "unknown" };

export async function locateExportTarget(
  app: App,
  fileName: string,
  sourcePath: string,
  pathFor: (fileName: string, sourcePath: string) => Promise<string | null>,
): Promise<ExportTarget> {
  const freePath = await pathFor(fileName, sourcePath);
  if (freePath === null) return { kind: "unknown" };
  const wanted = joinVaultPath(vaultDirname(freePath), fileName);
  // `getAbstractFileByPath`: ein Ordner am Zielpfad muss erkannt werden (Ergebnis `folder`).
  let target = app.vault.getAbstractFileByPath(wanted);

  if (target && !(target instanceof TFile)) return { kind: "folder", path: wanted };
  // freePath ist nummeriert, wenn der Name belegt ist. Findet der exakte Pfad nichts (Groß-/
  // Kleinschreibung auf macOS), wird der Treffer ohne Rücksicht auf die Schreibweise gesucht.
  if (!target && freePath !== wanted) {
    const lower = wanted.toLowerCase();
    target = app.vault.getFiles().find((f) => f.path.toLowerCase() === lower) ?? null;
    if (!target) return { kind: "taken", path: wanted };
  }
  return target instanceof TFile ? { kind: "exists", file: target } : { kind: "new", path: wanted };
}

/** Legt die Exportdatei an und überschreibt nie; `false`: der Pfad gilt inzwischen als belegt, nichts geschrieben. */
export async function createExportFile(app: App, path: string, json: string): Promise<boolean> {
  // Belegt (auch reserviert): der Nutzer entscheidet beim nächsten Export über das Überschreiben.
  return (await createExclusive(app, path, json)) !== null;
}

export function exportFileName(title: string | undefined, fallbackName: string): string {
  return `${exportBaseName(title === undefined ? {} : { title }, fallbackName)}.gltf`;
}

async function runExport(app: App, confirm: (message: string) => Promise<boolean>): Promise<void> {
  const source = await findSource(app);
  if (!source) {
    new Notice(t("export.noSource"));
    return;
  }
  const built = buildGltfExport(source.text, source.generatedFrom);
  if (!built.ok) {
    new Notice(t("export.nothing", capList(built.messages, 5).join(" ")));
    return;
  }

  const fileName = exportFileName(built.title, source.fallbackName);
  const target = await locateExportTarget(app, fileName, source.sourcePath, (name, from) => app.fileManager.getAvailablePathForAttachment(name, from));
  // `unknown` kommt nur von einer Pfadvergabe, die passen darf; die der Oberfläche liefert immer einen Pfad.
  if (target.kind === "unknown") throw new Error("no attachment path");
  if (target.kind === "folder") {
    new Notice(t("export.isFolder", target.path));
    return;
  }
  if (target.kind === "taken") {
    new Notice(t("export.taken", target.path));
    return;
  }

  if (target.kind === "exists") {
    if (!(await confirm(t("export.overwrite", target.file.path)))) return;
    await app.vault.modify(target.file, built.json);
    new Notice(exportedNotice(target.file.path, built.notes));
    return;
  }
  if (!(await createExportFile(app, target.path, built.json))) {
    new Notice(t("export.taken", target.path));
    return;
  }
  new Notice(exportedNotice(target.path, built.notes));
}
