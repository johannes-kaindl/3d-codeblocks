// vendored from obsidian-kit@0.129.0, src/apps/three-d-codeblocks/obsidian/save-image.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Befehl "Save current view as image": legt den aktuellen Frame des aktiven Viewports als PNG im Attachment-Ordner ab
// (Grundlage ist `capturePoster()`, unveraendert). Eine vorhandene Datei bleibt unberuehrt: Kit `createAttachmentFile` nummeriert ueber
// `getAvailablePathForAttachment` und reserviert den Pfad gegen ein gleichzeitiges Anlegen (obsidian-kit 0.114.0), das Plugin ueberschreibt nie.
import { Notice, type App } from "obsidian";
import type { ViewportController } from "../core/active-viewport";
import { exportBaseName } from "../core/shapes/export";
import { dataUrlToBytes } from "../../../kit/data-url";
import { t } from "../strings";
import { errorMessage } from "../../../kit/error-message";
import { createAttachmentFile } from "../../../kit-obsidian/panel-accept";

/** Bytes einer PNG-Data-URL (Kit `dataUrlToBytes`: der Puffer gehoert dem Ergebnis, `.buffer` geht direkt an
 *  `createBinary`); `null` bei fremdem Format. */
function pngBytes(dataUrl: string): ArrayBuffer | null {
  if (!dataUrl.startsWith("data:image/png;base64,")) return null;
  return dataUrlToBytes(dataUrl).buffer as ArrayBuffer;
}

export async function saveViewAsImage(app: App, controller: ViewportController): Promise<void> {
  try {
    const dataUrl = controller.snapshot?.() ?? null;
    if (dataUrl === null) {
      new Notice(t("img.nothing"));
      return;
    }
    const bytes = pngBytes(dataUrl);
    if (bytes === null) {
      new Notice(t("img.noPng"));
      return;
    }
    const sourcePath = app.workspace.getActiveFile()?.path ?? "";
    const fileName = `${exportBaseName({}, controller.label())}.png`;
    const r = await createAttachmentFile(app, { name: fileName, notePath: sourcePath === "" ? null : sourcePath, content: bytes });
    new Notice(r.ok ? t("img.saved", r.path) : t("img.failed", r.message));
  } catch (error) {
    new Notice(t("img.failed", errorMessage(error)));
  }
}
