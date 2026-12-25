// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/styles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import { CHANGE_REVIEW_CSS } from "../../kit-obsidian/change-review";
import { REDLINE_CSS } from "../../kit-obsidian/redline";
import { REVIEW_LIST_CSS } from "../../kit-obsidian/review-list";
import { CHAT_ARCHIVE_CSS } from "../../kit-obsidian/chat-archive-css";
import { PROMPT_IMAGES_CSS } from "../../kit-obsidian/prompt-images";
import { SKETCH_MODAL_CSS } from "../../kit-obsidian/sketch-modal";
import { SKETCH_SURFACE_CSS } from "../../kit-obsidian/sketch-surface";
import { PROMPT_HISTORY_CSS } from "../../kit-obsidian/prompt-history";
import { DROPDOWN_MEASURE_CSS } from "../../kit-obsidian/dropdown-measure";
import { SEGMENTED_CONTROL_CSS } from "../../kit-obsidian/segmented-control";
import { SOURCE_PREVIEW_CSS } from "../../kit-obsidian/source-preview-view";
/** Die eigenen Regeln der App, nur Theme-Variablen (UI-STANDARD §3). Die `styles.css` des Plugins setzt sie mit den CSS-Konstanten der Kit-Bausteine zusammen:
 *  `THREE_D_CODEBLOCKS_CSS` steht vor den Kit-Blöcken, `THREE_D_CODEBLOCKS_PANEL_CSS` nach dem Prompt-Fenster (diese Reihenfolge trägt die Kaskade). */
