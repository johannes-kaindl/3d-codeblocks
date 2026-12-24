// vendored from obsidian-kit@0.167.0, src/apps/three-d-codeblocks/core/gltf-uri.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Hinweise zu nicht geladenen Referenzen einer glTF-Datei. Eingeordnet wird eine URI in code-kit `pure/uri-class` (`classifyUri`).
// Pure: kein obsidian-, kein three-Import.

import { t } from "../strings";
import { summarizeList } from "../../../kit/list-summary";

/** Warum eine Referenz nicht geladen wurde. Der Datentyp liegt hier, weil der Text dazu
    hier entsteht — die Obsidian-Seite fuellt ihn nur. */
export interface ResourceProblem {
  uri: string;
  reason: "missing" | "external-blocked" | "outside-vault" | "scheme" | "empty";
}

// Reihenfolge der Zeilen — bewusst fest, damit die Hinweiszeile nicht bei jedem Laden
// anders aussieht. `empty` fehlt absichtlich: eine leere Referenz ist ein Defekt der
// Datei, ueber den der Nutzer nichts entscheiden kann.
const REASON_ORDER = ["missing", "external-blocked", "outside-vault", "scheme"] as const;

const reasonText = (reason: (typeof REASON_ORDER)[number]): string => t(`core.res.${reason}`);

/** Hoechstens so viele Dateinamen je Zeile — ein Modell mit 50 fehlenden Texturen soll
    einen Hinweis erzeugen, keine Textwand. */
const MAX_NAMED = 3;

export function resourceProblemNotes(problems: readonly ResourceProblem[]): string[] {
  const notes: string[] = [];

  for (const reason of REASON_ORDER) {
    const uris = problems.filter((p) => p.reason === reason).map((p) => p.uri);
    if (uris.length === 0) continue;

    const { shown, rest } = summarizeList(uris, MAX_NAMED);
    notes.push(`${reasonText(reason)}: ${shown.join(", ")}${rest > 0 ? t("core.res.andMore", rest) : ""}`);
  }

  return notes;
}
