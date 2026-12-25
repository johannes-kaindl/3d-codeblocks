// vendored from obsidian-kit@0.171.1, src/apps/three-d-codeblocks/core/gltf-inspect.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// GLB-Container pruefen und `extensionsRequired` lesen — pure, ohne three.
//
// Zweck: VOR dem Loader-Aufruf erkennen, ob eine Datei Draco/Meshopt verlangt.
// Draco hat keinen eingebauten Decoder (sein Loader startet fest einen Worker; ein Blob-Worker
// liefe in Obsidian, ist aber nicht gebaut). Ohne diese Pruefung saehe der Nutzer einen
// generischen Parserfehler statt des Grundes.
import { glbJsonText } from "../../../kit/glb-json";

export interface GlbInspection {
  /** Gueltiger GLB-Container mit lesbarem JSON-Chunk. */
  valid: boolean;
  requiredExtensions: string[];
}

export const UNSUPPORTED_EXTENSIONS = [
  // Nur Draco. `EXT_meshopt_compression` stand hier bis 2026-08-30 mit derselben
  // Begruendung ("worker-basiert") — die aber nur fuer Draco stimmt: dessen `DRACOLoader`
  // konstruiert `new Worker(...)` fest verdrahtet, waehrend `MeshoptDecoder` Worker nur
  // auf Zuruf nutzt und sonst synchron im Main-Thread dekodiert (s. `viewer/loaders.ts`).
  "KHR_draco_mesh_compression",
] as const;

const INVALID: GlbInspection = { valid: false, requiredExtensions: [] };

export function inspectGlb(buffer: ArrayBuffer): GlbInspection {
  const text = glbJsonText(buffer);
  if (text === null) return INVALID;

  try {
    const parsed: unknown = JSON.parse(text);
    const required =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { extensionsRequired?: unknown }).extensionsRequired
        : undefined;

    return {
      valid: true,
      requiredExtensions: Array.isArray(required)
        ? required.filter((e): e is string => typeof e === "string")
        : [],
    };
  } catch {
    return INVALID;
  }
}

export function unsupportedRequired(inspection: GlbInspection): string[] {
  return inspection.requiredExtensions.filter((e) =>
    (UNSUPPORTED_EXTENSIONS as readonly string[]).includes(e),
  );
}