export const THREE_D_CODEBLOCKS_CSS = DROPDOWN_MEASURE_CSS + SOURCE_PREVIEW_CSS + SEGMENTED_CONTROL_CSS + `
/* 3d-codeblocks — alle Klassen tragen das Praefix 'tdcb-'.
   Nur Obsidian-Theme-Variablen, keine festen Farben (UI-STANDARD §3). */

.tdcb-block {
  position: relative;
  margin: var(--size-4-2) 0;
}

/* 'tdcb-active' sitzt auf 'containerEl' (block-child.ts), nicht auf '.tdcb-block' selbst —
   '.tdcb-block' ist ein Kind-Div von 'buildBox' (render-box.ts). Deshalb Nachfahren-Selektor,
   kein Compound wie bei '.tdcb-block.tdcb-fill' (dort traegt dasselbe Element beide Klassen). */
.tdcb-active .tdcb-stage {
  box-shadow: 0 0 0 3px var(--interactive-accent);
  /* Die eigene Kante mitfaerben: sonst liegt ein neutraler 1px-Rand zwischen Buehne und
     Akzent-Schatten und nimmt ihm die Deutlichkeit. */
  border-color: var(--interactive-accent);
}

/* Der Titel traegt denselben Akzent wie der Rahmen — er ist genau der Text, den die
   Sidebar als Label zeigt ('controller.label()'). Damit beantwortet der Block die Frage
   "bezieht sich die Leiste auf mich?" auch dann, wenn mehrere Etagen untereinander
   stehen und der Rahmen allein nicht zuordenbar ist. Bloecke ohne 'title:' behalten
   nur den Rahmen. */
.tdcb-active .tdcb-title {
  color: var(--text-accent);
  font-weight: var(--font-semibold);
}

.tdcb-title {
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  margin-bottom: var(--size-4-1);
}

/* Wrapper UM die Buehne — traegt die Positionierung fuer die Hover-Toolbar
   (render-box.ts erklaert, warum sie hier haengt und nicht in '.tdcb-stage'). */
.tdcb-viewport {
  position: relative;
  width: 100%;
}

/* Sichtbarer Rahmen um den Viewport, solange der Edit-Modus aktiv ist (Task 10). */
.tdcb-viewport.tdcb-editing {
  outline: 2px solid var(--interactive-accent);
  outline-offset: -2px;
}

.tdcb-stage {
  position: relative;
  width: 100%;
  overflow: hidden;
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-m);
  background: var(--background-primary);
}

.tdcb-stage canvas {
  display: block;
  width: 100%;
  height: 100%;
}

/* Fokusrahmen: ein Klick fokussiert die Flaeche (Pfeiltasten schieben die Ansicht), das muss man sehen. */
.tdcb-stage canvas:focus-visible {
  outline: 2px solid var(--interactive-accent);
  outline-offset: -2px;
}

/* Abspielleiste eines animierten Modells, unten links; immer sichtbar (sonst fände sie niemand). */
.tdcb-anim {
  position: absolute;
  bottom: var(--size-4-2);
  left: var(--size-4-2);
  display: flex;
  gap: var(--size-4-1);
  padding: var(--size-4-1);
  border-radius: var(--radius-s);
  background-color: var(--background-secondary);
}

.tdcb-anim.tdcb-hidden {
  display: none;
}

/* Embed: Schalter Modell | Text | Geteilt, Text nur lesend. */
.tdcb-embed-bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-4-2);
  align-items: center;
  margin-bottom: var(--size-4-1);
}

.tdcb-embed-text {
  overflow: auto;
  border: 1px solid var(--background-modifier-border);
  border-radius: var(--radius-m);
}

.tdcb-embed-text pre {
  margin: 0;
  padding: var(--size-4-2);
  font-size: var(--font-ui-smaller);
  user-select: text;
}

.tdcb-embed-text.tdcb-hidden,
.tdcb-viewport.tdcb-hidden {
  display: none;
}

/* Geteilt: nebeneinander, bei schmaler Breite untereinander. Leiste und Meldungen bleiben in voller Breite. */
.tdcb-block.tdcb-split {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-4-2);
}

.tdcb-block.tdcb-split > * {
  flex: 1 1 100%;
  min-width: 0;
}

.tdcb-block.tdcb-split > .tdcb-viewport,
.tdcb-block.tdcb-split > .tdcb-embed-text {
  flex: 1 1 16rem;
}

/* Shader-Fläche (.tdcb-stage canvas gibt die Größe) und Compiler-Meldung mit Quellzeile. */
.tdcb-shader-canvas {
  cursor: crosshair;
  touch-action: none;
}

.tdcb-shader-error {
  white-space: pre-wrap;
  font-family: var(--font-monospace);
  font-size: var(--font-ui-smaller);
}

.tdcb-stage.tdcb-hidden {
  display: none;
}

/* FileView: die Buehne fuellt das ganze Pane. Der Viewport-Wrapper muss den Flex-Platz
   zuerst an sich nehmen ('flex: 1') und ihn dann selbst als Flex-Container an die
   Buehne weiterreichen — sonst bliebe die Buehne auf ihrer Inhaltshoehe stehen. */
.tdcb-block.tdcb-fill {
  height: 100%;
  margin: 0;
  display: flex;
  flex-direction: column;
}
.tdcb-block.tdcb-fill .tdcb-viewport {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.tdcb-block.tdcb-fill .tdcb-stage {
  flex: 1;
  border: none;
  border-radius: 0;
}
/* Die Flaeche darf nie GROESSER werden als der Platz, den ihr das Pane gibt. Flex-Items haben 'min-height:
   auto'; die Zeichenflaeche (Canvas) traegt ihre Puffergroesse (CSS-Groesse x Pixeldichte) als Eigengroesse
   und wuerde Viewport und Buehne darueber hinaus aufblaehen — das Modell sass dann in der Mitte einer
   Flaeche, die unten ueber das sichtbare Pane hinausragt. Deshalb: Kette mit 'min-height: 0', und der Canvas
   liegt absolut in der Buehne und liefert ihr keine Groesse. Der Block-Pfad (feste Pixelhoehe) braucht das nicht. */
.tdcb-block.tdcb-fill .tdcb-viewport {
  min-height: 0;
}
.tdcb-block.tdcb-fill .tdcb-stage {
  min-height: 0;
  position: relative;
}
.tdcb-block.tdcb-fill .tdcb-stage canvas {
  position: absolute;
  top: 0;
  left: 0;
}

.tdcb-poster {
  width: 100%;
  height: 100%;
  object-fit: contain;
  cursor: pointer;
}

.tdcb-play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  background: var(--background-modifier-hover);
  font-size: var(--font-ui-small);
  cursor: pointer;
}

.tdcb-message {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  padding: var(--size-4-2);
  font-size: var(--font-ui-small);
  /* Text immer --text-normal, nie eine Signalfarbe auf einer Signalflaeche —
     --text-error auf --background-modifier-error verschmilzt (beide rot). Der
     Fehler wird stattdessen ueber den linken Border-Akzent getragen. */
  color: var(--text-normal);
  background: var(--background-secondary);
  border-radius: var(--radius-s);
}

.tdcb-message-error {
  border-left: 3px solid var(--text-error);
}

.tdcb-message-info {
  color: var(--text-muted);
  border-left: 3px solid var(--background-modifier-border);
}

/* Empty-State (UI-STANDARD §8): kurzer Text, nur Theme-Variablen. Dient dem Block (leerer
   shapes-Text) und der Sidebar (control-panel.ts). */
.tdcb-empty {
  padding: var(--size-4-3) var(--size-4-2);
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  text-align: center;
}

.tdcb-hint {
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
  padding: var(--size-4-1) var(--size-4-2);
}

.tdcb-spinner {
  width: 1em;
  height: 1em;
  border: 2px solid var(--background-modifier-border);
  border-top-color: var(--text-accent);
  border-radius: 50%;
  animation: tdcb-spin 0.8s linear infinite;
}

@keyframes tdcb-spin {
  to {
    transform: rotate(360deg);
  }
}

/* "Es gibt gespeicherte, noch nicht uebernommene Edits" (Smoke-#5-Befund). Oben LINKS,
   weil oben rechts die Hover-Toolbar sitzt — und dauerhaft sichtbar statt bei Hover:
   es ist ein Zustandshinweis, kein Bedienelement. 'pointer-events: none', damit er
   Orbit-Drags im Viewport nicht abfaengt. */
.tdcb-badge {
  position: absolute;
  top: var(--size-4-2);
  left: var(--size-4-2);
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--size-4-1);
  padding: var(--size-4-1) var(--size-4-2);
  border-radius: var(--radius-s);
  background-color: var(--background-secondary);
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
  pointer-events: none;
}

.tdcb-badge-icon {
  display: flex;
  align-items: center;
}

.tdcb-badge-icon svg {
  width: var(--icon-s);
  height: var(--icon-s);
}

.tdcb-toolbar {
  position: absolute;
  top: var(--size-4-2);
  right: var(--size-4-2);
  display: flex;
  gap: var(--size-4-1);
  padding: var(--size-4-1);
  border-radius: var(--radius-s);
  background-color: var(--background-secondary);
  opacity: 0;
  transition: opacity 120ms ease-in-out;
}

.tdcb-block:hover .tdcb-toolbar,
.tdcb-toolbar:focus-within {
  opacity: 1;
}

/* Ohne Hover (Touch) bliebe die Leiste sonst unerreichbar. */
@media (hover: none) {
  .tdcb-toolbar {
    opacity: 1;
  }
}

.tdcb-toolbar-button {
  display: flex;
  align-items: center;
  padding: var(--size-4-1);
}

/* Aktiver Move-/Scale-Modus im Edit-Werkzeugsatz (Task 10). */
.tdcb-toolbar-button.is-active {
  color: var(--interactive-accent);
}

.tdcb-panel-presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--size-4-1);
  margin-bottom: var(--size-4-3);
}

.tdcb-panel-actions {
  display: flex;
  flex-wrap: wrap; /* deutsche Beschriftungen sind länger: in der schmalen Seitenleiste rutscht der dritte Knopf in die nächste Zeile, statt rechts abgeschnitten zu werden */
  gap: var(--size-4-2);
}

.tdcb-panel-label {
  margin-bottom: var(--size-4-2);
  color: var(--text-muted);
}

/* Edit-Sektion im Sidebar-Panel (Task 11) -- Modus-Buttons und die zwei Zeilen
   Position/Scale teilen sich dasselbe Zeilen-Layout wie '.tdcb-panel-actions'. */
.tdcb-panel-edit {
  margin-top: var(--size-4-3);
}

.tdcb-panel-edit-modes,
.tdcb-panel-edit-row {
  display: flex;
  gap: var(--size-4-1);
  margin-bottom: var(--size-4-1);
}

.tdcb-panel-edit-label {
  margin-bottom: var(--size-4-1);
  color: var(--text-muted);
}

.tdcb-panel-edit input[type="number"] {
  width: 5em;
}

/* .shapes-Dateiansicht: Schalter-Leiste, Text- und Modell-Pane (Spec Modell per Prompt § 5.1); Gerüst aus SOURCE_PREVIEW_CSS. */
.tdcb-shapes-view .okit-sp-bar {
  padding: var(--size-4-2);
  border-bottom: 1px solid var(--background-modifier-border);
}
.tdcb-shapes-summary {
  margin-left: var(--size-4-2);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
}
.tdcb-shapes-view .okit-sp-body {
  gap: 0;
  /* Sichtbarer unterer Abschluss der ganzen Fläche (Text, Modell, Split). */
  overflow: hidden;
  border-bottom: var(--divider-width) solid var(--divider-color);
}
/* Der Editor sitzt oben im Pane und ist so hoch wie sein Text, nicht gestreckt. */
.tdcb-shapes-text > * {
  flex: 0 1 auto;
}
/* Der Editor ist ein umrahmtes Feld mit eigenem Hintergrund: Rand und Flaeche sagen, wo er endet (UI-STANDARD
   §8, nur Theme-Variablen). Das Pane drumherum hat etwas Luft, damit der Rahmen nie am Rand klebt. */
.tdcb-shapes-text {
  padding: var(--size-4-2);
  box-sizing: border-box;
}
.tdcb-shapes-text .cm-editor {
  /* So hoch wie der Text (Zeilen x Zeilenhoehe + Padding + Rahmen), nach oben von der Hoehe des Panes begrenzt;
     darueber scrollt der Editor INNEN (.cm-scroller). Das Pane selbst bleibt voll hoch (Split: das Modell
     daneben bleibt so hoch wie die Flaeche), der Editor sitzt oben darin. */
  height: auto;
  max-height: 100%;
  box-sizing: border-box;
  border: var(--border-width) solid var(--background-modifier-border);
  border-radius: var(--radius-s);
  background: var(--background-primary);
}
/* Mindesthoehe etwa drei Zeilen, damit eine leere Datei nicht zu einer Linie wird. 1.4em ist die Zeilenhoehe der
   Editorzeilen, die Mindesthoehe folgt also der Schrift ohne feste Pixel. Nur EINE Deklaration: der Store-Lint meldet
   eine doppelte Eigenschaft im selben Block („Unexpected duplicate min-height“), auch als Rueckfall vor '3lh'. */
.tdcb-shapes-text .cm-content {
  min-height: calc(3 * 1.4em);
}
/* Der Editor der Dateiansicht hat einen durchgezogenen 1-px-Rand. CodeMirrors Basisthema setzt auf einen fokussierten
   Editor 'outline: 1px dotted #212121' (node_modules/@codemirror/view, buildTheme "&.cm-focused"): das sah wie ein
   gepunkteter Rand aus. Ersatz: kein Outline, der Rand selbst nimmt die Akzentfarbe an (Fokus bleibt erkennbar). */
.tdcb-shapes-text .cm-editor.cm-focused {
  outline: none;
  border-color: var(--interactive-accent);
}
/* Split: eine deutliche Trennlinie zwischen Editor und Modell. */
.tdcb-shapes-view .okit-sp-body[data-mode="split"] > .tdcb-shapes-text {
  border-right: var(--divider-width) solid var(--divider-color);
}
/* Fehlerzeilen: Farbe ist nur ein Kanal. Zweiter Kanal = Linienform (durchgezogen 2 px gegen
   gepunktet 1 px) unter der Zeile und ein linker Balken (durchgezogen gegen gepunktet); die Meldung steht
   zusaetzlich als Text in der Zusammenfassung der Schalter-Leiste (Tastatur/Touch).
   Die Linie ist ein 'border-bottom', keine Unterstreichung per 'text-decoration' mit Linienform und Farbe: der
   Store-Lint meldet die mehrwertige Form als „only partially supported“ (Eigenschaft tauschen, nicht Schreibweise
   zerlegen). */
.tdcb-issue-line {
  border-left: var(--size-4-1) solid transparent;
}
.tdcb-issue-line.is-error {
  background: rgba(var(--color-red-rgb), 0.15);
  border-left-style: solid;
  border-left-color: var(--color-red);
  border-bottom: 2px solid var(--color-red);
}
.tdcb-issue-line.is-warning {
  background: rgba(var(--color-yellow-rgb), 0.15);
  border-left-style: dotted;
  border-left-color: var(--color-yellow);
  border-bottom: 1px dotted var(--color-yellow);
}
.tdcb-play:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: -2px; }
`;

