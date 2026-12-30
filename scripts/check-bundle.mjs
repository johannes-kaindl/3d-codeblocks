// Bundle-Groessenschranke. three.js ist gross und gewollt (Spec §2) — die Schranke
// faengt versehentliche Zusatz-Deps ab, nicht three selbst.
import { readFileSync, statSync } from "node:fs";

// 2026-12-13 von 1200 auf 1300 angehoben (gewollt, Welle 47): 0.20.0 lag bei 1196 KB, gewachsen mit Kit 0.149.0 (Härtung von
// svg-guard und safe-markdown) und der CLI-Anbindung, keine neue Dependency; der nächste Kit-Bump wäre sonst rot.
// 2026-12-24 von 1300 auf 1560 angehoben (gewollt, Welle 50): 1476 KB, davon three 680 KB und Kit samt App rund 795 KB
// (Prompt-Fenster mit Verlauf und Bildern, Skizze, Review je Teil, glTF per Prompt, Anfasser, Shader); keine neue Dependency.
// 2026-12-30 von 1560 auf 1700 angehoben (gewollt, Welle 50): 1621 KB, gewachsen mit Kit 0.173.0 (quiet-code, redact, Meldungen zur
// Einstellungsdatei, Schreibwege), three und die übrigen Abhängigkeiten unverändert.
const LIMIT_KB = 1700;
const sizeKb = statSync("main.js").size / 1024;

if (sizeKb > LIMIT_KB) {
  console.error(`main.js ist ${sizeKb.toFixed(0)} KB — Schranke ${LIMIT_KB} KB.`);
  console.error("Neue Dependency dazugekommen? Sonst Schranke bewusst anheben.");
  process.exit(1);
}
console.log(`main.js: ${sizeKb.toFixed(0)} KB (Schranke ${LIMIT_KB} KB)`);

// CodeMirror gehoert Obsidian: das Bundle muss es per require holen und darf keine eigene Kopie tragen
// (zwei EditorView-Klassen kennen die Erweiterungen des jeweils anderen nicht).
const needle = 'require("@codemirror/view")';
// Laufzeit-Klassennamen ueberleben die Minifizierung (ein Klassenname wie `EditorView` nicht) und stehen im Bundle,
// sobald CodeMirror mitgebuendelt ist.
const forbidden = "cm-scroller";
const bundle = readFileSync("main.js", "utf8");
if (!bundle.includes(needle)) {
  console.error(`main.js enthaelt ${needle} nicht — CodeMirror wird nicht von Obsidian geholt (external vergessen?).`);
  process.exit(1);
}
if (bundle.includes(forbidden)) {
  console.error(`main.js enthaelt "${forbidden}" — eine eigene CodeMirror-Kopie ist im Bundle gelandet (external pruefen).`);
  process.exit(1);
}
console.log("main.js: CodeMirror extern (require vorhanden, kein eigenes CodeMirror)");
