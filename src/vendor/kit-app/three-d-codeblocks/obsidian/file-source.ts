// vendored from obsidian-kit@0.127.1, src/apps/three-d-codeblocks/obsidian/file-source.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Pfadaufloesung und Binaerlesen.
//
// Aufgeloest wird ueber `metadataCache.getFirstLinkpathDest` — also mit exakt der
// Semantik eines Wikilinks (relativ zur Notiz, vault-absolut, Kurzform). Ein eigener
// Aufloesungsweg wuerde sich vom Rest des Vaults unterscheiden und Nutzer ueberraschen.
// Die Zerlegung (Alias, Anker, Prozent-Kodierung, `./`) macht Kit `resolveLinkTarget`; hier bleiben nur die Anführungszeichen
// des Codeblock-Parameters (Syntax des Blocks, nicht des Links, benannte Grenze von `parseLinkTarget`).
import type { App, TFile } from "obsidian";
import { resolveLinkTarget } from "../../../kit-obsidian/resolve-link";

export interface ResolvedModel {
  file: TFile;
  data: ArrayBuffer;
  mtime: number;
}

export function resolveModelPath(app: App, path: string, sourcePath: string): TFile | null {
  const cleaned = stripDecoration(path);
  if (cleaned === "") return null;
  const r = resolveLinkTarget(app, cleaned, sourcePath);
  return r.ok ? r.file : null;
}

export async function readModel(app: App, file: TFile): Promise<ResolvedModel> {
  const data = await app.vault.readBinary(file);
  return { file, data, mtime: file.stat.mtime };
}

function stripDecoration(path: string): string {
  let value = path.trim();
  const quoted =
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"));
  if (quoted && value.length >= 2) value = value.slice(1, -1).trim();
  return value;
}