export const THREE_D_CODEBLOCKS_PANEL_CSS = `
/* Was dem Prompt-Panel dieses Plugins gehört (die Änderungsliste einer Runde; Station 5): Theme-Variablen. */
.tdcb-prompt-diff-heading { font-size: var(--font-ui-smaller); color: var(--text-muted); }
/* Prüfliste (Kit review-list): der Kommentar einer Karte steht unter dem Redline, Zeilenumbrüche bleiben. */
.tdcb-card-comment { color: var(--text-muted); font-size: var(--font-ui-small); white-space: pre-wrap; }
.tdcb-card-comment-label { font-weight: var(--font-semibold); }
/* Die Antwort ist eine JSON-Zeile ohne Leerzeichen: 'white-space: pre-wrap' (Kit-Tail) bricht nur an Leerzeichen, die Zeile lief rechts aus
   dem Panel (Bild pp11-endlage, Welle 23). Der Umbruch gilt fuer Tail und gerenderten Block, das Kit-CSS bleibt wortgleich. */
.okit-prompt-panel-stream .okit-stream-tail, .okit-prompt-panel-stream .okit-stream-block { overflow-wrap: anywhere; }
`
  // Prüf-Dialog vor dem Überschreiben (`change-review`).
  + [REVIEW_LIST_CSS, REDLINE_CSS, CHANGE_REVIEW_CSS, CHAT_ARCHIVE_CSS, PROMPT_HISTORY_CSS, PROMPT_IMAGES_CSS, SKETCH_MODAL_CSS, SKETCH_SURFACE_CSS].join("");
