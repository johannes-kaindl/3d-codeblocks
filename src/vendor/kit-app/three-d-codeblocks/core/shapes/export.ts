// vendored from obsidian-kit@0.171.1, src/apps/three-d-codeblocks/core/shapes/export.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// glTF-Export einer shapes-Quelle. Pure. Der Export ist eine Ableitung in EINE Richtung:
// `asset.extras.generatedFrom` nennt die Quelle, damit niemand die Datei für sie hält.
import { applyPolicy, DEFAULT_FILENAME_POLICY, type FilenamePolicy, type ReplaceableRule } from "../../../../kit/filename-policy";
import { unquietMarks } from "../../../../kit/quiet-marks";
import { convertShapesText } from "./convert";

const MAX_NAME_LENGTH = 100;

// Zeichenliste und Regeln kommen aus code-kit `filename-policy`; nur das Ersatzzeichen bleibt "-" statt der Standard-
// Ersetzungen: der Export sucht eine vorhandene .gltf über genau diesen Namen (Rückfrage vor dem Überschreiben), andere
// Ersetzungen legten neben jeden früheren Export mit Sonderzeichen im Titel eine zweite Datei.
const DASH_NAMES: FilenamePolicy = {
  ...DEFAULT_FILENAME_POLICY,
  replacements: {
    ...(Object.fromEntries(Object.keys(DEFAULT_FILENAME_POLICY.replacements).map((rule) => [rule, "-"])) as Record<ReplaceableRule, string>),
    "colon-space": "- ",
  },
};

// Ein Name darf nie versteckt (führender Punkt: Obsidian indiziert ihn nicht), leer oder nur
// Ersatzstriche sein; sonst entsteht beim ersten Export eine unsichtbare Datei.
function sanitize(raw: string): string {
  // Der Titel eines Blocks kann das Zeichen tragen, das ihn in der Notiz Text bleiben lässt (`quiet-marks`): in einen Dateinamen gehört es nicht.
  const named = applyPolicy(unquietMarks(raw), DASH_NAMES, "folder");
  if (named.hits.some((hit) => hit.rule === "empty")) return "";
  const cleaned = named.name
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, MAX_NAME_LENGTH)
    .replace(/[.\s]+$/g, "");
  return /^[-\s.]*$/.test(cleaned) ? "" : cleaned;
}

export function exportBaseName(header: { title?: string }, fallback: string): string {
  return sanitize(header.title ?? "") || sanitize(fallback) || "model";
}

export function buildGltfExport(
  text: string,
  generatedFrom: string,
): { ok: true; json: string; title?: string; notes: string[] } | { ok: false; messages: string[] } {
  const result = convertShapesText(unquietMarks(text), { generatedFrom });
  if (!result.ok) return { ok: false, messages: result.messages };
  return { ok: true, json: JSON.stringify(result.gltf), title: result.parsed.header.title, notes: result.notes };
}
