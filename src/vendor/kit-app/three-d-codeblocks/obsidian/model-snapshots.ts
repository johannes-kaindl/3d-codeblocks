// vendored from obsidian-kit@0.171.0, src/apps/three-d-codeblocks/obsidian/model-snapshots.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Stände der `name.edit.gltf`/`.edit.glb`. Sie liegen in einem EIGENEN Baum (Kit `file-snapshot` je Kennung): der Gesamtdeckel zählt je Baum, ein großes Modell verdrängt so nie
// die Textstände von Notizen und `.shapes`-Dateien, auch nicht beim nächsten Text-Schnappschuss. Ohne Gesamtdeckel (kein Modell verdrängt ein anderes), dafür je Datei nur wenige Stände.
// Grenze: das Zurückholen im Kit sichert den heutigen Stand mit den Vorgaben des Kits (50 MiB über diesen Baum).
import type { App } from "obsidian";
import { snapshotFile } from "../../../kit-obsidian/file-snapshot";
import type { SnapshotBrowserOptions, SnapshotTarget } from "../../../kit-obsidian/snapshot-browser";
import { editFormatFor } from "../core/edit-target";
import { getLang } from "../strings";

export const MODEL_SNAPSHOT_MAX_PER_FILE = 5;

export const modelSnapshotId = (pluginId: string): string => `${pluginId}-models`;

export async function snapshotModel(app: App, pluginId: string, path: string, content: { text: string } | { data: ArrayBuffer }): Promise<boolean> {
  const r = await snapshotFile(app, {
    pluginId: modelSnapshotId(pluginId), path, maxPerFile: MODEL_SNAPSHOT_MAX_PER_FILE, maxTotalBytes: Infinity,
    ...("text" in content ? { content: content.text } : { data: content.data }),
  });
  if (!r.ok) console.warn("[three-d-codeblocks] version before writing not saved:", path, r.message);
  return r.ok;
}

/** „Stände“ einer `.edit.`-Datei: eigener Baum, GLB als Bytes. */
export function modelSnapshotTarget(pluginId: string, editPath: string): Required<SnapshotTarget> {
  return { pluginId: modelSnapshotId(pluginId), path: editPath, binary: editFormatFor(editPath) === "glb" };
}

export function modelBrowserOptions(pluginId: string, editPath: string): SnapshotBrowserOptions {
  return { ...modelSnapshotTarget(pluginId, editPath), strings: { lang: getLang() } };
}
