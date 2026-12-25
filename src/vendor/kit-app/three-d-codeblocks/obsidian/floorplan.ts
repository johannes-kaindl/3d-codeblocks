// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/obsidian/floorplan.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl „Grundriss als 3D-Modell“: Quelle ist der ```svg-studio-/```svg-Block unter dem Cursor oder eine .svg-Datei. Ergebnis ist IMMER eine neue .shapes-Datei im
// Anhangordner (die Quelle und die Notiz bleiben unberührt); eine vorhandene Datei wird nie überschrieben.
import { Notice, TFile, type App } from "obsidian";
import { floorplanToShapes } from "../core/shapes/floorplan";
import { exportBaseName } from "../core/shapes/export";
import { t } from "../strings";
import { findFenceAt } from "../../../kit/fences";
import { errorMessage } from "../../../kit/error-message";
import { createExclusive } from "../../../kit-obsidian/path-reservation";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";

const FENCE_LANGS = new Set(["svg-studio", "svg"]);

interface FloorplanSource {
  read(): Promise<string>;
  name: string;
  sourcePath: string;
}

/** Die Quelle, die der Befehl ohne Datei-Angabe nähme: eine aktive .svg-Datei geht vor dem Block unter dem Cursor der Notiz daneben. */
export function findFloorplanSource(app: App): FloorplanSource | null {
  const active = app.workspace.getActiveFile();
  if (active instanceof TFile && active.extension === "svg") return floorplanFile(app, active);
  const main = mainMarkdownView(app);
  if (!main?.editor) return null;
  const fence = findFenceAt(main.editor.getValue(), main.editor.getCursor().line);
  if (fence === null || !FENCE_LANGS.has(fence.lang)) return null;
  return { read: async () => fence.body, name: main.file.basename, sourcePath: main.file.path };
}

export function floorplanFile(app: App, file: TFile): FloorplanSource {
  return { read: () => app.vault.cachedRead(file), name: file.basename, sourcePath: file.path };
}

export async function floorplanToModel(app: App, source: FloorplanSource): Promise<void> {
  try {
    const built = floorplanToShapes(await source.read(), source.name);
    if (!built.ok) {
      new Notice(t(built.reason === "no-svg" ? "floorplan.noSvg" : "floorplan.noWalls"));
      return;
    }
    const path = await app.fileManager.getAvailablePathForAttachment(`${exportBaseName({ title: source.name }, "floorplan")}.shapes`, source.sourcePath);
    const file = await createExclusive(app, path, `${built.text}\n`);
    if (file === null) {
      new Notice(t("floorplan.taken", path));
      return;
    }
    new Notice(t("floorplan.done", built.walls, path));
    await app.workspace.getLeaf(true).openFile(file);
  } catch (error) {
    new Notice(t("floorplan.failed", errorMessage(error)));
  }
}
