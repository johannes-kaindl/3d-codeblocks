// vendored from obsidian-kit@0.171.1, src/pure/glb-json.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der JSON-Chunk eines GLB-Containers (glTF 2.0, eine Datei): lesen und auf seine Kodierung prüfen, ohne three.
// Aufbau: 12 Byte Kopf (magic "glTF", Version, Länge), dann Chunks mit je 8 Byte Kopf (Länge, Art); der erste Chunk ist JSON. Alles little-endian.
// Herkunft: three-d-codeblocks (`core/gltf-inspect`, `core/gltf-patch`), Welle 50.
import { strictText } from "./strict-text";

export const GLB_MAGIC = 0x46546c67;
export const CHUNK_TYPE_JSON = 0x4e4f534a;
export const GLB_HEADER_BYTES = 12;
export const GLB_CHUNK_HEADER_BYTES = 8;

/** Text des JSON-Chunks — `null` bei jedem Struktur-Defekt. */
export function glbJsonText(buffer: ArrayBuffer): string | null {
  if (buffer.byteLength < GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GLB_MAGIC) return null;
  if (view.getUint32(GLB_HEADER_BYTES + 4, true) !== CHUNK_TYPE_JSON) return null;
  const jsonLength = view.getUint32(GLB_HEADER_BYTES, true);
  const jsonStart = GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES;
  if (jsonLength === 0 || jsonStart + jsonLength > buffer.byteLength) return null;
  return new TextDecoder().decode(new Uint8Array(buffer, jsonStart, jsonLength));
}

/** Ob der JSON-Chunk UTF-8 ist, wie glTF es verlangt. `json` ist sein Text aus `glbJsonText`: der liest zum Anzeigen nachsichtig, geschrieben stünden Ersatzzeichen in den Namen. */
export function glbIsUtf8(buffer: ArrayBuffer, json: string): boolean {
  const start = GLB_HEADER_BYTES + GLB_CHUNK_HEADER_BYTES;
  return !json.includes("\uFFFD") || strictText(buffer.slice(start, start + new DataView(buffer).getUint32(GLB_HEADER_BYTES, true))) !== null;
}
