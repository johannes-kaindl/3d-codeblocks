#!/usr/bin/env node
// Erzeugt styles.css aus den vendorten CSS-Konstanten (eigene Regeln der App und Kit-Bausteine). Das Kit injiziert kein CSS.
// Aufruf: `npm run styles` (nach jedem Neu-Vendoring); `tests/wiring.test.ts` vergleicht styles.css damit. Die Konstanten sind reine Literale (Kit-Wächter), deshalb genügt der Text zwischen den Backticks.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Die Reihenfolge trägt die Kaskade: die Regeln der App zuerst, die Regeln der App zum Prompt-Fenster nach dem Fenster selbst.
const SOURCES = [
  ["src/vendor/kit-obsidian/dropdown-measure.ts", "DROPDOWN_MEASURE_CSS"],
  ["src/vendor/kit-obsidian/source-preview-view.ts", "SOURCE_PREVIEW_CSS"],
  ["src/vendor/kit-obsidian/code-editor.ts", "CODE_EDITOR_CSS"],
  ["src/vendor/kit-app/three-d-codeblocks/styles.ts", "THREE_D_CODEBLOCKS_CSS"],
  ["src/vendor/kit-obsidian/stream-area.ts", "STREAM_AREA_CSS"],
  ["src/vendor/kit-obsidian/copy-button.ts", "COPY_BUTTON_CSS"],
  ["src/vendor/kit-obsidian/version-list.ts", "VERSION_LIST_CSS"],
  ["src/vendor/kit-obsidian/redline.ts", "REDLINE_CSS"],
  ["src/vendor/kit-obsidian/segmented-control.ts", "SEGMENTED_CONTROL_CSS"],
  ["src/vendor/kit-obsidian/review-list.ts", "REVIEW_LIST_CSS"],
  ["src/vendor/kit-obsidian/change-review.ts", "CHANGE_REVIEW_CSS"],
  ["src/vendor/kit-obsidian/prompt-text.ts", "PROMPT_TEXT_CSS"],
  ["src/vendor/kit-obsidian/snapshot-browser.ts", "SNAPSHOT_BROWSER_CSS"],
  ["src/vendor/kit-obsidian/prompt-panel.ts", "PROMPT_PANEL_CSS"],
  ["src/vendor/kit-obsidian/chat-host.ts", "CHAT_HOST_CSS"],
  ["src/vendor/kit-app/three-d-codeblocks/styles.ts", "THREE_D_CODEBLOCKS_PANEL_CSS"],
  ["src/vendor/kit-obsidian/status-indicator.ts", "STATUS_INDICATOR_CSS"],
  ["src/vendor/kit-obsidian/settings-overview.ts", "SETTINGS_OVERVIEW_CSS"],
  ["src/vendor/kit-obsidian/endpoint-list.ts", "ENDPOINT_LIST_CSS"],
  ["src/vendor/kit-obsidian/collapsible.ts", "COLLAPSIBLE_CSS"],
  ["src/vendor/kit-obsidian/request-section.ts", "REQUEST_SECTION_CSS"],
  ["src/vendor/kit-obsidian/thinking-control.ts", "THINKING_CONTROL_CSS"],
  ["src/vendor/kit-obsidian/model-bar.ts", "MODEL_BAR_CSS"],
  ["src/vendor/kit-obsidian/confirm.ts", "MODAL_TITLE_CSS"],
  ["src/vendor/kit-obsidian/setting-status.ts", "SETTING_STATUS_CSS"],
  ["src/vendor/kit-obsidian/chat-archive-css.ts", "CHAT_ARCHIVE_CSS"],
  ["src/vendor/kit-obsidian/prompt-history.ts", "PROMPT_HISTORY_CSS"],
  ["src/vendor/kit-obsidian/prompt-images.ts", "PROMPT_IMAGES_CSS"],
  ["src/vendor/kit-obsidian/sketch-modal.ts", "SKETCH_MODAL_CSS"],
  ["src/vendor/kit-obsidian/sketch-surface.ts", "SKETCH_SURFACE_CSS"],
  ["src/vendor/kit-obsidian/setting-body-host.ts", "SETTING_BODY_HOST_CSS"],
];

/** Wert einer CSS-Konstante samt Verkettung (`A + B + \`…\` + C`): Namen werden über die Importe der Datei aufgelöst. */
function resolve(file, name, used) {
  const src = readFileSync(join(ROOT, file), "utf8");
  const head = new RegExp(`export const ${name}(?::\\s*string)? = `).exec(src);
  if (!head) throw new Error(`${name} fehlt in ${file}`);
  const part = /\s*(?:`([^`]*)`|([A-Z][A-Z0-9_]*))\s*(\+)?/y;
  part.lastIndex = head.index + head[0].length;
  let out = "";
  for (;;) {
    const m = part.exec(src);
    if (!m) throw new Error(`${name} in ${file} ist nicht lesbar`);
    if (m[1] !== undefined) out += m[1];
    else {
      const from = new RegExp(`import \\{[^}]*\\b${m[2]}\\b[^}]*\\} from "([^"]+)"`).exec(src);
      if (!from) throw new Error(`Import von ${m[2]} fehlt in ${file}`);
      used.add(m[2]);
      out += resolve(join(dirname(file), `${from[1]}.ts`), m[2], used);
    }
    if (!m[3]) return out;
  }
}

export function buildStyles() {
  const inlined = new Set();
  const resolved = SOURCES.map(([file, name]) => ({ file, name, css: resolve(file, name, inlined) }));
  // Was schon in einer Verkettung steckt, steht nicht ein zweites Mal als eigener Block da.
  const blocks = resolved.filter(({ name }) => !inlined.has(name)).map(({ file, name, css }) => `/* ── ${name} (${file}) ── */\n${css.trim()}`);
  return `/* Erzeugt von scripts/build-styles.mjs aus den vendorten CSS-Konstanten — nicht hier ändern, die Quelle liegt in obsidian-kit. Nur Theme-Variablen (UI-STANDARD §3). */\n\n${blocks.join("\n\n")}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writeFileSync(join(ROOT, "styles.css"), buildStyles());
