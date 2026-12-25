// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/strings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Übersetzungsfunktion des Plugins. Die Engine ist code-kit `i18n` (EN kanonisch, Fallback en → Schlüssel); die Wörterbücher werden hier beim Laden
// des Moduls registriert, damit jeder Aufrufer (auch ein Test ohne `onload`) Englisch bekommt. Die Sprache setzt `obsidian/app.ts` einmal beim Laden (`initPluginLanguage`).
import { defineStrings, getLang, pickLang, setLang, t, withLang, type Lang } from "../../kit/i18n";
import { DE } from "./texts-de";
import { EN } from "./texts-en";

export const THREE_D_CODEBLOCKS_STRINGS_EN: Record<string, string> = EN;
export const THREE_D_CODEBLOCKS_STRINGS_DE: Record<string, string> = DE;
defineStrings({ en: THREE_D_CODEBLOCKS_STRINGS_EN, de: THREE_D_CODEBLOCKS_STRINGS_DE });

export { getLang, pickLang, setLang, t, withLang, type Lang };
