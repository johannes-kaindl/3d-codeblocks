/**
 * GUI-Smoke-Treiber — fährt die Checkliste aus `docs/SMOKE.md` gegen ein **laufendes**
 * Obsidian statt von Hand.
 *
 * Warum getrackt (CORE-TEST-02 b): Am 2026-07-30 lief dieser Smoke schon einmal — mit
 * einem Treiber, der nur im Session-Scratchpad lag. Er fand den three-r169-`dispose()`-
 * Fehler, den 395 grüne Tests und fünf Hand-Smokes nicht sahen, und war beim nächsten
 * Mal trotzdem weg. Ein Werkzeug, das nur einmal existiert, ist keine Praxis.
 *
 * Was er prüft, das Unit-Tests strukturell nicht können: echtes WebGL, echtes
 * Live-Preview-DOM, echte Theme-Variablen, echter Lebenszyklus — die Naht zum Host.
 *
 * ## Voraussetzung
 *
 * Obsidian läuft als **Zweitinstanz** mit eigenem Profil und eigenem Debug-Port (die reguläre Instanz
 * fasst der Treiber nie an; `--port` ist Pflicht):
 *
 * Lauf: `tools/obsidian-cdp/messlauf.sh` (Dach, README § Messlauf in einem Aufruf) startet die Zweitinstanz, hält den Lock (`--exclusive focus`, davor, mit `export`)
 * und räumt auf; das Rezept steht nur dort. Für diesen Treiber: `REPO=3d-codeblocks OHNE_SETUP=1`.
 *
 * Vertrauensdialog und Restricted Mode erledigt `bereiteInstanzVor` im Treiber.
 *
 * Dann, mit deployter Plugin-Version (`npm run deploy`):
 *
 * Der Treiber baut den Staging-Vault vor dem Lauf aus dem Fixture (`buildVault`, nur fuer den eigenen Vault; `--ohne-fixture`
 * schaltet es ab) und laedt das Plugin mit `ladePluginNeu` neu.
 *
 * ```bash
 * npm run smoke:gui -- --port <port> --vault 3d-codeblocks
 * npm run smoke:gui -- --port <port> --model weltmodell/3d/eg.gltf --keep
 * npm run smoke:gui -- --section basis --vault outpost-worldbuilding
 * npm run smoke:gui -- --port <port> --lang de    # Zweitinstanz mit --lang=de gestartet: das Plugin bleibt deutsch (sonst setzt der Treiber en). Texte, die der Treiber auf Englisch vergleicht, werden dann rot.
 * SMOKE_SHOT_DIR=<ordner> (oder SMOKE_BREITE=1 ohne Bild) npm run smoke:gui -- ...  # Sprachprobe: Bilder (pp2, pp23, sh14, ...) und die Zeilen „[Breite] …“ (abgeschnitten/umgebrochen) im Log
 * ```
 *
 * ⚠️ Ein Handgriff, der beim Start regelmaessig Zeit kostet:
 * - Bei mehreren offenen Fenstern verlangt der Treiber `--vault <name>` und bricht sonst ab
 *   (mit Ansage — er raet das Fenster nicht).
 *
 * ⚠️ Chromium drosselt das Rendering nicht-fokussierter Fenster: ohne `Page.bringToFront`
 * bleibt die View leer und man debuggt ein Phantom (CORE-TEST-02).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { loadavg } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";

import { cameraFloorGltf, groundFloorGltf, coloredCubeObj, cube3mf, dracoDeclaredGlb, octahedronPly, spherePcd, sphereXyz, towerGcode } from "../docs/images/fixture/make-models.mjs";
import { readChangesAnswer, readPartsAnswer } from "../src/vendor/kit-app/three-d-codeblocks/core/shapes/protocol";
import { LLM_CONNECTION_STRINGS_DE, LLM_CONNECTION_STRINGS_EN } from "../src/vendor/kit-obsidian/llm-connection-strings";
import {
  AbbruchAusnahme,
  Cdp,
  attachTo,
  beimAbbruch,
  clearNotices,
  bereiteInstanzVor,
  clickReal,
  closeExtraLeaves,
  entferneFakeManager,
  installFakeManager,
  istAbgebrochen,
  ladePluginNeu,
  notices,
  oeffnePluginEinstellungen,
  openNote as openNoteViaBridge,
  pollUntil,
  reopenNote,
  requireVisible,
  schliesseDialog,
  schliesseEinstellungen,
  setPluginSetting,
  vaultName,
} from "../../../tools/obsidian-cdp/cdp.js";
import { type Bilanz, createBilanz, parseArgs, runDriver } from "../../../tools/obsidian-cdp/bilanz.js";
import { messeFolge, zeichneFolge } from "../../../tools/obsidian-cdp/folge.js";
import { gegenprobeErreichbarkeit, gegenprobeFokus, messeDenkblockKopierbar, messeErreichbarkeit, messeFokusErhalt, mitHoehe, zeichneDenkblock, zeichnePflicht, type PflichtTeilurteil } from "../../../tools/obsidian-cdp/pflichtpunkte.js";
import { pruefeFarben, pruefeSuche } from "../../../tools/obsidian-cdp/texteditor.js";
import { oeffneBereich } from "../../../tools/obsidian-cdp/uebersicht.js";
import { buildVault, stagingVaultDir } from "../../../tools/obsidian-cdp/vault.js";
import { warteBisMitStand } from "../../../tools/obsidian-cdp/warten.js";
import { startLlmStub, type Antwort, type StubAnfrage } from "../../../tools/obsidian-cdp/llm-stub.js";


const PLUGIN_ID = "three-d-codeblocks";
const REPO_NAME = "3d-codeblocks";
const CONTROLS_VIEW = "three-d-controls";
/** View-Typ der Datei-Ansicht (src/obsidian/file-view.ts: VIEW_TYPE_3D). */
const FILE_VIEW = "tdcb-3d-model";
/** Wird im Vault angelegt und am Ende wieder entfernt (außer mit `--keep`). */
const SMOKE_NOTE = "_tdcb-gui-smoke.md";
const SMOKE_NOTE_VIEW = "_tdcb-gui-smoke-view.md";
const SMOKE_NOTE_EMBED = "_tdcb-gui-smoke-embed.md";
const SMOKE_NOTE_BAD = "_tdcb-gui-smoke-bad-view.md";
/** Eigener Titel je Abschnitt: nur so ist ein Controller aus dem vorigen Abschnitt
 *  von dem des aktuellen zu unterscheiden. */
const VIEW_BLOCK_TITLE = "Ansicht-Probe";
const BASIS_BLOCK_TITLE = "Basis-Probe";
const SMOKE_NOTE_BASIS = "_tdcb-gui-smoke-basis.md";
const SMOKE_NOTE_MANY = "_tdcb-gui-smoke-many.md";
const SMOKE_NOTE_ERRORS = "_tdcb-gui-smoke-errors.md";
const SMOKE_NOTE_STL = "_tdcb-gui-smoke-stl.md";
const SMOKE_NOTE_FILES = "_tdcb-gui-smoke-files.md";
const SMOKE_NOTE_GLTF = "_tdcb-gui-smoke-gltf.md";
const SMOKE_NOTE_MIX = "_tdcb-gui-smoke-mix.md";
const SMOKE_NOTE_EDIT = "_tdcb-gui-smoke-edit.md";
const EDIT_BLOCK_TITLE = "Edit-Probe";
/** Eigenes Prüfmodell für den Edit-Modus: eine Kopie, in der ein Top-Level-Knoten das
 *  gesperrte Präfix trägt. Beide Seiten des Locked-Prüfpunkts sind so beim Namen
 *  bekannt, ohne etwas über das Vault-Modell anzunehmen. */
// Festes Prüfmodell aus dem Fixture (`docs/images/fixture/make-models.mjs`): mehrere Top-Level-
// Knoten, darunter ungeteilte meshes — Voraussetzung der Edit-Mode-Punkte E1-E8.
const PREFERRED_MODEL = "models/ground-floor.gltf";
const SMOKE_MODEL_EDIT = "_tdcb-smoke-edit.gltf";
/** Notfall-STL, falls im Vault keine liegt: ein Wuerfel in ASCII-STL (sechs Normalen, damit
 *  mehr als eine Flaechenhelligkeit im Bild landet und der Pruefpunkt nicht an seiner
 *  eigenen Schwelle wackelt). Der Treiber
 *  bringt sonst keine Testdaten mit — hier lohnt die Ausnahme, weil der STL-Punkt sonst
 *  in jedem Vault ohne STL dauerhaft uebersprungen wird und die Lade-/Material-Kette
 *  fuer dieses Format nie jemand faehrt. Eine echte STL aus dem Vault hat Vorrang. */
const SMOKE_MODEL_STL = "_tdcb-smoke-model.stl";
/** Mehrteiliger Export: `.gltf` + `.bin` daneben — die Form, die jeder Blender-Export
    erzeugt. Beide Pfade werden einzeln aufgeraeumt (kein Ordner: `vault.delete` auf einem
    Ordner braucht `force`, und ein leerer Ordner bliebe sonst zurueck). */
const SMOKE_MODEL_SPLIT = "_tdcb-smoke-split.gltf";
const SMOKE_BIN_SPLIT = "_tdcb-smoke-split.bin";
const SMOKE_NOTE_SPLIT = "_tdcb-gui-smoke-split.md";
const SMOKE_MODEL_DRACO = "_tdcb-smoke-draco.glb";
const SMOKE_NOTE_DRACO = "_tdcb-gui-smoke-draco.md";
/** shapes-DSL (SH1–SH5). Der Titel `Tisch` bestimmt den Namen der Export-Datei
    (`Tisch.gltf`, src/core/shapes/export.ts exportBaseName); sie landet im Attachment-
    Ordner und traegt deshalb kein `_tdcb-`-Praefix — SH5 prueft vorher, dass keine fremde
    `Tisch.gltf` im Vault liegt, statt sie mitzumessen. */
const SMOKE_NOTE_SHAPES = "_tdcb-gui-smoke-shapes.md";
const SMOKE_MODEL_SHAPES = "_tdcb-smoke-model.shapes";
const SHAPES_EXPORT_NAME = "Tisch.gltf";
/** Wahr erst, wenn SH5 per Vorpruefung BEWIESEN hat, dass vor dem Export keine
    `Tisch.gltf` im Vault lag — dann gehoert jede, die danach auftaucht, diesem Lauf.
    Wird VOR dem Befehl gesetzt (nicht nach dem Poll), damit `cleanupState` (finally UND
    SIGINT/SIGTERM) die Datei auch bei Abbruch, Timeout oder spaetem Schreiben entfernt. */
let shapesExportOwned = false;
const SHAPES_TABLE = [
  "title: Tisch",
  "box Platte size 1.2 0.05 0.7 at 0 0.725 0 color #8b5a2b",
  "box Bein-1 size 0.05 0.7 0.05 at -0.55 0.35 -0.3",
  "box Bein-2 size 0.05 0.7 0.05 at 0.55 0.35 -0.3",
  "box Bein-3 size 0.05 0.7 0.05 at -0.55 0.35 0.3",
  "box Bein-4 size 0.05 0.7 0.05 at 0.55 0.35 0.3",
].join("\n");
/** Zeile 1 Kopf + 5 Teile → die kaputte Zeile ist Zeile 7 DES BLOCKS. */
const SHAPES_BROKEN_LINE = 7;
const FALLBACK_STL = [
  "solid tdcb",
  "facet normal 0 0 -1",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 0 10 0",
  "  vertex 10 10 0",
  " endloop",
  "endfacet",
  "facet normal 0 0 -1",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 10 10 0",
  "  vertex 10 0 0",
  " endloop",
  "endfacet",
  "facet normal 0 0 1",
  " outer loop",
  "  vertex 0 0 10",
  "  vertex 10 0 10",
  "  vertex 10 10 10",
  " endloop",
  "endfacet",
  "facet normal 0 0 1",
  " outer loop",
  "  vertex 0 0 10",
  "  vertex 10 10 10",
  "  vertex 0 10 10",
  " endloop",
  "endfacet",
  "facet normal 0 -1 0",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 10 0 0",
  "  vertex 10 0 10",
  " endloop",
  "endfacet",
  "facet normal 0 -1 0",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 10 0 10",
  "  vertex 0 0 10",
  " endloop",
  "endfacet",
  "facet normal 0 1 0",
  " outer loop",
  "  vertex 0 10 0",
  "  vertex 0 10 10",
  "  vertex 10 10 10",
  " endloop",
  "endfacet",
  "facet normal 0 1 0",
  " outer loop",
  "  vertex 0 10 0",
  "  vertex 10 10 10",
  "  vertex 10 10 0",
  " endloop",
  "endfacet",
  "facet normal -1 0 0",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 0 0 10",
  "  vertex 0 10 10",
  " endloop",
  "endfacet",
  "facet normal -1 0 0",
  " outer loop",
  "  vertex 0 0 0",
  "  vertex 0 10 10",
  "  vertex 0 10 0",
  " endloop",
  "endfacet",
  "facet normal 1 0 0",
  " outer loop",
  "  vertex 10 0 0",
  "  vertex 10 10 0",
  "  vertex 10 10 10",
  " endloop",
  "endfacet",
  "facet normal 1 0 0",
  " outer loop",
  "  vertex 10 0 0",
  "  vertex 10 10 10",
  "  vertex 10 0 10",
  " endloop",
  "endfacet",
  "endsolid tdcb",
  "",
].join("\n");
/** Kopie des Prüfmodells (Endung kommt vom Original). Der Basis-Abschnitt ändert die
 *  Datei — an einem echten Vault-Artefakt darf er das nicht. */
const SMOKE_MODEL_BASE = "_tdcb-smoke-model";
/** Existierende Datei mit nicht unterstützter Endung: ohne sie meldet der Prüfling
 *  "File not found" statt "Unsupported format" und der Prüfpunkt misst den falschen Fall. */
const SMOKE_WRONG_EXT = "_tdcb-smoke-model.fbx";
/** Pruefmaterial des Kamera-Abschnitts: das Demo-Erdgeschoss MIT Kameras, erzeugt aus
 *  derselben Quelle wie der Aufnahme-Vault (`docs/images/fixture/make-models.mjs`).
 *  Der Abschnitt bringt es selbst mit, weil er ueber konkrete Kameranamen redet — ein
 *  beliebiges Modell aus dem Vault traegt sie nicht. */
const SMOKE_MODEL_CAMERAS = "_tdcb-smoke-cameras.gltf";
const SMOKE_NOTE_CAMERAS = "_tdcb-gui-smoke-cameras.md";
const CAMERA_BLOCK_TITLE = "Kamera-Probe";




// --- Prüfpunkte -------------------------------------------------------------

/** Bilanz in vier Zustaenden (CORE-TEST-19) aus dem zentralen Modul `tools/obsidian-cdp/bilanz.ts`; die Aufrufstellen
 *  unten behalten ihre Namen. `skipped` heisst „bewusst nicht gemessen“, `nothingMeasured` „haette gemessen werden sollen
 *  und konnte nicht“ (eine Voraussetzung fehlt) — beides zaehlt im Nenner, nie als gruen. Mit Soll-Liste (`punkte`):
 *  der Nenner ist die Soll-Liste `PUNKTE_JE_SECTION` der gewaehlten Abschnitte (siehe `main`). */
let bilanz: Bilanz = createBilanz();
/** Soll-Liste des laufenden Abschnitts-Satzes; `skipIds` verbucht die Punkte einer Kennung (`B2`, `SH6b` …) unter ihrem echten Namen. */
let sollListe: readonly string[] = [];
function skipIds(ids: readonly string[], reason: string): void {
  for (const id of ids) {
    const namen = sollListe.filter((n) => n.startsWith(`${id}. `));
    if (namen.length !== 1) throw new Error(`Kennung ${id} trifft ${namen.length} Namen in der Soll-Liste`);
    bilanz.skipped(namen[0]!, reason);
  }
}
const record = (name: string, passed: boolean, detail: string): void => bilanz.record(name, passed, detail);
const skipped = (name: string, reason: string): void => bilanz.skipped(name, reason);
const nothingMeasured = (name: string, reason: string): void => bilanz.unmeasured(name, reason);

/** Im Renderer: warten, bis `check()` wahr wird (Rendering ist asynchron). */
const waitFor = (body: string, timeoutMs = 8000): string => `
  const deadline = Date.now() + ${timeoutMs};
  while (Date.now() < deadline) {
    const value = (() => { ${body} })();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
`;

/** Dasselbe für Bedingungen, die selbst `await` brauchen (Datei lesen etwa). */
const waitForAsync = (body: string, timeoutMs = 8000): string => `
  const deadline = Date.now() + ${timeoutMs};
  while (Date.now() < deadline) {
    const value = await (async () => { ${body} })();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
`;

// --- Szenen-Helfer ----------------------------------------------------------

/** Kamera-Ansicht, wie sie im Block steht (orbit-relativ). */
interface ViewValues {
  azimuth: number;
  elevation: number;
  distance: number;
}

/** Alle vom Lauf angelegten Notizen — das `finally` räumt sie gebündelt weg. */
const createdNotes = new Set<string>();

const fence = "```";

/** Wie `openNote` aus der Bruecke — merkt sich die Notiz zusaetzlich fuers Aufraeumen. */
async function openNote(
  cdp: Cdp,
  path: string,
  body: string,
  mode: "preview" | "source",
): Promise<void> {
  createdNotes.add(path);
  await openNoteViaBridge(cdp, path, body, mode);
}


/** Einen Block aus dem Standbild wecken und warten, bis sein Controller ein Modell
 *  hat. Ohne das zweite Warten misst man das Laden, nicht das Verhalten. */
async function describeScene(cdp: Cdp): Promise<string> {
  return cdp.evaluate<string>(`
    const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
    const root = view?.containerEl ?? document.body;
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    return [
      "Datei " + (app.workspace.getActiveFile()?.path ?? "(keine)"),
      "Modus " + (view?.getMode?.() ?? "?"),
      root.querySelectorAll(".tdcb-block").length + " Block(e)",
      root.querySelectorAll(".tdcb-play").length + " Standbild(er)",
      root.querySelectorAll("pre > code").length + " roher Codeblock",
      "Controller " + (plugin?.active?.get?.() ? "da" : "keiner"),
      // Die Meldung des Prueflings MITLIEFERN, nicht nur ihr Fehlen beschreiben.
      // Anlass 2026-08-30: der Dach-Lauf meldete "0 Standbild(er) · Controller keiner"
      // und loeste damit eine ganze Session Ursachensuche aus — waehrend einen
      // DOM-Knoten weiter "Invalid or corrupted file" stand und die Antwort schon
      // dahatte. Ein Befund, der nur sagt DASS etwas nicht ging, blockiert die
      // Fehlersuche aktiv (LESSONS 2026-08-29, calendar-notes).
      "Meldung " + (() => {
        const text = root.querySelector(".tdcb-message")?.textContent?.trim();
        return text ? JSON.stringify(text) : "keine";
      })(),
    ].join(" · ");
  `);
}

async function activateBlock(cdp: Cdp, index = 0, expectedLabel?: string): Promise<boolean> {
  const ok = await cdp.evaluate<string | null>(`
    // Erst auf die Klickfläche WARTEN: nach dem Öffnen einer Notiz rendert Obsidian
    // asynchron, ein sofortiges querySelectorAll findet nichts und der Klick geht ins
    // Leere — der Fehlschlag sieht dann aus wie "Modell lädt nicht".
    const overlays = await (async () => {
      ${waitFor(`
        const found = [...document.querySelectorAll(".tdcb-play")];
        return found.length > ${index} ? found : 0;
      `)}
    })();
    const target = overlays ? overlays[${index}] : null;
    if (target) target.click();
    // Auf den ERWARTETEN Block warten, nicht auf irgendeinen Controller: nach einem
    // Notizwechsel bleibt der Controller der vorigen Notiz kurz registriert. Ein Save
    // landet dann in einem Block, den es im DOM nicht mehr gibt — still, ohne Notice.
    // Gemessen 2026-08-14: im Gesamtlauf war V6 deshalb rot, im Einzellauf grün, weil
    // beide Abschnitte ihren Block gleich benannt hatten.
    const wanted = ${JSON.stringify(expectedLabel ?? null)};
    ${waitFor(`
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      const controller = plugin.active.get();
      if (!controller || !controller.getView()) return 0;
      if (wanted && controller.label() !== wanted) return 0;
      return "ok";
    `)}
  `);
  return ok === "ok";
}

/** Die `view:`-Zeile aus dem Block in Zahlen übersetzen. Kennt die Namen aus
 *  `NAMED_VIEWS`, weil der Schreibweg sie bevorzugt, sobald der Winkel nah genug liegt. */
function parseViewLine(line: string | null): ViewValues | null {
  if (!line) return null;
  const value = line.slice("view:".length).trim();
  const named: Record<string, ViewValues> = {
    front: { azimuth: 0, elevation: 0, distance: 1 },
    back: { azimuth: 180, elevation: 0, distance: 1 },
    left: { azimuth: -90, elevation: 0, distance: 1 },
    right: { azimuth: 90, elevation: 0, distance: 1 },
    top: { azimuth: 0, elevation: 89, distance: 1 },
    iso: { azimuth: 45, elevation: 30, distance: 1 },
  };
  if (named[value]) return named[value];
  const parts = value.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  return { azimuth: parts[0], elevation: parts[1], distance: parts[2] };
}

/** Zwei Ansichten als "praktisch dieselbe" vergleichen. 1.5° statt 0: eine `view:`-Zeile
 *  trägt ganze Grad, der Rückweg über die Kamera rundet erneut — eine Abweichung von
 *  einem Grad ist erwartbar. Dass sie sich nicht aufschaukelt, ist eine eigene Frage
 *  (Prüfpunkt V3b). */
function near(a: ViewValues | null, b: unknown): boolean {
  const left = a;
  const right = b as ViewValues | null;
  if (!left || !right) return false;
  return (
    Math.abs(left.azimuth - right.azimuth) <= 1.5 &&
    Math.abs(left.elevation - right.elevation) <= 1.5 &&
    Math.abs(left.distance - right.distance) < 0.05
  );
}

/** Den Knopf mit dieser Beschriftung im Sidebar-Panel klicken. */
async function clickPanelButton(cdp: Cdp, label: string): Promise<boolean> {
  return cdp.evaluate<boolean>(`
    const actions = document.querySelector(".tdcb-panel-actions");
    const button = [...(actions?.querySelectorAll("button") ?? [])]
      .find((b) => b.textContent === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  `);
}

/** Beantwortet die Rückfrage (Kit-Dialog) mit dem Knopf `label`; `false`, wenn innerhalb von 3 s keine kommt. */
async function answerConfirm(cdp: Cdp, label: string): Promise<boolean> {
  return cdp.evaluate<boolean>(`
    for (let i = 0; i < 30; i++) {
      const button = [...activeDocument.querySelectorAll(".modal-button-container button")].find((b) => b.textContent === ${JSON.stringify(label)});
      if (button) { button.click(); await new Promise((r) => setTimeout(r, 300)); return true; }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  `);
}

/** Ein WebGL-Canvas (oder ein `<img>`) auf Farbinhalt abtasten — als Renderer-Schnipsel
 *  zum Einspleissen. Beantwortet zwei Fragen, die man am DOM allein nicht stellen kann:
 *  "ist ueberhaupt etwas gezeichnet" (mehr als eine Farbe) und "welcher Grundton"
 *  (Hintergrund, also Theme). Die Kanaele werden auf 5 Bit quantisiert, sonst zaehlt
 *  Kantenglaettung jede Nuance als eigene Farbe und `colors` saettigt immer.
 *  `preserveDrawingBuffer: true` in `viewer/viewport.ts` ist die Voraussetzung dafuer,
 *  dass `drawImage` von einem WebGL-Canvas ueberhaupt etwas liefert. */
const SAMPLER = `
  const sample = (source) => {
    if (!source) return null;
    const off = document.createElement("canvas");
    off.width = 32;
    off.height = 24;
    const ctx = off.getContext("2d");
    try {
      ctx.drawImage(source, 0, 0, off.width, off.height);
    } catch (e) {
      return null;
    }
    const data = ctx.getImageData(0, 0, off.width, off.height).data;
    const seen = new Set();
    // Wie viel Flaeche nimmt etwas anderes als der Hintergrund ein? Die Farbzahl allein
    // ist bei einfachen Koerpern knapp (ein Wuerfel kommt auf drei Toene und sitzt damit
    // genau auf der Schwelle) — der Deckungsgrad hat Reserve und sagt zugleich mehr:
    // "das Modell ist zu sehen", nicht nur "irgendetwas ist bunt".
    const counts = new Map();
    let r = 0, g = 0, b = 0;
    // FNV-1a über die quantisierten Pixel: beantwortet "hat sich das Bild geändert",
    // wo Mittelwert und Farbzahl gleich bleiben können (eine Verschiebung etwa).
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 4) {
      const quantised = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      seen.add(quantised);
      counts.set(quantised, (counts.get(quantised) ?? 0) + 1);
      hash = Math.imul(hash ^ quantised, 16777619);
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    const n = data.length / 4;
    const background = Math.max(...counts.values());
    // Huellbox der Pixel, die NICHT der Hintergrundton sind (haeufigster quantisierter Ton), als Anteile der
    // Canvasgroesse: Mitte (cx, cy) und Ausdehnung (w, h), je 0..1; null, wenn nichts ausser Hintergrund da ist.
    // Additiv: die uebrigen Felder und der Hash bleiben unveraendert.
    let bgKey = -1;
    for (const [k, c] of counts) if (c === background) { bgKey = k; break; }
    let x0 = off.width, y0 = off.height, x1 = -1, y1 = -1;
    for (let y = 0; y < off.height; y++) {
      for (let x = 0; x < off.width; x++) {
        const i = (y * off.width + x) * 4;
        const q = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
        if (q === bgKey) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    const box = x1 < 0 ? null : {
      cx: (x0 + x1 + 1) / 2 / off.width,
      cy: (y0 + y1 + 1) / 2 / off.height,
      w: (x1 - x0 + 1) / off.width,
      h: (y1 - y0 + 1) / off.height,
      // Abstand der Huelle zu den vier Canvasraendern (Anteile); 0 = die Huelle beruehrt den Rand (abgeschnitten).
      l: x0 / off.width,
      t: y0 / off.height,
      r: (off.width - (x1 + 1)) / off.width,
      b: (off.height - (y1 + 1)) / off.height,
    };
    return {
      colors: seen.size,
      coverage: Math.round(((n - background) / n) * 100),
      avg: [Math.round(r / n), Math.round(g / n), Math.round(b / n)],
      hash: hash >>> 0,
      box,
    };
  };
`;

/** Warten, bis die Kamera zur Ruhe gekommen ist — als Renderer-Schnipsel, der
 *  `settleView(controller)` bereitstellt.
 *
 *  OrbitControls laeuft mit `enableDamping`: nach einem Drag zieht es die Kamera noch
 *  ueber mehrere Frames nach, und ein Ruecksetzen mitten in dieser Nachbewegung ist
 *  erst ein paar Frames spaeter am Ziel. Wer stattdessen eine feste Frist abwartet,
 *  misst je nach Laune einen Zwischenstand: gemessen 2026-08-14 meldete der
 *  Ruecksetz-Punkt der Datei-Ansicht 38°/32° statt 45°/30° — kein Defekt, nur zu frueh
 *  hingesehen. Drei gleiche Messungen in Folge, dann steht sie. */
const SETTLE_VIEW = `
  const settleView = async (controller, timeoutMs = 6000) => {
    let last = null;
    let stable = 0;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      const now = JSON.stringify(controller.getView());
      stable = now === last ? stable + 1 : 0;
      last = now;
      if (stable >= 2) break;
    }
    return controller.getView();
  };
`;

/** Durch eine Notiz mit mehreren Bloecken scrollen und dabei einsammeln, was gezeichnet
 *  hat — als Renderer-Schnipsel; er gibt `{ drawn, titles, live, frozen, images }` zurueck
 *  und setzt `sample` aus `SAMPLER` voraus.
 *
 *  Warum ueberhaupt scrollen: Obsidians Lesemodus baut nur den sichtbaren Ausschnitt auf.
 *  Bei fuenf Bloecken à 400px stehen drei davon nie im DOM, wenn niemand scrollt — ein
 *  Pruefpunkt, der einfach zaehlt, misst dann zwei statt fuenf und liest sich wie ein
 *  Ladefehler des Plugins (gemessen 2026-08-14). Deshalb sammelt der Sweep pro Block,
 *  OB er einmal gezeichnet hat, statt am Ende einen Endzustand zu zaehlen: was
 *  weitergescrollt wurde, raeumt Obsidian wieder ab.
 *
 *  Gezaehlt wird ausschliesslich im Lesemodus-Container. Ein Markdown-Blatt haelt den
 *  Quelltext-Container daneben weiter im DOM (mit denselben Bloecken, ohne Canvas) —
 *  `document.querySelectorAll` sieht die Notiz sonst doppelt. */
const SCROLL_SWEEP = `
  const preview = document.querySelector(".markdown-preview-view");
  if (!preview) return { drawn: [], titles: [], live: 0, frozen: 0, images: 0 };
  const drawn = new Set();
  const titles = new Set();
  for (let step = 0; step <= 14; step++) {
    preview.scrollTop = step * 260;
    await new Promise((r) => setTimeout(r, 700));
    for (const block of preview.querySelectorAll(".tdcb-block")) {
      const title = (block.querySelector(".tdcb-title")?.textContent ?? "").trim();
      if (!title) continue;
      titles.add(title);
      const canvas = block.querySelector("canvas");
      const stats = canvas ? sample(canvas) : null;
      if (stats && stats.colors >= 3) drawn.add(title);
    }
    if (preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 4) break;
  }
  return {
    drawn: [...drawn],
    titles: [...titles],
    live: preview.querySelectorAll(".tdcb-block canvas").length,
    frozen: preview.querySelectorAll(".tdcb-play").length,
    images: preview.querySelectorAll("img.tdcb-poster").length,
  };
`;

/** Echter Maus-Drag auf einem Canvas, als Renderer-Ausdruck (`null` = geklappt, sonst
 *  die Fehlerursache als Text). Bewusst ueber Pointer-Events statt ueber `applyView`:
 *  das misst die Naht OrbitControls → `cameraToView`, die kein Unit-Test hat.
 *  `pointerId`/`isPrimary` sind Pflicht — ohne sie schlaegt `setPointerCapture` fehl,
 *  OrbitControls' Handler bricht ab und der Pruefpunkt wird rot, ohne dass am Plugin
 *  etwas fehlt. `button`/`buttons` waehlen die Taste: 0/1 = links (Orbit),
 *  2/2 = rechts (Pan). */
const dragCanvas = (canvasExpr: string, dx: number, dy: number, button = 0): string => `
  await (async () => {
    const canvas = ${canvasExpr};
    if (!canvas) return "kein Canvas gefunden";
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return "Canvas hat keine Flaeche";
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    const opts = (x, y) => ({
      clientX: x, clientY: y, bubbles: true, cancelable: true,
      pointerId: 1, pointerType: "mouse", isPrimary: true,
      button: ${button}, buttons: ${button === 2 ? 2 : 1},
    });
    try {
      canvas.dispatchEvent(new PointerEvent("pointerdown", opts(cx, cy)));
      for (let step = 1; step <= 6; step++) {
        canvas.dispatchEvent(new PointerEvent("pointermove", opts(cx + step * ${Math.round(dx / 6)}, cy + step * ${Math.round(dy / 6)})));
        await new Promise((r) => setTimeout(r, 16));
      }
      canvas.dispatchEvent(new PointerEvent("pointerup", opts(cx + ${dx}, cy + ${dy})));
    } catch (e) {
      return String(e && e.message ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 250));
    return null;
  })()
`;

/** Die Notiz im Live Preview neu aufbauen. Zwei Fallen in einem Helfer:
 *  Im Legacy-Quelltextmodus (`livePreview: false`) rendert Obsidian den Codeblock gar
 *  nicht — die Sidebar zeigt dann noch den Controller aus dem Lesemodus, `canSave()`
 *  meldet `true`, und ein Write laeuft still ins Leere, weil sein Block im DOM nicht
 *  mehr existiert. Das liest sich wie ein Schreibfehler im Plugin und ist keiner.
 *  Und: eine bereits offene Markdown-View uebernimmt den Wechsel Legacy → Live Preview
 *  nicht im laufenden Betrieb, sie muss neu aufgebaut werden. Beides gemessen
 *  2026-08-14 im outpost-Vault (steht auf `livePreview: false`).
 *  Den Vorwert schreibt der Aufrufer zurueck — es ist eine Einstellung des Wirts. */
async function openInLivePreview(cdp: Cdp, path: string): Promise<void> {
  await cdp.evaluate(`
    app.vault.setConfig("livePreview", true);
    await new Promise((r) => setTimeout(r, 300));
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
    const current = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
    if (current) current.detach();
    await new Promise((r) => setTimeout(r, 400));
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file, { state: { mode: "source" } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 1200));
    return true;
  `);
}



/** Eine Einstellung des Pruefling-Plugins zur Laufzeit setzen. Der Vorwert wird nicht
 *  hier gemerkt, sondern in `main` als Gesamt-Schnappschuss zurueckgeschrieben — sonst
 *  haengt die Wiederherstellung daran, dass jeder Abschnitt sauber zu Ende laeuft. */
const setSetting = (cdp: Cdp, key: string, value: unknown): Promise<void> =>
  setPluginSetting(cdp, PLUGIN_ID, key, value);

// --- Abschnitt: aktiver Block + Sidebar (2026-08-04) ------------------------

async function sectionActiveBlock(cdp: Cdp, model: string): Promise<void> {
  // Zwei Blöcke mit Titeln, damit der Aktiv-Bezug prüfbar ist (Sidebar zeigt genau
  // diesen Titel), Modus "erst auf Klick" für den Standbild-Pfad.
  // Den Notiztext hier bauen, nicht im Renderer: Backticks in einem Ausdruck, der
  // selbst durch ein Template-Literal geht, sind eine Zitier-Falle ohne Gewinn.
  const noteBody = [
    "# GUI-Smoke (automatisch erzeugt, wird nach dem Lauf gelöscht)",
    "",
    `${fence}3d`,
    `file: ${model}`,
    "title: Erdgeschoss",
    fence,
    "",
    `${fence}3d`,
    `file: ${model}`,
    "title: Obergeschoss",
    fence,
    "",
  ].join("\n");

  await openNote(cdp, SMOKE_NOTE, noteBody, "preview");
  await cdp.evaluate(
    `await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); return true;`,
  );

  // --- 1. Standbild erscheint --------------------------------------------
  const posterCount = await cdp.evaluate<number | null>(
    waitFor(`
      const overlays = document.querySelectorAll(".tdcb-play");
      return overlays.length >= 2 ? overlays.length : 0;
    `),
  );
  record(
    "1. Modus 'erst auf Klick': beide Blöcke starten als Standbild",
    posterCount === 2,
    `${posterCount ?? 0} Klickflächen`,
  );

  // --- 2. Sidebar zeigt vor dem Klick den Platzhalter ----------------------
  const before = await cdp.evaluate<string>(`
    const panel = document.querySelector(".tdcb-panel");
    return panel ? panel.textContent.trim() : "(keine Sidebar)";
  `);
  record(
    "2. Sidebar zeigt zunächst den Platzhalter",
    before.startsWith("Click a 3D model"),
    before.slice(0, 48),
  );

  // --- 3. DER BEFUND: Klick aufs Standbild füllt die Sidebar ---------------
  // Regression zu `eb78941`: der Reaktivierungs-Klick meldete sich nie als
  // Interaktion, das Modell wurde live und die Sidebar blieb beim Platzhalter.
  const afterClick = await cdp.evaluate<string | null>(`
    const overlays = [...document.querySelectorAll(".tdcb-play")];
    const second = overlays[1] ?? overlays[0];
    if (!second) return null;
    second.click();
    ${waitFor(`
      const panel = document.querySelector(".tdcb-panel");
      const label = panel?.querySelector(".tdcb-panel-label");
      return label ? label.textContent.trim() : 0;
    `)}
  `);
  record(
    "3. Klick aufs Standbild füllt die Sidebar (Smoke-#4-Befund)",
    afterClick === "Obergeschoss",
    afterClick === null ? "Sidebar blieb leer" : `Label: ${afterClick}`,
  );

  // --- 4. Save view ist danach bedienbar ----------------------------------
  const buttons = await cdp.evaluate<{ save: boolean; count: number }>(`
    const actions = document.querySelector(".tdcb-panel-actions");
    const save = [...(actions?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Save view");
    return { save: !!save && !save.disabled, count: actions ? actions.querySelectorAll("button").length : 0 };
  `);
  record(
    "4. 'Save view' ist bedienbar, nicht nur sichtbar",
    buttons.save,
    `${buttons.count} Knöpfe im Panel`,
  );
  // Sprachprobe (Welle 35): die gefüllte Seitenleiste im Bild und in der Breitenmessung (Knopfzeile „Ansicht speichern“/„Ansicht löschen“ auf Deutsch).
  await bildUndBreite(cdp, "sb4-seitenleiste.png", ".tdcb-panel");

  // --- 5. Der aktive Block ist erkennbar ----------------------------------
  // `f53e88b`: Rahmen kräftiger + Titel im Akzent. Geprüft wird der EFFEKT im
  // echten Theme (computed style), nicht die Klasse — die Klasse hing schon vorher.
  // `found` ist nicht kosmetisch: ohne die Prüfung auf einen VORHANDENEN Aktiv-Titel
  // wurde Punkt 6 grün, gerade WEIL kein Block aktiv war — der Vergleich lief dann
  // gegen einen leeren String und meldete pflichtschuldig "unterscheidet sich".
  // Aufgefallen in der Gegenprobe gegen einen Build ohne den Fix (2026-08-04).
  const highlight = await cdp.evaluate<{
    active: number;
    found: boolean;
    sameAsPlain: boolean;
    shadow: string;
  }>(`
    const colorOf = (el) => (el ? getComputedStyle(el).color : "");
    const activeTitle = document.querySelector(".tdcb-active .tdcb-title");
    const plainTitle = [...document.querySelectorAll(".tdcb-title")]
      .find((t) => !t.closest(".tdcb-active"));
    const stage = document.querySelector(".tdcb-active .tdcb-stage");
    return {
      active: document.querySelectorAll(".tdcb-active").length,
      found: !!activeTitle && !!plainTitle,
      sameAsPlain: colorOf(activeTitle) === colorOf(plainTitle),
      shadow: stage ? getComputedStyle(stage).boxShadow : "",
    };
  `);
  record(
    "5. Genau ein Block ist als aktiv markiert",
    highlight.active === 1,
    `${highlight.active} Blöcke mit .tdcb-active`,
  );
  record(
    "6. Der Titel des aktiven Blocks hebt sich ab",
    highlight.found && !highlight.sameAsPlain,
    !highlight.found
      ? "kein aktiver Titel vorhanden — nicht prüfbar"
      : highlight.sameAsPlain
        ? "gleiche Farbe wie ein inaktiver Titel"
        : "Akzentfarbe greift",
  );
  record(
    "7. Der Aktiv-Rahmen liegt auf der Bühne",
    highlight.shadow !== "" && highlight.shadow !== "none",
    highlight.shadow || "kein box-shadow",
  );

  // --- 8. Beide Themes ----------------------------------------------------
  // Über die Body-Klassen, NICHT über `app.changeTheme`: der API-Aufruf schreibt das
  // Ergebnis nach `.obsidian/appearance.json` und macht aus einem Vault, der bis dahin
  // dem System folgte (kein `theme`-Schlüssel), einen fest eingestellten. Gemessen
  // 2026-08-04 — ein Prüfwerkzeug darf die Einstellungen seines Wirts nicht umschreiben.
  // Die Theme-Variablen hängen an `.theme-dark`/`.theme-light`, der Klassentausch misst
  // also dasselbe und hinterlässt nichts.
  const themes = await cdp.evaluate<{ dark: string; light: string }>(`
    const read = () => {
      const t = document.querySelector(".tdcb-active .tdcb-title");
      return t ? getComputedStyle(t).color : "";
    };
    const body = document.body;
    const wasDark = body.classList.contains("theme-dark");
    const set = (dark) => {
      body.classList.toggle("theme-dark", dark);
      body.classList.toggle("theme-light", !dark);
    };
    set(true);
    const dark = read();
    set(false);
    const light = read();
    set(wasDark);
    return { dark, light };
  `);
  record(
    "8. Der Akzent folgt dem Theme (hell ≠ dunkel)",
    themes.dark !== themes.light && themes.dark !== "" && themes.light !== "",
    `dunkel ${themes.dark || "?"} · hell ${themes.light || "?"}`,
  );

  // --- 9. Befehl "Save current view as image" -------------------------------
  // Der aktive Block (Punkt 3) ist live. Der Befehl legt ein PNG im Attachment-Ordner ab; gemessen wird, dass es ein PNG ist UND
  // dass es das Modell zeigt (Deckungsgrad der nicht-transparenten, nicht-hintergrundfarbenen Pixel), nicht eine leere Fläche.
  const image = await cdp.evaluate<{ path: string; magic: string; coverage: number } | null>(`
    const before = new Set(app.vault.getFiles().map((f) => f.path));
    await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:save-view-as-image`)});
    for (let i = 0; i < 50; i++) {
      const fresh = app.vault.getFiles().find((f) => !before.has(f.path) && f.extension === "png");
      if (fresh) {
        const bytes = new Uint8Array(await app.vault.readBinary(fresh));
        const magic = [...bytes.slice(0, 4)].map((b) => b.toString(16)).join("");
        const bmp = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        const ctx = c.getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const px = ctx.getImageData(0, 0, c.width, c.height).data;
        const r0 = px[0], g0 = px[1], b0 = px[2];
        let diff = 0;
        for (let p = 0; p < px.length; p += 4) {
          if (Math.abs(px[p] - r0) + Math.abs(px[p + 1] - g0) + Math.abs(px[p + 2] - b0) > 24) diff++;
        }
        const coverage = Math.round((diff / (px.length / 4)) * 100);
        const path = fresh.path;
        await app.vault.delete(fresh);
        return { path, magic, coverage };
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  `);
  record(
    "9. 'Save current view as image' legt ein PNG an, das das Modell zeigt",
    image !== null && image.magic === "89504e47" && image.coverage >= 2,
    image ? `${image.path} · Magic ${image.magic} · ${image.coverage}% der Fläche weicht vom Hintergrund ab` : "keine neue PNG-Datei im Vault",
  );
}

// --- Abschnitt: Ansicht merken (docs/SMOKE.md 2026-07-25, Punkte 1–8) -------

async function sectionSaveView(cdp: Cdp, model: string): Promise<void> {
  const singleBlock = [
    "# GUI-Smoke „Ansicht merken\" (automatisch erzeugt)",
    "",
    `${fence}3d`,
    `file: ${model}`,
    `title: ${VIEW_BLOCK_TITLE}`,
    fence,
    "",
  ].join("\n");

  await openNote(cdp, SMOKE_NOTE_VIEW, singleBlock, "preview");
  await cdp.evaluate(
    `await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); return true;`,
  );
  const live = await activateBlock(cdp, 0, VIEW_BLOCK_TITLE);
  if (!live) {
    record("V1. Drehen per echter Maus-Interaktion bewegt die Kamera", false, "Modell wird nicht live: kein Controller mit getView()");
    return;
  }

  // --- V1. Drehen per echter Interaktion ----------------------------------
  // Der Drag geht bewusst über echte Pointer-Events auf dem Canvas statt über
  // `applyView`: das misst die Naht OrbitControls → `cameraToView`, die kein
  // Unit-Test hat. `setPointerCapture` braucht eine echte pointerId — schlägt es
  // fehl, bricht OrbitControls' Handler ab und der Prüfpunkt wird rot statt still
  // danebenzugreifen.
  const dragged = await cdp.evaluate<{ before: unknown; after: unknown; error: string | null }>(`
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const controller = plugin.active.get();
    const before = controller.getView();
    const error = ${dragCanvas(`document.querySelector(".tdcb-active canvas")`, 108, 30)};
    return { before, after: controller.getView(), error };
  `);
  const moved =
    dragged.error === null &&
    JSON.stringify(dragged.before) !== JSON.stringify(dragged.after) &&
    dragged.after !== null;
  record(
    "V1. Drehen per echter Maus-Interaktion bewegt die Kamera",
    moved,
    dragged.error ?? `${JSON.stringify(dragged.before)} → ${JSON.stringify(dragged.after)}`,
  );

  // --- V2. Save view schreibt die view:-Zeile in den Block -----------------
  const savedClick = await clickPanelButton(cdp, "Save view");
  const savedLine = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    ${waitForAsync(`
      const text = await app.vault.read(file);
      const line = text.split("\\n").find((l) => l.startsWith("view:"));
      return line ?? 0;
    `)}
  `);
  record(
    "V2. 'Save view' schreibt eine view:-Zeile in den Block",
    savedClick && savedLine !== null,
    savedClick ? (savedLine ?? "keine view:-Zeile in der Notiz") : "Knopf war nicht bedienbar",
  );

  // --- V3. Die Ansicht überlebt das Schließen und Neuöffnen ---------------
  // Der eigentliche Zweck des Features: eine gemerkte Ansicht muss den Neuaufbau
  // überstehen, nicht nur im Text stehen.
  //
  // Verglichen wird gegen die GESCHRIEBENE Zeile, nicht gegen den Controller von
  // vorhin: der Write ändert die Notiz, Live-Preview baut den Block daraufhin neu auf
  // und `active.get()` ist danach `null` (im Modus "erst auf Klick" steht dort wieder
  // ein Standbild). Gemessen 2026-08-14 — der erste Entwurf verglich zwei `null`
  // miteinander und wäre bei einem kaputten Wiederherstellen trotzdem grün geworden.
  const viewBeforeReload = parseViewLine(savedLine);
  await reopenNote(cdp, SMOKE_NOTE_VIEW, "preview");
  const reactivated = await activateBlock(cdp, 0, VIEW_BLOCK_TITLE);
  const viewAfterReload = await cdp.evaluate<unknown>(`
    return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get()?.getView() ?? null;
  `);
  record(
    "V3. Die gemerkte Ansicht steht nach dem Neuöffnen wieder da",
    reactivated && near(viewBeforeReload, viewAfterReload),
    reactivated
      ? `vorher ${JSON.stringify(viewBeforeReload)} · nachher ${JSON.stringify(viewAfterReload)}`
      : `Block nach dem Neuöffnen nicht weckbar — ${await describeScene(cdp)}`,
  );

  // --- V3b. Der Rundungsrest schaukelt sich nicht auf ----------------------
  // Ohne diesen Punkt bliebe offen, ob das eine Grad aus V3 ein einmaliger Rest ist
  // oder ein Drift, der eine Ansicht über mehrere Speicherzyklen wegwandern lässt.
  await clickPanelButton(cdp, "Save view");
  const secondLine = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    ${waitForAsync(`
      const text = await app.vault.read(file);
      const line = text.split("\\n").find((l) => l.startsWith("view:"));
      return line ?? 0;
    `)}
  `);
  const secondValues = parseViewLine(secondLine);
  const stable = near(secondValues, viewAfterReload);
  record(
    "V3b. Ein zweiter Speicherzyklus verschiebt die Ansicht nicht weiter",
    stable,
    `${savedLine ?? "?"} → neu geladen ${JSON.stringify(viewAfterReload)} → ${secondLine ?? "nichts geschrieben"}`,
  );

  // --- V4. Namens-Schreibweise (Toleranz 5°) ------------------------------
  // Nahe an `iso` (45,30,1) stellen — im Block muss der NAME stehen, nicht drei
  // Zahlen. Von Hand trifft man 5° kaum reproduzierbar, per `applyView` schon;
  // geprüft wird die Formatierung beim Schreiben, nicht die Zielgenauigkeit der Maus.
  await activateBlock(cdp, 0, VIEW_BLOCK_TITLE);
  await cdp.evaluate(`
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    if (!controller) return false;
    controller.applyView({ azimuth: 47, elevation: 32, distance: 1.02 });
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
  await clickPanelButton(cdp, "Save view");
  const namedLine = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    ${waitForAsync(`
      const text = await app.vault.read(file);
      const line = text.split("\\n").find((l) => l.startsWith("view:"));
      return line && line.includes("iso") ? line : 0;
    `)}
  `);
  record(
    "V4. Nahe an einem Standardwinkel steht der Name im Block, nicht drei Zahlen",
    namedLine !== null,
    namedLine ?? "keine view: iso-Zeile (Toleranz ist 5°)",
  );

  // --- V5. Clear view entfernt die Zeile im Lesemodus ---------------------
  // Wieder wecken: der V4-Write hat den Block neu aufgebaut (s. V3).
  await activateBlock(cdp, 0, VIEW_BLOCK_TITLE);
  // Erst nachsehen, ob überhaupt etwas zu entfernen DA ist. Ohne diese Frage ist der
  // Punkt wertlos: fehlt die Zeile schon vorher (weil ein früherer Write scheiterte),
  // meldet er pflichtschuldig "weg" und wird grün, gerade weil nichts funktioniert hat.
  // Aufgefallen 2026-08-14 in der Gegenprobe gegen einen stillgelegten Schreibweg.
  const beforeClear = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    const text = await app.vault.read(file);
    return text.split("\\n").find((l) => l.startsWith("view:")) ?? null;
  `);
  // "Clear view" fragt nach: erst abbrechen (die Zeile muss stehen bleiben), dann bestätigen.
  const asked = await clickPanelButton(cdp, "Clear view");
  const refused = asked && (await answerConfirm(cdp, "Cancel"));
  const keptLine = await cdp.evaluate<boolean>(`
    await new Promise((r) => setTimeout(r, 600));
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    return (await app.vault.read(file)).split("\\n").some((l) => l.startsWith("view:"));
  `);
  const clicked = await clickPanelButton(cdp, "Clear view");
  const cleared = clicked && (await answerConfirm(cdp, "Clear view"));
  const goneLine = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    ${waitForAsync(`
      const text = await app.vault.read(file);
      return text.split("\\n").some((l) => l.startsWith("view:")) ? 0 : "weg";
    `)}
  `);
  record(
    "V5. 'Clear view' entfernt die Zeile wieder (Lesemodus)",
    beforeClear !== null && refused && keptLine && cleared && goneLine === "weg",
    beforeClear === null
      ? "vorher stand gar keine view:-Zeile da — nichts zu entfernen, nicht aussagekräftig"
      : cleared
        ? `Rückfrage: abgebrochen ${refused ? "ja" : "nein"}, Zeile dabei erhalten ${keptLine ? "ja" : "nein"} · bestätigt: ${beforeClear} → ${goneLine ?? "steht noch in der Notiz"}`
        : "Knopf oder Rückfrage war nicht bedienbar",
  );

  // --- V6. Undo im Quelltext-Editor ---------------------------------------
  // Der zweite Schreibweg: im Editor geht der Write durch den Buffer, nicht durch
  // `vault.modify`. Undo ist der Beleg, dass er als normale Editor-Änderung ankommt
  // — ein Write an CodeMirror vorbei wäre nicht rückgängig zu machen.
  // Der Editor-Schreibweg braucht einen GERENDERTEN Block — den gibt es im Quelltext-
  // Modus nur mit Live Preview. Steht der Vault auf `livePreview: false` (Legacy-
  // Editor), rendert Obsidian den Codeblock dort gar nicht: `.tdcb-block` = 0, und die
  // Sidebar zeigt noch den Controller aus dem Lesemodus. Der Prüfpunkt misst dann einen
  // Schreibversuch auf einen Block, den es nicht mehr gibt — er wird rot, ohne dass am
  // Plugin etwas fehlt. Gemessen 2026-08-14 im outpost-Vault (steht auf `false`).
  // Deshalb: Vorwert merken, für diesen Punkt einschalten, danach zurückschreiben.
  const previousLivePreview = await cdp.evaluate<boolean>(
    `return app.vault.getConfig("livePreview") === true;`,
  );
  await openInLivePreview(cdp, SMOKE_NOTE_VIEW);
  const liveInEditor = await activateBlock(cdp, 0, VIEW_BLOCK_TITLE);
  const panelState = await cdp.evaluate<{ label: string; save: string }>(`
    const actions = document.querySelector(".tdcb-panel-actions");
    const button = [...(actions?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Save view");
    const label = document.querySelector(".tdcb-panel-label");
    return {
      label: label ? label.textContent.trim() : "(kein Label)",
      save: button ? (button.disabled ? "deaktiviert" : "bedienbar") : "(kein Knopf)",
    };
  `);
  // Fremde Notices vorher wegraeumen: der Container ist app-weit, und was hier gelesen
  // wird, soll von DIESEM Klick stammen.
  await clearNotices(cdp);
  const clickedInEditor = await clickPanelButton(cdp, "Save view");
  const inEditor = await cdp.evaluate<string | null>(
    waitFor(`
      const editor = app.workspace.activeEditor?.editor;
      if (!editor) return 0;
      const line = editor.getValue().split("\\n").find((l) => l.startsWith("view:"));
      return line ?? 0;
    `),
  );
  // Wo ist der Write gelandet? Steht er in der Datei, aber nicht im Buffer, dann ging er
  // an CodeMirror vorbei — und Undo kann ihn prinzipiell nicht zurücknehmen.
  const inFile = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
    const text = await app.vault.read(file);
    return text.split("\\n").find((l) => l.startsWith("view:")) ?? null;
  `);
  // Ueber die Bruecke lesen, nicht selbst: sie sieht auch Notices im Einstellungs-Fenster,
  // die `document.querySelectorAll` allein verpasst.
  const noticeText = await notices(cdp);
  // Direktaufruf als Gegenprobe: schreibt `save()` selbst, lag es am Knopf; wirft es,
  // haben wir den Grund; tut es still nichts, ist der Schreibweg der Befund.
  const direct =
    inEditor !== null
      ? "(nicht nötig)"
      : await cdp.evaluate<string>(`
          const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
          if (!controller) return "kein Controller";
          if (!controller.canSave()) return "canSave() ist false";
          try {
            await controller.save(controller.getView());
          } catch (e) {
            return "save() warf: " + String(e && e.message ? e.message : e);
          }
          await new Promise((r) => setTimeout(r, 500));
          const editor = app.workspace.activeEditor?.editor;
          const inBuffer = (editor?.getValue() ?? "").includes("view:");
          const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_VIEW)});
          const inFile = (await app.vault.read(file)).includes("view:");
          return "save() lief durch — Buffer: " + inBuffer + ", Datei: " + inFile;
        `);
  const afterUndo = await cdp.evaluate<string>(`
    const editor = app.workspace.activeEditor?.editor;
    if (!editor) return "(kein Editor)";
    editor.undo();
    await new Promise((r) => setTimeout(r, 300));
    return editor.getValue().split("\\n").some((l) => l.startsWith("view:")) ? "steht noch" : "weg";
  `);
  record(
    "V6. Im Editor gespeichert, per Undo rückgängig",
    liveInEditor && clickedInEditor && inEditor !== null && afterUndo === "weg",
    inEditor === null
      ? `kein view: im Editor-Buffer — Datei: ${inFile ?? "auch nicht"} · Direktaufruf: ${direct} · (live: ${liveInEditor}, Panel: ${panelState.label}, Save: ${panelState.save}, Klick: ${clickedInEditor}, Notice: ${noticeText || "keine"})`
      : `${inEditor} → ${afterUndo}`,
  );

  await cdp.evaluate(
    `app.vault.setConfig("livePreview", ${JSON.stringify(previousLivePreview)}); return true;`,
  );

  // --- V7. Sidebar zu → Hover-Leiste, Sidebar auf → wieder weg ------------
  // Der Marker prüft die eigentliche Zusage aus Task 13: die Leiste kommt und geht
  // über `layout-change`, OHNE dass die Notiz neu aufgebaut wird. Ein Neuaufbau
  // würde denselben sichtbaren Endzustand erzeugen und die Regression verstecken.
  const toolbar = await cdp.evaluate<{
    afterClose: number;
    afterOpen: number;
    survived: boolean;
  }>(`
    const block = document.querySelector(".tdcb-block");
    if (block) block.dataset.smokeMark = "kept";
    app.workspace.detachLeavesOfType(${JSON.stringify(CONTROLS_VIEW)});
    await (async () => {
      ${waitFor(`return document.querySelectorAll(".tdcb-toolbar").length > 0 ? 1 : 0;`)}
    })();
    const afterClose = document.querySelectorAll(".tdcb-toolbar").length;
    await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)});
    await (async () => {
      ${waitFor(`return document.querySelectorAll(".tdcb-toolbar").length === 0 ? 1 : 0;`)}
    })();
    const afterOpen = document.querySelectorAll(".tdcb-toolbar").length;
    const survived = document.querySelector(".tdcb-block")?.dataset.smokeMark === "kept";
    return { afterClose, afterOpen, survived };
  `);
  record(
    "V7. Sidebar zu → Hover-Leiste erscheint, Sidebar auf → verschwindet",
    toolbar.afterClose > 0 && toolbar.afterOpen === 0,
    `zu: ${toolbar.afterClose} Leiste(n) · auf: ${toolbar.afterOpen}`,
  );
  record(
    "V8. Der Wechsel läuft ohne Neuaufbau der Notiz",
    toolbar.survived,
    toolbar.survived ? "Block-Element blieb dasselbe" : "Block wurde neu aufgebaut",
  );

  // --- V9. Embed: speichern deaktiviert, Fit funktioniert -----------------
  // Die bewusste Asymmetrie aus der Spec: ohne Codeblock gibt es nichts, worin man
  // eine Ansicht merken könnte — das muss man am Knopf sehen, nicht erst am Fehler.
  const embedBody = [
    "# GUI-Smoke Embed (automatisch erzeugt)",
    "",
    `![[${model}]]`,
    "",
  ].join("\n");
  await openNote(cdp, SMOKE_NOTE_EMBED, embedBody, "preview");
  const embedLive = await activateBlock(cdp);
  const embedButtons = await cdp.evaluate<{
    save: boolean;
    clear: boolean;
    fit: boolean;
    tooltip: string;
  }>(`
    const actions = document.querySelector(".tdcb-panel-actions");
    const find = (label) =>
      [...(actions?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
    const save = find("Save view");
    const clear = find("Clear view");
    const fit = find("Fit");
    return {
      save: !!save && save.disabled,
      clear: !!clear && clear.disabled,
      fit: !!fit && !fit.disabled,
      tooltip: save ? (save.title || save.getAttribute("aria-label") || "") : "(kein Knopf)",
    };
  `);
  record(
    "V9. Im Embed sind 'Save view'/'Clear view' deaktiviert, 'Fit' nicht",
    embedLive && embedButtons.save && embedButtons.clear && embedButtons.fit,
    `save ${embedButtons.save ? "aus" : "AN"} · clear ${embedButtons.clear ? "aus" : "AN"} · fit ${embedButtons.fit ? "an" : "AUS"}`,
  );
  record(
    "V10. Der deaktivierte Knopf sagt auch, warum",
    embedButtons.tooltip.includes("3d") && embedButtons.tooltip.includes("code block"),
    embedButtons.tooltip || "kein Tooltip",
  );

  // --- V11. Dieselbe Asymmetrie beim direkten Öffnen der Datei -------------
  // SMOKE.md Punkt 7 nennt zwei Wege ohne Codeblock: Embed UND geöffnete Datei.
  // Der zweite geht über die FileView, nicht über den Markdown-Renderer — deshalb ein
  // eigener Prüfpunkt und keine Annahme, dass der Embed für beide spricht.
  await cdp.evaluate(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(model)});
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file);
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 2000));
    return true;
  `);
  const fileViewButtons = await cdp.evaluate<{ save: string; fit: string; canvas: number }>(`
    await (async () => {
      ${waitFor(`return document.querySelectorAll(".tdcb-stage canvas").length > 0 ? 1 : 0;`)}
    })();
    const actions = document.querySelector(".tdcb-panel-actions");
    const find = (label) =>
      [...(actions?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
    const save = find("Save view");
    const fit = find("Fit");
    return {
      save: save ? (save.disabled ? "deaktiviert" : "bedienbar") : "(kein Knopf)",
      fit: fit ? (fit.disabled ? "deaktiviert" : "bedienbar") : "(kein Knopf)",
      canvas: document.querySelectorAll(".tdcb-stage canvas").length,
    };
  `);
  record(
    "V11. Die geöffnete Datei zeigt das Modell, kann aber nichts merken",
    fileViewButtons.canvas > 0 &&
      fileViewButtons.save === "deaktiviert" &&
      fileViewButtons.fit === "bedienbar",
    `${fileViewButtons.canvas} Canvas · Save ${fileViewButtons.save} · Fit ${fileViewButtons.fit}`,
  );

  // Das Datei-Blatt wieder schliessen: es bleibt sonst neben der nächsten Notiz offen
  // und liefert ein zweites, leeres `.tdcb-hint`, gegen das der nächste Punkt prüft.
  await cdp.evaluate(`
    for (const leaf of app.workspace.getLeavesOfType(${JSON.stringify(FILE_VIEW)})) leaf.detach();
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);

  // --- V12. Unbrauchbares view: meldet sich, ohne das Modell zu verstecken -
  const badBody = [
    "# GUI-Smoke kaputte Ansicht (automatisch erzeugt)",
    "",
    `${fence}3d`,
    `file: ${model}`,
    "title: Kaputt",
    "view: quatsch",
    fence,
    "",
  ].join("\n");
  await openNote(cdp, SMOKE_NOTE_BAD, badBody, "preview");
  const badLive = await activateBlock(cdp);
  // Auf das Canvas WARTEN, nicht sofort zählen: `getView()` liefert schon einen Wert,
  // während die Bühne noch aufgebaut wird. Ohne das Warten ist der Punkt ein Würfelwurf
  // (im zweiten Gesamtlauf am 2026-08-14 genau daran rot geworden).
  const bad = await cdp.evaluate<{ hint: string; canvas: number }>(`
    await (async () => {
      ${waitFor(`return document.querySelectorAll(".tdcb-stage canvas").length > 0 ? 1 : 0;`)}
    })();
    const hint = [...document.querySelectorAll(".tdcb-hint")].find((h) => h.textContent.trim());
    return {
      hint: hint ? hint.textContent.trim() : "",
      canvas: document.querySelectorAll(".tdcb-stage canvas").length,
    };
  `);
  record(
    "V12. 'view: quatsch' erzeugt eine Hinweiszeile",
    bad.hint.toLowerCase().includes("unknown view"),
    bad.hint.slice(0, 72) || "keine Hinweiszeile",
  );
  record(
    "V13. Das Modell bleibt trotz kaputter Ansicht sichtbar",
    badLive && bad.canvas > 0,
    `${bad.canvas} Canvas im Viewport`,
  );

  skipped(
    "SMOKE.md 'Ansicht merken' Punkt 5 (fünf Etagen, Aktiv-Rahmen)",
    "inhaltlich vom Abschnitt 'aktiver Block' abgedeckt (Prüfpunkte 5–7)",
  );
}

// --- Abschnitt: Basis-Checkliste (docs/SMOKE.md, Punkte 1-10 + "Zusätzlich") ------

/** Eine eigene Kopie des Modells anlegen. Zwei Gründe: der Abschnitt ändert die Datei
 *  (Punkt "Regenerierung") und darf das an einem echten Vault-Artefakt nicht tun; und
 *  ein Modell, das dem Lauf gehört, wird am Ende mit allem anderen abgeräumt.
 *  `readBinary`/`createBinary` statt `read`/`create`, damit auch `.glb` durchgeht. */
async function copyProbeModel(cdp: Cdp, model: string): Promise<string> {
  const extension = model.slice(model.lastIndexOf("."));
  const copy = `${SMOKE_MODEL_BASE}${extension}`;
  createdNotes.add(copy);
  await cdp.evaluate(`
    const source = app.vault.getAbstractFileByPath(${JSON.stringify(model)});
    const bytes = await app.vault.readBinary(source);
    const existing = app.vault.getAbstractFileByPath(${JSON.stringify(copy)});
    if (existing) await app.vault.modifyBinary(existing, bytes);
    else await app.vault.createBinary(${JSON.stringify(copy)}, bytes);
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
  return copy;
}

async function sectionBasics(cdp: Cdp, model: string): Promise<void> {
  // Der Grundfall ist der Standardmodus: der Block rendert ohne Zutun. Den Vorwert
  // schreibt `main` aus seinem Schnappschuss zurück, nicht dieser Abschnitt — sonst
  // hinge die Wiederherstellung daran, dass er sauber zu Ende läuft.
  await setSetting(cdp, "viewMode", "immediate");
  await setSetting(cdp, "maxContexts", 6);
  // Die Selbstdrehung MUSS aus. Sie ist kein Prüfgegenstand, aber sie bewegt die Kamera
  // dauernd von allein — mit ihr wird "Drehen bewegt die Kamera" grün, ohne dass die
  // Maus etwas bewirkt hätte, und "Doppelklick setzt zurück" rot, obwohl er es tut.
  // Gemessen 2026-08-14: im outpost-Vault steht `autoRotate` auf `true`, der erste Lauf
  // meldete deshalb einen Rücksetz-Fehler, den es nicht gibt (37° → 26° reine Drift).
  await setSetting(cdp, "autoRotate", false);
  await closeExtraLeaves(cdp);
  const probe = await copyProbeModel(cdp, model);

  const noteBody = [
    "# GUI-Smoke Basis (automatisch erzeugt, wird nach dem Lauf gelöscht)",
    "",
    `${fence}3d`,
    `file: ${probe}`,
    `title: ${BASIS_BLOCK_TITLE}`,
    fence,
    "",
  ].join("\n");
  await openNote(cdp, SMOKE_NOTE_BASIS, noteBody, "preview");
  await cdp.evaluate(
    `await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); return true;`,
  );

  // --- B1. Grundfall: der Block zeigt wirklich ein Modell ------------------
  // Gemessen wird nicht "ein Canvas hängt im DOM", sondern dass darauf mehr als eine
  // Farbe steht. Ein Canvas entsteht auch dann, wenn das Laden scheitert oder der
  // Kontext verloren geht — der Prüfpunkt wäre grün und der Block schwarz.
  const rendered = await cdp.evaluate<{ colors: number; width: number } | null>(`
    ${SAMPLER}
    ${waitFor(
      `
      const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
      if (!canvas || canvas.clientWidth === 0) return 0;
      const stats = sample(canvas);
      if (!stats || stats.colors < 3) return 0;
      return { colors: stats.colors, width: canvas.clientWidth };
    `,
      20_000,
    )}
  `);
  record(
    "B1. Der Block rendert ein sichtbares Modell (nicht nur ein Canvas)",
    rendered !== null,
    rendered ? `${rendered.colors} Farbtöne · ${rendered.width}px breit` : await describeScene(cdp),
  );
  if (!rendered) {
    skipIds(["B2", "B3", "B4", "B5", "B5b", "B6", "B6b", "B6c", "B7", "B8", "B9", "B10", "B11", "B12"], "ohne gerendertes Modell ist keiner der Folgepunkte aussagekräftig");
    return;
  }

  // --- B6b/B6c. Layout auf EINER Instanz: ein bewegter Blick bleibt (B6b, nach B6), ein nicht bewegter wird neu eingepasst (B6c, vor B2) ----
  // Der Schutz in `viewport.ts` (`RefitTracker`, core/refit-policy.ts): ein Blick, den der Nutzer per Orbit/Pan/Zoom bewegt hat, bleibt bei
  // einer Groessenaenderung stehen; ein nicht bewegter wird eingepasst. Der Zwang ist die Breite des Bühnen-Elements (max-width auf
  // Seitenverhaeltnis 0,5, derselbe Griff wie SH13), KEIN zweites Blatt: ein Split auf der geoeffneten Datei erzeugt eine zweite Instanz mit
  // eigenem Erst-Fit (gemessen Welle 21) und misst dann deren Kamera. Dieser Entwurf loest die alte B6b ab (Task „GUI-Smoke B6b fehlt“):
  // das Tor `layoutSettled` gibt es nicht mehr, der Schutz ist `userMoved`.
  // Das Daempfen von OrbitControls laeuft nach einem Zug noch einige Sekunden nach (gemessen: Kamera driftet ~0,002 Einheiten, und ein Fit
  // direkt danach wird von den Nachlauf-Aenderungen wieder als 'Nutzer hat bewegt' gewertet, Timeline '-MMMM…' nach applyView(null)).
  // Beide Punkte warten deshalb, bis die Kamera steht, sonst messen sie den Nachlauf statt der Regel.
  const SETTLE_CAM = `
    const camPos = () => { const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get()?.host?.viewport?.camera; return c ? [c.position.x, c.position.y, c.position.z].map((x) => x.toFixed(6)).join(",") : ""; };
    const settleCam = async () => {
      let last = null, steady = 0;
      for (let i = 0; i < 80 && steady < 10; i++) { await new Promise((r) => setTimeout(r, 100)); const k = camPos(); steady = k === last ? steady + 1 : 0; last = k; }
      return steady >= 10;
    };
  `;
  const narrowProbe = `
    ${SETTLE_CAM}
    // Wie B2: ein Klick ohne Bewegung weckt den Controller (ohne ihn gibt es keinen Blick zu lesen), bewegt aber nichts.
    const wake = ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 0, 0)};
    ${SETTLE_VIEW}
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!controller || !canvas || !canvas.parentElement) return { error: "kein Controller/Canvas" };
    const stage = canvas.parentElement;
    // Erst das Layout beruhigen lassen: nach B6 (Split schliessen) waechst der Viewport noch; ein Zwang, der gegen eine wachsende
    // Breite laeuft, aendert die Breite nicht und misst nichts.
    let lastWidth = -1, steady = 0;
    for (let i = 0; i < 40 && steady < 4; i++) {
      await new Promise((r) => setTimeout(r, 150));
      steady = canvas.clientWidth === lastWidth ? steady + 1 : 0;
      lastWidth = canvas.clientWidth;
    }
    // Weltposition der Kamera: 'getView()' ist relativ zum Einpass-Abstand und aendert sich mit dem Seitenverhaeltnis, auch wenn die Kamera
    // stehen bleibt (gemessen: Distanz 1 → 0.62 bei unverrueckter Kamera). Der Controller ist der BlockChild, 'host.viewport.camera' ist
    // TypeScript-private, im Renderer aber lesbar.
    const cam = () => { const c = controller.host?.viewport?.camera; return c ? [c.position.x, c.position.y, c.position.z] : null; };
    await settleCam();
    const before = await settleView(controller);
    const posBefore = cam();
    const cssBefore = canvas.clientWidth;
    const height = canvas.clientHeight;
    let changed = false;
    var target = 0;
    try {
      target = Math.round(Math.min(height * 0.5, cssBefore * 0.6));
      stage.style.maxWidth = target + "px";
      for (let i = 0; i < 60 && canvas.clientWidth > cssBefore * 0.7; i++) await new Promise((r) => setTimeout(r, 100));
      changed = canvas.clientWidth <= cssBefore * 0.7;
      var after = await settleView(controller);
      var posAfter = cam();
    } finally {
      stage.style.maxWidth = "";
      await new Promise((r) => setTimeout(r, 700));
    }
    return { before, after, posBefore, posAfter: typeof posAfter === "undefined" ? null : posAfter, cssBefore, cssAfter: target, changed, error: null };
  `;
  interface NarrowResult { before: ViewValues | null; after: ViewValues | null; posBefore: number[] | null; posAfter: number[] | null; cssBefore: number; cssAfter: number; changed: boolean; error: string | null }

  // B6c (vor B2, solange der Blick unberuehrt ist): der frisch eingepasste Blick wird bei schmalerem Viewport NEU eingepasst. Ein Doppelklick-Reset
  // nach einem Orbit taugt dafuer nicht: gemessen bleibt 'userMoved' danach nicht false (Timeline '-MMMM…' 100 ms nach dem Reset, auch nach
  // applyView(null) und nach Warten auf eine stehende Kamera, Befund an den Master, Welle 22). Der Gegenstueck-Beleg zu B6b ist so: ohne
  // dass resize() neu einpasst, wuerde B6b auch gruen (CORE-TEST-08), B6c zeigt, dass der Weg die Stelle erreicht.
  const wakeError = await cdp.evaluate<string | null>(`return ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 0, 0)};`);
  await pollUntil(cdp, `const c = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get(); return c && c.getView() ? 1 : 0;`, 6000);
  const unmovedNarrow = await cdp.evaluate<NarrowResult>(narrowProbe);
  if (unmovedNarrow.error != null || !unmovedNarrow.changed || !unmovedNarrow.before || !unmovedNarrow.after) {
    nothingMeasured("B6c. Ein nicht bewegter Blick wird neu eingepasst, wenn der Viewport schmaler wird", (unmovedNarrow.error ?? "die Breite hat sich nicht geaendert (kein Layout-Wechsel erreicht)") + ` · Weck-Zug: ${wakeError ?? "ok"} · ${await describeScene(cdp)}`);
  } else {
    const refit = unmovedNarrow.posBefore && unmovedNarrow.posAfter ? Math.hypot(...unmovedNarrow.posBefore.map((x, i) => x - (unmovedNarrow.posAfter?.[i] ?? 0))) : null;
    if (refit === null) nothingMeasured("B6c. Ein nicht bewegter Blick wird neu eingepasst, wenn der Viewport schmaler wird", "die Kamera ist nicht lesbar (host.viewport.camera)");
    else {
      record(
        "B6c. Ein nicht bewegter Blick wird neu eingepasst, wenn der Viewport schmaler wird",
        refit > 0.05,
        `Kameraposition bewegt sich um ${refit.toFixed(3)} (Distanz im Blick ${unmovedNarrow.before.distance} → ${unmovedNarrow.after.distance}) bei Breite ${unmovedNarrow.cssBefore}→${unmovedNarrow.cssAfter}px`,
      );
    }
  }

  // --- B2. Orbit ----------------------------------------------------------
  // Erst ein Klick OHNE Bewegung: er weckt den Controller (die Sidebar bedient das
  // zuletzt berührte Modell), verdreht die Kamera aber noch nicht — nur so gibt es
  // einen Vorher-Wert, gegen den sich der Drag messen lässt.
  const orbit = await cdp.evaluate<{
    before: ViewValues | null;
    after: ViewValues | null;
    error: string | null;
  }>(`
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const wake = ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 0, 0)};
    const controller = plugin.active.get();
    if (!controller) return { before: null, after: null, error: wake ?? "Klick weckte keinen Controller" };
    const before = controller.getView();
    const error = ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 120, 36)};
    return { before, after: controller.getView(), error };
  `);
  record(
    "B2. Orbit per echter Maus dreht die Kamera",
    orbit.error === null &&
      orbit.before !== null &&
      JSON.stringify(orbit.before) !== JSON.stringify(orbit.after),
    orbit.error ?? `${JSON.stringify(orbit.before)} → ${JSON.stringify(orbit.after)}`,
  );

  // --- B3. Zoom -----------------------------------------------------------
  // Das Rad geht an OrbitControls' eigenen `wheel`-Handler; `deltaY < 0` ist
  // Heranzoomen. Geprüft wird die Änderung, nicht die Richtung: die Richtung ist
  // OrbitControls-Konvention und nicht das, was dieses Plugin zusagt.
  const zoom = await cdp.evaluate<{
    before: ViewValues | null;
    after: ViewValues | null;
    error: string | null;
  }>(`
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!controller || !canvas) return { before: null, after: null, error: "kein Controller/Canvas" };
    const before = controller.getView();
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -300, bubbles: true, cancelable: true,
      clientX: Math.round(rect.left + rect.width / 2),
      clientY: Math.round(rect.top + rect.height / 2),
    }));
    await new Promise((r) => setTimeout(r, 500));
    return { before, after: controller.getView(), error: null };
  `);
  record(
    "B3. Das Mausrad ändert die Distanz",
    zoom.error === null &&
      zoom.before !== null &&
      zoom.after !== null &&
      Math.abs(zoom.before.distance - zoom.after.distance) > 0.01,
    zoom.error ?? `Distanz ${zoom.before?.distance} → ${zoom.after?.distance}`,
  );

  // --- B4. Pan ------------------------------------------------------------
  // Pan verschiebt den Blickpunkt, nicht die Bahn — es steht deshalb bewusst NICHT in
  // `ViewSpec` (orbit-relativ, s. `core/view-spec.ts`). Am Controller ist die Wirkung
  // also nicht sichtbar; gemessen wird sie am Bild. Dass die drei Winkel dabei
  // unverändert bleiben, ist die zweite Hälfte der Aussage und steht im Detail.
  const pan = await cdp.evaluate<{
    changed: boolean;
    view: string;
    error: string | null;
  }>(`
    ${SAMPLER}
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!controller || !canvas) return { changed: false, view: "", error: "kein Controller/Canvas" };
    const beforeView = JSON.stringify(controller.getView());
    const before = sample(canvas);
    const error = ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 96, 0, 2)};
    const after = sample(canvas);
    if (!before || !after) return { changed: false, view: "", error: error ?? "Canvas nicht lesbar" };
    const afterView = JSON.stringify(controller.getView());
    return {
      changed: before.hash !== after.hash,
      view: beforeView === afterView ? "Winkel unverändert (erwartet)" : beforeView + " → " + afterView,
      error,
    };
  `);
  record(
    "B4. Pan (rechte Maustaste) verschiebt das Bild",
    pan.error === null && pan.changed,
    pan.error ?? `${pan.changed ? "Bild verändert" : "Bild identisch"} · ${pan.view}`,
  );

  // --- B5. Doppelklick setzt zurück ---------------------------------------
  // Nach B2-B4 steht die Kamera irgendwo. Der Rückweg zielt auf den Zustand aus B2,
  // also auf die eingepasste Ansicht — nicht auf einen festen Winkel: welche Ansicht
  // "eingepasst" heißt, hängt am Modell und ist nichts, was der Smoke behaupten darf.
  const reset = await cdp.evaluate<{ after: ViewValues | null; error: string | null }>(`
    ${SETTLE_VIEW}
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!controller || !canvas) return { after: null, error: "kein Controller/Canvas" };
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, cancelable: true,
      clientX: Math.round(rect.left + rect.width / 2),
      clientY: Math.round(rect.top + rect.height / 2),
    }));
    return { after: await settleView(controller), error: null };
  `);
  record(
    "B5. Doppelklick setzt die Ansicht auf den Einpass-Zustand zurück",
    reset.error === null && near(orbit.before, reset.after),
    reset.error ?? `${JSON.stringify(orbit.before)} (Start) → ${JSON.stringify(reset.after)}`,
  );

  // --- B5b. Nach dem Reset bleibt `userMoved` false ------------------------
  // Gemessen Welle 22: nach einem Orbit und Doppelklick-Reset stand `refit.userMoved()` 100 ms spaeter wieder auf true (Daempfungs-Rest
  // des Orbits feuerte `change` ausserhalb von `applyFit`). Gegenprobe: ohne die Daempfungs-Raeumung in `applyFit()` ist dieser Punkt rot.
  const movedAfterReset = await cdp.evaluate<{ timeline: string; error: string | null }>(`
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const refit = controller?.host?.viewport?.refit;
    if (!refit || typeof refit.userMoved !== "function") return { timeline: "", error: "host.viewport.refit.userMoved nicht lesbar" };
    let tl = "";
    for (let i = 0; i < 15; i++) { tl += refit.userMoved() ? "M" : "-"; await new Promise((r) => setTimeout(r, 100)); }
    return { timeline: tl, error: null };
  `);
  if (movedAfterReset.error) nothingMeasured("B5b. Nach dem Reset gilt der Blick nicht als vom Nutzer bewegt", movedAfterReset.error);
  else record("B5b. Nach dem Reset gilt der Blick nicht als vom Nutzer bewegt", !movedAfterReset.timeline.includes("M"), `Timeline 1,5 s (je 100 ms, '-' = nicht bewegt): ${movedAfterReset.timeline}`);

  // --- B6. Layout: die Notiz im Split ------------------------------------
  // Nicht das CSS anfassen, sondern die Pane wirklich teilen: der `ResizeObserver` in
  // `viewer-host.ts` hängt am Container, und nur ein echter Layout-Wechsel beweist,
  // dass er greift. Geprüft wird der RENDERER-Puffer (`canvas.width`), nicht die
  // CSS-Breite — die folgt auch dann, wenn three das Bild bloß verzerrt hochskaliert.
  const layout = await cdp.evaluate<{
    beforeCss: number;
    beforeBuffer: number;
    afterCss: number;
    afterBuffer: number;
  }>(`
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    const beforeCss = canvas.clientWidth;
    const beforeBuffer = canvas.width;
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_BASIS)});
    const split = app.workspace.getLeaf("split");
    await split.openFile(file, { state: { mode: "preview" } });
    // Gewartet wird auf BEIDE Groessen, nicht nur auf die CSS-Breite: der
    // ResizeObserver schreibt den Renderer-Puffer erst im Frame nach dem
    // Layout-Wechsel. Wer nur auf clientWidth wartet und sofort danach canvas.width
    // liest, erwischt den Puffer manchmal noch alt und macht den Punkt sporadisch
    // rot, obwohl das Plugin richtig arbeitet. Gemessen am 2026-08-19 in der
    // Gegenprobe zu B13-B15: CSS 698 auf 362px, Puffer 1396 auf 1396px — im selben
    // Lauf, in dem der eingebaute Defekt gar nichts mit Layout zu tun hatte.
    // Bleibt der Puffer wirklich stehen, laeuft das Warten in seine Frist und der
    // Punkt wird rot — nur eben langsam statt falsch.
    await (async () => {
      ${waitFor(
        "return (canvas.clientWidth < beforeCss && canvas.width < beforeBuffer) ? 1 : 0;",
      )}
    })();
    const afterCss = canvas.clientWidth;
    const afterBuffer = canvas.width;
    split.detach();
    await new Promise((r) => setTimeout(r, 800));
    return { beforeCss, beforeBuffer, afterCss, afterBuffer };
  `);
  record(
    "B6. Im Split schrumpft der Viewport mit — auch der Renderer-Puffer",
    layout.afterCss < layout.beforeCss && layout.afterBuffer < layout.beforeBuffer,
    `CSS ${layout.beforeCss}→${layout.afterCss}px · Puffer ${layout.beforeBuffer}→${layout.afterBuffer}px`,
  );

  // B6b: erst echter Orbit (der Blick gilt als bewegt), dann schmal.
  // Zweimal ziehen wie B2 (der erste Zug weckt den Block, falls er noch als Standbild steht); gueltig ist der Punkt nur, wenn der Blick
  // danach wirklich ein anderer ist (CORE-TEST-22: sonst misst er den Einpass-Zustand und sieht aus wie ein Befund).
  const dragResult = await cdp.evaluate<{ error: string | null; fit: ViewValues | null; moved: ViewValues | null }>(`
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    const fit = controller ? controller.getView() : null;
    let error = await ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 0, 0)};
    error = error ?? await ${dragCanvas(`document.querySelector(".tdcb-block canvas")`, 120, 36)};
    return { error, fit, moved: controller ? controller.getView() : null };
  `);
  const dragError = dragResult.error ?? (dragResult.fit && dragResult.moved && !near(dragResult.fit, dragResult.moved) ? null : "der Orbit hat den Blick nicht veraendert");
  const movedNarrow = await cdp.evaluate<NarrowResult>(narrowProbe);
  if (dragError != null || movedNarrow.error != null || !movedNarrow.changed) {
    nothingMeasured("B6b. Ein bewegter Blick bleibt, wenn der Viewport schmaler wird", dragError ?? movedNarrow.error ?? `die Breite hat sich nicht geaendert (kein Layout-Wechsel erreicht): ${JSON.stringify(movedNarrow)}`);
  } else {
    const fmt = (v: number[] | null): string => (v ? `[${v.map((x) => x.toFixed(3)).join(", ")}]` : "?");
    const moved = movedNarrow.posBefore && movedNarrow.posAfter ? Math.hypot(...movedNarrow.posBefore.map((x, i) => x - (movedNarrow.posAfter?.[i] ?? 0))) : null;
    if (moved === null) nothingMeasured("B6b. Ein bewegter Blick bleibt, wenn der Viewport schmaler wird", "die Kamera ist nicht lesbar (host.viewport.camera)");
    else {
      record(
        "B6b. Ein bewegter Blick bleibt, wenn der Viewport schmaler wird",
        moved < 0.05,
        `Kameraposition ${fmt(movedNarrow.posBefore)} → ${fmt(movedNarrow.posAfter)} (Abweichung ${moved.toFixed(4)}) bei Breite ${movedNarrow.cssBefore}→${movedNarrow.cssAfter}px`,
      );
    }
  }
  // --- B7. Theme ----------------------------------------------------------
  // Über die Body-Klassen, NICHT über `app.changeTheme`: der API-Aufruf schreibt nach
  // `.obsidian/appearance.json` und macht aus einem system-folgenden Vault einen fest
  // eingestellten (s. Abschnitt "aktiver Block", Punkt 8). Der Klassentausch allein
  // genügt hier aber nicht: die Szenenfarbe wird nicht per CSS gesetzt, sondern in
  // `main.ts` beim `css-change`-Ereignis neu aus den Variablen gelesen — ohne das
  // `trigger` bliebe der WebGL-Hintergrund stehen und der Punkt wäre falsch-rot.
  const theme = await cdp.evaluate<{
    dark: [number, number, number] | null;
    light: [number, number, number] | null;
  }>(`
    ${SAMPLER}
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    const body = document.body;
    const wasDark = body.classList.contains("theme-dark");
    const apply = async (dark) => {
      body.classList.toggle("theme-dark", dark);
      body.classList.toggle("theme-light", !dark);
      app.workspace.trigger("css-change");
      await new Promise((r) => setTimeout(r, 900));
      const stats = sample(canvas);
      return stats ? stats.avg : null;
    };
    const dark = await apply(true);
    const light = await apply(false);
    await apply(wasDark);
    return { dark, light };
  `);
  const themeDistance =
    theme.dark && theme.light
      ? theme.dark.reduce((sum, value, index) => sum + Math.abs(value - (theme.light as number[])[index]), 0)
      : 0;
  record(
    "B7. Der Viewport folgt dem Theme (hell ≠ dunkel)",
    themeDistance > 30,
    `dunkel rgb(${theme.dark?.join(",") ?? "?"}) · hell rgb(${theme.light?.join(",") ?? "?"}) · Abstand ${themeDistance}`,
  );

  // --- B8. Regenerierung --------------------------------------------------
  // Der Loop-Fall, für den dieses Plugin entstanden ist: ein Skript erzeugt die Datei
  // neu, während die Notiz offen ist. Geändert wird die KOPIE, nicht das Original —
  // und geprüft wird das Bild, nicht der Dateiinhalt: dass die Datei anders ist, weiß
  // der Smoke ohnehin, die Frage ist, ob der Viewport das mitbekommt.
  if (!probe.endsWith(".gltf")) {
    skipped("B8. Eine extern neu erzeugte Datei erneuert die Ansicht ohne Neustart", `Prüfmodell ist ${probe} — die Änderung braucht Text-glTF`);
  } else {
    const regenerated = await cdp.evaluate<{ before: number | null; after: number | null; moved: string }>(`
      ${SAMPLER}
      const canvasNow = () => document.querySelector(".tdcb-block canvas");
      const before = sample(canvasNow());
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(probe)});
      const doc = JSON.parse(await app.vault.read(file));
      // Einen Knoten weit genug verschieben, dass das Bild sich sicher ändert. Welcher
      // ist gleichgültig — der Punkt misst die Reaktion, nicht die Geometrie.
      const node = (doc.nodes ?? [])[0];
      if (!node) return { before: before ? before.hash : null, after: null, moved: "kein Knoten in der Datei" };
      const zurueck = node.translation ? [...node.translation] : [0, 0, 0];
      node.translation = [(node.translation?.[0] ?? 0) + 25, (node.translation?.[1] ?? 0) + 15, node.translation?.[2] ?? 0];
      await app.vault.modify(file, JSON.stringify(doc));
      const after = await (async () => {
        ${waitFor(`
          const stats = sample(canvasNow());
          return stats && before && stats.hash !== before.hash ? stats.hash : 0;
        `, 12_000)}
      })();
      // ⚠️ Die Verschiebung ZURUECKNEHMEN. Ohne das laeuft der ganze restliche Abschnitt
      // gegen ein Modell, dessen erster Knoten 25 Einheiten neben dem Rest steht — der
      // Auto-Fit passt dann korrekt auf eine Bounding-Box mit Radius ~24 ein, und das
      // eigentliche Modell ist ein Fleck am Bildrand. Das kostete B17 als "kein Bild"
      // (gemessen 2026-09-03: bounds bis (29,15), Blickziel (12.5,7.5,0), coverage 3
      // gegen die geforderten 5) und sah dabei wie ein Beleuchtungs-Befund aus.
      // Genau deshalb war B17 ISOLIERT gruen und im Lauf rot.
      node.translation = zurueck;
      await app.vault.modify(file, JSON.stringify(doc));
      await new Promise((r) => setTimeout(r, 600));
      return { before: before ? before.hash : null, after, moved: node.name ?? "(namenlos)" };
    `);
    record(
      "B8. Eine extern neu erzeugte Datei erneuert die Ansicht ohne Neustart",
      regenerated.before !== null && regenerated.after !== null,
      regenerated.before === null
        ? "Ausgangsbild nicht lesbar"
        : regenerated.after === null
          ? `Bild blieb unverändert, nachdem "${regenerated.moved}" verschoben wurde`
          : `"${regenerated.moved}" verschoben → Bild neu`,
    );
  }

  // --- B9. Kein Leck beim Tippen im Block ---------------------------------
  // Der teuerste Fehler dieser Plugin-Gattung: Obsidian baut den Codeblock bei jedem
  // Tastendruck neu auf, und jede nicht freigegebene Szene hält einen WebGL-Kontext.
  // Nach ein paar Minuten Tippen ist das Kontext-Limit des Browsers erreicht und
  // fremde Plugins gehen mit unter. Getippt wird im ECHTEN Editor-Puffer (nicht per
  // `vault.modify`), weil nur der den Live-Preview-Neuaufbau auslöst, um den es geht.
  const previousLivePreview = await cdp.evaluate<boolean>(
    `return app.vault.getConfig("livePreview") === true;`,
  );
  await openInLivePreview(cdp, SMOKE_NOTE_BASIS);
  const leak = await cdp.evaluate<{ before: number; after: number; blocks: number; typed: number }>(`
    const count = () => document.querySelectorAll("canvas").length;
    const editor = app.workspace.activeEditor?.editor;
    if (!editor) return { before: 0, after: 0, blocks: 0, typed: 0 };
    await (async () => {
      ${waitFor(`return document.querySelectorAll(".tdcb-block canvas").length > 0 ? 1 : 0;`, 15_000)}
    })();
    const before = count();
    let typed = 0;
    for (let round = 0; round < 8; round++) {
      const lines = editor.getValue().split("\\n");
      const index = lines.findIndex((l) => l.startsWith("title:"));
      if (index === -1) break;
      editor.replaceRange("x", { line: index, ch: lines[index].length });
      typed++;
      await new Promise((r) => setTimeout(r, 300));
    }
    // Dem Aufräumen Zeit lassen: die Freigabe hängt an Obsidians Unload-Zyklus, ein
    // sofortiger Zähler misst den Übergangszustand und wäre zufällig rot.
    await new Promise((r) => setTimeout(r, 2500));
    return { before, after: count(), blocks: document.querySelectorAll(".tdcb-block").length, typed };
  `);
  record(
    "B9. Achtmal im Block getippt hinterlässt keine verwaisten Canvas",
    leak.typed === 8 && leak.blocks === 1 && leak.after <= leak.before,
    `${leak.typed} Änderungen · ${leak.before} → ${leak.after} Canvas im Dokument · ${leak.blocks} Block`,
  );
  await cdp.evaluate(
    `app.vault.setConfig("livePreview", ${JSON.stringify(previousLivePreview)}); return true;`,
  );

  // --- B10. Fünf Blöcke in einer Notiz ------------------------------------
  const manyBody = [
    "# GUI-Smoke fünf Blöcke (automatisch erzeugt)",
    "",
    ...[1, 2, 3, 4, 5].flatMap((n) => [`${fence}3d`, `file: ${probe}`, `title: Etage ${n}`, fence, ""]),
  ].join("\n");
  await closeExtraLeaves(cdp);
  await openNote(cdp, SMOKE_NOTE_MANY, manyBody, "preview");
  await pollUntil(
    cdp,
    `return document.querySelector(".markdown-preview-view .tdcb-block canvas") ? 1 : 0;`,
    40_000,
  );
  const many = await cdp.evaluate<{ drawn: string[]; titles: string[] }>(`
    ${SAMPLER}
    ${SCROLL_SWEEP}
  `);
  record(
    "B10. Beim Durchscrollen zeigen alle fünf Blöcke ein Modell",
    many.drawn.length === 5 && many.titles.length === 5,
    `${many.drawn.length}/${many.titles.length} gezeichnet — nicht gezeichnet: ${many.titles.filter((t) => !many.drawn.includes(t)).join(", ") || "keiner"}`,
  );

  // --- B11. Kontext-Budget ------------------------------------------------
  // "Maximum live 3D views" auf 2: der Rest muss zum Standbild werden, nicht schwarz.
  // Die Grenze wirkt beim Aufbau, nicht rückwirkend — deshalb erst umstellen, dann die
  // Notiz neu aufbauen. Ohne den Neuaufbau bliebe alles live und der Punkt grün, ohne
  // dass die Einstellung je gegriffen hätte.
  await setSetting(cdp, "maxContexts", 2);
  await reopenNote(cdp, SMOKE_NOTE_MANY, "preview");
  await pollUntil(
    cdp,
    `return document.querySelector(".markdown-preview-view .tdcb-block canvas") ? 1 : 0;`,
    40_000,
  );
  const budget = await cdp.evaluate<{
    drawn: string[];
    titles: string[];
    live: number;
    frozen: number;
    images: number;
  }>(`
    ${SAMPLER}
    ${SCROLL_SWEEP}
  `);
  record(
    "B11. 'Maximum live 3D views' = 2 hält nur zwei Ansichten live",
    budget.titles.length === 5 && budget.live <= 2 && budget.frozen >= 1,
    `${budget.live} live · ${budget.frozen} eingefroren (${budget.images} mit Standbild) · ${budget.titles.length} Blöcke gesehen`,
  );

  // --- B12. Poster-Qualität -----------------------------------------------
  // Das eingefrorene Bild muss das Modell zeigen. Ist es leer, war der Zeichenpuffer
  // beim `toDataURL` schon geleert (`preserveDrawingBuffer` in `viewer/viewport.ts`) —
  // ein Fehler, den man am DOM nicht sieht, weil das `<img>` ordentlich dahängt.
  const poster = await cdp.evaluate<{ found: number; drawn: number; sample: number | null }>(`
    ${SAMPLER}
    const images = [...document.querySelectorAll(".markdown-preview-view img.tdcb-poster")];
    const stats = images.map((img) => (img.complete && img.naturalWidth > 0 ? sample(img) : null));
    const usable = stats.filter((s) => s && s.colors >= 3);
    return { found: images.length, drawn: usable.length, sample: usable[0] ? usable[0].colors : null };
  `);
  record(
    "B12. Das Standbild zeigt das Modell, nicht eine leere Fläche",
    poster.found > 0 && poster.drawn > 0,
    poster.found === 0
      ? "kein Standbild da — nicht prüfbar"
      : `${poster.drawn}/${poster.found} Standbilder mit Bildinhalt (${poster.sample ?? 0} Farbtöne)`,
  );
  await setSetting(cdp, "maxContexts", 6);

  // --- B13-B15. Fehlerfälle -----------------------------------------------
  // Alle drei in einer Notiz: die Meldungen hängen am Block, nicht am Zustand des
  // Plugins, und ein gemeinsamer Aufbau spart drei Ladezyklen.
  createdNotes.add(SMOKE_WRONG_EXT);
  await cdp.evaluate(`
    const path = ${JSON.stringify(SMOKE_WRONG_EXT)};
    if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, "# nicht wirklich ein Modell");
    return true;
  `);
  const errorBody = [
    "# GUI-Smoke Fehlerfälle (automatisch erzeugt)",
    "",
    `${fence}3d`,
    "file: _tdcb-gibt-es-nicht.glb",
    "title: Fehlt",
    fence,
    "",
    `${fence}3d`,
    `file: ${SMOKE_WRONG_EXT}`,
    "title: Endung",
    fence,
    "",
    `${fence}3d`,
    `file: ${probe}`,
    "title: Tippfehler",
    "heigth: 400",
    fence,
    "",
  ].join("\n");
  await closeExtraLeaves(cdp);

  await openNote(cdp, SMOKE_NOTE_ERRORS, errorBody, "preview");
  await pollUntil(
    cdp,
    `
      const preview = document.querySelector(".markdown-preview-view");
      const block = [...(preview?.querySelectorAll(".tdcb-block") ?? [])].find(
        (b) => b.querySelector(".tdcb-title")?.textContent.trim() === "Tippfehler",
      );
      return block && block.querySelector("canvas") ? 1 : 0;
    `,
    40_000,
  );
  const errors = await cdp.evaluate<{ missing: string; format: string; hint: string; canvas: number }>(`
    // ⚠️ Auf die LESE-Ansicht scopen, nicht aufs ganze Dokument. Obsidian haelt beide
    // Ansichten derselben Notiz im DOM: die Live-Preview-Fassung im
    // 'markdown-source-view' (unsichtbar, 0x0, ohne Canvas und ohne Meldung) und die
    // gerenderte im 'markdown-preview-view'. Ein ungescoptes 'querySelectorAll' findet
    // beide, und '.find' nimmt die erste — also die leere. Referenzform ist dieselbe wie
    // in B10-B12. Gemessen 2026-09-02, s. docs/SMOKE.md.
    const preview = document.querySelector(".markdown-preview-view");
    const byTitle = (title) =>
      [...(preview?.querySelectorAll(".tdcb-block") ?? [])].find(
        (b) => b.querySelector(".tdcb-title")?.textContent.trim() === title,
      );

    const messageIn = (title) => {
      const block = byTitle(title);
      if (!block) return "(Block fehlt)";
      const box = block.querySelector(".tdcb-message-error, .tdcb-message");
      return box ? box.textContent.trim() : "(keine Meldung)";
    };
    const typo = byTitle("Tippfehler");
    const hint = typo?.querySelector(".tdcb-hint");
    return {
      missing: messageIn("Fehlt"),
      format: messageIn("Endung"),
      hint: hint ? hint.textContent.trim() : "(kein Hinweis)",
      canvas: typo ? typo.querySelectorAll("canvas").length : 0,
    };
  `);
  record(
    "B13. Fehlende Datei nennt den Pfad",
    errors.missing.includes("File not found") && errors.missing.includes("_tdcb-gibt-es-nicht.glb"),
    errors.missing.slice(0, 80),
  );
  record(
    "B14. Falsche Endung nennt die unterstützten Formate",
    errors.format.includes("Unsupported format") && errors.format.includes("glb"),
    errors.format.slice(0, 80),
  );
  record(
    "B15. Ein Tippfehler im Schlüssel meldet sich, versteckt aber das Modell nicht",
    errors.hint.toLowerCase().includes("heigth") && errors.canvas > 0,
    `${errors.hint.slice(0, 60)} · ${errors.canvas} Canvas im selben Block`,
  );

  // --- B16. STL -----------------------------------------------------------
  // Eine echte STL aus dem Vault hat Vorrang; gibt es keine, legt der Lauf seine eigene
  // an, statt den Punkt zu überspringen — sonst fährt die STL-Kette in einem Vault ohne
  // STL nie jemand, und "übersprungen" liest sich nach dem dritten Mal wie "abgedeckt".
  const stl = await cdp.evaluate<string>(`
    const existing = app.vault.getFiles().filter((f) => /\\.stl$/i.test(f.path)).sort((a, b) => a.path.localeCompare(b.path))[0];
    if (existing) return existing.path;
    const path = ${JSON.stringify(SMOKE_MODEL_STL)};
    const current = app.vault.getAbstractFileByPath(path);
    const body = ${JSON.stringify(FALLBACK_STL)};
    if (current) await app.vault.modify(current, body);
    else await app.vault.create(path, body);
    await new Promise((r) => setTimeout(r, 300));
    return path;
  `);
  createdNotes.add(SMOKE_MODEL_STL);
  {
    await openNote(
      cdp,
      SMOKE_NOTE_STL,
      [`${fence}3d`, `file: ${stl}`, "title: STL", fence, ""].join("\n"),
      "preview",
    );
    const stlStats = await pollUntil<{ coverage: number; colors: number; message: string }>(
      cdp,
      `
        ${SAMPLER}
        const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
        const stats = canvas ? sample(canvas) : null;
        // Schwelle 2 % statt 5 %: das Oktaeder fuellt nur einen Teil des Bildes, und der Anteil
        // sinkt mit der Canvas-Breite (Fenster 1024 px: 7 %, 1500 px: 4 %). Bei 5 % meldete B16
        // in einem breiteren Fenster "nichts gezeichnet", obwohl gezeichnet war (Welle 14).
        // Ein leeres Canvas liegt bei 0 % und einem Farbton.
        if (!stats || stats.coverage < 2 || stats.colors < 3) return null;
        const box = document.querySelector(".tdcb-message-error");
        return { coverage: stats.coverage, colors: stats.colors, message: box ? box.textContent.trim() : "" };
      `,
      30_000,
    );
    record(
      "B16. Eine STL-Datei lädt und ist sichtbar",
      stlStats !== null && stlStats.message === "",
      stlStats
        ? `${stlStats.coverage}% der Fläche belegt · ${stlStats.colors} Farbtöne · ${stl}`
        : `nichts gezeichnet (${stl})`,
    );
  }

  // --- B17. Die drei Beleuchtungs-Zustände sehen verschieden aus ----------
  // Gemessen wird das BILD, nicht die Einstellung: dass ein Dropdown seinen Wert
  // speichert, sagt nichts darüber, ob der Renderpfad ihn je erreicht. Genau diese
  // Lücke war der Smoke-#5-Befund bei "Auto-rotate".
  //
  // Der Mittelwert wird mitgeführt, obwohl der Hash allein entscheidet: wird der Punkt
  // rot, ist die nächste Frage immer "waren die Bilder gleich oder nur ähnlich?" — und
  // drei Hashes nebeneinander beantworten sie nicht.
  // `viewMode` hier nochmal setzen, obwohl der Abschnitt es oben (Zeile ~1156) bereits
  // tut. Grund ist nicht Misstrauen gegen diese Zeile, sondern gegen die Strecke dazwischen:
  // zwischen dort und hier liegen sechzehn Prüfpunkte, von denen mehrere Einstellungen
  // umstellen. Ein Punkt, der eine Vorbedingung *braucht*, stellt sie unmittelbar davor her
  // — sonst hängt sein Ergebnis an der Frage, was fünfhundert Zeilen weiter oben passiert ist.
  //
  // Belegt an einem eigenen Fall (2026-08-30): ein isoliertes Messskript ohne diese Zeile
  // erbte `on-click` aus der `data.json` des Vaults und meldete dreimal "kein Bild" —
  // jeder Block war eine Klickfläche statt eines Canvas, **ohne Fehlermeldung**. Das DOM
  // sieht dann aus wie "rendert nicht", der Zustand ist aber gültig, also meldet niemand
  // etwas. Mit der Zeile: drei verschiedene Bilder.
  await setSetting(cdp, "viewMode", "immediate");
  await closeExtraLeaves(cdp);
  const lightingShots: Record<string, { hash: number; avg: number[] } | null> = {};
  for (const mode of ["off", "faithful", "contrast"]) {
    await setSetting(cdp, "lighting", mode);
    await openNote(
      cdp,
      SMOKE_NOTE_MANY,
      [`# GUI-Smoke Beleuchtung ${mode} (automatisch erzeugt)`, "", `${fence}3d`, `file: ${probe}`, `title: Licht ${mode}`, fence, ""].join("\n"),
      "preview",
    );
    lightingShots[mode] = await pollUntil<{ hash: number; avg: number[] }>(
      cdp,
      `
        ${SAMPLER}
        const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.coverage < 5) return null;
        return { hash: stats.hash, avg: stats.avg };
      `,
      40_000,
    );
  }
  await setSetting(cdp, "lighting", "faithful");

  const shotHashes = Object.values(lightingShots).map((s) => s?.hash ?? null);
  record(
    "B17. Die drei Beleuchtungs-Zustände erzeugen drei verschiedene Bilder",
    shotHashes.every((h) => h !== null) && new Set(shotHashes).size === 3,
    Object.entries(lightingShots)
      .map(([mode, s]) => (s ? `${mode} #${s.hash} rgb(${s.avg.join(",")})` : `${mode} kein Bild`))
      .join(" · "),
  );

  // --- B18. Mehrteiliges glTF: `.gltf` + `.bin` daneben --------------------
  // Der Fall, den S1 gebaut hat, und der bis 2026-09-03 in der GUI ungeprueft war: three
  // laedt die `.bin` ueber den `LoadingManager`, und ohne den Vault-Resolver
  // (`src/obsidian/gltf-resources.ts`) sucht es sie gegen die APP-Wurzel statt gegen den
  // Vault. Genau das ist die Form, die jeder Blender-Export erzeugt.
  //
  // Der Treiber bringt sein Material selbst mit — wie B16 bei der STL —, statt vom Fixture
  // abzuhaengen: sonst laeuft der Punkt nur im Staging-Vault und wird anderswo still
  // uebersprungen. Hergestellt wird er aus dem vorhandenen Pruefmodell, indem dessen
  // eingebetteter data-URI-Buffer in eine echte Nebendatei ausgelagert wird.
  const split = await cdp.evaluate<{ ok: boolean; grund: string }>(`
    const src = app.vault.getAbstractFileByPath(${JSON.stringify(probe)});
    if (!src || !src.path.endsWith(".gltf")) return { ok: false, grund: "Pruefmodell ist kein Text-glTF" };
    const doc = JSON.parse(await app.vault.read(src));
    const buf = (doc.buffers || [])[0];
    if (!buf || typeof buf.uri !== "string" || buf.uri.indexOf("data:") !== 0) {
      return { ok: false, grund: "Pruefmodell hat keinen eingebetteten Buffer zum Auslagern" };
    }
    const b64 = buf.uri.slice(buf.uri.indexOf(",") + 1);
    const roh = atob(b64);
    const bytes = new Uint8Array(roh.length);
    for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);

    const binPfad = ${JSON.stringify(SMOKE_BIN_SPLIT)};
    const altBin = app.vault.getAbstractFileByPath(binPfad);
    if (altBin) await app.vault.modifyBinary(altBin, bytes.buffer);
    else await app.vault.createBinary(binPfad, bytes.buffer);

    // Die URI ist VAULT-relativ zur .gltf — beide liegen im Wurzelverzeichnis.
    doc.buffers[0] = { byteLength: bytes.length, uri: binPfad };
    const gltfPfad = ${JSON.stringify(SMOKE_MODEL_SPLIT)};
    const text = JSON.stringify(doc);
    const altGltf = app.vault.getAbstractFileByPath(gltfPfad);
    if (altGltf) await app.vault.modify(altGltf, text);
    else await app.vault.create(gltfPfad, text);
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, grund: "" };
  `);
  createdNotes.add(SMOKE_MODEL_SPLIT);
  createdNotes.add(SMOKE_BIN_SPLIT);
  createdNotes.add(SMOKE_NOTE_SPLIT);

  if (!split.ok) {
    skipped("B18. Ein mehrteiliges glTF findet seine .bin im Vault", split.grund);
  } else {
    await closeExtraLeaves(cdp);
    await openNote(
      cdp,
      SMOKE_NOTE_SPLIT,
      [`${fence}3d`, `file: ${SMOKE_MODEL_SPLIT}`, "title: Mehrteilig", fence, ""].join("\n"),
      "preview",
    );
    const splitStats = await pollUntil<{ coverage: number; colors: number; meldung: string }>(
      cdp,
      `
        ${SAMPLER}
        // Auf die LESE-Ansicht scopen: Obsidian haelt die Live-Preview-Fassung derselben
        // Notiz unsichtbar daneben im DOM (s. B13-B15, 2026-09-03).
        const preview = document.querySelector(".markdown-preview-view");
        const canvas = preview ? preview.querySelector(".tdcb-block canvas") : null;
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.coverage < 5) return null;
        const box = preview ? preview.querySelector(".tdcb-message-error, .tdcb-message") : null;
        return { coverage: stats.coverage, colors: stats.colors, meldung: box ? box.textContent.trim() : "" };
      `,
      30_000,
    );
    record(
      "B18. Ein mehrteiliges glTF findet seine .bin im Vault",
      splitStats !== null && splitStats.meldung === "",
      splitStats
        ? `${splitStats.coverage}% der Fläche belegt · ${splitStats.colors} Farbtöne · Meldung: ${splitStats.meldung || "keine"}`
        : "nichts gezeichnet — die .bin wurde nicht gefunden oder nicht geladen",
    );
  }

  // --- B20-B26. Weitere Formate (Roadmap S7) --------------------------------------------------------------------------
  // Je Format eine echte Beispieldatei aus dem Fixture-Generator, als Block `file: …` in einer eigenen Notiz. Gemessen wird das BILD
  // (Deckungsgrad und Farbtoene wie B16), nicht dass ein Loader nicht wirft; ohne Modell steht ein leerer Canvas bei 0 % und einem Ton.
  // Linien (G-Code) und Punkte (XYZ, PCD) fuellen weniger Flaeche als ein Koerper, ihre Schwelle ist deshalb niedriger. Jede Datei wird sofort
  // nach der Messung geloescht (die erste Datei einer Endung ist Pruefmaterial anderer Abschnitte, CORE-TEST-21).
  const cube = coloredCubeObj();
  const formatProbes: { id: string; titel: string; dateien: { name: string; data: string | Uint8Array }[]; haupt: string; deckung: number; farben: number; farbton?: "mehrere" | "keiner" }[] = [
    { id: "B20", titel: "Eine 3MF-Datei lädt und ist sichtbar", dateien: [{ name: "_tdcb-smoke-cube.3mf", data: cube3mf() }], haupt: "_tdcb-smoke-cube.3mf", deckung: 2, farben: 3 },
    { id: "B21", titel: "Eine OBJ-Datei ohne MTL lädt im Theme-Material", dateien: [{ name: "_tdcb-smoke-plain.obj", data: cube.obj.replace("mtllib colored-cube.mtl\n", "").replace(/^usemtl .*\n/gm, "") }], haupt: "_tdcb-smoke-plain.obj", deckung: 2, farben: 3, farbton: "keiner" },
    { id: "B22", titel: "Eine OBJ-Datei mit MTL im selben Ordner zeigt die Materialfarben der MTL", dateien: [{ name: "_tdcb-smoke-colored.obj", data: cube.obj }, { name: cube.mtlName, data: cube.mtl }], haupt: "_tdcb-smoke-colored.obj", deckung: 2, farben: 5, farbton: "mehrere" },
    { id: "B23", titel: "Eine PLY-Datei mit Flächen und Eckenfarben lädt und ist sichtbar", dateien: [{ name: "_tdcb-smoke-octa.ply", data: octahedronPly() }], haupt: "_tdcb-smoke-octa.ply", deckung: 2, farben: 5 },
    { id: "B24", titel: "Eine G-Code-Datei zeigt ihre Linien", dateien: [{ name: "_tdcb-smoke-tower.gcode", data: towerGcode() }], haupt: "_tdcb-smoke-tower.gcode", deckung: 1, farben: 2 },
    { id: "B25", titel: "Eine XYZ-Punktwolke mit Farben lädt und ist sichtbar", dateien: [{ name: "_tdcb-smoke-sphere.xyz", data: sphereXyz() }], haupt: "_tdcb-smoke-sphere.xyz", deckung: 1, farben: 4 },
    { id: "B26", titel: "Eine PCD-Punktwolke ohne Farbe lädt im Theme-Material", dateien: [{ name: "_tdcb-smoke-sphere.pcd", data: spherePcd() }], haupt: "_tdcb-smoke-sphere.pcd", deckung: 1, farben: 2 },
  ];
  for (const probe of formatProbes) {
    const name = `${probe.id}. ${probe.titel}`;
    for (const datei of probe.dateien) createdNotes.add(datei.name);
    createdNotes.add(`_tdcb-gui-smoke-${probe.id}.md`);
    await cdp.evaluate(`
      for (const datei of ${JSON.stringify(probe.dateien.map((d) => ({ name: d.name, b64: Buffer.from(d.data).toString("base64") })))}) {
        const roh = atob(datei.b64);
        const bytes = new Uint8Array(roh.length);
        for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);
        const alt = app.vault.getAbstractFileByPath(datei.name);
        if (alt) await app.vault.modifyBinary(alt, bytes.buffer);
        else await app.vault.createBinary(datei.name, bytes.buffer);
      }
      return true;
    `);
    await closeExtraLeaves(cdp);
    await openNote(cdp, `_tdcb-gui-smoke-${probe.id}.md`, [`${fence}3d`, `file: ${probe.haupt}`, `title: ${probe.id}`, fence, ""].join("\n"), "preview");
    let stats = await pollUntil<{ coverage: number; colors: number; message: string }>(
      cdp,
      `
        ${SAMPLER}
        const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.coverage < ${probe.deckung} || stats.colors < ${probe.farben}) return null;
        const box = document.querySelector(".markdown-preview-view .tdcb-message-error");
        return { coverage: stats.coverage, colors: stats.colors, message: box ? box.textContent.trim() : "" };
      `,
      30_000,
    );
    // Bei Misserfolg die Meldung des Blocks nennen: „nichts gezeichnet“ allein sagt nicht, ob der Loader geworfen hat.
    const meldung = stats === null
      ? await cdp.evaluate<string>(`const box = document.querySelector(".markdown-preview-view .tdcb-message-error, .markdown-preview-view .tdcb-message"); return box ? box.textContent.trim() : "keine Meldung";`)
      : "";
    // Farbton-Probe (OBJ mit/ohne MTL): die Dateifarben der MTL muessen im Bild ankommen, das Theme-Material bleibt grau. Ohne diese Probe haetten
    // B21 und B22 dieselben Zahlen (gemessen: je 28 % und 9 Farbtoene) — ein Beleg, dass die MTL angewendet wird, sind sie nicht.
    let farbton = "";
    if (stats !== null && probe.farbton) {
      const h = await cdp.evaluate<{ rot: number; gruen: number; blau: number }>(`
        const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
        const off = document.createElement("canvas");
        off.width = 96; off.height = 72;
        const ctx = off.getContext("2d");
        ctx.drawImage(canvas, 0, 0, off.width, off.height);
        const d = ctx.getImageData(0, 0, off.width, off.height).data;
        let rot = 0, gruen = 0, blau = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
          if (r > g + 40 && r > b + 40) rot++;
          else if (g > r + 30 && g > b + 30) gruen++;
          else if (b > r + 40 && b > g + 20) blau++;
        }
        const n = off.width * off.height;
        return { rot: Math.round((rot / n) * 1000) / 10, gruen: Math.round((gruen / n) * 1000) / 10, blau: Math.round((blau / n) * 1000) / 10 };
      `);
      const vorhanden = [h.rot, h.gruen, h.blau].filter((x) => x >= 1).length;
      farbton = ` · Rot ${h.rot}% Grün ${h.gruen}% Blau ${h.blau}%`;
      if (probe.farbton === "mehrere" && vorhanden < 2) stats = null;
      if (probe.farbton === "keiner" && vorhanden > 0) stats = null;
    }
    record(
      name,
      stats !== null && stats.message === "",
      stats ? `${stats.coverage}% der Fläche belegt · ${stats.colors} Farbtöne · ${probe.haupt}${farbton}` : `nichts gezeichnet oder Farbe falsch (${probe.haupt})${farbton} · Meldung: ${meldung}`,
    );
    // Regel 12: das Bild selbst ansehen (Ablage /tmp/w22-shots/3d-codeblocks/); der Canvas behaelt seinen Puffer (preserveDrawingBuffer).
    const bild = await cdp.evaluate<string | null>(`const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas"); return canvas ? canvas.toDataURL("image/png") : null;`);
    if (bild) {
      mkdirSync("/tmp/w22-shots/3d-codeblocks", { recursive: true });
      writeFileSync(`/tmp/w22-shots/3d-codeblocks/${probe.id}.png`, Buffer.from(bild.split(",")[1] ?? "", "base64"));
    }
    await cdp.evaluate(`
      for (const name of ${JSON.stringify(probe.dateien.map((d) => d.name))}) {
        const f = app.vault.getAbstractFileByPath(name);
        if (f) await app.vault.delete(f);
      }
      return true;
    `);
  }

  // --- B27. Externe Textur bei ausgeschaltetem „Allow external resources“ (Datenschutz) --------------------------------
  // Eine glTF nennt zwei Texturen auf einem lokalen Zaehl-Server: eine glatt (`http://…`), eine mit Tabulator im Schema (`ht<TAB>tp://…`, vom Browser
  // als `http://…` gelesen, von einem Schema-Muster als relativer Pfad). Bei ausgeschalteter Einstellung muss der Server NULL Anfragen sehen und das
  // Modell trotzdem erscheinen, mit Hinweiszeile; Gegenprobe im selben Punkt: mit eingeschalteter Einstellung kommt mindestens eine Anfrage an
  // (sonst waere die Null kein Beleg, CORE-TEST-08/16).
  {
    let anfragen = 0;
    const zaehler = createServer((_req, res) => {
      anfragen += 1;
      res.writeHead(200, { "content-type": "image/gif", "access-control-allow-origin": "*" });
      res.end(Buffer.from("R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==", "base64"));
    });
    await new Promise<void>((resolve) => zaehler.listen(0, "127.0.0.1", resolve));
    const adresse = zaehler.address();
    const zPort = typeof adresse === "object" && adresse ? adresse.port : 0;
    try {
      const doc = groundFloorGltf() as { images?: unknown[]; textures?: unknown[]; materials?: { pbrMetallicRoughness?: Record<string, unknown>; emissiveTexture?: unknown }[] };
      doc.images = [{ uri: `http://127.0.0.1:${zPort}/glatt.png` }, { uri: `ht\ttp://127.0.0.1:${zPort}/tab.png` }];
      doc.textures = [{ source: 0 }, { source: 1 }];
      const mat = doc.materials?.[0];
      if (mat) {
        mat.pbrMetallicRoughness = { ...(mat.pbrMetallicRoughness ?? {}), baseColorTexture: { index: 0 } };
        mat.emissiveTexture = { index: 1 };
      }
      const name = "_tdcb-smoke-extern.gltf";
      createdNotes.add(name);
      createdNotes.add("_tdcb-gui-smoke-extern.md");
      await cdp.evaluate(`
        const pfad = ${JSON.stringify(name)};
        const text = ${JSON.stringify(JSON.stringify(doc))};
        const alt = app.vault.getAbstractFileByPath(pfad);
        if (alt) await app.vault.modify(alt, text); else await app.vault.create(pfad, text);
        return true;
      `);
      const messen = async (erlaubt: boolean): Promise<{ anfragen: number; zeichnet: boolean; hinweis: string }> => {
        await setSetting(cdp, "allowExternalResources", erlaubt);
        anfragen = 0;
        await closeExtraLeaves(cdp);
        createdNotes.add(`_tdcb-gui-smoke-extern-${erlaubt ? "an" : "aus"}.md`);
        await openNote(cdp, `_tdcb-gui-smoke-extern-${erlaubt ? "an" : "aus"}.md`, [`${fence}3d`, `file: ${name}`, "title: Extern", fence, ""].join("\n"), "preview");
        const r = await pollUntil<{ zeichnet: boolean; hinweis: string }>(
          cdp,
          `
            ${SAMPLER}
            const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
            const stats = canvas ? sample(canvas) : null;
            if (!stats || stats.coverage < 2) return null;
            const box = document.querySelector(".markdown-preview-view .tdcb-message");
            return { zeichnet: true, hinweis: box ? box.textContent.trim() : "" };
          `,
          30_000,
        );
        await new Promise((r2) => setTimeout(r2, 1500));
        return { anfragen, zeichnet: r?.zeichnet === true, hinweis: r?.hinweis ?? "" };
      };
      const aus = await messen(false);
      const an = await messen(true);
      await setSetting(cdp, "allowExternalResources", false);
      record(
        "B27. Bei ausgeschaltetem „Allow external resources“ geht keine Anfrage an eine externe Textur-URL",
        aus.anfragen === 0 && aus.zeichnet && aus.hinweis.includes("Allow external resources") && an.anfragen >= 1,
        `aus: ${aus.anfragen} Anfrage(n) am Zähl-Server, Modell ${aus.zeichnet ? "gezeichnet" : "NICHT gezeichnet"}, Hinweis "${aus.hinweis.slice(0, 70)}" · an (Gegenprobe): ${an.anfragen} Anfrage(n)`,
      );
      await cdp.evaluate(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(name)}); if (f) await app.vault.delete(f); return true;`);
    } finally {
      zaehler.close();
    }
  }

  // --- B19. Draco-GLB -----------------------------------------------------
  // Der Treiber legt einen GLB-Container an, der Draco als Pflicht-Erweiterung deklariert (`dracoDeclaredGlb`, ohne
  // Nutzlast): gemessen wird die Vorab-Erkennung samt Ausweg-Hinweis, nicht der Decoder. Der Block darf kein Canvas zeigen.
  createdNotes.add(SMOKE_MODEL_DRACO);
  createdNotes.add(SMOKE_NOTE_DRACO);
  await cdp.evaluate(`
    const pfad = ${JSON.stringify(SMOKE_MODEL_DRACO)};
    const roh = atob(${JSON.stringify(Buffer.from(dracoDeclaredGlb()).toString("base64"))});
    const bytes = new Uint8Array(roh.length);
    for (let i = 0; i < roh.length; i++) bytes[i] = roh.charCodeAt(i);
    const alt = app.vault.getAbstractFileByPath(pfad);
    if (alt) await app.vault.modifyBinary(alt, bytes.buffer);
    else await app.vault.createBinary(pfad, bytes.buffer);
    return true;
  `);
  await closeExtraLeaves(cdp);
  await openNote(cdp, SMOKE_NOTE_DRACO, [`${fence}3d`, `file: ${SMOKE_MODEL_DRACO}`, "title: Draco", fence, ""].join("\n"), "preview");
  const draco = await pollUntil<{ meldung: string; canvas: number }>(
    cdp,
    `
      const preview = document.querySelector(".markdown-preview-view");
      const block = [...(preview?.querySelectorAll(".tdcb-block") ?? [])].find((b) => b.querySelector(".tdcb-title")?.textContent.trim() === "Draco");
      const box = block ? block.querySelector(".tdcb-message-error") : null;
      return box ? { meldung: box.textContent.trim(), canvas: block.querySelectorAll("canvas").length } : null;
    `,
    20_000,
  );
  // Sofort weg: spaetere Abschnitte (F3 'zweites Format') nehmen die erste .glb im Vault als Pruefmodell und fanden sonst diese Datei
  // (gemessen 2026-10-14: F3 'nichts gezeichnet (_tdcb-smoke-draco.glb)', CORE-TEST-21: ein Prüfpunkt darf den Zustand der anderen nicht verändern).
  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_MODEL_DRACO)});
    if (f) await app.vault.delete(f);
    return true;
  `);
  record(
    "B19. Eine Draco-GLB nennt Grund und Ausweg und zeigt kein Modell",
    draco !== null && draco.meldung.includes("Draco-compressed glTF is not supported") && draco.meldung.includes("Meshopt") && draco.canvas === 0,
    draco ? `${draco.meldung.slice(0, 70)} · ${draco.canvas} Canvas` : "keine Fehlermeldung im Block",
  );
  skipped(
    "SMOKE.md 'Zusätzlich' (Popout-Fenster)",
    "ein Popout ist ein eigenes CDP-Target; der Treiber hängt bewusst an genau einem Fenster",
  );
  skipped("SMOKE.md Punkt 8 (Klick-Modus)", "vom Abschnitt 'aktiver Block' abgedeckt (Prüfpunkte 1-3)");
}

// --- Abschnitt: datei-nativer Ausbau (docs/SMOKE.md 2026-07-24) -------------

async function sectionFiles(cdp: Cdp, model: string): Promise<void> {
  await setSetting(cdp, "viewMode", "immediate");
  await setSetting(cdp, "autoRotate", false);
  await setSetting(cdp, "maxContexts", 6);
  await closeExtraLeaves(cdp);
  const probe = await copyProbeModel(cdp, model);

  // --- F1. Die Datei im ganzen Pane ---------------------------------------
  // Der Weg an Markdown vorbei: `registerExtensions` verdrahtet die Endungen mit der
  // FileView. Geprüft wird beides — dass die richtige View aufgeht UND dass sie zeichnet;
  // die View allein sagt nichts darüber, ob der Viewer darin lebt.
  await cdp.evaluate(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(probe)});
    const leaf = app.workspace.getLeaf(true);
    await leaf.openFile(file);
    app.workspace.setActiveLeaf(leaf, { focus: true });
    return true;
  `);
  const fileView = await pollUntil<{ type: string; colors: number }>(
    cdp,
    `
      ${SAMPLER}
      const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
      const canvas = leaf?.view?.containerEl?.querySelector("canvas");
      const stats = canvas ? sample(canvas) : null;
      if (!stats || stats.colors < 3) return null;
      return { type: leaf.view.getViewType(), colors: stats.colors };
    `,
    30_000,
  );
  record(
    "F1. Eine 3D-Datei öffnet sich als eigene View und zeigt das Modell",
    fileView !== null && fileView.type === FILE_VIEW,
    fileView ? `View ${fileView.type} · ${fileView.colors} Farbtöne` : await describeScene(cdp),
  );

  // --- F2. Auch dort ist die Kamera bedienbar -----------------------------
  // Der Vergleich läuft über `near`, nicht über Gleichheit: der Rückweg über die Kamera
  // rundet auf ganze Grad, ein Grad Rest ist erwartbar (dieselbe Toleranz wie bei V3).
  // Der erste Entwurf verglich JSON-Strings und meldete deshalb einen Rücksetz-Fehler,
  // den es nicht gibt.
  const fileInteract = await cdp.evaluate<{
    start: ViewValues | null;
    turned: ViewValues | null;
    end: ViewValues | null;
    error: string | null;
  }>(`
    ${SETTLE_VIEW}
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
    const canvasOf = () => leaf?.view?.containerEl?.querySelector("canvas");
    const wake = ${dragCanvas("canvasOf()", 0, 0)};
    const controller = plugin.active.get();
    if (!controller) return { start: null, turned: null, end: null, error: wake ?? "kein Controller in der FileView" };
    const start = await settleView(controller);
    const error = ${dragCanvas("canvasOf()", 120, 36)};
    const turned = await settleView(controller);
    const canvas = canvasOf();
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, cancelable: true,
      clientX: Math.round(rect.left + rect.width / 2),
      clientY: Math.round(rect.top + rect.height / 2),
    }));
    return { start, turned, end: await settleView(controller), error };
  `);
  const fileDragged =
    fileInteract.start !== null &&
    JSON.stringify(fileInteract.start) !== JSON.stringify(fileInteract.turned);
  record(
    "F2. In der Datei-Ansicht drehen und per Doppelklick zurücksetzen",
    fileInteract.error === null && fileDragged && near(fileInteract.start, fileInteract.end),
    fileInteract.error ??
      `${JSON.stringify(fileInteract.start)} → gedreht ${JSON.stringify(fileInteract.turned)} → zurück ${JSON.stringify(fileInteract.end)}`,
  );

  // --- F3. Ein zweites Format --------------------------------------------
  // `.gltf` ist Text, `.glb` ein Container — sie gehen durch verschiedene Loader.
  // Ein Punkt, der nur eines von beiden anfasst, spricht nicht für "die Endungen".
  const other = await cdp.evaluate<string | null>(`
    const file = app.vault.getFiles().filter((f) => /\\.(glb|stl)$/i.test(f.path) && !/\\.edit\\./.test(f.path)).sort((a, b) => a.path.localeCompare(b.path))[0];
    return file ? file.path : null;
  `);
  if (!other) {
    skipped("F3. Das zweite Format lädt in der Datei-Ansicht", "keine .glb/.stl im Vault — der Punkt läuft mit, sobald eine da ist");
  } else {
    await cdp.evaluate(`
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(other)});
      const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
      await leaf.openFile(file);
      return true;
    `);
    const otherStats = await pollUntil<{ colors: number; message: string }>(
      cdp,
      `
        ${SAMPLER}
        const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
        const root = leaf?.view?.containerEl;
        const canvas = root?.querySelector("canvas");
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.colors < 3) return null;
        const box = root.querySelector(".tdcb-message-error");
        return { colors: stats.colors, message: box ? box.textContent.trim() : "" };
      `,
      40_000,
    );
    record(
      "F3. Das zweite Format lädt in der Datei-Ansicht",
      otherStats !== null && otherStats.message === "",
      otherStats ? `${otherStats.colors} Farbtöne · ${other}` : `nichts gezeichnet (${other})`,
    );
  }
  await cdp.evaluate(`
    for (const leaf of app.workspace.getLeavesOfType(${JSON.stringify(FILE_VIEW)})) leaf.detach();
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);

  // --- F4/F5. Embed mit und ohne Höhenangabe ------------------------------
  // Die Höhe kommt als `height`-Attribut aus Obsidians Wikilink-Syntax; ohne den Punkt
  // bliebe offen, ob `![[datei|300]]` beim Viewer überhaupt ankommt.
  await closeExtraLeaves(cdp);
  await openNote(
    cdp,
    SMOKE_NOTE_FILES,
    [
      "# GUI-Smoke datei-nativ (automatisch erzeugt)",
      "",
      `![[${probe}|300]]`,
      "",
    ].join("\n"),
    "preview",
  );
  const embed = await pollUntil<{ colors: number; height: number; inEmbed: boolean }>(
    cdp,
    `
      ${SAMPLER}
      const preview = document.querySelector(".markdown-preview-view");
      const block = preview?.querySelector(".tdcb-block");
      const canvas = block?.querySelector("canvas");
      const stats = canvas ? sample(canvas) : null;
      if (!stats || stats.colors < 3) return null;
      const viewport = block.querySelector(".tdcb-viewport");
      return {
        colors: stats.colors,
        height: viewport ? Math.round(viewport.getBoundingClientRect().height) : 0,
        inEmbed: !!block.closest(".internal-embed"),
      };
    `,
    30_000,
  );
  record(
    "F4. Ein `![[modell]]`-Embed rendert im Lesemodus",
    embed !== null && embed.inEmbed,
    embed ? `${embed.colors} Farbtöne · im Embed-Container: ${embed.inEmbed}` : "kein gerendertes Embed",
  );
  record(
    "F5. Die Höhenangabe aus `![[modell|300]]` kommt an",
    embed !== null && Math.abs(embed.height - 300) <= 4,
    embed ? `${embed.height}px Viewport-Höhe (erwartet 300)` : "nicht messbar",
  );

  // --- F6/F7. `gltf`-Codeblock -------------------------------------------
  // Der dritte Weg: der Quelltext steht IN der Notiz, es gibt keine Datei. Das kaputte
  // Gegenstück gehört dazu — sonst bliebe offen, ob eine leere Bühne "lädt noch" heißt
  // oder "hat aufgegeben".
  const gltfSource = await cdp.evaluate<string | null>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(probe)});
    if (!file || !file.path.endsWith(".gltf")) return null;
    const text = await app.vault.read(file);
    return text.length < 200000 ? text : null;
  `);
  if (!gltfSource) {
    skipIds(["F6", "F7"], "kein Text-glTF unter 200 KB im Vault, aus dem sich ein Block bauen ließe");
  } else {
    await closeExtraLeaves(cdp);
    await openNote(
      cdp,
      SMOKE_NOTE_GLTF,
      [
        "# GUI-Smoke gltf-Block (automatisch erzeugt)",
        "",
        `${fence}gltf`,
        gltfSource.replace(/\n/g, " "),
        fence,
        "",
        `${fence}gltf`,
        "{ das ist kein JSON",
        fence,
        "",
      ].join("\n"),
      "preview",
    );
    const gltfBlocks = await pollUntil<{ colors: number; message: string }>(
      cdp,
      `
        ${SAMPLER}
        const preview = document.querySelector(".markdown-preview-view");
        const blocks = [...(preview?.querySelectorAll(".tdcb-block") ?? [])];
        if (blocks.length < 2) return null;
        const stats = sample(blocks[0].querySelector("canvas"));
        if (!stats || stats.colors < 3) return null;
        const box = blocks[1].querySelector(".tdcb-message-error, .tdcb-message");
        return { colors: stats.colors, message: box ? box.textContent.trim() : "" };
      `,
      40_000,
    );
    record(
      "F6. Ein `gltf`-Codeblock rendert seinen eigenen Quelltext",
      gltfBlocks !== null,
      gltfBlocks ? `${gltfBlocks.colors} Farbtöne` : "kein gerenderter gltf-Block",
    );
    record(
      "F7. Kaputtes glTF-JSON sagt genau das",
      gltfBlocks !== null && gltfBlocks.message.includes("not valid JSON"),
      gltfBlocks ? gltfBlocks.message.slice(0, 72) || "keine Meldung" : "nicht prüfbar",
    );
  }

  // --- SH1–SH5. shapes-DSL ------------------------------------------------
  // Vier Bloecke in dieser Reihenfolge: (1) ```shapes mit absichtlich kaputter Zeile 7,
  // (2) ```shapes ohne gueltiges Teil, (3) ```3d file: auf die .shapes-Datei, (4) Embed
  // derselben Datei. Bloecke 1, 3, 4 muessen zeichnen, Block 2 darf NICHT zeichnen — ein
  // Lauf, der nur "irgendwo ein Canvas" zaehlt, wuerde auch ohne shapes gruen.
  await cdp.evaluate(`
    const path = ${JSON.stringify(SMOKE_MODEL_SHAPES)};
    const body = ${JSON.stringify(SHAPES_TABLE)};
    const current = app.vault.getAbstractFileByPath(path);
    if (current) await app.vault.modify(current, body);
    else await app.vault.create(path, body);
    await new Promise((r) => setTimeout(r, 300));
    return true;
  `);
  createdNotes.add(SMOKE_MODEL_SHAPES);
  await closeExtraLeaves(cdp);
  await openNote(
    cdp,
    SMOKE_NOTE_SHAPES,
    [
      "# GUI-Smoke shapes (automatisch erzeugt)",
      "",
      `${fence}shapes`,
      SHAPES_TABLE,
      "box Kaputt size 1 2",
      fence,
      "",
      `${fence}shapes`,
      "boxx Nichts size 1",
      fence,
      "",
      `${fence}3d`,
      `file: ${SMOKE_MODEL_SHAPES}`,
      fence,
      "",
      `![[${SMOKE_MODEL_SHAPES}]]`,
      "",
    ].join("\n"),
    "preview",
  );
  const shapes = await pollUntil<{
    blocks: number;
    colors: (number | null)[];
    canvasInBad: boolean;
    inEmbed: boolean;
    info: string;
    error: string;
    secondLine: string;
  }>(
    cdp,
    `
      ${SAMPLER}
      const preview = document.querySelector(".markdown-preview-view");
      const blocks = [...(preview?.querySelectorAll(".tdcb-block") ?? [])];
      if (blocks.length < 4) return null;
      // Blöcke 1, 3, 4 zeichnen; Block 2 trägt eine Fehlermeldung statt einer Szene.
      const drawing = [blocks[0], blocks[2], blocks[3]];
      const colors = drawing.map((b) => {
        const canvas = b.querySelector("canvas");
        return canvas ? (sample(canvas)?.colors ?? 0) : null;
      });
      if (colors.some((c) => c === null || c < 3)) return null;
      const box = blocks[1].querySelector(".tdcb-message-error");
      const error = box?.textContent?.trim() ?? "";
      if (error === "") return null;
      return {
        // innerText zaehlt nur Umbrueche, die das CSS auch zeichnet (white-space: pre-line).
        secondLine: box.innerText.trim().split("\\n")[1] ?? "",
        blocks: blocks.length,
        colors,
        canvasInBad: !!blocks[1].querySelector("canvas"),
        inEmbed: !!blocks[3].closest(".internal-embed"),
        info: blocks[0].querySelector(".tdcb-message-info")?.textContent?.trim() ?? "",
        error,
      };
    `,
    40_000,
  );
  record(
    "SH1. Ein ```shapes-Block rendert seine Teile",
    shapes !== null && (shapes.colors[0] ?? 0) >= 3,
    shapes ? `${shapes.colors[0]} Farbtöne` : "kein gerenderter shapes-Block (oder Block 2 ohne Fehlermeldung)",
  );
  record(
    "SH2. Eine kaputte Zeile kostet nur sich selbst und wird mit Nummer gemeldet",
    shapes !== null && shapes.info.includes(`Line ${SHAPES_BROKEN_LINE}:`) && (shapes.colors[0] ?? 0) >= 3,
    shapes ? shapes.info.slice(0, 80) || "keine Meldung im ersten Block" : "nicht prüfbar",
  );
  record(
    "SH3. Ein Block ohne gültiges Teil sagt das und zeichnet nichts",
    shapes !== null && shapes.error.includes("no valid part") && shapes.secondLine.startsWith("Line 1:") && !shapes.canvasInBad,
    shapes ? `${shapes.error.split("\n")[0]} · zweite Zeile „${shapes.secondLine.slice(0, 60)}“ · Canvas im Fehlerblock: ${shapes.canvasInBad}` : "nicht prüfbar",
  );
  record(
    "SH4. Dieselbe DSL als Datei rendert über ```3d file: und als Embed",
    shapes !== null && shapes.blocks === 4 && shapes.inEmbed && (shapes.colors[1] ?? 0) >= 3 && (shapes.colors[2] ?? 0) >= 3,
    shapes
      ? `${shapes.blocks} Blöcke · Farbtöne file:/Embed: ${shapes.colors[1]}/${shapes.colors[2]} · im Embed-Container: ${shapes.inEmbed}`
      : "nicht prüfbar",
  );

  // SH5: der Name der Export-Datei kommt aus `title:` und lebt im Attachment-Ordner, ohne
  // Smoke-Praefix. Liegt dort schon eine Tisch.gltf (Fremdbestand oder Rest), wuerde der
  // Befehl nach Ueberschreiben fragen und der Lauf haengen oder fremde Daten treffen: nicht
  // messen, sondern melden.
  const foreignExport = await cdp.evaluate<string | null>(`
    return app.vault.getFiles().find((f) => f.name === ${JSON.stringify(SHAPES_EXPORT_NAME)})?.path ?? null;
  `);
  if (foreignExport !== null) {
    skipped("SH5. Export schreibt eine glTF-Datei, die ihre Quelle nennt", `${foreignExport} liegt schon im Vault — nicht überschrieben, nicht gemessen`);
  } else {
    shapesExportOwned = true;
    await closeExtraLeaves(cdp);
    await cdp.evaluate(`
      const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_MODEL_SHAPES)});
      await app.workspace.getLeaf(true).openFile(file, { active: true });
      await new Promise((r) => setTimeout(r, 500));
      return app.workspace.getActiveFile()?.path ?? null;
    `);
    await cdp.evaluate(`
      app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:export-shapes-gltf`)});
      return true;
    `);
    const exported = await pollUntil<{ path: string; generatedFrom: string; nodes: number }>(
      cdp,
      `
        const out = app.vault.getFiles().find((f) => f.name === ${JSON.stringify(SHAPES_EXPORT_NAME)});
        if (!out) return null;
        const doc = JSON.parse(await app.vault.read(out));
        return {
          path: out.path,
          generatedFrom: doc.asset?.extras?.generatedFrom ?? "",
          nodes: Array.isArray(doc.nodes) ? doc.nodes.length : 0,
        };
      `,
      15_000,
    );
    record(
      "SH5. Export schreibt eine glTF-Datei, die ihre Quelle nennt",
      exported !== null && exported.generatedFrom === SMOKE_MODEL_SHAPES && exported.nodes === 5,
      exported
        ? `${exported.path} · Quelle: ${exported.generatedFrom || "(leer)"} · ${exported.nodes} Knoten (erwartet 5)`
        : `keine ${SHAPES_EXPORT_NAME} nach dem Befehl`,
    );
  }

  // --- F8. Der Slider in den Einstellungen --------------------------------
  // Am Tab-Container greifen, nicht am Dokument: sind mehrere Fenster desselben Vaults
  // offen, hängt Obsidian das Einstellungs-Modal in `app.setting.win` — ein
  // `document.querySelector(".modal")` bleibt dann leer, während der Tab korrekt steht.
  const slider = await cdp.evaluate<{
    found: boolean;
    tag: string;
    type: string;
    min: string;
    max: string;
    firstRow: string;
    helpButton: string;
    helpBug: boolean;
  }>(`
    app.setting.open();
    app.setting.openTabById(${JSON.stringify(PLUGIN_ID)});
    await new Promise((r) => setTimeout(r, 600));
    const container = app.setting.activeTab?.containerEl;
    const rows = [...(container?.querySelectorAll(".setting-item") ?? [])];
    const row = rows.find((r) =>
      (r.querySelector(".setting-item-name")?.textContent ?? "").includes("Maximum live 3D views"),
    );
    const input = row?.querySelector("input");
    const result = {
      found: !!row,
      tag: input ? input.tagName.toLowerCase() : "(kein Eingabefeld)",
      type: input ? input.type : "",
      min: input ? input.min : "",
      max: input ? input.max : "",
      firstRow: rows[0]?.querySelector(".setting-item-name")?.textContent ?? "",
      helpButton: rows[0]?.querySelector("button")?.textContent ?? "",
      helpBug: !!rows[0]?.querySelector(".extra-setting-button"),
    };
    return result;
  `);
  await schliesseEinstellungen(cdp);
  record(
    "F8. 'Maximum live 3D views' ist ein Slider von 0 bis 12",
    slider.found && slider.type === "range" && slider.min === "0" && slider.max === "12",
    slider.found ? `${slider.tag}[type=${slider.type}] ${slider.min}..${slider.max}` : "Zeile nicht gefunden",
  );

  record(
    "F8b. Die Hilfe-Zeile steht als ERSTE Zeile im Settings-Tab",
    slider.firstRow === "Help" && slider.helpButton === "Open documentation" && slider.helpBug,
    `erste Zeile "${slider.firstRow}" · Knopf "${slider.helpButton}" · Bug-Icon ${slider.helpBug ? "ja" : "nein"}`,
  );

  // --- F9. Grenze aus: nichts wird zum Standbild --------------------------
  // Das Gegenstück zu B11. Beide Enden gehören geprüft: eine Grenze, die immer greift,
  // ist genauso falsch wie eine, die nie greift — und "0 = aus" ist die Stelle, an der
  // sich ein Zahlenvergleich am ehesten vertut.
  await setSetting(cdp, "maxContexts", 0);
  await closeExtraLeaves(cdp);
  await openNote(
    cdp,
    SMOKE_NOTE_MANY,
    [
      "# GUI-Smoke fünf Blöcke, Grenze aus (automatisch erzeugt)",
      "",
      ...[1, 2, 3, 4, 5].flatMap((n) => [`${fence}3d`, `file: ${probe}`, `title: Etage ${n}`, fence, ""]),
    ].join("\n"),
    "preview",
  );
  await pollUntil(
    cdp,
    `return document.querySelector(".markdown-preview-view .tdcb-block canvas") ? 1 : 0;`,
    40_000,
  );
  const unlimited = await cdp.evaluate<{ drawn: string[]; titles: string[]; frozen: number }>(`
    ${SAMPLER}
    ${SCROLL_SWEEP}
  `);
  record(
    "F9. 'Maximum live 3D views' = 0 friert nichts ein",
    unlimited.titles.length === 5 && unlimited.drawn.length === 5 && unlimited.frozen === 0,
    `${unlimited.drawn.length}/${unlimited.titles.length} gezeichnet · ${unlimited.frozen} eingefroren`,
  );
  await setSetting(cdp, "maxContexts", 6);

  // --- F10/F11. Koexistenz und Theme über alle drei Wege ------------------
  // Die drei Wege teilen sich Viewer und Theme-Anschluss, hängen aber an drei
  // verschiedenen Obsidian-Schnittstellen (Postprozessor, embedRegistry, FileView).
  // Dass einer davon dem Theme folgt, sagt über die anderen nichts.
  await closeExtraLeaves(cdp);
  await openNote(
    cdp,
    SMOKE_NOTE_MIX,
    [
      "# GUI-Smoke drei Wege nebeneinander (automatisch erzeugt)",
      "",
      `${fence}3d`,
      `file: ${probe}`,
      "title: Codeblock",
      "height: 170",
      fence,
      "",
      `![[${probe}|170]]`,
      "",
    ].join("\n"),
    "preview",
  );
  const mix = await pollUntil<{ code: number; embed: number }>(
    cdp,
    `
      ${SAMPLER}
      const preview = document.querySelector(".markdown-preview-view");
      const blocks = [...(preview?.querySelectorAll(".tdcb-block") ?? [])];
      const code = blocks.find((b) => !b.closest(".internal-embed"));
      const embed = blocks.find((b) => b.closest(".internal-embed"));
      const codeStats = sample(code?.querySelector("canvas"));
      const embedStats = sample(embed?.querySelector("canvas"));
      if (!codeStats || !embedStats || codeStats.colors < 3 || embedStats.colors < 3) return null;
      return { code: codeStats.colors, embed: embedStats.colors };
    `,
    40_000,
  );
  record(
    "F10. Codeblock und Embed rendern in derselben Notiz nebeneinander",
    mix !== null,
    mix ? `Codeblock ${mix.code} Farbtöne · Embed ${mix.embed} Farbtöne` : "nicht beide gerendert",
  );

  const mixTheme = await cdp.evaluate<{ code: number; embed: number }>(`
    ${SAMPLER}
    const preview = document.querySelector(".markdown-preview-view");
    const blocks = [...(preview?.querySelectorAll(".tdcb-block") ?? [])];
    const code = blocks.find((b) => !b.closest(".internal-embed"))?.querySelector("canvas");
    const embed = blocks.find((b) => b.closest(".internal-embed"))?.querySelector("canvas");
    const body = document.body;
    const wasDark = body.classList.contains("theme-dark");
    const apply = async (dark) => {
      body.classList.toggle("theme-dark", dark);
      body.classList.toggle("theme-light", !dark);
      app.workspace.trigger("css-change");
      await new Promise((r) => setTimeout(r, 900));
      return { code: sample(code), embed: sample(embed) };
    };
    const dark = await apply(true);
    const light = await apply(false);
    await apply(wasDark);
    const gap = (a, b) => (a && b ? a.avg.reduce((sum, v, i) => sum + Math.abs(v - b.avg[i]), 0) : 0);
    return { code: gap(dark.code, light.code), embed: gap(dark.embed, light.embed) };
  `);
  record(
    "F11. Codeblock UND Embed folgen dem Theme",
    mixTheme.code > 30 && mixTheme.embed > 30,
    `Farbabstand hell/dunkel — Codeblock ${mixTheme.code} · Embed ${mixTheme.embed}`,
  );
}

// --- Abschnitt: Edit mode (docs/SMOKE.md 2026-07-26) ------------------------

/** Einen Knopf im Edit-Bereich des Panels klicken. Nicht `clickPanelButton` nehmen:
 *  im Panel gibt es ZWEI `.tdcb-panel-actions` — die des Viewers (Save view/Fit) und
 *  die des Edit-Modus. Die erste zu erwischen, waehrend man die zweite meint, ergibt
 *  einen Klick, der ankommt und nichts tut. */
async function clickEditButton(cdp: Cdp, label: string): Promise<boolean> {
  return cdp.evaluate<boolean>(`
    const section = document.querySelector(".tdcb-panel-edit");
    const button = [...(section?.querySelectorAll("button") ?? [])]
      .find((b) => b.textContent === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    await new Promise((r) => setTimeout(r, 700));
    return true;
  `);
}

/** Ein Raster ueber den Viewport klicken und einsammeln, welche Knoten dabei
 *  ausgewaehlt wurden. Warum ein Raster und kein gezielter Klick: welcher Knoten unter
 *  welchem Pixel liegt, haengt an Modell und Kamera — ein fester Punkt waere eine
 *  Annahme ueber fremde Geometrie. Das Raster fragt stattdessen, WAS ueberhaupt
 *  auswaehlbar ist, und genau darauf ruht der Locked-Pruefpunkt. */
const SELECTION_SWEEP = `
  const clickCanvasAt = async (canvas, x, y) => {
    const opts = {
      clientX: x, clientY: y, bubbles: true, cancelable: true,
      pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1,
    };
    canvas.dispatchEvent(new PointerEvent("pointerdown", opts));
    canvas.dispatchEvent(new PointerEvent("pointerup", { ...opts, buttons: 0 }));
    await new Promise((r) => setTimeout(r, 110));
    const label = document.querySelector(".tdcb-panel-edit-label");
    return label && label.textContent.trim() ? label.textContent.trim() : null;
  };

  // Draufsicht mit etwas Abstand: von schräg oben verdecken sich die Knoten gegenseitig,
  // und ein Raster trifft dann immer dieselben zwei. Von oben liegen sie nebeneinander.
  const spreadForSweep = async () => {
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    if (!controller) return false;
    controller.applyView({ azimuth: 0, elevation: 89, distance: 1.35 });
    await new Promise((r) => setTimeout(r, 900));
    return true;
  };

  /** EINEN benannten Knoten gezielt anklicken, statt ihn im Raster zu suchen.
   *
   *  Warum zusaetzlich zum Raster: das Raster fragt „was ist ueberhaupt auswaehlbar" und
   *  ist dafuer richtig. Fuer die Frage „ist GENAU DIESER Knoten auswaehlbar" taugt es
   *  nicht — ein kleiner Koerper faellt zwischen die Rasterpunkte, und der Pruefpunkt
   *  liest das als „nicht auswaehlbar". Genau daran ist E6 gescheitert (2026-09-02).
   *
   *  Gerechnet statt geraten: die Weltposition des Knotens wird mit der Kamera des
   *  Viewports auf NDC projiziert und daraus die Pixelposition gebildet. Ohne 'THREE' im
   *  Renderer — 'position.clone()' liefert einen Vector3, 'localToWorld' und 'project'
   *  sind Methoden auf vorhandenen Objekten. */
  const clickNodeNamed = async (wanted) => {
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
    // Den Viewport STRUKTURELL suchen, nicht ueber einen festen Pfad: 'active.get()'
    // liefert je nach Kontext einen anderen Controller (Block, Datei-Ansicht, Embed),
    // und der haelt den Host unter einem eigenen Feldnamen. Gesucht wird das Objekt, das
    // eine Kamera UND ein Modell hat — das ist der Viewport, wie immer er heisst.
    const findViewport = (start) => {
      const gesehen = new Set();
      let ebene = [start];
      for (let tiefe = 0; tiefe < 4 && ebene.length; tiefe++) {
        const naechste = [];
        for (const o of ebene) {
          if (!o || typeof o !== "object" || gesehen.has(o) || o.isObject3D) continue;
          gesehen.add(o);
          if (o.camera && o.camera.isCamera && "model" in o) return o;
          for (const k of Object.keys(o)) naechste.push(o[k]);
        }
        ebene = naechste;
      }
      return null;
    };
    const viewport = controller ? findViewport(controller) : null;
    const camera = viewport && viewport.camera;
    const root = viewport && viewport.model;
    if (!canvas || !camera || !root) return { hit: null, grund: "kein Viewport/Kamera/Modell gefunden" };
    const ziel = root.children.find((c) => c.name === wanted);
    if (!ziel) return { hit: null, grund: "Knoten '" + wanted + "' nicht in der Szene" };

    const p = ziel.position.clone();
    if (ziel.parent) ziel.parent.localToWorld(p);
    p.project(camera);
    if (p.x < -1 || p.x > 1 || p.y < -1 || p.y > 1) {
      return { hit: null, grund: "Knoten liegt ausserhalb des Bildes (ndc " + p.x.toFixed(2) + "," + p.y.toFixed(2) + ")" };
    }
    const rect = canvas.getBoundingClientRect();
    const x = Math.round(rect.left + (p.x * 0.5 + 0.5) * rect.width);
    const y = Math.round(rect.top + (-p.y * 0.5 + 0.5) * rect.height);
    const hit = await clickCanvasAt(canvas, x, y);
    return { hit, grund: hit ? "" : "Klick auf (" + x + "," + y + ") waehlte nichts aus" };
  };

  const sweepSelection = async () => {
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!canvas) return { names: [], clicks: 0 };
    await spreadForSweep();
    const rect = canvas.getBoundingClientRect();
    const names = new Set();
    let clicks = 0;
    for (let ix = 1; ix <= 9; ix++) {
      for (let iy = 1; iy <= 7; iy++) {
        const x = Math.round(rect.left + (rect.width * ix) / 10);
        const y = Math.round(rect.top + (rect.height * iy) / 8);
        const hit = await clickCanvasAt(canvas, x, y);
        clicks++;
        if (hit) names.add(hit);
      }
    }
    return { names: [...names], clicks };
  };

  /** Klicken, bis EINE Auswahl steht — und dann aufhoeren. Der Sweep endet sonst
   *  womoeglich auf einem Klick ins Leere, der die Auswahl wieder aufhebt; die
   *  Zahlenfelder des Panels sind dann weg und der naechste Pruefpunkt misst nichts
   *  (gemessen 2026-08-14). */
  /** Denselben Knoten wiederfinden. Ohne das misst ein Pruefpunkt, der eine
   *  Verschiebung nachsehen will, irgendeinen anderen Knoten und wird gruen, weil dort
   *  natuerlich Zahlen stehen — gemessen 2026-08-14: der Wiedereinstieg meldete
   *  [5,2,-10] fuer einen Knoten, der nie bewegt worden war. */
  const selectNodeNamed = async (wanted) => {
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!canvas) return null;
    await spreadForSweep();
    const rect = canvas.getBoundingClientRect();
    for (let ix = 1; ix <= 9; ix++) {
      for (let iy = 1; iy <= 7; iy++) {
        const hit = await clickCanvasAt(
          canvas,
          Math.round(rect.left + (rect.width * ix) / 10),
          Math.round(rect.top + (rect.height * iy) / 8),
        );
        if (hit === wanted) return hit;
      }
    }
    return null;
  };

  const selectAnyNode = async () => {
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!canvas) return null;
    await spreadForSweep();
    const rect = canvas.getBoundingClientRect();
    for (let ix = 1; ix <= 9; ix++) {
      for (let iy = 1; iy <= 7; iy++) {
        const hit = await clickCanvasAt(
          canvas,
          Math.round(rect.left + (rect.width * ix) / 10),
          Math.round(rect.top + (rect.height * iy) / 8),
        );
        if (hit) return hit;
      }
    }
    return null;
  };
`;


async function sectionEditMode(cdp: Cdp, model: string): Promise<void> {
  await setSetting(cdp, "viewMode", "immediate");
  await setSetting(cdp, "autoRotate", false);
  await setSetting(cdp, "maxContexts", 6);
  await setSetting(cdp, "lockedNodePrefixes", "env__");
  await closeExtraLeaves(cdp);

  // Ein eigenes Prüfmodell: EIN Top-Level-Knoten bekommt das gesperrte Präfix.
  // So kennt der Lauf beide Seiten beim Namen, ohne etwas über das Vault-Modell
  // annehmen zu müssen — und das Original bleibt unangetastet.
  //
  // ⚠️ Nicht einfach der LETZTE Knoten (so stand es bis 2026-09-02): Knoten, die sich
  // einen `mesh`-Index teilen, sind gar nicht auswählbar. three's `GLTFLoader` klont für
  // sie dasselbe Objekt und propagiert dieselbe `associations`-Wertreferenz auf alle
  // Klone — danach tragen mehrere Top-Level-Kinder denselben `tdcbNodeIndex`, und
  // `duplicatedIndices` (src/viewer/edit-controls.ts) sperrt solche Indizes bewusst
  // ("lieber gar keine Auswahl als die falsche"). Im Fixture betrifft das 8 von 11
  // Knoten: die vier Wände tragen ALLE den Index 4. Ein gesperrter Knoten aus dieser
  // Gruppe macht E6 per Konstruktion unerfüllbar — er wäre auch ohne Sperre nicht
  // auswählbar. Gemessen am 2026-09-02 in Node über `loadModel` + `duplicatedIndices`.
  createdNotes.add(SMOKE_MODEL_EDIT);
  createdNotes.add(SMOKE_MODEL_EDIT.replace(/\.gltf$/, ".edit.gltf"));
  const probe = await cdp.evaluate<{ locked: string; free: string[]; duplicate: string | null } | null>(`
    const source = app.vault.getAbstractFileByPath(${JSON.stringify(model)});
    if (!source || !source.path.endsWith(".gltf")) return null;
    const doc = JSON.parse(await app.vault.read(source));
    const top = doc.scenes?.[doc.scene ?? 0]?.nodes ?? [];
    if (top.length < 2) return null;
    // Nur Knoten mit einem NICHT geteilten mesh-Index kommen in Frage (s. Kommentar oben).
    const meshCount = new Map();
    for (const i of top) {
      const m = doc.nodes[i].mesh;
      if (m !== undefined) meshCount.set(m, (meshCount.get(m) ?? 0) + 1);
    }
    const eindeutig = top.filter((i) => {
      const m = doc.nodes[i].mesh;
      return m !== undefined && meshCount.get(m) === 1;
    });
    if (eindeutig.length < 1) return null;
    const lockedIndex = eindeutig[eindeutig.length - 1];
    doc.nodes[lockedIndex].name = "env__" + (doc.nodes[lockedIndex].name ?? "node");
    // Fuer E8 (Welle 6, "Edit-Modus greift bei geteilten Meshes ins Leere"): EIN
    // Top-Level-Knoten, dessen mesh-Index sich ein Geschwister teilt. Der Name bleibt
    // im SMOKE_MODEL_EDIT-Klon unangetastet, nur der 'locked'-Knoten wird umbenannt.
    const dupliziert = top.filter((i) => {
      const m = doc.nodes[i].mesh;
      return i !== lockedIndex && m !== undefined && meshCount.get(m) > 1;
    });
    const path = ${JSON.stringify(SMOKE_MODEL_EDIT)};
    const text = JSON.stringify(doc);
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing) await app.vault.modify(existing, text);
    else await app.vault.create(path, text);
    await new Promise((r) => setTimeout(r, 400));
    return {
      locked: doc.nodes[lockedIndex].name,
      free: top.filter((i) => i !== lockedIndex).map((i) => doc.nodes[i].name ?? ("#" + i)),
      duplicate: dupliziert.length > 0 ? (doc.nodes[dupliziert[0]].name ?? ("#" + dupliziert[0])) : null,
    };
  `);
  if (!probe) {
    skipIds(["E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8"],
      "Prüfmodell ist kein Text-glTF mit mindestens zwei Top-Level-Knoten, von denen einer ein ungeteiltes mesh hat — daraus lässt sich kein auswählbarer gesperrter Knoten bauen",
    );
    return;
  }

  await openNote(
    cdp,
    SMOKE_NOTE_EDIT,
    [
      "# GUI-Smoke Edit mode (automatisch erzeugt)",
      "",
      `${fence}3d`,
      `file: ${SMOKE_MODEL_EDIT}`,
      `title: ${EDIT_BLOCK_TITLE}`,
      fence,
      "",
    ].join("\n"),
    "preview",
  );
  await cdp.evaluate(
    `await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); return true;`,
  );
  const awake = await pollUntil(
    cdp,
    `
      const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
      if (!canvas) return 0;
      const rect = canvas.getBoundingClientRect();
      const opts = {
        clientX: Math.round(rect.left + rect.width / 2), clientY: Math.round(rect.top + rect.height / 2),
        bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1,
      };
      canvas.dispatchEvent(new PointerEvent("pointerdown", opts));
      canvas.dispatchEvent(new PointerEvent("pointerup", { ...opts, buttons: 0 }));
      const controller = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].active.get();
      return controller && controller.label() === ${JSON.stringify(EDIT_BLOCK_TITLE)} ? 1 : 0;
    `,
    30_000,
  );
  if (!awake) {
    record("E1. 'Edit model' schaltet den Bearbeitungsmodus ein", false, `Block nicht weckbar — ${await describeScene(cdp)}`);
    return;
  }

  // --- E1. Betreten -------------------------------------------------------
  const entered = await clickEditButton(cdp, "Edit model");
  const editState = await cdp.evaluate<{ modes: string[]; hint: string; editing: number }>(`
    const section = document.querySelector(".tdcb-panel-edit");
    const modes = [...(section?.querySelectorAll(".tdcb-panel-edit-modes button") ?? [])]
      .map((b) => b.textContent.trim());
    return {
      modes,
      hint: section ? section.textContent : "",
      editing: document.querySelectorAll(".tdcb-editing").length,
    };
  `);
  record(
    "E1. 'Edit model' schaltet den Bearbeitungsmodus ein",
    entered &&
      editState.modes.includes("Move") &&
      editState.modes.includes("Scale") &&
      editState.editing > 0,
    entered
      ? `Modi ${editState.modes.join("/") || "keine"} · ${editState.editing} Viewport(s) mit .tdcb-editing`
      : "'Edit model' war nicht bedienbar",
  );

  // --- E2. Auswahl per Klick ---------------------------------------------
  const sweep = await cdp.evaluate<{ names: string[]; clicks: number }>(`
    ${SELECTION_SWEEP}
    return await sweepSelection();
  `);
  record(
    "E2. Ein Klick aufs Modell wählt einen Knoten aus",
    sweep.names.length > 0,
    `${sweep.names.length} Knoten in ${sweep.clicks} Rasterklicks: ${sweep.names.join(", ") || "keiner"}`,
  );

  // --- E3. Verschieben und speichern -------------------------------------
  // Verschoben wird über die Zahlenfelder des Panels, nicht über den Gizmo: der Gizmo
  // ist eine 3D-Trefferfläche in der Szene, deren Pixelposition von Modell und Kamera
  // abhängt — ein Drag darauf wäre eine Wette. Der Feld-Weg geht durch dieselbe Kette
  // (`applyTrs` → Session → dirty → Save), nur der Griff daran ist ein anderer; dass
  // der Gizmo-Drag selbst ungeprüft bleibt, sagt der Lauf unten an.
  const moved = await cdp.evaluate<{
    selected: string | null;
    before: number[];
    after: number[];
    saveEnabled: boolean;
  }>(`
    ${SELECTION_SWEEP}
    const selected = await selectAnyNode();
    const section = document.querySelector(".tdcb-panel-edit");
    const row = section?.querySelector(".tdcb-panel-edit-row");
    const inputs = [...(row?.querySelectorAll("input") ?? [])];
    if (inputs.length < 3) return { selected, before: [], after: [], saveEnabled: false };
    const before = inputs.map((i) => Number(i.value));
    // Klein verschieben, nicht weit: der Knoten muss beim Wiedereinstieg noch unter
    // demselben Rasterpunkt liegen — ein Sprung um 7 Einheiten trug ihn aus dem Raster
    // heraus, und E5 fand ihn nicht mehr (gemessen 2026-08-14).
    inputs[0].value = String(before[0] + 2);
    inputs[0].dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    const fresh = [...document.querySelectorAll(".tdcb-panel-edit-row input")].map((i) => Number(i.value));
    const save = [...document.querySelectorAll(".tdcb-panel-edit button")].find((b) => b.textContent === "Save edits");
    return { selected, before, after: fresh.slice(0, 3), saveEnabled: !!save && !save.disabled };
  `);
  await clearNotices(cdp);
  const savedClick = await clickEditButton(cdp, "Save edits");
  const saveNotice = await notices(cdp);
  const editFile = await pollUntil<string>(
    cdp,
    `
      const path = ${JSON.stringify(SMOKE_MODEL_EDIT.replace(/\.gltf$/, ".edit.gltf"))};
      const file = app.vault.getAbstractFileByPath(path);
      return file ? path : null;
    `,
    15_000,
  );
  record(
    "E3. Verschieben macht 'Save edits' bedienbar und schreibt die .edit-Datei",
    moved.saveEnabled &&
      moved.after[0] === moved.before[0] + 2 &&
      savedClick &&
      editFile !== null &&
      saveNotice.includes("Edits saved to"),
    `${moved.selected ?? "nichts"} ${JSON.stringify(moved.before)} → ${JSON.stringify(moved.after)} · Datei: ${editFile ?? "keine"} · Notice: ${saveNotice || "keine"}`,
  );

  // --- E4. Das Original bleibt unangetastet ------------------------------
  // Die Zusage des ganzen Entwurfs: der Editor schreibt einen Änderungswunsch daneben,
  // nicht in die Geometrie-Wahrheit hinein.
  const original = await cdp.evaluate<{ changed: boolean; size: number }>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_MODEL_EDIT)});
    const text = await app.vault.read(file);
    const doc = JSON.parse(text);
    const top = doc.scenes?.[doc.scene ?? 0]?.nodes ?? [];
    const moved = top.some((i) => JSON.stringify(doc.nodes[i].translation ?? []) === "null");
    return { changed: moved, size: text.length };
  `);
  record(
    "E4. Die Original-Datei wird dabei nicht angefasst",
    !original.changed,
    `${original.size} Zeichen, Knoten unverändert`,
  );

  // --- E5. Wiedereinstieg ------------------------------------------------
  // Nach dem Speichern ist die Session sauber — `discard` verlässt den Modus dann ohne
  // Rückfrage, das ist der ruhige Weg hinaus.
  await clickEditButton(cdp, "Discard edits");
  await clearNotices(cdp);
  const reentered = await clickEditButton(cdp, "Edit model");
  const reenterNotice = await notices(cdp);
  // GENAU den Knoten wiederfinden, der in E3 bewegt wurde: irgendeine andere Auswahl
  // wäre wertlos — dort stehen auch Zahlen, nur eben nicht die gespeicherten.
  const restored = await cdp.evaluate<{ found: string | null; values: number[] }>(`
    ${SELECTION_SWEEP}
    const found = await selectNodeNamed(${JSON.stringify(moved.selected ?? "")});
    const values = [...document.querySelectorAll(".tdcb-panel-edit-row input")].map((i) => Number(i.value));
    return { found, values: values.slice(0, 3) };
  `);
  const expected = moved.after[0];
  record(
    "E5. Beim Wiedereinstieg sitzt die gespeicherte Verschiebung wieder",
    reentered &&
      reenterNotice.includes("Loaded existing edits") &&
      restored.found === moved.selected &&
      restored.values[0] === expected,
    `Notice: ${reenterNotice || "keine"} · ${restored.found ?? "Knoten nicht wiedergefunden"}: ${JSON.stringify(restored.values)} (erwartet ${expected} auf der ersten Achse)`,
  );

  // --- E6. Gesperrtes Präfix ---------------------------------------------
  // Der Punkt braucht beide Hälften: dass der gesperrte Knoten NICHT auswählbar ist,
  // heißt nur etwas, wenn er es ohne Sperre wäre. Sonst wäre er auch dann grün, wenn
  // ihn schlicht kein Klick trifft — ein Prüfpunkt ohne Gegenstand.
  //
  // ⚠️ Bis 2026-09-02 fuhren beide Hälften einen Raster-Sweep und verglichen Namenslisten.
  // Das konnte per Konstruktion nicht grün werden: der Sweep meldete in beiden Hälften
  // nur `Floor`, weil das 9×7-Raster den kleinen gesperrten Körper nie traf. Der Punkt
  // verglich also zwei identische Messungen. Jetzt wird GENAU der Knoten geklickt
  // (Position → Kamera → Pixel), und die Reihenfolge ist umgedreht:
  //
  //   1. OHNE Sperre klicken → muss den Knoten auswählen. Das ist der Beleg, dass der
  //      Klickpunkt ihn trifft; ohne diesen Beleg wäre die zweite Hälfte wertlos, denn
  //      ein Klick ins Leere sieht genauso aus wie eine wirksame Sperre.
  //   2. MIT Sperre an dieselbe Stelle klicken → darf nichts auswählen.
  await clickEditButton(cdp, "Discard edits");
  await cdp.evaluate<boolean>(`
    const modal = [...document.querySelectorAll(".modal-button-container button")]
      .find((b) => b.textContent === "Discard");
    if (modal) modal.click();
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
  await setSetting(cdp, "lockedNodePrefixes", "");
  await clickEditButton(cdp, "Edit model");
  const ohneSperre = await cdp.evaluate<{ hit: string | null; grund: string }>(`
    ${SELECTION_SWEEP}
    await spreadForSweep();
    return await clickNodeNamed(${JSON.stringify(probe.locked)});
  `);

  await clickEditButton(cdp, "Discard edits");
  await cdp.evaluate<boolean>(`
    const modal = [...document.querySelectorAll(".modal-button-container button")]
      .find((b) => b.textContent === "Discard");
    if (modal) modal.click();
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
  await setSetting(cdp, "lockedNodePrefixes", "env__");
  await clickEditButton(cdp, "Edit model");
  const mitSperre = await cdp.evaluate<{ hit: string | null; grund: string }>(`
    ${SELECTION_SWEEP}
    await spreadForSweep();
    return await clickNodeNamed(${JSON.stringify(probe.locked)});
  `);

  record(
    "E6. Ein 'env__'-Knoten ist gesperrt — und ohne Sperre wäre er auswählbar",
    ohneSperre.hit === probe.locked && mitSperre.hit === null,
    `ohne Sperre: ${ohneSperre.hit ?? "nichts (" + ohneSperre.grund + ")"} · mit Sperre: ${mitSperre.hit ?? "nichts"} · gesperrt heißt ${probe.locked}`,
  );

  // --- E8. Geteiltes Mesh: kein stiller Klick ins Leere (Welle 6) --------
  // Auftrag "Edit-Modus greift bei geteilten Meshes ins Leere": ein Knoten, der seinen
  // mesh-Index mit einem Geschwister teilt, ist nicht auswählbar (s. `duplicatedIndices`,
  // src/viewer/edit-controls.ts) — bis Welle 6 blieb der Klick dabei STUMM, ununterscheidbar
  // von einem Klick daneben. Seit `onSelectBlocked("duplicate")` meldet er sich als Notice.
  if (probe.duplicate) {
    await setSetting(cdp, "lockedNodePrefixes", "");
    await clearNotices(cdp);
    const sharedClick = await cdp.evaluate<{ hit: string | null; grund: string }>(`
      ${SELECTION_SWEEP}
      await spreadForSweep();
      return await clickNodeNamed(${JSON.stringify(probe.duplicate)});
    `);
    const sharedNotice = await notices(cdp);
    record(
      "E8. Ein Klick auf einen Knoten mit geteiltem Mesh wählt nichts aus — und meldet warum",
      sharedClick.hit === null && sharedNotice.includes("shares its mesh"),
      `Klick auf ${probe.duplicate}: ${sharedClick.hit ?? "keine Auswahl"} (${sharedClick.grund}) · Notice: ${sharedNotice || "keine"}`,
    );
  } else {
    skipped(
      "E8. Ein Klick auf einen Knoten mit geteiltem Mesh wählt nichts aus — und meldet warum",
      "Prüfmodell hat keinen zweiten Top-Level-Knoten mit geteiltem mesh-Index außer dem gesperrten",
    );
  }
  // Ausgangszustand fuer E7 wiederherstellen — E8 hatte die Sperre testweise geloescht.
  await setSetting(cdp, "lockedNodePrefixes", "env__");

  // --- E7. Dirty-Discard mit Rückfrage -----------------------------------
  const dirty = await cdp.evaluate<boolean>(`
    ${SELECTION_SWEEP}
    await selectAnyNode();
    const inputs = [...document.querySelectorAll(".tdcb-panel-edit-row input")];
    if (inputs.length < 3) return false;
    inputs[1].value = String(Number(inputs[1].value) + 5);
    inputs[1].dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 600));
    const save = [...document.querySelectorAll(".tdcb-panel-edit button")].find((b) => b.textContent === "Save edits");
    return !!save && !save.disabled;
  `);
  await clickEditButton(cdp, "Discard edits");
  const dialog = await cdp.evaluate<{ text: string; buttons: string[] }>(`
    const modal = document.querySelector(".modal-button-container");
    return {
      text: modal?.closest(".modal")?.textContent?.trim() ?? "",
      buttons: [...(modal?.querySelectorAll("button") ?? [])].map((b) => b.textContent.trim()),
    };
  `);
  const kept = await cdp.evaluate<boolean>(`
    const keep = [...document.querySelectorAll(".modal-button-container button")]
      .find((b) => b.textContent === "Keep editing");
    if (!keep) return false;
    keep.click();
    await new Promise((r) => setTimeout(r, 700));
    return !!document.querySelector(".tdcb-panel-edit-modes");
  `);
  await clickEditButton(cdp, "Discard edits");
  const discarded = await cdp.evaluate<boolean>(`
    const discard = [...document.querySelectorAll(".modal-button-container button")]
      .find((b) => b.textContent === "Discard");
    if (!discard) return false;
    discard.click();
    await new Promise((r) => setTimeout(r, 900));
    return !document.querySelector(".tdcb-panel-edit-modes");
  `);
  record(
    "E7. Ungespeicherte Änderungen fragen nach — 'Keep editing' bleibt, 'Discard' verlässt",
    dirty && dialog.text.includes("Discard unsaved edits?") && kept && discarded,
    `dirty ${dirty} · Dialog "${dialog.text.slice(0, 40)}" [${dialog.buttons.join(", ")}] · blieb ${kept} · verließ ${discarded}`,
  );

  skipped(
    "SMOKE.md Edit mode Punkt 6 (Abnahme-Test im outpost-Repo)",
    "prüft ein Python-Skript im Konsumenten-Repo, nicht dieses Plugin",
  );
  skipped(
    "SMOKE.md Edit mode Punkt 7 (Regeneration bei offenem Edit-Modus)",
    "braucht einen Erzeuger, der die Datei umbenennt, während der Modus offen ist — noch von Hand",
  );
  skipped(
    "Gizmo-Drag selbst",
    "der Griff ist eine 3D-Trefferfläche in der Szene; E3 fährt dieselbe Kette über die Zahlenfelder",
  );
}

// --- Ablauf -----------------------------------------------------------------

// --- Abschnitt: Kameras aus der Datei (Roadmap S5) --------------------------

/** Ein Kamera-Fall: was im Block steht und was dabei herauskommen soll. */
interface CameraCase {
  key: string;
  /** Inhalt der `view:`-Zeile — `null` heisst: keine Zeile, also Auto-Einpassen. */
  view: string | null;
  /** Modell fuer diesen Fall; Vorgabe ist das Kamera-glTF. */
  stl?: boolean;
}

/**
 * `view: camera:<name>` gegen ein echtes Obsidian.
 *
 * Warum dieser Abschnitt sein Material selbst mitbringt, statt das Vault-Modell zu
 * nehmen wie alle anderen: er behauptet Dinge ueber KONKRETE Namen ("Schnitt A" ist
 * erreichbar, "Doppel" ist mehrdeutig, "Plan" ist orthographisch). Ein Modell, das der
 * Vault zufaellig liefert, traegt diese Namen nicht — der Abschnitt waere in jedem
 * fremden Vault entweder uebersprungen oder dauerhaft rot. Das Material kommt aus
 * `docs/images/fixture/make-models.mjs`, also aus derselben Quelle wie der
 * Aufnahme-Vault; `tests/fixture-models.test.ts` haelt seine Voraussetzungen fest,
 * damit ein kaputtes Fixture hier nicht wie ein Plugin-Defekt aussieht.
 *
 * Gemessen wird durchgaengig das BILD (Hash ueber die quantisierten Pixel, Muster von
 * B17) und der sichtbare Meldungstext — nicht, ob eine Funktion gerufen wurde. Dass
 * `setFileCamera` laeuft, sagt nichts darueber, ob die Kamera im Bild ankommt: genau
 * diese Luecke war der Anlass fuer B17 und davor fuer den Auto-rotate-Befund.
 */
async function sectionCameras(cdp: Cdp, _model: string): Promise<void> {
  await setSetting(cdp, "viewMode", "immediate");
  await closeExtraLeaves(cdp);

  // Material in den Vault legen. Beide Dateien werden im `finally` mit den Notizen
  // weggeraeumt (`createdNotes` ist der Sammelpunkt, nicht nur fuer Notizen).
  const gltfBody = JSON.stringify(cameraFloorGltf(), null, 1) + "\n";
  await cdp.evaluate(`
    const schreibe = async (path, body) => {
      const current = app.vault.getAbstractFileByPath(path);
      if (current) await app.vault.modify(current, body);
      else await app.vault.create(path, body);
    };
    await schreibe(${JSON.stringify(SMOKE_MODEL_CAMERAS)}, ${JSON.stringify(gltfBody)});
    await schreibe(${JSON.stringify(SMOKE_MODEL_STL)}, ${JSON.stringify(FALLBACK_STL)});
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
  createdNotes.add(SMOKE_MODEL_CAMERAS);
  createdNotes.add(SMOKE_MODEL_STL);

  const faelle: CameraCase[] = [
    { key: "auto", view: null },
    { key: "front", view: "camera:Front" },
    { key: "schnitt", view: "camera:Schnitt A" },
    { key: "doppel", view: "camera:Doppel" },
    { key: "unbekannt", view: "camera:Gibtsnicht" },
    { key: "plan", view: "camera:Plan" },
    { key: "stl", view: "camera:Front", stl: true },
  ];

  const shots: Record<string, { hash: number | null; coverage: number; message: string }> = {};

  for (const fall of faelle) {
    const datei = fall.stl === true ? SMOKE_MODEL_STL : SMOKE_MODEL_CAMERAS;
    const zeilen = [`${fence}3d`, `file: ${datei}`, `title: ${CAMERA_BLOCK_TITLE}`];
    if (fall.view !== null) zeilen.push(`view: ${fall.view}`);
    zeilen.push(fence, "");
    await openNote(
      cdp,
      SMOKE_NOTE_CAMERAS,
      [`# GUI-Smoke Kameras — ${fall.key} (automatisch erzeugt)`, "", ...zeilen].join("\n"),
      "preview",
    );

    const bild = await pollUntil<{ hash: number; coverage: number }>(
      cdp,
      `
        ${SAMPLER}
        const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.coverage < 5) return null;
        return { hash: stats.hash, coverage: stats.coverage };
      `,
      30_000,
    );
    // Die Meldung IMMER lesen, auch wenn ein Bild da ist — und besonders, wenn keins da
    // ist. Ein roter Punkt, der nur "kein Bild" sagt, waehrend einen DOM-Knoten weiter
    // im Klartext steht warum, schickt die Fehlersuche ans falsche Ende (CORE-TEST-14).
    const message = await cdp.evaluate<string>(`
      const box = document.querySelector(".markdown-preview-view .tdcb-block .tdcb-message");
      return box ? box.textContent.trim() : "";
    `);
    shots[fall.key] = { hash: bild?.hash ?? null, coverage: bild?.coverage ?? 0, message };
  }

  const zeige = (key: string): string => {
    const s = shots[key];
    if (!s) return `${key} nicht gemessen`;
    const bild = s.hash === null ? "kein Bild" : `#${s.hash} (${s.coverage}%)`;
    return `${key} ${bild}${s.message ? ` · Meldung ${JSON.stringify(s.message)}` : ""}`;
  };

  const auto = shots["auto"];
  const front = shots["front"];
  const schnitt = shots["schnitt"];
  const doppel = shots["doppel"];
  const unbekannt = shots["unbekannt"];
  const plan = shots["plan"];
  const stl = shots["stl"];

  // K1. Der eigentliche Punkt: die Kamera aus der Datei kommt im BILD an. Verglichen
  // wird gegen das Auto-Einpassen desselben Modells — der Zustand, den es ohne das
  // Feature gaebe. Ein "unterscheidet sich" ohne diesen Bezugspunkt waere wertlos:
  // jedes zweite Bild unterscheidet sich von irgendetwas.
  record(
    "K1. Eine benannte Kamera aus der Datei wird angefahren (Bild ≠ Auto-Einpassen)",
    auto?.hash != null && front?.hash != null && auto.hash !== front.hash && front.message === "",
    `${zeige("auto")} · ${zeige("front")}`,
  );

  // K2. Der Kern-Befund aus S5, und der einzige Weg ihn zu messen: three macht aus
  // "Schnitt A" im geladenen Objekt "Schnitt_A" (sanitizeNodeName). Ein Pruefling, der
  // gegen den Szenengraph sucht, meldet hier "unknown camera" — und genau das ist die
  // Bauart, die ein Unit-Test mit selbstgebauten Infos NICHT ausschliesst, weil er die
  // Sanitisierung gar nicht durchlaeuft.
  record(
    "K2. Ein Kameraname mit Leerzeichen ist erreichbar (`Schnitt A`)",
    schnitt?.hash != null && schnitt.message === "" && schnitt.hash !== auto?.hash,
    zeige("schnitt"),
  );

  // K4. Zwei Behauptungen in einem Punkt, weil sie zusammengehoeren: der Vorwurf
  // "unbekannt" ist nur brauchbar, wenn dabeisteht was es stattdessen gibt — und das
  // Modell darf dabei nicht verschwinden (ein Tippfehler ist kein Ladefehler).
  const nennt = (text: string, namen: string[]): boolean => namen.every((n) => text.includes(n));
  record(
    "K4. Ein unbekannter Name nennt die vorhandenen Kameras und zeigt das Modell trotzdem",
    unbekannt?.hash != null &&
      unbekannt.message.includes("Gibtsnicht") &&
      nennt(unbekannt.message, ["Front", "Schnitt A", "Doppel", "Plan"]),
    zeige("unbekannt"),
  );

  record(
    "K5. Eine orthographische Kamera meldet sich als nicht unterstützt",
    plan?.hash != null &&
      plan.message.toLowerCase().includes("orthographic") &&
      plan.message.toLowerCase().includes("not supported"),
    zeige("plan"),
  );

  // K6. Mehrdeutig heisst NICHT Fehler: der erste Treffer wird angefahren, die Wahl
  // wird nur offengelegt. Deshalb beides pruefen — Meldung UND ein Bild, das vom
  // Auto-Einpassen abweicht. Nur die Meldung zu pruefen liesse offen, ob ueberhaupt
  // eine Kamera gesetzt wurde.
  record(
    "K6. Ein doppelt vergebener Name meldet die Mehrdeutigkeit und fährt trotzdem an",
    doppel?.hash != null &&
      doppel.message.toLowerCase().includes("more than one") &&
      doppel.hash !== auto?.hash,
    zeige("doppel"),
  );

  record(
    "K7. `camera:` auf einer STL nennt das Format als Bedingung",
    stl?.hash != null && stl.message.includes("needs a glTF file"),
    zeige("stl"),
  );

  // K3. Nach dem Anfahren muss der Blick FREI bleiben. Die Sorge ist konkret: die
  // Datei-Kamera setzt Position, Ziel und Bildwinkel auf einmal — bliebe dabei ein
  // Zustand haengen (Controls nicht aktualisiert, Ziel im Ruecken der Kamera), sahe
  // das Standbild richtig aus und waere trotzdem eingefroren. Gemessen wird deshalb
  // ein echter Maus-Drag, nicht `applyView`.
  {
    await openNote(
      cdp,
      SMOKE_NOTE_CAMERAS,
      [
        "# GUI-Smoke Kameras — orbit (automatisch erzeugt)",
        "",
        `${fence}3d`,
        `file: ${SMOKE_MODEL_CAMERAS}`,
        `title: ${CAMERA_BLOCK_TITLE}`,
        "view: camera:Front",
        fence,
        "",
      ].join("\n"),
      "preview",
    );
    const vorher = await pollUntil<{ hash: number }>(
      cdp,
      `
        ${SAMPLER}
        const canvas = document.querySelector(".markdown-preview-view .tdcb-block canvas");
        const stats = canvas ? sample(canvas) : null;
        if (!stats || stats.coverage < 5) return null;
        return { hash: stats.hash };
      `,
      30_000,
    );
    // Drag und Nachmessung in EINEM Renderer-Aufruf, und das Ergebnis in einem Objekt:
    // ein blankes `return null` aus `evaluate` kommt auf der Node-Seite als `undefined`
    // an, der Fehlschlag las sich dann als "Drag scheiterte: undefined" — also als
    // Plugin-Defekt, obwohl der Drag geklappt hatte (gemessen 2026-09-02, erster Lauf).
    const orbit = await cdp.evaluate<{
      before: number | null;
      after: number | null;
      error: string | null;
    }>(`
      ${SAMPLER}
      const canvasOf = () => document.querySelector(".markdown-preview-view .tdcb-block canvas");
      const hashOf = () => {
        const stats = sample(canvasOf());
        return stats && stats.coverage >= 5 ? stats.hash : null;
      };
      const before = hashOf();
      const error = ${dragCanvas("canvasOf()", 140, 40)};
      // OrbitControls laeuft mit Daempfung: nach dem Zug zieht die Kamera noch ueber
      // mehrere Frames nach. Auf die Aenderung WARTEN statt eine Frist abzusitzen —
      // bleibt sie aus, laeuft das Warten in seine Frist und der Punkt wird rot.
      // Langsam ist der bessere Fehlausgang gegenueber falsch.
      let after = hashOf();
      const deadline = Date.now() + 4000;
      while (after === before && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        after = hashOf();
      }
      return { before, after, error };
    `);
    record(
      "K3. Nach dem Anfahren bleibt der Blick frei (Orbit ändert das Bild)",
      orbit.error === null &&
        orbit.before !== null &&
        orbit.after !== null &&
        orbit.before !== orbit.after,
      orbit.error !== null
        ? `Drag scheiterte: ${orbit.error}`
        : `angefahren ${vorher ? `#${vorher.hash}` : "kein Bild"} · vor dem Zug ${orbit.before === null ? "kein Bild" : `#${orbit.before}`} · danach ${orbit.after === null ? "kein Bild" : `#${orbit.after}`}`,
    );
  }

  // Zurück auf den Standard, den main() vor der Sektionsschleife setzt — sonst erbt jede
  // Sektion NACH dieser hier "immediate" und activateBlock() wartet auf ein .tdcb-play,
  // das nie erscheint. Bis 2026-09-16 folgenlos, weil cameras die letzte Sektion war.
  await setSetting(cdp, "viewMode", "on-click");
}

/** Beantwortet die Task-Frage „clickReal misst am ersetzten DOM womoeglich vorbei"
 *  (`control-panel.ts:82` ruft bei jedem Zustandswechsel `root.empty()`, ersetzt also
 *  jeden Panel-Knopf): geht ein Klick zwischen Press und Release ins Leere, wenn das
 *  Panel dazwischen neu zeichnet?
 *
 *  Der Treiber selbst benutzt dafuer nirgends `clickReal` — jeder Panel-Klick
 *  (`clickPanelButton`/`clickEditButton`) ist ein synchrones `element.click()`
 *  INNERHALB eines einzigen `cdp.evaluate()`-Aufrufs, ohne `await` zwischen Suchen und
 *  Klicken. Der Renderer hat einen Thread — `draw()` kann zwischen Suchen und Klicken
 *  darum nicht dazwischenfunken, das ist strukturell sicher. Diese Probe misst es
 *  trotzdem statt es nur zu behaupten (CORE-TEST-01), und liefert die Positivkontrolle
 *  gleich mit: derselbe Knopf, derselbe Sturm, aber mit `clickReal` (echter
 *  Press/Release-Split) geklickt, MUSS Treffer verlieren — sonst waere der Sturm zu
 *  schwach, um ueberhaupt etwas zu beweisen, und R2 (0 Verluste) waere wertlos. */
async function sectionClickRace(cdp: Cdp, model: string): Promise<void> {
  const noteBody = [`${fence}3d`, `file: ${model}`, fence, ""].join("\n");
  await openNote(cdp, SMOKE_NOTE, noteBody, "preview");
  await cdp.evaluate(
    `await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); return true;`,
  );
  const active = await activateBlock(cdp, 0);
  if (!active) {
    record("R0. Block aktivierbar (Voraussetzung der Klick-Sturm-Probe)", false, "kein Controller — Probe übersprungen");
    return;
  }
  record("R0. Block aktivierbar (Voraussetzung der Klick-Sturm-Probe)", true, "Controller mit Klick-Fläche");

  const FIT = `[...document.querySelectorAll(".tdcb-panel-actions button")].find((b) => b.textContent === "Fit")`;
  const N = 20;

  // Zaehler auf `document`, nicht am Knopf: der Knopf wird pro Sturm-Tick neu erzeugt,
  // ein Listener direkt darauf ginge mit ihm verloren.
  await cdp.evaluate(`
    window.__tdcbClickHandler = () => { window.__tdcbClicks = (window.__tdcbClicks || 0) + 1; };
    document.addEventListener("click", window.__tdcbClickHandler, true);
    return true;
  `);
  const clickAtomic = async (): Promise<void> => {
    await cdp.evaluate(`
      const el = ${FIT};
      if (el) el.click();
      return true;
    `);
  };

  // --- Grundlinie: ruhiges Ziel, kein Sturm --------------------------------
  await cdp.evaluate(`window.__tdcbClicks = 0; return true;`);
  for (let i = 0; i < N; i++) await clickAtomic();
  const baseline = await cdp.evaluate<number>(`return window.__tdcbClicks;`);
  record("R1. Grundlinie: 20 atomare Klicks ohne Sturm kommen alle an", baseline === N, `${baseline}/${N}`);
  if (baseline !== N) {
    skipIds(["R2", "R3"], "Grundlinie schon nicht 20/20 — alles Folgende wäre wertlos");
    await cdp.evaluate(`document.removeEventListener("click", window.__tdcbClickHandler, true); return true;`);
    return;
  }

  // --- Sturm: root.empty() im 10ms-Takt via active.notify() -----------------
  await cdp.evaluate(`
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    window.__tdcbStorm = setInterval(() => plugin.active.notify(), 10);
    return true;
  `);
  await new Promise((r) => setTimeout(r, 100));

  // --- Lastfall: derselbe atomare Klick, jetzt unter Sturm -------------------
  await cdp.evaluate(`window.__tdcbClicks = 0; return true;`);
  for (let i = 0; i < N; i++) await clickAtomic();
  const underLoad = await cdp.evaluate<number>(`return window.__tdcbClicks;`);
  record(
    "R2. Lastfall: der reale Klick-Pfad (synchrones element.click()) übersteht den Panel-Sturm",
    underLoad === N,
    `${underLoad}/${N} — root.empty() alle 10ms während geklickt wurde`,
  );

  // --- Positivkontrolle: echter Press/Release-Split (clickReal) im selben Sturm ---
  await cdp.evaluate(`window.__tdcbClicks = 0; return true;`);
  for (let i = 0; i < N; i++) {
    await clickReal(cdp, FIT, 15);
  }
  const splitClicks = await cdp.evaluate<number>(`return window.__tdcbClicks;`);
  record(
    "R3. Positivkontrolle: Press/Release-Split (clickReal, 15ms Haltezeit) verliert Treffer im selben Sturm",
    splitClicks < N,
    `${splitClicks}/${N} click-Events angekommen — belegt, dass der Sturm stark genug ist, den in ` +
      `'clickReal misst am ersetzten DOM womoeglich vorbei' beschriebenen Fehler auszulösen`,
  );

  await cdp.evaluate(`
    clearInterval(window.__tdcbStorm);
    document.removeEventListener("click", window.__tdcbClickHandler, true);
    return true;
  `);
}

// --- SH6–SH12. .shapes-Dateiansicht und Umwandeln -----------------------------
// Eigener Abschnitt (`--section shapesfile`). `Block -> Datei` legt seine Datei in den Attachment-
// Ordner, also an einen nicht vorhersagbaren Pfad. Geloescht wird deshalb NUR, was auf einer
// Weissliste steht: die exakten Namen der SMOKE_*-Konstanten unten plus das nummerierte
// `_tdcb-smoke-moved( N).shapes`. Eine Datei dieses Namens als fremd zu beweisen, ist nicht
// moeglich; der Besitznachweis ist die Treiber-Konvention, dass der Namensraum `_tdcb-smoke-` /
// `_tdcb-gui-smoke-` diesem Treiber gehoert (wie bei allen anderen `_tdcb-`-Konstanten). Jede
// Loeschung vor dem Lauf wird als Infozeile gedruckt; ausserhalb der Weissliste wird nichts angefasst.
// Die Weissliste gilt gleich in der Vorab-Raeumung, am Abschnittsende und in `cleanupState`
// (auch bei SIGINT/SIGTERM). `shapesFileOwned` wird erst gesetzt, wenn danach nichts mehr da ist.
const SHAPES_VIEW_TYPE = "tdcb-shapes-file";
const SMOKE_VIEW_SHAPES = "_tdcb-smoke-view.shapes";
const SMOKE_NOTE_MOVE = "_tdcb-gui-smoke-move.md";
const SMOKE_NOTE_MOVE2 = "_tdcb-gui-smoke-move2.md";
const SMOKE_NOTE_MENU = "_tdcb-gui-smoke-move-menu.md";
const SMOKE_LIVE_SHAPES = "_tdcb-smoke-live.shapes";
const SMOKE_NOTE_LIVE = "_tdcb-gui-smoke-live.md";
const SMOKE_NOTE_KEYS = "_tdcb-gui-smoke-keys.md";
const SMOKE_LINES_5 = "_tdcb-smoke-lines5.shapes";
const SMOKE_LINES_200 = "_tdcb-smoke-lines200.shapes";
const SMOKE_LINES_0 = "_tdcb-smoke-lines0.shapes";
const SMOKE_LOSS_A = "_tdcb-smoke-loss-a.shapes";
const SMOKE_LOSS_B = "_tdcb-smoke-loss-b.shapes";
/** `title:` bestimmt den Dateinamen beim Umzug Block -> Datei (exportBaseName). */
const MOVED_TITLE = "_tdcb-smoke-moved";
const CMD_BLOCK_TO_FILE = `${PLUGIN_ID}:convert-shapes-block-to-file`;
const CMD_FILE_TO_BLOCK = `${PLUGIN_ID}:convert-shapes-file-to-block`;
/** Wahr erst, wenn die Vorab-Raeumung gelaufen ist und nichts Weisslistenartiges mehr liegt. */
let shapesFileOwned = false;
/** Renderer-Schnipsel: `mine(file)` = steht auf der Weissliste (exakter Name oder nummerierter Umzugsname). */
const SHAPES_WHITELIST = `
  const exactNames = ${JSON.stringify([
    SMOKE_VIEW_SHAPES,
    SMOKE_NOTE_MOVE,
    SMOKE_NOTE_MOVE2,
    SMOKE_NOTE_MENU,
    SMOKE_LIVE_SHAPES,
    SMOKE_NOTE_LIVE,
    SMOKE_NOTE_KEYS,
    SMOKE_LINES_5,
    SMOKE_LINES_200,
    SMOKE_LINES_0,
    SMOKE_LOSS_A,
    SMOKE_LOSS_B,
  ])};
  const movedRe = new RegExp(${JSON.stringify(`^${MOVED_TITLE}( \\d+)?\\.shapes$`)});
  const mine = (f) => !!f && (exactNames.includes(f.name) || movedRe.test(f.name));
`;
/** Renderer-Schnipsel: schliesst nur Ansichten, deren Datei auf der Weissliste steht, loescht die Dateien
    und liefert deren Pfade. */
const SHAPES_WIPE = `
  ${SHAPES_WHITELIST}
  for (const leaf of app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)})) {
    if (mine(leaf.view.file)) leaf.detach();
  }
  await new Promise((r) => setTimeout(r, 300));
  const wiped = [];
  for (const f of app.vault.getFiles().filter(mine)) {
    wiped.push(f.path);
    await app.vault.delete(f);
  }
  await new Promise((r) => setTimeout(r, 300));
`;

/** Renderer-Schnipsel: Blatt einer .shapes-Datei und der CodeMirror-View ihres Texteditors. */
const SHAPES_LEAF = `
  const leafFor = (path) => app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).find((l) => l.view.file?.path === path);
  const cmOf = (leaf) => {
    const c = leaf?.view.containerEl.querySelector(".tdcb-shapes-text .cm-content");
    return c ? (c.cmView?.view ?? c.cmTile?.view ?? null) : null;
  };
  const typeAtEnd = (leaf, text) => {
    const v = cmOf(leaf);
    if (v) { v.dispatch({ changes: { from: v.state.doc.length, insert: text } }); return "dispatch"; }
    const c = leaf?.view.containerEl.querySelector(".tdcb-shapes-text .cm-content");
    if (!c) return "kein Editor";
    c.focus();
    const sel = getSelection();
    sel.selectAllChildren(c);
    sel.collapseToEnd();
    document.execCommand("insertText", false, text);
    return "execCommand";
  };
`;

/** Anteil gruener Pixel im Modell-Canvas (0..1), oder null ohne lesbaren Canvas. Gruen heisst
    hier: Kanal g klar vorn — Beleuchtung dunkelt #00ff00 ab, deshalb keine feste Untergrenze 200. */
const GREEN_SHARE = `
  const greenShare = (leaf) => {
    const canvas = leaf?.view.containerEl.querySelector(".tdcb-shapes-model canvas");
    if (!canvas) return null;
    const off = document.createElement("canvas");
    off.width = 256;
    off.height = 192;
    const ctx = off.getContext("2d");
    try { ctx.drawImage(canvas, 0, 0, 256, 192); } catch (e) { return null; }
    const d = ctx.getImageData(0, 0, 256, 192).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 120 && d[i] < 70 && d[i + 2] < 70 && d[i + 1] > d[i] * 2) n++;
    return n / (256 * 192);
  };
`;

/** Wiederholt eine Messung auf der Node-Seite, bis `done` wahr wird — und liefert in jedem Fall
    den letzten Stand, damit ein rotes Ergebnis sagen kann, was gemessen wurde. */
async function pollState<T>(
  cdp: Cdp,
  expression: string,
  done: (state: T) => boolean,
  timeoutMs: number,
  stepMs = 500,
): Promise<{ state: T | null; reached: boolean }> {
  const r = await warteBisMitStand(() => cdp.evaluate<T | null>(expression), (s) => !!s && done(s), timeoutMs, "pollState", { intervalMs: stepMs });
  return { state: r.wert, reached: r.erreicht };
}

/** Datei in einem Blatt der Hauptflaeche oeffnen (nicht in einem Split), danach aufraeumen. */
async function openFileInLeaf(cdp: Cdp, path: string): Promise<void> {
  await cdp.evaluate(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
    const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit) ?? app.workspace.getLeaf(true);
    await leaf.openFile(file, { active: true });
    app.workspace.setActiveLeaf(leaf, { focus: true });
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
  await closeExtraLeaves(cdp);
}

/** Cursor im aktiven Quellmodus-Editor auf eine Zeile setzen. */
async function setCursorLine(cdp: Cdp, line: number): Promise<{ mode: string; line: number } | null> {
  return cdp.evaluate<{ mode: string; line: number } | null>(`
    const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit);
    const view = leaf?.view;
    if (!view?.editor) return null;
    app.workspace.setActiveLeaf(leaf, { focus: true });
    view.editor.setCursor({ line: ${line}, ch: 0 });
    return { mode: view.getMode(), line: view.editor.getCursor().line };
  `);
}

async function sectionShapesFile(cdp: Cdp): Promise<void> {
  // Zustand aus Vorlaeufen VOR dem Abschnitt zuruecksetzen: Ansichten der Weisslisten-Dateien schliessen
  // (sonst schreibt ihr Schlusssichern eine geloeschte Datei neu), die Weisslisten-Dateien loeschen und
  // nachmessen. Jede Loeschung wird gedruckt. Bleibt etwas stehen, wird nichts gemessen.
  const reset = await cdp.evaluate<{ wiped: string[]; remaining: string[] }>(`
    ${SHAPES_WIPE}
    return { wiped, remaining: app.vault.getFiles().filter(mine).map((f) => f.path) };
  `);
  for (const path of reset.wiped) console.log(`  Aufgeräumt (Rest eines früheren Laufs): ${path}`);
  const remaining = reset.remaining;
  if (remaining.length > 0) {
    skipIds(["SH6", "SH6b", "SH7", "SH8", "SH13", "SH14", "SH14b", "SH15", "SH15b", "SH16", "SH16b", "SH17", "SH21", "SH22", "SH18", "SH19", "SH20", "SH9", "SH10", "SH11", "SH12", "SH12b"],
      `${remaining.join(", ")} liegt nach dem Zurücksetzen noch im Vault — Besitz nicht bewiesen, nichts gemessen`,
    );
    return;
  }
  shapesFileOwned = true;

  // Pillen haengen an der Breite der Ansicht (>= 700 px: drei). Seitenleisten einklappen, damit
  // die Hauptflaeche breit genug ist, und am Ende zurueckstellen.
  const sidebars = await cdp.evaluate<{ left: boolean; right: boolean }>(`
    const left = !app.workspace.leftSplit.collapsed;
    const right = !app.workspace.rightSplit.collapsed;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    await new Promise((r) => setTimeout(r, 400));
    return { left, right };
  `);
  try {
    await closeExtraLeaves(cdp);

    // --- SH6. Ansicht mit drei Pillen ---------------------------------------
    await cdp.evaluate(`
      const path = ${JSON.stringify(SMOKE_VIEW_SHAPES)};
      if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, ${JSON.stringify(SHAPES_TABLE)});
      return true;
    `);
    createdNotes.add(SMOKE_VIEW_SHAPES);
    await openFileInLeaf(cdp, SMOKE_VIEW_SHAPES);
    const pillsExpr = `
      ${SAMPLER}
      ${SHAPES_LEAF}
      const root = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-view");
      if (!root) return null;
      const canvas = root.querySelector(".tdcb-shapes-model canvas");
      return {
        width: Math.round(root.getBoundingClientRect().width),
        pills: [...root.querySelectorAll('.okit-sp-switch [role="radio"]')].map((p) => ({
          label: p.textContent.trim(),
          visible: p.getClientRects().length > 0,
          pressed: p.getAttribute("aria-checked"),
        })),
        colors: canvas ? (sample(canvas)?.colors ?? 0) : 0,
        editors: root.querySelectorAll(".tdcb-shapes-text .cm-content").length,
      };
    `;
    interface PillState {
      width: number;
      pills: { label: string; visible: boolean; pressed: string | null }[];
      colors: number;
      editors: number;
    }
    const six = await pollState<PillState>(cdp, pillsExpr, (s) => s.colors >= 3 && s.width > 0, 20_000);
    if (six.state === null) {
      record("SH6. Die .shapes-Datei öffnet in der eigenen Ansicht mit Pillen", false, "keine .tdcb-shapes-view im Blatt");
    } else {
      const s = six.state;
      const wide = s.width >= 700;
      const expectedLabels = wide ? ["Text", "Model", "Split"] : ["Text", "Model"];
      const visibleLabels = s.pills.filter((p) => p.visible).map((p) => p.label);
      const pressed = s.pills.filter((p) => p.pressed === "true");
      const expectedPressed = wide ? "Split" : "Model";
      const sixOk =
        visibleLabels.join("|") === expectedLabels.join("|") &&
          pressed.length === 1 &&
          pressed[0]?.visible === true &&
          pressed[0]?.label === expectedPressed &&
          s.colors >= 3 &&
          s.editors === 1;
      record(
        "SH6. Die .shapes-Datei öffnet in der eigenen Ansicht mit Pillen",
        sixOk,
        `Breite ${s.width} px · sichtbar: ${visibleLabels.join("/")} (erwartet ${expectedLabels.join("/")}) · aria-checked=true: ${pressed.map((p) => p.label).join("/") || "keine"} (erwartet genau ${expectedPressed}) · ${s.colors} Farbtöne · ${s.editors} Texteditor`,
      );
      if (!wide) skipped("SH6b. Drei Pillen und Start in Split ab 700 px", `Ansichtsbreite nur ${s.width} px — der breite Fall wurde nicht gemessen`);
      else record("SH6b. Drei Pillen und Start in Split ab 700 px", sixOk, `Breite ${s.width} px: drei Pillen, Split gedrückt (zusammen mit SH6 gemessen)`);
    }

    // --- SH7. Tippen rendert neu --------------------------------------------
    const greenLine = "box Neu size 0.4 at 0 0.9 0 color #00ff00";
    const before = await cdp.evaluate<number | null>(`
      ${GREEN_SHARE}
      ${SHAPES_LEAF}
      return greenShare(leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)}));
    `);
    const typed = await cdp.evaluate<string>(`
      ${SHAPES_LEAF}
      return typeAtEnd(leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)}), ${JSON.stringify(`\n${greenLine}`)});
    `);
    const seven = await pollState<{ onDisk: boolean; share: number | null }>(
      cdp,
      `
        ${GREEN_SHARE}
        ${SHAPES_LEAF}
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_VIEW_SHAPES)});
        const text = file ? await app.vault.read(file) : "";
        return { onDisk: text.includes(${JSON.stringify(greenLine)}), share: greenShare(leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})) };
      `,
      (s) => s.onDisk && (s.share ?? 0) > 0.003,
      10_000,
    );
    const share = seven.state?.share ?? null;
    record(
      "SH7. Tippen schreibt die Datei und rendert das Modell neu",
      before === 0 && seven.reached,
      `Eingabe per ${typed} · grüner Anteil vorher ${before === null ? "nicht lesbar" : (before * 100).toFixed(2) + " %"} (erwartet 0), nachher ${share === null ? "nicht lesbar" : (share * 100).toFixed(2) + " %"} (erwartet > 0,3 %) · Zeile auf der Platte: ${seven.state?.onDisk ?? false}`,
    );

    // --- SH8. Eine kaputte Zeile ist im Text markiert -----------------------
    await cdp.evaluate(`
      ${SHAPES_LEAF}
      const leaf = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)});
      const root = leaf.view.containerEl;
      // Im schmalen Fall ist der Text nur ueber die Pille sichtbar.
      if (root.querySelector(".tdcb-shapes-text")?.classList.contains("is-hidden")) {
        root.querySelector('[role="radio"][data-value="source"]')?.click();
      }
      typeAtEnd(leaf, "\\nbox Kaputt size 1 2");
      return true;
    `);
    const eight = await pollState<{ lines: { text: string; title: string; bb: string; td: string }[]; summary: string; total: number }>(
      cdp,
      `
        ${SHAPES_LEAF}
        const root = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-view");
        if (!root) return null;
        return {
          lines: [...root.querySelectorAll(".tdcb-issue-line.is-error")].map((l) => { const cs = getComputedStyle(l); return { text: l.textContent ?? "", title: l.getAttribute("title") ?? "", bb: cs.borderBottomStyle + " " + cs.borderBottomWidth, td: cs.textDecorationLine }; }),
          summary: root.querySelector(".tdcb-shapes-summary")?.textContent ?? "",
          total: root.querySelectorAll(".tdcb-shapes-text .cm-line").length,
        };
      `,
      (s) => s.lines.length > 0,
      8_000,
    );
    const e8 = eight.state;
    record(
      "SH8. Eine kaputte Zeile ist im Text markiert",
      e8 !== null &&
        e8.lines.length === 1 &&
        e8.lines[0]?.title.includes("needs 1 or 3 numbers") === true &&
        e8.lines[0]?.text.includes("box Kaputt") === true &&
        // Zweiter Kanal sichtbar: Linie unter der Zeile als border-bottom (solid 2px), kein text-decoration (Store-Lint 0.6.1).
        e8.lines[0]?.bb === "solid 2px" &&
        e8.lines[0]?.td === "none" &&
        e8.summary.startsWith("1 error") &&
        e8.summary.includes(`Line ${e8.total}:`),
      e8
        ? `${e8.lines.length} Fehlerzeile(n) (erwartet genau 1) · Linie unter der Zeile: ${e8.lines[0]?.bb ?? "?"} (erwartet solid 2px), text-decoration: ${e8.lines[0]?.td ?? "?"} (erwartet none) · Zeile: ${JSON.stringify(e8.lines[0]?.text ?? "")} · title: ${JSON.stringify(e8.lines[0]?.title ?? "")} · Zusammenfassung: ${JSON.stringify(e8.summary)} (letzte Zeile ${e8.total})`
        : "keine Ansicht",
    );

    // --- SH13. Das Modell sitzt in der Mitte und wird bei jeder Groessenaenderung neu gerahmt ------
    // Ursache des Befunds (Blocker 0.6.0): die Flaeche ragte unten ueber das Pane hinaus, und die Kamera rahmte
    // nur bei der ersten Groesse. Gemessen wird pro Phase die Huellbox der Nicht-Hintergrund-Pixel (das
    // Bodengitter zaehlt mit, Hintergrund = haeufigster Ton): Mitte innerhalb 10 % der Canvasmitte, Abstand zu
    // ALLEN vier Canvasraendern (nichts abgeschnitten), Canvas nicht hoeher als die Flaeche.
    // Die Phasen Seitenleiste ein/aus aendern nur die Breite; solange die HOEHE begrenzt, sieht ein nicht neu
    // gerahmtes Modell gleich aus (Distanz und vertikaler Bildwinkel aendern sich nicht). Der tragende Fall ist
    // deshalb die Phase „schmal“: die Modell-Spalte wird auf Seitenverhaeltnis 0,5 gezwungen. Dort begrenzt die
    // BREITE; mit Refit passt die Huelle (gemessen 63 %, gerechnet ca. 72 % der Breite), ohne Refit ist sie 88 % breit (gemessen im Gegenprobe-Lauf 2026-10-04, Schwelle deshalb 80 %, nicht 90 %; gerechnet 141 % bei anderer Ausgangsgroesse) und
    // beruehrt beide Raender (tests/core/refit-policy.test.ts rechnet beides mit fitCamera nach).
    const centreExpr = `
      ${SAMPLER}
      ${SHAPES_LEAF}
      const root = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-view");
      const canvas = root?.querySelector(".tdcb-shapes-model canvas");
      const model = root?.querySelector(".tdcb-shapes-model");
      if (!canvas || !model || model.classList.contains("is-hidden")) return null;
      const s = sample(canvas);
      const c = canvas.getBoundingClientRect();
      const m = model.getBoundingClientRect();
      const b = root.querySelector(".okit-sp-body").getBoundingClientRect();
      return {
        box: s?.box ?? null,
        canvas: [Math.round(c.width), Math.round(c.height)],
        pane: [Math.round(m.width), Math.round(m.height)],
        body: [Math.round(b.width), Math.round(b.height)],
      };
    `;
    interface CentreState {
      box: { cx: number; cy: number; w: number; h: number; l: number; t: number; r: number; b: number } | null;
      canvas: number[];
      pane: number[];
      body: number[];
    }
    const centred = (s: CentreState): boolean =>
      s.box !== null &&
      Math.abs(s.box.cx - 0.5) < 0.1 &&
      Math.abs(s.box.cy - 0.5) < 0.1 &&
      Math.min(s.box.l, s.box.t, s.box.r, s.box.b) > 0 &&
      (s.canvas[1] ?? 0) <= (s.body[1] ?? 0) + 2;
    const describeCentre = (s: CentreState | null): string =>
      s === null
        ? "keine Modell-Spalte"
        : `Hüllbox-Mitte ${s.box ? `${(s.box.cx * 100).toFixed(0)} %/${(s.box.cy * 100).toFixed(0)} %` : "keine Pixel"} (erwartet 50 % ± 10) · Ausdehnung ${s.box ? `${(s.box.w * 100).toFixed(0)} %×${(s.box.h * 100).toFixed(0)} %` : "-"} · Randabstand l/o/r/u ${s.box ? [s.box.l, s.box.t, s.box.r, s.box.b].map((v) => (v * 100).toFixed(0) + " %").join("/") : "-"} (erwartet je > 0) · Canvas ${s.canvas.join("×")} · Modell-Spalte ${s.pane.join("×")} · Fläche ${s.body.join("×")} px`;
    await cdp.evaluate(`
      ${SHAPES_LEAF}
      leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector('[role="radio"][data-value="preview"]')?.click();
      await new Promise((r) => setTimeout(r, 600));
      return true;
    `);
    const open13 = await pollState<CentreState>(cdp, centreExpr, centred, 10_000);
    // Phase „schmal“: Modell-Spalte auf Seitenverhaeltnis 0,5; der Zwang wird danach IMMER zurueckgenommen.
    let narrow13: { state: CentreState | null; reached: boolean } = { state: null, reached: false };
    try {
      await cdp.evaluate(`
        ${SHAPES_LEAF}
        const model = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-model");
        const h = model.getBoundingClientRect().height;
        // max-width statt Breite/flex: die Hoehe bleibt die der Flaeche (Flex-Wachstum), nur die Breite wird begrenzt.
        model.style.maxWidth = Math.round(h * 0.5) + "px";
        await new Promise((r) => setTimeout(r, 900));
        return true;
      `);
      narrow13 = await pollState<CentreState>(
        cdp,
        centreExpr,
        (s) => centred(s) && (s.canvas[0] ?? 0) / Math.max(s.canvas[1] ?? 1, 1) < 0.7 && (s.box?.w ?? 1) < 0.8,
        10_000,
      );
    } finally {
      await cdp.evaluate(`
        ${SHAPES_LEAF}
        const model = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-model");
        if (model) model.style.maxWidth = "";
        await new Promise((r) => setTimeout(r, 900));
        return true;
      `);
    }
    const restored13 = await pollState<CentreState>(cdp, centreExpr, centred, 10_000);
    // Seitenleiste ein und wieder aus (nur Breite, siehe oben: schaerft den Pane-Zentrum-Teil).
    await cdp.evaluate(`
      app.workspace.leftSplit.expand();
      await new Promise((r) => setTimeout(r, 900));
      return true;
    `);
    const sidebar13 = await pollState<CentreState>(cdp, centreExpr, centred, 10_000);
    await cdp.evaluate(`
      app.workspace.leftSplit.collapse();
      await new Promise((r) => setTimeout(r, 900));
      return true;
    `);
    const back13 = await pollState<CentreState>(cdp, centreExpr, centred, 10_000);
    record(
      "SH13. Das Modell der Dateiansicht sitzt in der Mitte und wird bei jeder Größenänderung neu gerahmt (nichts abgeschnitten, auch im schmalen Pane)",
      open13.reached && narrow13.reached && restored13.reached && sidebar13.reached && back13.reached,
      `Öffnen: ${describeCentre(open13.state)} | schmal (Seitenverhältnis 0,5; erwartet Ausdehnung < 80 % der Breite): ${describeCentre(narrow13.state)} | Zwang zurück: ${describeCentre(restored13.state)} | Seitenleiste ein: ${describeCentre(sidebar13.state)} | wieder aus: ${describeCentre(back13.state)}`,
    );

    // --- SH14. Text- und Split-Ansicht haben ein sichtbares Ende --------------------------------
    // Rand/Hintergrund des Editors (Computed Style), Abschluss der Flaeche und im Split eine Trennlinie; die
    // Hoehe von Editor und Modell-Spalte ueberschreitet die der Flaeche nicht.
    const endsExpr = `
      ${SHAPES_LEAF}
      const root = leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-view");
      const editor = root?.querySelector(".tdcb-shapes-text .cm-editor");
      const text = root?.querySelector(".tdcb-shapes-text");
      const model = root?.querySelector(".tdcb-shapes-model");
      const body = root?.querySelector(".okit-sp-body");
      if (!editor || !text || !body || text.classList.contains("is-hidden")) return null;
      const px = (v) => parseFloat(v) || 0;
      const e = getComputedStyle(editor);
      const t = getComputedStyle(text);
      const bd = getComputedStyle(body);
      const modelShown = !!model && !model.classList.contains("is-hidden");
      return {
        editorBorder: Math.max(px(e.borderTopWidth), px(e.borderBottomWidth), px(e.borderLeftWidth), px(e.borderRightWidth)),
        editorBg: e.backgroundColor,
        editorBox: e.boxSizing,
        paneBg: t.backgroundColor,
        bodyBottom: px(bd.borderBottomWidth),
        splitDivider: px(t.borderRightWidth),
        editorH: Math.round(editor.getBoundingClientRect().height),
        modelH: modelShown ? Math.round(model.getBoundingClientRect().height) : null,
        bodyH: Math.round(body.getBoundingClientRect().height),
        split: body.dataset.mode === "split",
      };
    `;
    interface EndsState {
      editorBorder: number;
      editorBg: string;
      editorBox: string;
      paneBg: string;
      bodyBottom: number;
      splitDivider: number;
      editorH: number;
      modelH: number | null;
      bodyH: number;
      split: boolean;
    }
    const clickPill = async (mode: string): Promise<void> => {
      await cdp.evaluate(`
        ${SHAPES_LEAF}
        leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector('[role="radio"][data-value="${{ model: "preview", text: "source", split: "split" }[mode]}"]')?.click();
        await new Promise((r) => setTimeout(r, 500));
        return true;
      `);
    };
    const hasEnd = (s: EndsState): boolean =>
      (s.editorBorder > 0 || s.editorBg !== s.paneBg) && s.editorBox === "border-box" && s.bodyBottom > 0 && s.editorH <= s.bodyH;
    await clickPill("text");
    const textEnds = await pollState<EndsState>(cdp, endsExpr, hasEnd, 8_000);
    const wideNow = await cdp.evaluate<boolean>(`
      ${SHAPES_LEAF}
      return !!leafFor(${JSON.stringify(SMOKE_VIEW_SHAPES)})?.view.containerEl.querySelector('[role="radio"][data-value="split"]:not([hidden])');
    `);
    let splitEnds: { state: EndsState | null; reached: boolean } | null = null;
    if (wideNow) {
      await clickPill("split");
      splitEnds = await pollState<EndsState>(
        cdp,
        endsExpr,
        (s) => hasEnd(s) && s.split && s.splitDivider > 0 && (s.modelH ?? 0) <= s.bodyH,
        8_000,
      );
    }
    const t14 = textEnds.state;
    const s14 = splitEnds?.state ?? null;
    record(
      "SH14. Text- und Split-Ansicht haben ein sichtbares Ende: Rahmen, Abschlusslinie, im Split eine Trennlinie, Höhen innerhalb der Fläche",
      textEnds.reached && (!wideNow || splitEnds?.reached === true),
      `Text: Rand ${t14?.editorBorder ?? "?"} px, Editor-Hintergrund ${t14?.editorBg ?? "?"} gegen Pane ${t14?.paneBg ?? "?"}, box-sizing ${t14?.editorBox ?? "?"} (erwartet border-box), Abschlusslinie ${t14?.bodyBottom ?? "?"} px, Editor ${t14?.editorH ?? "?"} px ≤ Fläche ${t14?.bodyH ?? "?"} px` +
        (wideNow
          ? ` | Split: Trennlinie ${s14?.splitDivider ?? "?"} px, Editor ${s14?.editorH ?? "?"} px, Modell ${s14?.modelH ?? "?"} px ≤ Fläche ${s14?.bodyH ?? "?"} px, is-split ${s14?.split ?? "?"}`
          : " | Split nicht angeboten (Breite < 700 px) — Split-Teil nicht gemessen"),
    );
    await bildUndBreite(cdp, "sh14-shapes-datei.png");
    if (!wideNow) skipped("SH14b. Trennlinie im Split", "Ansichtsbreite unter 700 px — der Split-Fall wurde nicht gemessen");
    else record("SH14b. Trennlinie im Split", splitEnds?.reached === true, `Trennlinie ${s14?.splitDivider ?? "?"} px, Editor ${s14?.editorH ?? "?"} px, Modell ${s14?.modelH ?? "?"} px ≤ Fläche ${s14?.bodyH ?? "?"} px`);

    // --- SH15. Pfeiltasten schieben die Ansicht (Lesemodus-Block und Live Preview) -----------------
    // Ungemessen waren: bekommt die Flaeche per echtem Klick den Fokus (tabIndex -1: fokussierbar, kein
    // Tab-Stopp), und wirken ECHTE Tastendruecke (Input.dispatchKeyEvent) auf die Kamera? Pan aendert die drei
    // Winkel der Ansicht nicht (siehe B4), gemessen wird deshalb am Bild (Hash der Pixel). Im Live Preview
    // zusaetzlich: die Cursorzeile des Editors bleibt stehen (die Pfeiltasten gehen nicht an CodeMirror).
    const keysBody = ["# Pfeiltasten (automatisch erzeugt)", "", `${fence}shapes`, SHAPES_TABLE, fence, "", "Zeile danach", ""].join("\n");
    // Das Blatt trägt zwei Block-Bäume (Lesemodus und Editor), einer mit Canvas 0×0: nur den sichtbaren nehmen.
    const blockCanvas = `[...(app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view.containerEl.querySelectorAll(".tdcb-block canvas") ?? [])].find((c) => c.getBoundingClientRect().width > 0)`;
    const pressKey = async (key: "ArrowUp" | "ArrowLeft"): Promise<void> => {
      const vk = key === "ArrowLeft" ? 37 : 38;
      const common = { key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...common });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...common });
    };
    interface KeysState {
      focused: boolean;
      tabIndex: number | null;
      hash: number | null;
      box: { cx: number; cy: number } | null;
      line: number | null;
    }
    const keysProbe = `
      ${SAMPLER}
      const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
      const canvas = [...(view?.containerEl.querySelectorAll(".tdcb-block canvas") ?? [])].find((c) => c.getBoundingClientRect().width > 0);
      if (!canvas) return null;
      const s = sample(canvas);
      return {
        focused: document.activeElement === canvas,
        tabIndex: canvas.tabIndex,
        hash: s?.hash ?? null,
        box: s?.box ? { cx: s.box.cx, cy: s.box.cy } : null,
        line: view.editor?.getCursor?.().line ?? null,
      };
    `;
    const measureKeys = async (live: boolean): Promise<{ ready: boolean; detail: string; ok: boolean }> => {
      // Ein Block steht zuerst als Standbild (`.tdcb-play`) ohne Canvas: erst wecken (gemessen 2026-10-04, wie in PP5).
      await activateBlock(cdp, 0);
      const ready = await pollState<KeysState>(cdp, keysProbe, (s) => s.hash !== null && s.box !== null, 15_000);
      if (!ready.reached) {
        const dbg = await cdp.evaluate<string>(`${SAMPLER}
          const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
          const cs = [...(view?.containerEl.querySelectorAll(".tdcb-block canvas") ?? [])];
          return JSON.stringify({ mode: view?.getMode?.(), canvases: cs.map((c) => { const r = c.getBoundingClientRect(); const s = r.width > 0 ? sample(c) : null; return { rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], px: [c.width, c.height], hash: s?.hash ?? null, box: s?.box ? "ja" : null }; }), posters: view?.containerEl.querySelectorAll(".tdcb-play").length });`);
        return { ready: false, ok: false, detail: `kein gezeichneter Block-Canvas im Blatt · ${dbg}` };
      }
      // Cursor in die Zeile NACH dem Block (nicht in den Block: im Live Preview zeigt ein Cursor im Block den Quelltext
      // statt des Widgets, der Canvas verschwindet).
      if (live) {
        const last = await cdp.evaluate<number>(`return app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view.editor?.lastLine?.() ?? 0;`);
        await setCursorLine(cdp, Math.max(0, last - 1));
      }
      const clicked = await clickReal(cdp, blockCanvas);
      await new Promise((r) => setTimeout(r, 400));
      const before = await cdp.evaluate<KeysState | null>(keysProbe);
      await pressKey("ArrowUp");
      await pressKey("ArrowLeft");
      await new Promise((r) => setTimeout(r, 700));
      const after = await cdp.evaluate<KeysState | null>(keysProbe);
      const moved = !!before && !!after && before.hash !== after.hash;
      const lineKept = !live || (before?.line !== null && before?.line === after?.line);
      const ok = clicked && before?.focused === true && moved && lineKept;
      return {
        ready: true,
        ok,
        detail: `Klick angekommen: ${clicked} · Fokus auf dem Canvas nach dem Klick: ${before?.focused} (erwartet true) · tabIndex ${before?.tabIndex} (erwartet -1) · Bild nach ↑ ← ${moved ? "verändert" : "IDENTISCH"} · Hüllbox-Mitte ${before?.box ? `${(before.box.cx * 100).toFixed(1)}/${(before.box.cy * 100).toFixed(1)}` : "?"} → ${after?.box ? `${(after.box.cx * 100).toFixed(1)}/${(after.box.cy * 100).toFixed(1)}` : "?"}` +
          (live ? ` · Cursorzeile ${before?.line} → ${after?.line} (erwartet gleich)` : ""),
      };
    };
    await closeExtraLeaves(cdp);
    // Wie PP5: der Öffner, der bei leerem Lesemodus neu rendert und den Block aktiviert (ein Block bleibt sonst als
    // Standbild mit unsichtbarem Canvas stehen, gemessen 2026-10-04).
    await ppOpenBlockNote(cdp, SMOKE_NOTE_KEYS, keysBody);
    const readKeys = await measureKeys(false);
    record("SH15. Pfeiltasten schieben die Ansicht eines Blocks im Lesemodus (echter Klick fokussiert, echte Tasten)", readKeys.ok, readKeys.detail);
    await closeExtraLeaves(cdp);
    const previousLive15 = await cdp.evaluate<unknown>(`return app.vault.getConfig("livePreview");`);
    try {
      await openInLivePreview(cdp, SMOKE_NOTE_KEYS);
      const liveKeys = await measureKeys(true);
      record("SH15b. Pfeiltasten schieben die Ansicht eines Blocks im Live Preview, die Cursorzeile des Editors bleibt", liveKeys.ok, liveKeys.detail);
    } finally {
      await cdp.evaluate(`app.vault.setConfig("livePreview", ${JSON.stringify(previousLive15)}); return true;`);
      await closeExtraLeaves(cdp);
    }

    // --- SH16. Die Hoehe des Editors folgt dem Text ------------------------------------------------
    // Regel (Johannes 2026-10-04): so hoch wie der Text (Zeilen x Zeilenhoehe + Rahmen/Padding), nach oben durch
    // die Flaeche begrenzt (dann scrollt er innen), Mindesthoehe drei Zeilen; im Split gilt dasselbe fuer die
    // Textspalte, das Modell bleibt so hoch wie die Flaeche. „Flaeche“ = der Inhaltsbereich der Textspalte
    // (`.tdcb-shapes-text` ohne Padding), das ist die Obergrenze des Editors. Die Zeilenhoehe wird an `.cm-line`
    // gemessen. Die drei Dateien legt der Punkt selbst an (Whitelist), das Aufraeumen loescht sie.
    const lineFile = (n: number): string => ["title: Zeilen", ...Array.from({ length: Math.max(n - 1, 0) }, (_, i) => `box T${i} size 0.2 at ${i} 0 0`)].join("\n");
    const heightExpr = (path: string): string => `
      ${SHAPES_LEAF}
      const root = leafFor(${JSON.stringify(path)})?.view.containerEl.querySelector(".tdcb-shapes-view");
      const editor = root?.querySelector(".tdcb-shapes-text .cm-editor");
      const text = root?.querySelector(".tdcb-shapes-text");
      const model = root?.querySelector(".tdcb-shapes-model");
      const scroller = root?.querySelector(".tdcb-shapes-text .cm-scroller");
      const content = root?.querySelector(".tdcb-shapes-text .cm-content");
      const line = root?.querySelector(".tdcb-shapes-text .cm-line");
      if (!editor || !text || !scroller || !content || !line || text.classList.contains("is-hidden")) return null;
      const px = (v) => parseFloat(v) || 0;
      const e = getComputedStyle(editor);
      const c = getComputedStyle(content);
      const t = getComputedStyle(text);
      const modelShown = !!model && !model.classList.contains("is-hidden");
      return {
        lh: line.getBoundingClientRect().height,
        lines: root.querySelectorAll(".tdcb-shapes-text .cm-line").length,
        editorH: editor.getBoundingClientRect().height,
        extras: px(e.borderTopWidth) + px(e.borderBottomWidth) + px(c.paddingTop) + px(c.paddingBottom),
        paneInner: text.getBoundingClientRect().height - px(t.paddingTop) - px(t.paddingBottom),
        bodyH: root.querySelector(".okit-sp-body").getBoundingClientRect().height,
        scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
        modelH: modelShown ? model.getBoundingClientRect().height : null,
        split: root.querySelector(".okit-sp-body").dataset.mode === "split",
      };
    `;
    interface HeightState {
      lh: number;
      lines: number;
      editorH: number;
      extras: number;
      paneInner: number;
      bodyH: number;
      scrolls: boolean;
      modelH: number | null;
      split: boolean;
    }
    const f1 = (v: number | null | undefined): string => (v === null || v === undefined ? "?" : v.toFixed(1));
    const describeHeight = (s: HeightState | null): string =>
      s === null
        ? "keine Textspalte"
        : `${s.lines} Zeilen à ${f1(s.lh)} px (+ ${f1(s.extras)} px Rahmen/Padding) → Editor ${f1(s.editorH)} px · Textspalte innen ${f1(s.paneInner)} px · Fläche ${f1(s.bodyH)} px · scrollt innen: ${s.scrolls}` +
          (s.modelH !== null ? ` · Modell ${f1(s.modelH)} px` : "");
    const openLines = async (path: string, text: string, mode: string): Promise<void> => {
      await cdp.evaluate(`
        const path = ${JSON.stringify(path)};
        if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, ${JSON.stringify(text)});
        return true;
      `);
      createdNotes.add(path);
      await openFileInLeaf(cdp, path);
      await cdp.evaluate(`
        ${SHAPES_LEAF}
        await new Promise((r) => setTimeout(r, 500));
        leafFor(${JSON.stringify(path)})?.view.containerEl.querySelector('[role="radio"][data-value="${{ model: "preview", text: "source", split: "split" }[mode]}"]')?.click();
        await new Promise((r) => setTimeout(r, 700));
        return true;
      `);
    };
    // (1) fuenf Zeilen: etwa fuenf Zeilenhoehen, deutlich kleiner als die Flaeche
    await openLines(SMOKE_LINES_5, lineFile(5), "text");
    const five = await pollState<HeightState>(cdp, heightExpr(SMOKE_LINES_5), (s) => s.lines === 5, 10_000);
    const f5 = five.state;
    const five_ok = f5 !== null && Math.abs(f5.editorH - (5 * f5.lh + f5.extras)) <= f5.lh && f5.editorH < f5.bodyH * 0.5;
    // (2) 200 Zeilen: Editor = Textspalte innen (±2 px), scrollt innen
    await openLines(SMOKE_LINES_200, lineFile(200), "text");
    const many = await pollState<HeightState>(cdp, heightExpr(SMOKE_LINES_200), (s) => s.scrolls, 10_000);
    const f200 = many.state;
    const many_ok = f200 !== null && Math.abs(f200.editorH - f200.paneInner) <= 2 && f200.scrolls;
    // (3) eine leere Zeile: mindestens drei Zeilenhoehen
    await openLines(SMOKE_LINES_0, "", "text");
    const empty = await pollState<HeightState>(cdp, heightExpr(SMOKE_LINES_0), (s) => s.lh > 0, 10_000);
    const f0 = empty.state;
    const empty_ok = f0 !== null && f0.editorH >= 3 * f0.lh - 1;
    // (4) Split mit fuenf Zeilen: dieselbe Regel in der Textspalte, das Modell fuellt die Flaeche
    await openFileInLeaf(cdp, SMOKE_LINES_5);
    const wide16 = await cdp.evaluate<boolean>(`
      ${SHAPES_LEAF}
      return !!leafFor(${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl.querySelector('[role="radio"][data-value="split"]:not([hidden])');
    `);
    let f4: HeightState | null = null;
    let split_ok = true;
    if (wide16) {
      await cdp.evaluate(`
        ${SHAPES_LEAF}
        leafFor(${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl.querySelector('[role="radio"][data-value="split"]')?.click();
        await new Promise((r) => setTimeout(r, 800));
        return true;
      `);
      const sp = await pollState<HeightState>(cdp, heightExpr(SMOKE_LINES_5), (s) => s.split && s.lines === 5, 10_000);
      f4 = sp.state;
      split_ok = f4 !== null && Math.abs(f4.editorH - (5 * f4.lh + f4.extras)) <= f4.lh && f4.editorH < f4.bodyH * 0.5 && (f4.modelH ?? 0) >= f4.bodyH - 2;
    }
    record(
      "SH16. Die Höhe des Editors folgt dem Text: 5 Zeilen ≈ 5 Zeilenhöhen, 200 Zeilen = Textspalte und scrollen innen, leere Datei ≥ 3 Zeilenhöhen, Split dieselbe Regel",
      five_ok && many_ok && empty_ok && split_ok,
      `5 Zeilen (erwartet Editor = 5×Zeile + Rahmen/Padding ± 1 Zeile, < 50 % der Fläche): ${describeHeight(f5)} | 200 Zeilen (erwartet Editor = Textspalte innen ± 2 px, scrollt innen): ${describeHeight(f200)} | leer (erwartet ≥ 3 Zeilenhöhen): ${describeHeight(f0)} | Split, 5 Zeilen (erwartet wie die erste, Modell ≥ Fläche − 2 px): ${wide16 ? describeHeight(f4) : "Split nicht angeboten (Breite < 700 px) — nicht gemessen"}`,
    );
    if (!wide16) skipped("SH16b. Split-Teil der Editor-Höhe", "Ansichtsbreite unter 700 px — der Split-Fall wurde nicht gemessen");
    else record("SH16b. Split-Teil der Editor-Höhe", split_ok, `Split: Editor ${f4?.editorH ?? "?"} px, Fläche ${f4?.bodyH ?? "?"} px`);

    // --- SH17. Der Editor-Rahmen bleibt durchgezogen, auch im Fokus -----------------------------
    // CodeMirrors Basisthema setzt auf den fokussierten Editor `outline: 1px dotted #212121`; das sah wie ein
    // gepunkteter Rand aus. Erwartet: ohne Fokus Rand solid 1 px; im Fokus kein Outline (none oder Breite 0),
    // Rand weiter solid, Randfarbe im Fokus anders als ohne Fokus (der Fokus bleibt erkennbar).
    const frameExpr = `
      ${SHAPES_LEAF}
      const editor = leafFor(${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl.querySelector(".tdcb-shapes-text .cm-editor");
      if (!editor) return null;
      const e = getComputedStyle(editor);
      return {
        focused: editor.classList.contains("cm-focused"),
        outlineStyle: e.outlineStyle,
        outlineWidth: parseFloat(e.outlineWidth) || 0,
        borderStyle: e.borderTopStyle,
        borderWidth: parseFloat(e.borderTopWidth) || 0,
        borderColor: e.borderTopColor,
      };
    `;
    interface FrameState {
      focused: boolean;
      outlineStyle: string;
      outlineWidth: number;
      borderStyle: string;
      borderWidth: number;
      borderColor: string;
    }
    await openFileInLeaf(cdp, SMOKE_LINES_5);
    await cdp.evaluate(`
      ${SHAPES_LEAF}
      leafFor(${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl.querySelector('[role="radio"][data-value="source"]')?.click();
      await new Promise((r) => setTimeout(r, 600));
      document.activeElement?.blur?.();
      await new Promise((r) => setTimeout(r, 300));
      return true;
    `);
    const idle17 = await pollState<FrameState>(cdp, frameExpr, (s) => !s.focused, 6_000, 250);
    const clicked17 = await clickReal(
      cdp,
      `app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).find((l) => l.view.file?.path === ${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl.querySelector(".tdcb-shapes-text .cm-content")`,
    );
    const focus17 = await pollState<FrameState>(cdp, frameExpr, (s) => s.focused, 6_000, 250);
    const i17 = idle17.state;
    const f17 = focus17.state;
    record(
      "SH17. Der Editor-Rahmen bleibt durchgezogen 1 px, im Fokus ohne gepunkteten Outline und mit anderer Randfarbe",
      i17 !== null &&
        f17 !== null &&
        clicked17 &&
        !i17.focused &&
        i17.borderStyle === "solid" &&
        i17.borderWidth === 1 &&
        f17.focused &&
        f17.borderStyle === "solid" &&
        f17.borderWidth === 1 &&
        (f17.outlineStyle === "none" || f17.outlineWidth === 0) &&
        f17.borderColor !== i17.borderColor,
      `ohne Fokus: Rand ${i17?.borderStyle ?? "?"} ${i17?.borderWidth ?? "?"} px ${i17?.borderColor ?? "?"}, Outline ${i17?.outlineStyle ?? "?"} ${i17?.outlineWidth ?? "?"} px (cm-focused: ${i17?.focused ?? "?"}) | Klick angekommen: ${clicked17} | im Fokus: Rand ${f17?.borderStyle ?? "?"} ${f17?.borderWidth ?? "?"} px ${f17?.borderColor ?? "?"}, Outline ${f17?.outlineStyle ?? "?"} ${f17?.outlineWidth ?? "?"} px (cm-focused: ${f17?.focused ?? "?"}) · Randfarbe wechselt: ${!!i17 && !!f17 && i17.borderColor !== f17.borderColor}`,
    );

    // --- SH21/SH22. Suche und Farben des Texteditors --------------------------
    // Bis 0.22.1 oeffnete Mod+F nichts (Obsidian nimmt die Taste vor CodeMirror), und im dunklen Design war die Schreibmarke schwarz.
    const ansicht = `app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).find((l) => l.view.file?.path === ${JSON.stringify(SMOKE_LINES_5)})?.view.containerEl`;
    const suche = await pruefeSuche(cdp, ansicht, "T1", "T3");
    record("SH21. Suche im Text der Datei: Mod+F führt ins Suchfeld, das Suchwort überschreibt nichts in der Datei, Escape führt zurück", suche.ok, suche.detail);
    const farben = await pruefeFarben(cdp, ansicht, "T1");
    record("SH22. Der Text der Datei ist in Hell und Dunkel lesbar: Schreibmarke, Zeilennummern, Suchleiste, Treffer", farben.ok, farben.detail);

    // --- SH18–SH20. Kein Text geht verloren -----------------------------------
    // Tippen und im selben Zug schliessen (SH18) bzw. die naechste Datei oeffnen (SH19): kein Warten dazwischen, sonst
    // speichert Obsidians verzoegertes Sichern und der Fall wird nicht gemessen. SH20: BOM und CRLF bleiben.
    const loss = await cdp.evaluate<{ closed: string; typed18: string; next: string; a19: string; typed19: string; raw: string; typed20: string }>(`
      ${SHAPES_LEAF}
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const make = async (path, text) => {
        const old = app.vault.getAbstractFileByPath(path);
        if (old) await app.vault.delete(old);
        return app.vault.create(path, text);
      };
      const A = ${JSON.stringify(SMOKE_LOSS_A)}, B = ${JSON.stringify(SMOKE_LOSS_B)};
      const open = async (file) => {
        const leaf = app.workspace.getLeaf("tab");
        await leaf.openFile(file, { active: true });
        await wait(600);
        return leaf;
      };

      let a = await make(A, "box A size 1");
      let leaf = await open(a);
      const typed18 = typeAtEnd(leaf, "\\nbox Zu size 1");
      leaf.detach();
      await wait(800);
      const closed = await app.vault.adapter.read(A);

      a = await make(A, "box A size 1");
      const b = await make(B, "box B size 1");
      leaf = await open(a);
      const switching = leaf.openFile(b, { active: true });
      const typed19 = typeAtEnd(leaf, "\\nbox Wechsel size 1");
      await switching;
      await wait(2800);
      leaf.detach();
      await wait(800);
      const next = await app.vault.adapter.read(B);
      const a19 = await app.vault.adapter.read(A);

      a = await make(A, "box A size 1");
      await app.vault.adapter.write(A, "\\uFEFFbox A size 1\\r\\nbox C size 1\\r\\n");
      await wait(800);
      leaf = await open(a);
      const typed20 = typeAtEnd(leaf, "box Bom size 1");
      leaf.detach();
      await wait(800);
      const raw = await app.vault.adapter.read(A);
      return { closed, typed18, next, a19, typed19, raw, typed20 };
    `);
    createdNotes.add(SMOKE_LOSS_A);
    createdNotes.add(SMOKE_LOSS_B);
    record(
      "SH18. Schließen direkt nach dem Tippen speichert die Eingabe",
      loss?.closed === "box A size 1\nbox Zu size 1",
      `Eingabe per ${loss?.typed18} · Datei: ${JSON.stringify(loss?.closed)}`,
    );
    record(
      "SH19. Tippen während des Dateiwechsels überschreibt die nächste Datei nicht",
      loss?.next === "box B size 1" && loss.a19.startsWith("box A size 1"),
      `Eingabe per ${loss?.typed19} · nächste Datei: ${JSON.stringify(loss?.next)} · vorige: ${JSON.stringify(loss?.a19)}`,
    );
    record(
      "SH20. BOM und CRLF bleiben beim Speichern erhalten",
      loss?.raw === "\uFEFFbox A size 1\r\nbox C size 1\r\nbox Bom size 1",
      `Eingabe per ${loss?.typed20} · Datei: ${JSON.stringify(loss?.raw)}`,
    );

    // --- SH9. Block -> Datei -------------------------------------------------
    const movedBody = [`title: ${MOVED_TITLE}`, "box A size 1", "box B size 0.5 at 1 0 0 color #ff0000"].join("\n");
    const noteHead = "# GUI-Smoke move (automatisch erzeugt)";
    await closeExtraLeaves(cdp);
    await openNote(cdp, SMOKE_NOTE_MOVE, [noteHead, "", `${fence}shapes`, movedBody, fence, ""].join("\n"), "source");
    await closeExtraLeaves(cdp);
    const cursor9 = await setCursorLine(cdp, 4);
    await clearNotices(cdp);
    const ran9 = await cdp.evaluate<boolean>(`return app.commands.executeCommandById(${JSON.stringify(CMD_BLOCK_TO_FILE)});`);
    const nine = await pollState<{ note: string; files: { path: string; text: string }[] }>(
      cdp,
      `
        const mine = app.vault.getFiles().filter((f) => f.name.startsWith(${JSON.stringify(MOVED_TITLE)}) && f.extension === "shapes");
        const note = await app.vault.read(app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_MOVE)}));
        const files = [];
        for (const f of mine) files.push({ path: f.path, text: await app.vault.read(f) });
        return { note, files };
      `,
      (s) => s.files.length > 0 && !s.note.includes("```shapes"),
      10_000,
    );
    const n9 = nine.state;
    const linkMatch = n9 ? /^(.*)\n\n```3d\nfile: (.+)\n```\n?$/s.exec(n9.note) : null;
    const movedPath = n9?.files[0]?.path ?? "";
    const linkResolves = linkMatch
      ? await cdp.evaluate<boolean>(`
          return app.metadataCache.getFirstLinkpathDest(${JSON.stringify(linkMatch[2])}, ${JSON.stringify(SMOKE_NOTE_MOVE)})?.path === ${JSON.stringify(movedPath)};
        `)
      : false;
    const notice9 = await notices(cdp);
    record(
      "SH9. Block → Datei: neue .shapes-Datei mit dem Blocktext, die Notiz verweist darauf",
      cursor9?.mode === "source" &&
        ran9 === true &&
        nine.reached &&
        n9?.files.length === 1 &&
        n9.files[0]?.text === `${movedBody}\n` &&
        linkMatch?.[1] === noteHead &&
        linkResolves,
      `Cursor-Zeile ${cursor9?.line ?? "?"} im Modus ${cursor9?.mode ?? "?"} · Befehl lief: ${ran9} · Dateien: ${n9?.files.map((f) => f.path).join(", ") || "keine"} · Text gleich Blocktext+LF: ${n9?.files[0]?.text === `${movedBody}\n`} · Verweis ${linkMatch ? JSON.stringify(linkMatch[2]) : "fehlt"} löst auf die Datei auf: ${linkResolves} · Meldung: ${notice9.slice(0, 80)}`,
    );

    // --- SH10. Datei -> Block: bei zwei Verweisen abgelehnt, bei einem durchgefuehrt --
    if (movedPath === "" || !linkMatch) {
      skipped("SH10. Datei → Block: abgelehnt bei zwei Verweisen, durchgeführt bei einem", "SH9 hat keine Datei erzeugt — nichts zum Zurückwandeln");
    } else {
      const link = linkMatch[2];
      const second = [`# Zweite Notiz`, "", `![[${link}]]`, ""].join("\n");
      await cdp.evaluate(`
        await app.vault.create(${JSON.stringify(SMOKE_NOTE_MOVE2)}, ${JSON.stringify(second)});
        return true;
      `);
      createdNotes.add(SMOKE_NOTE_MOVE2);
      const baseline = await cdp.evaluate<{ move: string; second: string; file: string }>(`
        const get = (p) => app.vault.read(app.vault.getAbstractFileByPath(p));
        return { move: await get(${JSON.stringify(SMOKE_NOTE_MOVE)}), second: await get(${JSON.stringify(SMOKE_NOTE_MOVE2)}), file: await get(${JSON.stringify(movedPath)}) };
      `);
      // Papierkorb: nur messbar, wenn Obsidian lokal in `.trash` ablegt; sonst (System-Papierkorb,
      // endgueltig) laesst sich der Verbleib von hier nicht pruefen und bleibt ungemessen.
      const trashProbe = (base: string): string => `
        const opt = app.vault.getConfig("trashOption");
        let count = 0;
        if (await app.vault.adapter.exists(".trash")) {
          const l = await app.vault.adapter.list(".trash");
          count = l.files.filter((p) => p.split("/").pop().startsWith(${JSON.stringify(base)})).length;
        }
        return { opt, count };
      `;
      const movedBase = (movedPath.split("/").pop() ?? "").replace(/\.shapes$/, "");
      const trashBefore = await cdp.evaluate<{ opt: string; count: number }>(trashProbe(movedBase));
      const cursorRefuse = await setCursorLine(cdp, 3);
      await clearNotices(cdp);
      const ranRefuse = await cdp.evaluate<boolean>(`return app.commands.executeCommandById(${JSON.stringify(CMD_FILE_TO_BLOCK)});`);
      const refused = await pollState<{ notice: string }>(
        cdp,
        `
          const text = [...document.querySelectorAll(".notice")].map((n) => n.textContent.trim()).join(" | ");
          return text.includes("is used in") || text.includes("is now a code block") ? { notice: text } : null;
        `,
        () => true,
        8_000,
        250,
      );
      await new Promise((resolve) => setTimeout(resolve, 2500));
      const afterRefuse = await cdp.evaluate<{ move: string; second: string; fileExists: boolean }>(`
        const get = (p) => app.vault.read(app.vault.getAbstractFileByPath(p));
        return {
          move: await get(${JSON.stringify(SMOKE_NOTE_MOVE)}),
          second: await get(${JSON.stringify(SMOKE_NOTE_MOVE2)}),
          fileExists: !!app.vault.getAbstractFileByPath(${JSON.stringify(movedPath)}),
        };
      `);
      const refusalOk =
        cursorRefuse?.mode === "source" &&
        ranRefuse === true &&
        (refused.state?.notice ?? "").includes("is used in 2 places") &&
        afterRefuse.fileExists &&
        afterRefuse.move === baseline.move &&
        afterRefuse.second === baseline.second;

      // Zweite Notiz weg, dann genau ein Verweis: der Umzug laeuft.
      await cdp.evaluate(`
        await app.vault.delete(app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_MOVE2)}));
        await new Promise((r) => setTimeout(r, 500));
        return true;
      `);
      await setCursorLine(cdp, 3);
      await clearNotices(cdp);
      const ranDone = await cdp.evaluate<boolean>(`return app.commands.executeCommandById(${JSON.stringify(CMD_FILE_TO_BLOCK)});`);
      const done10 = await pollState<{ note: string; fileExists: boolean; sameName: number }>(
        cdp,
        `
          const note = await app.vault.read(app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_MOVE)}));
          return {
            note,
            fileExists: !!app.vault.getAbstractFileByPath(${JSON.stringify(movedPath)}),
            sameName: app.vault.getFiles().filter((f) => f.name === ${JSON.stringify(movedPath.split("/").pop() ?? "")}).length,
          };
        `,
        (s) => s.note.includes("```shapes") && !s.fileExists,
        10_000,
      );
      const trashAfter = await cdp.evaluate<{ opt: string; count: number }>(trashProbe(movedBase));
      const trashMeasurable = trashAfter.opt === "local";
      const trashOk = !trashMeasurable || trashAfter.count > trashBefore.count;
      const notice10 = await notices(cdp);
      const expectedNote = [noteHead, "", `${fence}shapes`, movedBody, fence, ""].join("\n");
      record(
        "SH10. Datei → Block: abgelehnt bei zwei Verweisen, durchgeführt bei einem",
        refusalOk && ranDone === true && done10.reached && done10.state?.sameName === 0 && trashOk && done10.state.note.replace(/\n+$/, "") === expectedNote.replace(/\n+$/, ""),
        `Ablehnung: Meldung ${JSON.stringify((refused.state?.notice ?? "keine").slice(0, 70))} · Datei blieb: ${afterRefuse.fileExists} · Notizen unverändert: ${afterRefuse.move === baseline.move && afterRefuse.second === baseline.second} · Umzug: Datei weg ${done10.state ? !done10.state.fileExists : "?"} · Dateien gleichen Namens ${done10.state?.sameName ?? "?"} · Papierkorb (${trashAfter.opt}): ${trashMeasurable ? `Kopie in .trash ${trashBefore.count} → ${trashAfter.count}` : "Verbleib von hier nicht messbar, nur „nicht im Vault“ geprüft"} · Notiz wieder mit shapes-Block und Originaltext: ${done10.state ? done10.state.note.replace(/\n+$/, "") === expectedNote.replace(/\n+$/, "") : "?"} · Meldung: ${notice10.slice(0, 60)}`,
      );
    }

    // --- SH11. Offene Ansicht mit ungespeichertem Tippen verliert nichts -----
    const liveLine = "box Frisch size 0.2 at 0 0 1 color #00ff00";
    await cdp.evaluate(`
      await app.vault.create(${JSON.stringify(SMOKE_LIVE_SHAPES)}, ${JSON.stringify(SHAPES_TABLE)});
      await app.vault.create(${JSON.stringify(SMOKE_NOTE_LIVE)}, ${JSON.stringify(["# Live", "", `${fence}3d`, `file: ${SMOKE_LIVE_SHAPES}`, fence, ""].join("\n"))});
      return true;
    `);
    createdNotes.add(SMOKE_LIVE_SHAPES);
    createdNotes.add(SMOKE_NOTE_LIVE);
    await openFileInLeaf(cdp, SMOKE_LIVE_SHAPES);
    const liveReady = await pollUntil<boolean>(
      cdp,
      `
        ${SHAPES_LEAF}
        const leaf = leafFor(${JSON.stringify(SMOKE_LIVE_SHAPES)});
        return leaf && cmOf(leaf) && leaf.view.getViewData() === ${JSON.stringify(SHAPES_TABLE)} ? true : null;
      `,
      10_000,
      250,
    );
    if (!liveReady) {
      record("SH11. Datei → Block bei offener Ansicht mit ungespeichertem Tippen verliert nichts", false, "Ansicht der Live-Datei kam nicht zustande");
    } else {
      await clearNotices(cdp);
      // Tippen, Platte pruefen und Befehl in EINEM Renderer-Aufruf: weit innerhalb der 2 s
      // Speicherverzoegerung. Steht die Zeile schon auf der Platte, wurde der Fall nicht erzeugt;
      // dann laeuft der Befehl NICHT, sondern es wird einmal neu getippt (nach dem Durchschreiben).
      const typedLines: string[] = [];
      const attempt = async (line: string): Promise<{ method: string; pending: boolean; ran: boolean; ms: number }> => {
        typedLines.push(line);
        return cdp.evaluate(`
          ${SHAPES_LEAF}
          const t0 = Date.now();
          const leaf = leafFor(${JSON.stringify(SMOKE_LIVE_SHAPES)});
          const method = typeAtEnd(leaf, ${JSON.stringify(`\n${line}`)});
          const disk = await app.vault.read(app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_LIVE_SHAPES)}));
          const pending = !disk.includes(${JSON.stringify(line)}) && leaf.view.getViewData().includes(${JSON.stringify(line)});
          const ran = pending ? app.commands.executeCommandById(${JSON.stringify(CMD_FILE_TO_BLOCK)}) : false;
          return { method, pending, ran, ms: Date.now() - t0 };
        `);
      };
      let fired = await attempt(liveLine);
      if (!fired.pending) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        fired = await attempt(`${liveLine.replace("Frisch", "Frisch2")}`);
      }
      if (!fired.pending) {
        const text = `der Ausgangsfall (getippt, noch nicht gespeichert) entstand auch im zweiten Versuch nicht: Eingabe per ${fired.method}, nach ${fired.ms} ms schon auf der Platte oder nicht im Ansichtspuffer`;
        if (fired.method === "dispatch") {
          record("SH11. Datei → Block bei offener Ansicht mit ungespeichertem Tippen verliert nichts", false, `${text} — der Editor nahm die Eingabe an (CM-View erreichbar), der Zustand ließ sich trotzdem nicht erzeugen`);
        } else {
          skipped("SH11. Datei → Block bei offener Ansicht mit ungespeichertem Tippen verliert nichts", `${text} (Rückfall-Eingabe per ${fired.method}, nicht über die CM-View)`);
        }
      } else {
        const fileState = `
          const note = await app.vault.read(app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_LIVE)}));
          return {
            note,
            fileExists: !!app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_LIVE_SHAPES)}),
            onFs: await app.vault.adapter.exists(${JSON.stringify(SMOKE_LIVE_SHAPES)}),
            views: app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).length,
          };
        `;
        const eleven = await pollState<{ note: string; fileExists: boolean; onFs: boolean; views: number }>(
          cdp,
          fileState,
          (st) => st.note.includes("```shapes") && !st.fileExists && !st.onFs,
          10_000,
        );
        // Wiederauferstehung: ein veralteter Puffer koennte die Datei nach dem Papierkorb neu anlegen.
        // Ueber 3,5 s alle 250 ms messen, Index UND Dateisystem; EIN Auftauchen genuegt fuer Rot.
        // Der Poll beginnt erst nach dem Befehl (und nach dem erreichten Endzustand).
        let reappeared = false;
        for (let i = 0; i < 14 && eleven.reached; i++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          const back = await cdp.evaluate<boolean>(`
            return !!app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_LIVE_SHAPES)}) ||
              app.vault.getFiles().some((f) => f.name === ${JSON.stringify(SMOKE_LIVE_SHAPES)}) ||
              (await app.vault.adapter.exists(${JSON.stringify(SMOKE_LIVE_SHAPES)}));
          `);
          if (back) reappeared = true;
        }
        const notice11 = await notices(cdp);
        const block = eleven.state?.note.includes(`${fence}shapes\n${[SHAPES_TABLE, ...typedLines].join("\n")}\n${fence}`) ?? false;
        record(
          "SH11. Datei → Block bei offener Ansicht mit ungespeichertem Tippen verliert nichts",
          fired.ran === true && eleven.reached && block && eleven.state?.fileExists === false && eleven.state.onFs === false && eleven.state.views === 0 && !reappeared,
          `${typedLines.length} Versuch(e) bis zum ausstehenden Speichern · Eingabe per ${fired.method}, Befehl ${fired.ms} ms nach dem Tippen (Zeile noch nicht auf der Platte) · Befehl lief: ${fired.ran} · Notiz trägt Block samt frischer Zeile(n): ${block} · Datei weg (Index/Dateisystem): ${eleven.state ? `${!eleven.state.fileExists}/${!eleven.state.onFs}` : "?"} · offene Ansichten danach: ${eleven.state?.views ?? "?"} · Datei binnen 3,5 s wieder aufgetaucht (Index oder Dateisystem): ${reappeared} · Meldung: ${notice11.slice(0, 70)}`,
        );
      }
    }

    // --- SH12. Befehle, Menüeinträge, Icons ---------------------------------
    const menuBlock = ["title: Menue", "box A size 1"].join("\n");
    await closeExtraLeaves(cdp);
    await openNote(
      cdp,
      SMOKE_NOTE_MENU,
      ["# Menü", "", `${fence}shapes`, ...menuBlock.split("\n"), fence, "", `![[${SMOKE_VIEW_SHAPES}]]`, ""].join("\n"),
      "source",
    );
    await closeExtraLeaves(cdp);
    // Zeile 0 = Ueberschrift, 3 = im Block, 7 = Embed-Zeile. Je Ort: Verfuegbarkeit laut
    // checkCallback UND das echte Kontextmenue — ein `contextmenu`-Ereignis an der Cursorposition,
    // gelesen wird das DOM (`.menu .menu-item`, Titel, Icon-<svg>). Ein Menue, das gar nicht
    // aufgeht (kein einziger Eintrag), ist KEINE Messung von „kein Eintrag“.
    interface MenuProbe {
      block: boolean;
      file: boolean;
      opened: boolean;
      titles: string[];
      iconOf: Record<string, boolean>;
    }
    const probe = async (line: number): Promise<MenuProbe | null> => {
      const placed = await setCursorLine(cdp, line);
      if (!placed) return null;
      const result = await cdp.evaluate<MenuProbe>(`
        const check = (id) => app.commands.commands[id].checkCallback(true) === true;
        const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit).view;
        const cm = view.editor.cm;
        const out = { block: check(${JSON.stringify(CMD_BLOCK_TO_FILE)}), file: check(${JSON.stringify(CMD_FILE_TO_BLOCK)}), opened: false, titles: [], iconOf: {} };
        const pos = view.editor.posToOffset(view.editor.getCursor());
        const rect = cm.coordsAtPos(pos);
        if (!rect) return out;
        const x = rect.left + 4, y = (rect.top + rect.bottom) / 2;
        const target = document.elementFromPoint(x, y) ?? cm.contentDOM;
        target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline && document.querySelectorAll(".menu .menu-item").length === 0) {
          await new Promise((r) => setTimeout(r, 100));
        }
        await new Promise((r) => setTimeout(r, 200));
        const items = [...document.querySelectorAll(".menu .menu-item")];
        out.opened = items.length > 0;
        for (const item of items) {
          const title = item.querySelector(".menu-item-title")?.textContent?.trim() ?? "";
          out.titles.push(title);
          out.iconOf[title] = !!item.querySelector(".menu-item-icon svg");
        }
        // Menue schliessen: Escape, und zur Sicherheit wegklicken.
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
        if (document.querySelector(".menu")) document.body.click();
        await new Promise((r) => setTimeout(r, 200));
        return out;
      `);
      return result;
    };
    const registered = await cdp.evaluate<{ block: string; file: string }>(`
      return {
        block: app.commands.commands[${JSON.stringify(CMD_BLOCK_TO_FILE)}]?.name ?? "",
        file: app.commands.commands[${JSON.stringify(CMD_FILE_TO_BLOCK)}]?.name ?? "",
      };
    `);
    const onHeading = await probe(0);
    const inBlock = await probe(3);
    const onEmbed = await probe(7);
    const titleBlock = "Move shapes block into a file";
    const titleFile = "Move .shapes file into a code block";
    const count = (s: MenuProbe | null, t: string): number => s?.titles.filter((x) => x === t).length ?? -1;
    const gatingOk =
      onHeading !== null && inBlock !== null && onEmbed !== null &&
      !onHeading.block && !onHeading.file &&
      inBlock.block && !inBlock.file &&
      !onEmbed.block && onEmbed.file;
    const probes = [onHeading, inBlock, onEmbed];
    const menuMeasured = probes.every((p) => p !== null && p.opened);
    const menuOk =
      menuMeasured &&
      count(onHeading, titleBlock) === 0 && count(onHeading, titleFile) === 0 &&
      count(inBlock, titleBlock) === 1 && inBlock?.iconOf[titleBlock] === true && count(inBlock, titleFile) === 0 &&
      count(onEmbed, titleFile) === 1 && onEmbed?.iconOf[titleFile] === true && count(onEmbed, titleBlock) === 0;
    const namesOk =
      registered.block.endsWith("Move shapes block into a .shapes file") && registered.file.endsWith("Move .shapes file into a code block");
    const describe = (s: MenuProbe | null): string =>
      s ? `${s.opened ? "Menü offen" : "Menü NICHT offen"}: Block-Eintrag ${count(s, titleBlock)}${s.iconOf[titleBlock] ? " mit svg" : ""}, Datei-Eintrag ${count(s, titleFile)}${s.iconOf[titleFile] ? " mit svg" : ""}` : "Cursor nicht setzbar";
    if (menuMeasured) {
      record(
        "SH12. Befehle sind registriert und nur am richtigen Ort verfügbar",
        namesOk && gatingOk,
        `Namen: ${registered.block} / ${registered.file} · verfügbar (Überschrift | im Block | auf Embed) Block→Datei ${onHeading?.block}|${inBlock?.block}|${onEmbed?.block}, Datei→Block ${onHeading?.file}|${inBlock?.file}|${onEmbed?.file} · Kontextmenü Überschrift [${describe(onHeading)}] · im Block [${describe(inBlock)}] · auf Embed [${describe(onEmbed)}]`,
      );
      record("SH12b. Kontextmenü-Einträge mit Icon", menuOk, `Block-Eintrag ${count(inBlock, titleBlock)}${inBlock?.iconOf[titleBlock] ? " mit svg" : ""} im Block, Datei-Eintrag ${count(onEmbed, titleFile)}${onEmbed?.iconOf[titleFile] ? " mit svg" : ""} auf dem Embed, keiner auf der Überschrift`);
    } else {
      record(
        "SH12. Befehle sind registriert und nur am richtigen Ort verfügbar",
        namesOk && gatingOk,
        `Namen: ${registered.block} / ${registered.file} · verfügbar (Überschrift | im Block | auf Embed) Block→Datei ${onHeading?.block}|${inBlock?.block}|${onEmbed?.block}, Datei→Block ${onHeading?.file}|${inBlock?.file}|${onEmbed?.file}`,
      );
      skipped(
        "SH12b. Kontextmenü-Einträge mit Icon",
        `das Kontextmenü ging per contextmenu-Ereignis nicht auf (Überschrift [${describe(onHeading)}], im Block [${describe(inBlock)}], auf Embed [${describe(onEmbed)}]) — nur Befehle und Verfügbarkeit gemessen`,
      );
    }
  } finally {
    // Eigene Dateien am Abschnittsende wegraeumen (cleanupState bleibt das Netz): sie sollen nicht
    // durch `edit`, `cameras` und `clickrace` leben.
    await cdp
      .evaluate(`
        ${SHAPES_WIPE}
        return true;
      `)
      .catch(() => undefined);
    await cdp
      .evaluate(`
        if (${sidebars.left}) app.workspace.leftSplit.expand();
        if (${sidebars.right}) app.workspace.rightSplit.expand();
        return true;
      `)
      .catch(() => undefined);
  }
}

// --- PP1–PP9. Prompt-Panel gegen einen Ersatz-Endpunkt --------------------------
// Eigener Abschnitt (`--section promptpanel`). **Der Ersatz-Endpunkt prüft die Verdrahtung, nicht das LLM:**
// ein lokaler HTTP-Server (`node:http`, Port 0) antwortet mit AUFGEZEICHNETEN Modellantworten aus den
// Fixtures (Erzeugen: Spike A, Eintrag A02; Verfeinern: Lab-Lauf 2026-10-03, Fall R01). Er sagt nichts über
// die Qualität eines Modells — dafür gibt es die Messzeile und docs/LAB.md.
//
// Zustand, den dieser Abschnitt anlegt, wird VOR dem Lauf zurückgesetzt UND beim Aufräumen entfernt
// (CORE-TEST-21: ein `finally` erreicht einen Abbruch nicht — `ppCleanup` hängt deshalb auch in `cleanupState`):
// die Ersatz-Endpunktzeile in den Plugin-Einstellungen, das Panel-Blatt, `acceptAs`, die vier Notizen
// (`_tdcb-gui-smoke-pp-*.md`, jede wird zu Beginn neu geschrieben) und der Server.
const PANEL_VIEW_TYPE = "tdcb-prompt-panel";
const SMOKE_NOTE_PP_NEW = "_tdcb-gui-smoke-pp-new.md";
const SMOKE_NOTE_PP_EDIT = "_tdcb-gui-smoke-pp-edit.md";
const SMOKE_NOTE_PP_STALE = "_tdcb-gui-smoke-pp-stale.md";
const SMOKE_NOTE_PP_BLANK = "_tdcb-gui-smoke-pp-blank.md";
const SMOKE_NOTE_PP_CRLF = "_tdcb-gui-smoke-pp-crlf.md";
/** .shapes-Datei für PP41 und PP35 (Ziel `file`, offene Ansicht `tdcb-shapes-file`). */
const SMOKE_PP_SHAPES = "_tdcb-gui-smoke-pp35.shapes";
const PP_NOTES = [SMOKE_NOTE_PP_NEW, SMOKE_NOTE_PP_EDIT, SMOKE_NOTE_PP_STALE, SMOKE_NOTE_PP_BLANK, SMOKE_NOTE_PP_CRLF, SMOKE_PP_SHAPES];
const PP_ENDPOINT_ID = "tdcb-smoke-ep";
const PP_MODEL = "smoke-model";
/** Zweites Modell des Ersatz-Endpunkts (Modellzeile, PP27–PP30). Der Name trägt die Familie qwen3.8, damit die Denk-Steuerung einen Zustand hat, der den Body ändert. */
const PP_MODEL_B = "qwen3.8-smoke-b";
/** Abstand zwischen den drei Stücken einer Antwort: gross genug, dass der Transport sie nicht zu einem
 *  Fortschrittsereignis verschmilzt und der Tail sichtbar in drei Ständen wächst. */
const PP_CHUNK_DELAY_MS = 800;
const PP_IDS = ["PP1", "PP2", "PP3", "PP4", "PP5", "PP6", "PP7", "PP8", "PP9", "PP10", "PP11", "PP12", "PP13", "PP14", "PP15", "PP16", "PP17", "PP18", "PP19", "PP20", "PP21", "PP22", "PP23", "PP24", "PP25", "PP26", "PP27", "PP28", "PP29", "PP30", "PP31", "PP32", "PP33", "PP34", "PP35", "PP36", "PP37", "PP38", "PP39", "PP40", "PP41", "PP42"] as const;
const PP_TITEL = {
  PP1: "Settings zeigen den LLM-Abschnitt (Endpunkt-Zeile und Anfrage)",
  PP2: "Panel öffnet ohne Tab-Leiste und ohne Beispiel-Kasten, mit Beispiel-Platzhalter; die Messzeile steht nur bei einem gemessenen Modell",
  PP3: "Erzeugen streamt in Stücken und zeigt eine Vorschau",
  PP4: "Übernehmen als Codeblock schreibt einen shapes-Block in die Notiz",
  PP5: "Ändern über die Aktionsleiste: Ziel, Diff, nur die Platte-Zeile ändert sich",
  PP6: "Abbruch: „Stopped.“, keine Runde, der Server sah den Abbruch",
  PP7: "Aktionsleiste: jeder Knopf trägt ein Icon, „Edit in prompt panel“ öffnet das Panel",
  PP8: "Übernehmen nach Handänderung am Block wird abgelehnt, Notiz unverändert",
  PP9: "Block mit Leerzeile am Rumpfende: Übernehmen wendet an oder lehnt sicher ab",
  PP10: "Die Ersatz-Zeile ist ERREICHBAR (Status is-ok, Modell in der Liste), nicht nur vorhanden",
  PP12: "Altwert llmModel im data.json: nach dem Laden steht er in der Zeile, der Schlüssel ist weg, keine Zeile „Model“, keine Option „global model“",
  PP13: "Folge-Regel: Hochscrollen mitten im Strom wird respektiert",
  PP14: "Kontrolle: ohne Störung folgt der Strom bis zum Ende",
  PP15: "Denkblock live: der Denk-Text ist während des Stroms sichtbar und wächst",
  PP16: "Kontrolle mit absatzgroßen Stücken: der Strom folgt auch dann bis zum Ende",
  PP17: "Wiederaufnahme: steht der Nutzer nach dem Hochscrollen wieder unten, folgt der Strom wieder",
  PP18: "Gemma 4 ohne Öffner: der Denktext steht im Denkblock, nicht im Antwortbereich, und die Antwort wird gelesen",
  PP21: "Pflicht (a): ein Tipp-Feld des Panels behält den Fokus, wenn ein Neuzeichnen ausgelöst wird",
  PP22: "Pflicht (a), Gegenprobe: ein Neuzeichnen mit Fokusverlust macht PP21 rot",
  PP23: "Pflicht (b): jedes Bedienelement des Panels ist erreichbar (natürliche Höhe, Rumpf mit Inhalt gefüllt)",
  PP24: "Pflicht (b): jedes Bedienelement ist auch im kurzen Panel erreichbar (420 px)",
  PP25: "Pflicht (b), Gegenprobe: ohne Rollbalken wird etwas unerreichbar",
  PP20: "Denkblock kopierbar: der Kopier-Knopf erscheint erst mit Denk-Text, kopiert ihn in die Zwischenablage, quittiert am Knopf und klappt den Block nicht um",
  PP26: "Denkblock kopierbar, Gegenprobe: lehnt die Zwischenablage das Schreiben ab, quittiert der Knopf nicht",
  PP27: "Modellzeile: eine Zeile im Panel, das Dropdown trägt „Automatic“ und BEIDE Modelle des Endpunkts, hat einen Namen, Neu laden sagt die Zahl an",
  PP28: "Modellzeile: der Wechsel wirkt, die nächste Anfrage am Endpunkt trägt das gewählte Modell",
  PP29: "Modellzeile: die Denk-Steuerung (Dropdown mit den Stufen des Modells) steht IN der Zeile, schaltet um, und der gesendete Body ändert sich (Wirkung am Stub)",
  PP30: "Modellzeile: während einer Anfrage gesperrt (Dropdown und Neu laden), danach wieder frei",
  PP31: "Übernehmen in eine im Quellmodus offene CRLF-Notiz (Kit 0.93.0 note-edit): wendet an, schreibt im Editor (Editorstand = Platte, Strg+Z nimmt es zurück), nur die Platte-Zeile ändert sich",
  PP34: "Schnappschuss vor jedem Überschreiben: das Ersetzen eines Blocks sichert die ganze Notiz, das Einfügen an der Schreibmarke nicht (K9 Station 7)",
  PP36: "Im Lauf gesperrt: zweites Senden, Neu, Übernehmen und die Rundenwahl; nach Erfolg sind die Rohantwort weg und das Auftragsfeld leer, nach Abbruch bleibt der Text im Feld (K9 Stationen 3, 4, 6, 7)",
  PP37: "Übernehmen nennt den Sperrgrund: ohne offene Notiz und im Lesemodus steht der Grund neben dem gesperrten Knopf (aria-describedby), mit Quellmodus ist er frei (K9 Station 7)",
  PP38: "Ein Lauf überlebt das Schließen des Fensters: Eintrag „läuft“ in der Statusleiste, kein Abbruch am Server, danach „Ergebnis wartet“ und die Runde steht beim Öffnen da (K9 Halter)",
  PP40: "Schalter „Statusleiste“ aus: ohne Fenster und im Lauf steht kein Eintrag, nach dem Einschalten erscheint er (K9)",
  PP41: "Zielwechsel bei geschlossenem Fenster: eine geöffnete .shapes-Datei erreicht den Halter ohne offenes Fenster, das nächste Fenster zeigt sie als Ziel (K9 Review Focus 4)",
  PP35: "Übernehmen in eine offene .shapes-Ansicht: ungespeichertes Getipptes geht vorher auf die Platte (Schnappschuss enthält es), Platte und Ansicht tragen beides, Strg+Z nimmt nur das Getippte zurück (K9 prepare)",
  PP42: "Übernehmen in eine .shapes-Datei, die nicht in UTF-8 ist (Latin-1): die Datei bleibt Byte für Byte gleich, das Fenster nennt den Grund",
  PP39: "Nach dem Übernehmen eines neuen Modells arbeitet das Fenster auf dem angelegten Block weiter (K9 retarget)",
  PP32: "Schließen mit einer offenen Runde fragt (Behalten oder Verwerfen); Escape behält, Verwerfen verwirft (K9 Station 8)",
  PP33: "Zwei schnelle Rundenwahlen: die Vorschau zeigt am Ende die zuletzt gewählte Runde (K9 Ticket der Vorschau)",
  PP19: "Lange Zeile im Antwortbereich: nichts ragt rechts aus der Box des Streams, der Rumpf rollt nicht waagerecht",
  PP11: "Panel mit zwei Runden, Diff-Liste und langem Denkblock: Apply/Discard erreichbar, die lange „Done“-Zeile überlagert die Vorschau-Beschriftung nicht, Stream nicht zusammengefallen",
} as const;
/** Sprache des Laufs: `--lang de` startet die Zweitinstanz deutsch (sonst setzt der Treiber en); die Texte, die der Treiber vergleicht, folgen ihr (Welle 36, PP1, PP2, PP6, PP27, PP37, PP39). */
let smokeDe = false;
const sprache = (en: string, de: string): string => (smokeDe ? de : en);
let PP37_NO_NOTE = "Open a note to insert a code block.";
let PP37_READING = "reading view";
const PP_CREATE_PROMPT = "A table: top 1.2 x 0.7 m, four legs, 0.75 m high.";
const PP_REFINE_PROMPT = "Raise the table top by 20 cm.";
let PP_STALE_MESSAGE = "Block changed: its content differs from what the panel opened; nothing was written.";
let PP_EDIT_LABEL = "Edit in prompt panel";
/** Selektor der Formen, die ein Lucide-Icon in seinem `<svg>` trägt — ein leeres `<svg>` (unbekannte Icon-ID) hat keine. */
const PP_ICON_SHAPE = "svg path, svg line, svg circle, svg rect, svg polyline, svg polygon, svg ellipse";

/** Punkte, die dieser Lauf gemessen oder als „nichts gemessen“ verbucht hat. Was am Ende fehlt (Abbruch
 *  mitten im Abschnitt), wird im `finally` als „nichts gemessen“ nachgetragen, nie als gruen. */
const ppDone = new Set<string>();
function ppRecord(id: string, title: string, passed: boolean, detail: string): void {
  ppDone.add(id);
  record(`${id}. ${title}`, passed, detail);
}
function ppNothing(id: string, title: string, reason: string): void {
  ppDone.add(id);
  nothingMeasured(`${id}. ${title}`, reason);
}

interface Substitute {
  url: string;
  /** Wahr: nach dem ersten Stück schweigen (PP6) — die Verbindung bleibt offen, bis der Client sie schliesst. */
  hang: boolean;
  /** Nicht leer: jede Chat-Antwort traegt diesen Denk-Text (PP11: langer Denkblock ueber einer langen „Done“-Zeile). */
  reasoning: string;
  requests: { kind: "create" | "refine" | "models" | "unknown"; stream: boolean }[];
  /** Die Bodies der Chat-Anfragen in der Reihenfolge des Eingangs. */
  bodies: Record<string, unknown>[];
  /** Chat-Verbindungen, die der Client schloss, bevor der Server fertig war. */
  clientClosed: number;
  /** Laufende Generierungen (der Strom ist noch offen). */
  unterwegs: number;
  /** Methode und Pfad jeder Anfrage, die der strenge Stub mit 404 beantwortete (Mitschnitt). */
  unknownPaths: string[];
  /** Die nächste Chat-Antwort ist diese (statt der Fixture-Antwort), danach gilt wieder die Fixture. */
  queue(antwort: Antwort): void;
  close(): Promise<void>;
}

let ppSubstitute: Substitute | null = null;
let ppOriginalAcceptAs: unknown = null;

/** Der Ersatz-Endpunkt: der zentrale LLM-Stub (`tools/obsidian-cdp/llm-stub.ts`). Strenge Pfade, LM-Studio-404,
 *  drei Stücke im Takt, `hang` und der Zähler für vom Client geschlossene Verbindungen sind dort Schalter. */
async function startSubstitute(answers: { create: string; refine: string }): Promise<Substitute> {
  const kindOf = (a: StubAnfrage): "create" | "refine" | "models" | "unknown" => {
    if (a.route === "models") return "models";
    if (a.route !== "chat") return "unknown";
    const system = (a.json as { messages?: { role?: string; content?: unknown }[] } | null)?.messages?.find((m) => m.role === "system")?.content;
    return typeof system === "string" && system.includes("Du änderst") ? "refine" : "create";
  };
  const state = { hang: false, reasoning: "" };
  const stub = await startLlmStub({
    models: [PP_MODEL, PP_MODEL_B],
    takt: PP_CHUNK_DELAY_MS,
    teile: 3,
    antwort: (a) => ({ text: kindOf(a) === "refine" ? answers.refine : answers.create, ...(state.hang ? { haengtNach: 1 } : {}), ...(state.reasoning !== "" ? { reasoning: state.reasoning } : {}) }),
  });
  return {
    url: stub.urlV1,
    get hang() { return state.hang; },
    set hang(v: boolean) { state.hang = v; },
    get reasoning() { return state.reasoning; },
    set reasoning(v: string) { state.reasoning = v; },
    get requests() { return stub.anfragen().map((a) => ({ kind: kindOf(a), stream: a.stream === true })); },
    get bodies() { return stub.anfragen().filter((a) => a.route === "chat").map((a) => (a.json ?? {}) as Record<string, unknown>); },
    get clientClosed() { return stub.zaehler().clientGeschlossen; },
    get unterwegs() { return stub.zaehler().unterwegs; },
    get unknownPaths() { return stub.anfragen().filter((a) => kindOf(a) === "unknown").map((a) => `${a.methode} ${a.pfad}`); },
    queue: (antwort) => stub.antworten([antwort]),
    close: () => stub.stop(),
  };
}

/** Die aufgezeichneten Antworten aus den Fixtures — oder der Grund, warum es sie nicht gibt. */
function loadPpAnswers(): { ok: true; create: string; refine: string; sources: string } | { ok: false; reason: string } {
  const read = (file: string, id: string): string | null => {
    if (!existsSync(file)) return null;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      const rec = JSON.parse(line) as { id?: string; answer?: string };
      if (rec.id?.startsWith(id) && typeof rec.answer === "string") return rec.answer;
    }
    return null;
  };
  const createFile = "tests/fixtures/shapes-spike/a-q27-dsl.jsonl";
  const refineFile = "tests/fixtures/shapes-lab/qwen3.8-27b-refine-2026-10-03-71051822.jsonl";
  const create = read(createFile, "A02");
  const refine = read(refineFile, "R01");
  if (create === null) return { ok: false, reason: `kein Eintrag A02 mit Feld answer in ${createFile}` };
  if (refine === null) return { ok: false, reason: `kein Eintrag R01 mit Feld answer in ${refineFile}` };
  // Gegen das AKTUELLE Protokoll prüfen: eine Aufzeichnung, die der heutige Leser ablehnt, würde als
  // „Plugin-Fehler“ erscheinen, obwohl der Ersatz falsch antwortet.
  const parts = readPartsAnswer(create);
  if (!parts.ok || parts.parts.length === 0) return { ok: false, reason: `A02 ist für das aktuelle Protokoll nicht lesbar (${parts.ok ? "keine Teile" : parts.reason})` };
  const changes = readChangesAnswer(refine);
  if (!changes.ok || changes.changes.length === 0 || changes.dropped.length > 0) {
    return { ok: false, reason: `R01 ist für das aktuelle Protokoll nicht lesbar (${changes.ok ? `${changes.dropped.length} verworfen` : changes.reason})` };
  }
  return { ok: true, create, refine, sources: `Erzeugen ${createFile} A02.answer · Verfeinern ${refineFile} R01.answer` };
}

/** Renderer-Schnipsel: Ersatz-Zeile und Ersatz-Modell aus den Einstellungen nehmen, Panel-Blätter schliessen.
 *  Speichert nur, wenn etwas zu entfernen war. Liefert, was entfernt wurde. */
/** Renderer-Ausdruck: alle Treffer in `document` UND `activeDocument`. Obsidian öffnet Rückfragen im aktiven Dokument, und das ist nach PP1 das offene
 *  Einstellungen-Pop-out, solange es niemand schließt. Wer nur in `document` sucht, sieht den Dialog nicht: Er bleibt offen, die Dialoge stapeln sich, PP18 und
 *  PP32 werden rot (gemessen 2026-12-10, Gesamtlauf mit `activeDocument !== document`, bis zu sechs ungeklickte Rückfragen). */
const ppAll = (selector: string): string => `[...new Set([document, activeDocument])].flatMap((d) => [...d.querySelectorAll(${JSON.stringify(selector)})])`;

/** Panel schließen wie ein Nutzer: Blatt lösen, und fragt das Fenster wegen offener Runden („Discard“/„Keep“), „Discard“ klicken. Seit dem Kit-Rahmen
 *  hält der Halter die Runden über das Schließen hinaus; ein bloßes `detachLeavesOfType` räumt sie nicht ab, und das nächste Fenster behält sein Ziel
 *  („Target kept — discard to switch“), was alle Folgepunkte auf ein falsches Ziel setzt (k9d3, Lauf 1: PP9, PP11, PP23 bis PP25, PP31 bis PP33, PP36 bis PP40). */
const PP_CLOSE_DISCARDING = `
  app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)});
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 120));
    const b = ${ppAll(".modal button")}.find((x) => /^(discard|verwerfen)$/i.test((x.textContent ?? "").trim()));
    if (b) { b.click(); await new Promise((r) => setTimeout(r, 300)); break; }
    if (app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}).length === 0 && i >= 2) break;
  }
  // Rückfall: blieb eine Runde im Halter (Dialog nicht erschienen oder nicht bedient), verwirft der Treiber sie dort und zählt das mit.
  {
    const h = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.promptHost;
    const n = h?.session?.()?.rounds?.rounds?.length ?? 0;
    window.__ppRestRunden = n;
    if (n > 0) h.discard();
  }
`;

const PP_RESET = `
  const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
  const removed = [];
  if (plugin) {
    const isSmoke = (e) => e && (e.id === ${JSON.stringify(PP_ENDPOINT_ID)} || (e.model === ${JSON.stringify(PP_MODEL)} && /^http:\\/\\/127\\.0\\.0\\.1:\\d+\\/v1$/.test(e.url ?? "")));
    const before = Array.isArray(plugin.settings.endpoints) ? plugin.settings.endpoints : [];
    const kept = before.filter((e) => !isSmoke(e));
    let changed = kept.length !== before.length;
    for (const e of before) if (isSmoke(e)) removed.push(e.url);
    if (changed) plugin.settings.endpoints = kept;
    if (changed) { await plugin.saveSettings?.(); plugin.llm?.invalidate?.(); }
  }
  ${PP_CLOSE_DISCARDING}
  await new Promise((r) => setTimeout(r, 200));
  return removed;
`;

/** Strom-Probe im Prompt-Panel (PP13–PP17): ein langer Strom aus tokengrossen Stuecken (8 Zeichen, 20 ms), dessen Tail den
 *  auf `max-height: 14em` begrenzten Rumpf (`.okit-stream-body`, der Scroll-Container) ueberlaufen laesst. Die Folge-Regel misst
 *  `messeFolge` der Bruecke (README § Folge-Messung: Kontrolle, Stoerung `scrollTop = 0`, Wiederaufnahme); hier bleibt, was die
 *  Bruecke nicht kennt: der Denk-Text (PP15) und das Starten des Stroms im Panel. */
const PP_STREAM_UNIT = 8;
const PP_STREAM_TAKT_MS = 20;
const PP_STREAM_REASONING = "Ich ueberlege die Teile des Tisches: Platte, vier Beine, Masse, Lage. ".repeat(6);
const PP_STREAM_BODY = ".okit-prompt-panel-host .okit-prompt-panel-stream .okit-stream-body";
const ppStreamAnswer = (teile = 45): string => {
  const parts = Array.from({ length: teile }, (_, i) => ({ name: `Teil-${i + 1}`, shape: "box", size: [0.1, 0.1, 0.1], at: [i * 0.05, 0.5, 0], color: "#8b5a2b" }));
  return JSON.stringify({ parts });
};
interface PpReasoningRow { rl: number; open: boolean; vis: boolean }

interface PpStreamForm { unit: number; takt: number; reasoning: string; teile: number }
const PP_STREAM_TOKEN: PpStreamForm = { unit: PP_STREAM_UNIT, takt: PP_STREAM_TAKT_MS, reasoning: PP_STREAM_REASONING, teile: 45 };
/** Absatzgrosse Stuecke (ein Push mit mehreren Zeilen, ~6 Zeilen im 14em-Rumpf): bei „unten?“ erst NACH dem Wachsen gemessen
 *  (obsidian-kit < 0.59.0) springt der Abstand ueber die Folge-Schwelle von 40 px, und der Strom folgt nach dem ersten Absatz nicht mehr. */
const PP_STREAM_PARAGRAPH: PpStreamForm = { unit: 300, takt: 150, reasoning: "", teile: 45 };
/** Fuer die Wiederaufnahme: die dritte Phase (Kontrolle, Stoerung, Wiederaufnahme) braucht einen laengeren Strom; der Hebel ist
 *  die Antwortlaenge (README § Folge-Messung), nie die Schwelle. */
const PP_STREAM_LANG: PpStreamForm = { unit: PP_STREAM_UNIT, takt: PP_STREAM_TAKT_MS, reasoning: "", teile: 120 };

interface PpStreamOptionen { kontrolle: boolean; stoerung: boolean; wiederaufnahme: boolean }

/** Ein Strom im Panel, gemessen mit `messeFolge`. `null`: das Panel oeffnete nicht oder das Eingabefeld fehlte (Umgebung, kein Befund).
 *  `reasoning` sind die Staende des Denk-Textes (leer, wenn die Form keinen sendet). */
async function ppStromMessen(
  cdp: Cdp,
  sub: Substitute,
  opt: PpStreamOptionen,
  form: PpStreamForm = PP_STREAM_TOKEN,
): Promise<{ ergebnis: Awaited<ReturnType<typeof messeFolge>>; finalPhase: string; reasoning: PpReasoningRow[] } | null> {
  if (!(await ppOpenFresh(cdp))) return null;
  await ppType(cdp, PP_CREATE_PROMPT);
  sub.queue({
    text: ppStreamAnswer(form.teile),
    ...(form.reasoning !== "" ? { reasoning: form.reasoning } : {}),
    laenge: form.unit,
    takt: form.takt,
    nachlaufMs: 8 * form.takt,
  });
  // Beobachter fuer den Denk-Text (PP15): die Bruecke kennt ihn nicht. Haengt vor dem Start des Stroms.
  const armed = await cdp.evaluate<boolean>(`
    const area = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-stream");
    if (!area) return false;
    window.__ppReasoning = [];
    window.__ppReasoningObs?.disconnect();
    let prevRl = 0;
    window.__ppReasoningObs = new MutationObserver(() => {
      const pre = area.querySelector(".okit-stream-reasoning > pre");
      const det = area.querySelector(".okit-stream-reasoning");
      const rl = pre ? (pre.textContent ?? "").length : 0;
      if (rl <= prevRl) return;
      prevRl = rl;
      window.__ppReasoning.push({ rl, open: det ? det.open : false, vis: pre ? pre.getBoundingClientRect().height > 0 : false });
    });
    window.__ppReasoningObs.observe(area, { childList: true, characterData: true, subtree: true });
    return true;
  `);
  if (!armed) return null;
  const ergebnis = await messeFolge(cdp, {
    selector: PP_STREAM_BODY,
    laeuft: () => sub.unterwegs > 0,
    starte: () => ppClick(cdp, ".okit-prompt-panel-send"),
    kontrolle: opt.kontrolle,
    stoerung: opt.stoerung,
    wiederaufnahme: opt.wiederaufnahme,
    takt: Math.min(100, form.takt),
  });
  const run = await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 60_000, 300);
  const reasoning = await cdp.evaluate<PpReasoningRow[]>(`window.__ppReasoningObs?.disconnect(); return window.__ppReasoning ?? [];`);
  return { ergebnis, finalPhase: run.state?.phase ?? "?", reasoning };
}

/** Wie `cleanupState` und das `finally` des Abschnitts es brauchen: schliesst Server, räumt die Einstellungen,
 *  stellt `acceptAs` zurück. Wirft nie. */
async function ppCleanup(cdp: Cdp): Promise<void> {
  const sub = ppSubstitute;
  ppSubstitute = null;
  if (sub) await sub.close().catch(() => undefined);
  if (ppSettingsOpened) {
    ppSettingsOpened = false;
    await schliesseEinstellungen(cdp).catch(() => undefined);
  }
  await cdp.evaluate(PP_RESET).catch(() => undefined);
  if (ppOriginalAcceptAs !== null) {
    const value = ppOriginalAcceptAs;
    ppOriginalAcceptAs = null;
    await setSetting(cdp, "acceptAs", value).catch(() => undefined);
  }
}

interface PpState {
  phase: string;
  status: string;
  tail: string;
  target: string;
  send: string;
  rounds: number;
  diff: string[];
  previewVisible: boolean;
  colors: number;
  stopVisible: boolean;
  applyDisabled: boolean;
  sendDisabled: boolean;
}

/** Renderer-Schnipsel: der sichtbare Stand des Panels (oder `null`, wenn keines offen ist). */
const PP_READ = `
  ${SAMPLER}
  const root = document.querySelector(".okit-prompt-panel-host");
  if (!root) return null;
  const statusRow = root.querySelector(".okit-prompt-panel-status");
  const phase = ["checking", "ok", "error", "warning"].find((p) => statusRow?.classList.contains("is-" + p)) ?? "idle";
  const canvas = root.querySelector(".okit-prompt-panel-preview canvas");
  const wrap = root.querySelector(".okit-prompt-panel-preview");
  return {
    phase,
    status: statusRow?.querySelector(".okit-status-label")?.textContent ?? "",
    tail: root.querySelector(".okit-stream-tail")?.textContent ?? "",
    target: root.querySelector(".okit-prompt-panel-target")?.textContent ?? "",
    send: root.querySelector(".okit-prompt-panel-send")?.textContent ?? "",
    rounds: app.workspace.getLeavesOfType("tdcb-prompt-panel")[0]?.view?.state?.()?.rounds?.rounds?.length ?? 0,
    diff: [...root.querySelectorAll(".tdcb-prompt-diff-heading ~ .okit-review .okit-review-card")].map((l) => l.textContent ?? ""),
    previewVisible: !!wrap && !wrap.classList.contains("is-hidden"),
    colors: canvas ? (sample(canvas)?.colors ?? 0) : 0,
    stopVisible: !!root.querySelector(".okit-prompt-panel-stop:not(.is-hidden)"),
    applyDisabled: root.querySelector(".okit-prompt-panel-accept")?.disabled ?? true,
    sendDisabled: root.querySelector(".okit-prompt-panel-send")?.disabled ?? true,
  };
`;


/** PP1 lässt die Einstellungen offen (siehe dort); `ppCleanup` schließt sie am Ende des Laufs. */
let ppSettingsOpened = false;
/** Die Werkzeugleiste wird einmal je Lauf für die Sprachprobe gemessen. */
let leisteGemessen = false;

const ppRead = (cdp: Cdp): Promise<PpState | null> => cdp.evaluate<PpState | null>(PP_READ);

/** Die Messzeile unter der Modellzeile (PP2, CL4): im DOM, sichtbar (Höhe > 0) und ihr Text. */
type PpQuality = { present: boolean; shown: boolean; text: string };
const PP_QUALITY = `
  const q = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-quality");
  return { present: !!q, shown: !!q && q.getBoundingClientRect().height > 0, text: (q?.textContent ?? "").trim() };`;
const ppReadQuality = (cdp: Cdp): Promise<PpQuality> => cdp.evaluate<PpQuality>(PP_QUALITY);
/** Ein Modell aus der Messtabelle der App (`core/shapes/quality.ts`, create 9 von 10). */
const PP_MEASURED_MODEL = "qwen/qwen3.8-27b";
/** Das Modell der Ersatz-Zeile umstellen; der Aufrufer öffnet das Fenster danach neu. */
const ppSetModel = (cdp: Cdp, model: string): Promise<unknown> => cdp.evaluate(`
  const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
  plugin.settings.endpoints = plugin.settings.endpoints.map((e) => (e.id === ${JSON.stringify(PP_ENDPOINT_ID)} ? { ...e, model: ${JSON.stringify(model)} } : e));
  plugin.llm.invalidate();
  return true;`);
const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Die Seitenleiste gleitet beim Einblenden herein (gemessen: ~1 s, x = Fensterbreite → Sollbreite); ein echter Klick
 *  vorher trifft ausserhalb des Fensters und tut nichts. Warten, bis das Panel ganz im Fenster steht. */
async function ppWaitPanelInside(cdp: Cdp): Promise<boolean> {
  const settled = await pollState<{ inside: boolean }>(
    cdp,
    `const r = document.querySelector(".okit-prompt-panel-host")?.getBoundingClientRect(); return r ? { inside: r.width > 0 && r.left >= 0 && r.right <= innerWidth } : null;`,
    (s) => s.inside,
    10_000,
    200,
  );
  return settled.reached;
}


/** Sichtbare Folge für die Sprachprobe (Welle 34): mit `SMOKE_SHOT_DIR` schreibt der Aufruf ein Bild des Ausschnitts (`selector`, ohne Selektor das ganze Fenster)
 *  und meldet Knöpfe, Beschriftungen und Auswahlfelder, deren Text abgeschnitten (scrollWidth > clientWidth) oder umgebrochen ist (höher als 1,6 Zeilen).
 *  Es zählt in keinem Punkt mit: eine Zeile „[Breite] …“ im Log, die der Mensch liest. Ohne die Variable tut es nichts. */
async function bildUndBreite(cdp: Cdp, name: string, selector?: string): Promise<void> {
  const dir = process.env.SMOKE_SHOT_DIR;
  // `SMOKE_BREITE=1` misst ohne Bild (ein Lauf ohne Fokus-Lock: `Page.captureScreenshot` hängt bei verdecktem Fenster).
  if (!dir && process.env.SMOKE_BREITE !== "1") return;
  try {
    const { boxOf, capture } = await import("../../../tools/obsidian-cdp/shot.js");
    const maß = await cdp.evaluate<{ lang: string; width: number; abgeschnitten: string[]; umgebrochen: string[]; ueberstand: string[]; geprueft: number } | null>(`
      const root = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : "document.body"};
      if (!root) return null;
      const sichtbar = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
      const alle = [...root.querySelectorAll("button, label, select, .setting-item-name, .okit-prompt-panel-target, .okit-prompt-panel-quality, .okit-prompt-panel-status, .tdcb-pill, [class*='tdcb-'][class*='-label']")].filter(sichtbar);
      const abgeschnitten = [], umgebrochen = [], ueberstand = [];
      const kante = root.getBoundingClientRect().right;
      for (const e of alle) {
        const text = (e.textContent ?? "").trim().replace(/\s+/g, " ");
        if (e.tagName === "SELECT" ? false : e.scrollWidth > e.clientWidth + 1) abgeschnitten.push((e.className || e.tagName) + ": " + text.slice(0, 50));
        const cs = getComputedStyle(e);
        const zeile = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
        // Ragt der Knopf über die rechte Kante des Ausschnitts (Zeile ohne Umbruch in schmaler Leiste), steht sein Text voll im Knopf und scrollWidth meldet nichts.
        if (e.getBoundingClientRect().right > kante + 1) ueberstand.push((e.className || e.tagName) + ": " + text.slice(0, 50));
        if ((e.tagName === "BUTTON" || e.tagName === "LABEL") && text !== "" && e.getBoundingClientRect().height > zeile * 1.6 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 2) umgebrochen.push((e.className || e.tagName) + ": " + text.slice(0, 50));
      }
      return { lang: document.documentElement.lang, width: Math.round(root.getBoundingClientRect().width), abgeschnitten, umgebrochen, ueberstand, geprueft: alle.length };
    `);
    if (maß === null) { console.log(`   [Breite] ${name}: ${selector ?? "Fenster"} nicht gefunden`); return; }
    console.log(`   [Breite] ${name}: lang=${maß.lang}, ${maß.width} px breit, ${maß.geprueft} Elemente geprüft, ${maß.abgeschnitten.length} abgeschnitten${maß.abgeschnitten.length ? " → " + maß.abgeschnitten.join(" | ") : ""}, ${maß.umgebrochen.length} umgebrochen${maß.umgebrochen.length ? " → " + maß.umgebrochen.join(" | ") : ""}, ${maß.ueberstand.length} über die rechte Kante${maß.ueberstand.length ? " → " + maß.ueberstand.join(" | ") : ""}`);
    if (!dir) return;
    const box = selector ? await boxOf(cdp, selector, 4) : undefined;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), await capture(cdp, box ?? undefined, 2));
  } catch (e) {
    console.log(`   [Breite] ${name}: nicht aufgenommen — ${(e as Error).message}`);
  }
}

/** Port der Zweitinstanz (gesetzt in `main`): das Einstellungen-Fenster ist in der Zweitinstanz ein eigenes Pop-out und nur über `attachTo("settings", port)` erreichbar. */
let smokePort = 0;

/** Sprachprobe für den geöffneten Einstellungs-Tab (Task „Rest der Deutsch-Bildprobe“): hängt sich ans Einstellungen-Fenster und fährt `bildUndBreite` zweimal,
 *  oben (Hilfe, Grundeinstellungen) und am LLM-Abschnitt (Endpunktliste, Anfrage). Ohne `SMOKE_SHOT_DIR`/`SMOKE_BREITE=1` tut es nichts; zählt in keinem Punkt mit. */
async function bildUndBreiteEinstellungen(cdp: Cdp, name: string): Promise<void> {
  if (!process.env.SMOKE_SHOT_DIR && process.env.SMOKE_BREITE !== "1") return;
  let fenster: Cdp | null = null;
  try {
    // Modal (Obsidian < 1.13) oder Pop-out: im Modal liegt der Tab im Hauptfenster.
    const alsModal = await cdp.evaluate<boolean>(`return Boolean(document.querySelector(".modal.mod-settings"));`);
    if (alsModal) fenster = cdp;
    else fenster = await attachTo("settings", smokePort, await vaultName(cdp));
    if (!fenster) { console.log(`   [Breite] ${name}: Einstellungen-Fenster nicht gefunden`); return; }
    if (fenster !== cdp) await requireVisible(fenster).catch(() => undefined);
    const inhalt = ".vertical-tab-content";
    await fenster.evaluate(`const c = document.querySelector(${JSON.stringify(inhalt)}); if (c) c.scrollTop = 0; return true;`);
    await bildUndBreite(fenster, `${name}-oben.png`, inhalt);
    const gescrollt = await fenster.evaluate<boolean>(`
      const z = document.querySelector(".okit-ep-row") ?? document.querySelector(".okit-collapsible-title");
      if (!z) return false;
      z.scrollIntoView({ block: "start" });
      await new Promise((r) => setTimeout(r, 300));
      return true;
    `);
    if (gescrollt) await bildUndBreite(fenster, `${name}-llm.png`, inhalt);
    else console.log(`   [Breite] ${name}-llm.png: LLM-Abschnitt nicht gefunden`);
  } catch (e) {
    console.log(`   [Breite] ${name}: nicht aufgenommen — ${(e as Error).message}`);
  } finally {
    // Das Pop-out gehört `ppCleanup`/`schliesseEinstellungen`; nur die Verbindung hier lösen.
    if (fenster && fenster !== cdp) fenster.close();
  }
}

/** Sprachprobe für die Werkzeugleiste (`.tdcb-toolbar`): ohne Hover steht sie auf `opacity: 0`, für Messung und Bild wird sie sichtbar gestellt und danach zurückgesetzt.
 *  Gemessen wird gegen die rechte Kante des Blocks; die Knöpfe tragen nur Symbole, ihre (deutschen) Namen sind `aria-label`. */
async function bildUndBreiteLeiste(cdp: Cdp, name: string): Promise<void> {
  if (!process.env.SMOKE_SHOT_DIR && process.env.SMOKE_BREITE !== "1") return;
  // Der Block, der die Leiste trägt (nicht der erste `.tdcb-block` des Blatts: das kann ein Standbild ohne Leiste sein), bekommt für die Dauer der Messung eine Marke.
  const block = ".workspace-leaf-content[data-type='markdown'] .tdcb-block[data-tdcb-breite]";
  try {
    const labels = await cdp.evaluate<string[] | null>(`
      const bar = [...document.querySelectorAll(".workspace-leaf-content[data-type='markdown'] .tdcb-block .tdcb-toolbar")].find((b) => b.getBoundingClientRect().width > 0);
      if (!bar) return null;
      bar.closest(".tdcb-block").setAttribute("data-tdcb-breite", "1");
      bar.style.opacity = "1";
      await new Promise((r) => setTimeout(r, 200));
      return [...bar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? "");
    `);
    if (labels === null) { console.log(`   [Breite] ${name}: keine sichtbare Werkzeugleiste im Block`); return; }
    console.log(`   [Breite] ${name}: ${labels.length} Knöpfe (aria-label): ${labels.join(" | ")}`);
    await bildUndBreite(cdp, name, block);
  } catch (e) {
    console.log(`   [Breite] ${name}: nicht aufgenommen — ${(e as Error).message}`);
  } finally {
    await cdp.evaluate(`for (const b of document.querySelectorAll(".tdcb-block[data-tdcb-breite]")) { b.removeAttribute("data-tdcb-breite"); const bar = b.querySelector(".tdcb-toolbar"); if (bar) bar.style.opacity = ""; } return true;`).catch(() => undefined);
  }
}

/** Schnappschüsse des Plugins (Kit `file-snapshot`, vor jedem Überschreiben): Anzahl aller Stände und Inhalt des jüngsten (Stempel im Dateinamen). */
async function ppSnapshotInfo(cdp: Cdp): Promise<{ count: number; newest: string | null }> {
  return cdp.evaluate(`
    const dir = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].manifest.dir + "/snapshots";
    const files = [];
    const walk = async (d) => { if (!(await app.vault.adapter.exists(d))) return; const l = await app.vault.adapter.list(d); for (const f of l.files) files.push(f); for (const sub of l.folders) await walk(sub); };
    await walk(dir);
    const byStamp = [...files].sort((a, b) => (a.split("/").pop() ?? "").localeCompare(b.split("/").pop() ?? ""));
    const newest = byStamp.length > 0 ? await app.vault.adapter.read(byStamp[byStamp.length - 1]) : null;
    return { count: files.length, newest };
  `);
}
let ppSnapInsert: { before: number; after: number } | null = null;

/** Das Panel frisch öffnen (Blatt zu, Befehl `open-prompt-panel`, Ziel „new“) und warten, bis es steht. */
async function ppOpenFresh(cdp: Cdp): Promise<boolean> {
  // Das Fenster folgt dem zuletzt bedienten Block (Halter, auch bei geschlossenem Fenster): „Erzeugen“ braucht ein neues Ziel, wie PP38 es setzt.
  await cdp.evaluate(`${PP_CLOSE_DISCARDING} const h = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.promptHost; h?.startNew?.(); h?.setDraft?.(""); await new Promise((r) => setTimeout(r, 300)); return true;`);
  await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); return true;`);
  const up = await pollState<PpState>(cdp, PP_READ, (s) => s.send !== "", 10_000, 250);
  if (!up.reached) return false;
  return (await ppWaitPanelInside(cdp)) && (await ppWaitSettled(cdp));
}

/** Nach dem Öffnen löst das Fenster das Modell asynchron auf und zeichnet dann die Messzeile neu; dabei rutscht der Senden-Knopf. Nach einem
 *  Modellwechsel (PP18, PP19) landete der echte Klick so neben dem Knopf: das Fenster blieb auf „idle“, im Gesamtlauf viermal von viermal rot
 *  (gemessen 2026-12-11: Knopf beim Zielen bei y 441, nach dem Klick bei 424). Warten, bis Knopf und Messzeile 800 ms ruhen. */
async function ppWaitSettled(cdp: Cdp): Promise<boolean> {
  const r = await cdp.evaluate<{ ruhig: boolean; wechsel: string[] }>(`
    const lies = () => {
      const root = document.querySelector(".okit-prompt-panel-host");
      const b = root?.querySelector(".okit-prompt-panel-send")?.getBoundingClientRect();
      return b ? "y " + Math.round(b.y) + " „" + (root.querySelector(".okit-prompt-panel-quality")?.textContent ?? "").slice(0, 40) + "“" : "";
    };
    const start = performance.now();
    let letzter = lies(), seit = start;
    const wechsel = [];
    while (performance.now() - start < 10000) {
      await new Promise((r) => setTimeout(r, 50));
      const jetzt = lies();
      if (jetzt !== letzter) { wechsel.push(letzter + " → " + jetzt); letzter = jetzt; seit = performance.now(); }
      else if (jetzt !== "" && performance.now() - seit >= 800) return { ruhig: true, wechsel };
    }
    return { ruhig: false, wechsel };
  `);
  for (const w of r.wechsel) console.log(`    (Panel rutschte nach dem Öffnen: ${w})`);
  return r.ruhig;
}

/** Text ins Eingabefeld des Panels schreiben (das Panel liest `value` beim Senden). */
async function ppType(cdp: Cdp, text: string): Promise<boolean> {
  return cdp.evaluate<boolean>(`
    const ta = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-input");
    if (!ta) return false;
    ta.value = ${JSON.stringify(text)};
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  `);
}

/** Echter Mausklick auf einen Knopf des Panels. */
const ppClick = async (cdp: Cdp, selector: string): Promise<boolean> => {
  const clicked = await clickReal(cdp, `document.querySelector(${JSON.stringify(`.okit-prompt-panel-host ${selector}`)})`);
  if (clicked && selector === ".okit-prompt-panel-accept") await ppConfirmReview(cdp);
  return clicked;
};

/** Wer etwas überschreibt, prüft vorher (`change-review`): den Dialog mit „alles übernehmen“ bestätigen. Einfügen und neue Datei öffnen keinen. */
async function ppConfirmReview(cdp: Cdp): Promise<boolean> {
  // Der Dialog öffnet im aktiven Fenster (`activeDocument`), das nach den Einstellungen ein anderes sein kann als `document`.
  const button = `(activeDocument.querySelector(".okit-change-review-modal .modal-button-container button.mod-cta") ?? document.querySelector(".okit-change-review-modal .modal-button-container button.mod-cta"))`;
  for (let i = 0; i < 10; i++) {
    await sleepMs(150);
    if (await cdp.evaluate<boolean>(`return !!${button};`)) {
      const elsewhere = await cdp.evaluate<boolean>(`return ${button}.ownerDocument !== document;`);
      // Echte Mausklicks erreichen nur dieses Fenster; im anderen Fenster klickt das Element selbst.
      const ok = elsewhere ? await cdp.evaluate<boolean>(`${button}.click(); return true;`) : await clickReal(cdp, button);
      await sleepMs(300);
      return ok;
    }
  }
  console.log("[pp] Prüfdialog nicht gefunden: " + (await cdp.evaluate<string>(`return JSON.stringify({ aktiv: activeDocument === document, modals: [...activeDocument.querySelectorAll(".modal")].map((m) => m.className), hier: [...document.querySelectorAll(".modal")].map((m) => m.className) });`)));
  return false;
}

/** Den Knopf mit dieser Beschriftung in der Aktionsleiste des ersten Blocks im Lesemodus klicken. */
const ppClickActionButton = (cdp: Cdp, label: string): Promise<boolean> =>
  clickReal(
    cdp,
    `([...document.querySelectorAll(".workspace-leaf-content[data-type='markdown'] .tdcb-block .tdcb-toolbar-button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0))`,
  );

/** Notiztext von der Platte lesen. */
const ppReadNote = (cdp: Cdp, path: string): Promise<string> =>
  cdp.evaluate<string>(`
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
    return file ? await app.vault.read(file) : "";
  `);

/** Das Fenster muss JETZT sichtbar sein (Lesemodus rendert in einem verdeckten Fenster nichts, 0 Bilder je Sekunde): nach
 *  der Brücke fiel es gemessen 2026-10-04 mitten im Lauf wieder auf hidden. Hidden → show/moveTop/focus, danach pollen. */
async function ppEnsureVisible(cdp: Cdp): Promise<string> {
  const now = await cdp.evaluate<string>(`return document.visibilityState;`);
  if (now === "visible") return "sichtbar";
  await cdp.evaluate(`const w = window.require("electron").remote.getCurrentWindow(); if (w.isMinimized()) w.restore(); w.show(); w.moveTop(); w.focus(); return true;`).catch(() => undefined);
  const later = await pollUntil(cdp, `return document.visibilityState === "visible" ? true : null;`, 5000, 300);
  return later ? "war hidden, geholt" : "bleibt hidden";
}

/** Der Zustand, in dem der Klick auf den Aktionsknopf fällt (CORE-TEST-22: eine Messung nennt ihre Gültigkeit). Sichtbarkeit,
 *  Fenster- und Blattgröße, Blöcke und Standbilder, Aktionsleiste und Knopf, Seitenleisten und die Last des Treiber-Rechners
 *  stehen im Log und in der Begründung, wenn der Knopf nicht klickbar ist — dann trennt die Tabelle der Läufe, was rot war. */
async function ppVorbedingung(cdp: Cdp): Promise<string> {
  const page = await cdp.evaluate<string>(`
    const root = document.querySelector(".workspace-leaf-content[data-type='markdown']");
    const rect = (e) => { const r = e?.getBoundingClientRect(); return r ? Math.round(r.width) + "x" + Math.round(r.height) : null; };
    const bar = root?.querySelector(".tdcb-toolbar");
    const btn = [...(root?.querySelectorAll(".tdcb-toolbar-button") ?? [])].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(PP_EDIT_LABEL)});
    return JSON.stringify({
      visible: document.visibilityState, focus: document.hasFocus(), win: innerWidth + "x" + innerHeight,
      leaf: rect(root), blocks: root?.querySelectorAll(".tdcb-block").length ?? null, poster: root?.querySelectorAll(".tdcb-play").length ?? null,
      bar: bar ? getComputedStyle(bar).display + "/" + rect(bar) : null, button: btn ? getComputedStyle(btn).display + "/" + rect(btn) : null,
      left: app.workspace.leftSplit.collapsed, right: app.workspace.rightSplit.collapsed,
      // Bilder je 400 ms (rAF) und WebGL: ein verdecktes oder gedrosseltes Fenster meldet "visible", zeichnet aber nicht; ohne WebGL gibt es kein Standbild.
      raf: await new Promise((done) => { let n = 0; const stop = performance.now() + 400; const tick = () => { n++; if (performance.now() < stop) requestAnimationFrame(tick); else done(n); }; requestAnimationFrame(tick); setTimeout(() => done(n), 700); }),
      gl: !!document.createElement("canvas").getContext("webgl2"),
    });
  `);
  return `${page} · Last ${loadavg()[0].toFixed(2)}`;
}

/** Eine Notiz mit Tisch-Block im Lesemodus öffnen und warten, bis der Block samt Aktionsleiste steht.
 *  `null` = der Block rendert nicht (Umgebung, nicht Befund).
 *
 *  Der Lesemodus rendert nach dem Öffnen gelegentlich GAR NICHTS (gemessen 2026-10-04: Sizer ohne Abschnitte, 0 Blöcke,
 *  0 Standbilder, 0 roher Codeblock — nach dem Schließen der Seitenleiste in 1 von 3 Läufen). Erst neu rendern lassen
 *  (`previewMode.rerender(true)`), dann die Notiz neu öffnen; erst danach heißt es „rendert nicht“. */
async function ppOpenBlockNote(
  cdp: Cdp,
  path: string,
  body: string,
): Promise<{ buttons: { label: string; svg: boolean; children: number }[] } | null> {
  createdNotes.add(path);
  const visibility = await ppEnsureVisible(cdp);
  if (visibility !== "sichtbar") console.log(`  (Fenster vor ${path}: ${visibility})`);
  const open = async (): Promise<void> => {
    const diag = await cdp.evaluate<string>(`
      try {
        const path = ${JSON.stringify(path)};
        const body = ${JSON.stringify(body)};
        const existing = app.vault.getAbstractFileByPath(path);
        if (existing) await app.vault.modify(existing, body);
        else await app.vault.create(path, body);
        const file = app.vault.getAbstractFileByPath(path);
        // Ein NEUES Blatt statt des zuletzt benutzten: ein Blatt, das vorher im Quellmodus stand (PP4), rendert den
        // Lesemodus danach in der Zweitinstanz gelegentlich gar nicht (gemessen 2026-10-04, auch mit Build 52d8134;
        // ein frisches Blatt renderte in jedem Versuch). Die alten Markdown-Blätter danach schließen.
        const old = app.workspace.getLeavesOfType("markdown");
        const leaf = app.workspace.getLeaf("tab");
        await leaf.openFile(file, { state: { mode: "preview" } });
        for (const l of old) l.detach();
        app.workspace.setActiveLeaf(leaf, { focus: true });
        await new Promise((r) => setTimeout(r, 200));
        return "ok";
      } catch (e) { return "FEHLER " + (e && e.stack ? e.stack : String(e)); }
    `);
    if (diag !== "ok") console.log(`  (openNote ${path}: ${diag.slice(0, 600)})`);
  };
  const anyBlock = `const root = document.querySelector(".workspace-leaf-content[data-type='markdown']"); return { n: root ? root.querySelectorAll(".tdcb-block, .tdcb-play").length : 0 };`;
  let rendered = false;
  for (let attempt = 0; attempt < 2 && !rendered; attempt++) {
    await ppEnsureVisible(cdp);
    await open();
    rendered = (await pollState<{ n: number }>(cdp, anyBlock, (s) => s.n > 0, 6_000, 300)).reached;
    if (!rendered) {
      const vis = await ppEnsureVisible(cdp);
      if (vis !== "sichtbar") console.log(`  (Fenster beim Rendern von ${path}: ${vis})`);
      await cdp.evaluate(`app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view?.previewMode?.rerender?.(true); return true;`);
      rendered = (await pollState<{ n: number }>(cdp, anyBlock, (s) => s.n > 0, 5_000, 300)).reached;
    }
  }
  // Ein Block steht zuerst als Standbild (`.tdcb-play`); die Aktionsleiste gehört zum lebenden Viewport und
  // entsteht erst mit der Aktivierung (gemessen 2026-10-04: ohne Klick auf das Standbild keine Leiste).
  if (rendered) await activateBlock(cdp, 0);
  const probe = `
    const bar = document.querySelector(".workspace-leaf-content[data-type='markdown'] .tdcb-block .tdcb-toolbar");
    if (!bar) return document.querySelector(".workspace-leaf-content[data-type='markdown'] .tdcb-block") ? { buttons: [] } : null;
    return {
      buttons: [...bar.querySelectorAll("button")].map((b) => ({
        label: b.getAttribute("aria-label") ?? "",
        svg: !!b.querySelector("svg"),
        children: b.querySelectorAll(${JSON.stringify(PP_ICON_SHAPE)}).length,
      })),
    };
  `;
  const up = await pollState<{ buttons: { label: string; svg: boolean; children: number }[] }>(cdp, probe, (s) => s.buttons.length > 0, rendered ? 15_000 : 1_000, 400);
  if (!up.state) {
    console.log(`  (Block-Notiz ${path}: ${await describeScene(cdp)})`);
    console.log(`  (Lesemodus-Diagnose: ${await cdp.evaluate<string>(`
      const leaves = app.workspace.getLeavesOfType("markdown").map((l) => ({ mode: l.view.getMode?.(), file: l.view.file?.path, sizer: l.view.containerEl.querySelector(".markdown-preview-sizer")?.children.length ?? null, visible: l.view.containerEl.isShown?.(), active: app.workspace.activeLeaf === l }));
      const probeLeaf = app.workspace.getLeaf("tab");
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
      await probeLeaf.openFile(f, { state: { mode: "preview" } });
      await new Promise((r) => setTimeout(r, 2500));
      const fresh = probeLeaf.view.containerEl.querySelector(".markdown-preview-sizer")?.children.length ?? null;
      probeLeaf.detach();
      return JSON.stringify({ leaves, freshTabSizer: fresh, settingsOpen: !!document.querySelector(".modal-container"), popouts: app.workspace.floatingSplit?.children?.length ?? 0, rightCollapsed: app.workspace.rightSplit.collapsed });
    `)})`);
  }
  return up.state;
}

/** Notiz mit einem Tisch-Block (Platte auf 0,725 m). `after` hängt Zeilen an den Rumpf (Leerzeile für PP9). */
const ppBlockNote = (title: string, bodySuffix = ""): string =>
  [`# ${title} (automatisch erzeugt, wird nach dem Lauf gelöscht)`, "", `${fence}shapes`, `${SHAPES_TABLE}${bodySuffix}`, fence, ""].join("\n");

/** Zeilen ohne Leerzeilen — Vergleichsform für „bis auf die Platte unverändert“. */
const nonBlank = (text: string): string[] => text.split("\n").filter((l) => l.trim() !== "");

/** Panel für eine Notiz mit Block öffnen, Wunsch senden und auf das Ende der Runde warten (PP5, PP8, PP9). */
async function ppRefineRound(cdp: Cdp, path: string, body: string): Promise<{ ready: boolean; clicked: boolean; reason: string; round: PpState | null; buttons: { label: string; svg: boolean; children: number }[] }> {
  let step = "Notiz öffnen";
  let buttons: { label: string; svg: boolean; children: number }[] = [];
  try {
    // Panel ZUERST schließen: das Einklappen der Seitenleiste ändert die Breite der Hauptfläche, und ein Block, der
    // dabei neu rendert, verliert Aktivierung und Aktionsleiste (gemessen 2026-10-04: Knopf danach Breite 0).
    step = "Panel schließen";
    await cdp.evaluate(`${PP_CLOSE_DISCARDING} await new Promise((r) => setTimeout(r, 1200)); return true;`);
    const rest = await cdp.evaluate<number>(`return window.__ppRestRunden ?? -1;`);
    if (rest !== 0) console.log(`  (Panel schließen vor ${path}: ${rest} Runde(n) blieben im Halter und wurden verworfen)`);
    step = "Notiz öffnen";
    const note = await ppOpenBlockNote(cdp, path, body);
    if (note === null) return { ready: false, clicked: false, reason: "der shapes-Block rendert nicht", round: null, buttons: [] };
    buttons = note.buttons;
    if (!leisteGemessen) { leisteGemessen = true; await bildUndBreiteLeiste(cdp, "pp-werkzeugleiste.png"); }
    step = "Aktionsknopf klicken";
    // Das Schließen des Panels klappt die Seitenleiste ein, die Hauptfläche wird breiter, der Block rendert neu
    // (Standbild → Aktivierung) — erst warten, bis der Knopf wieder eine Größe hat.
    const barBack = await pollState<{ w: number; poster: number }>(
      cdp,
      `const b = [...document.querySelectorAll(".workspace-leaf-content[data-type='markdown'] .tdcb-block .tdcb-toolbar-button")].filter((x) => x.getAttribute("aria-label") === ${JSON.stringify(PP_EDIT_LABEL)}).find((x) => x.getBoundingClientRect().width > 0); return { w: b ? b.getBoundingClientRect().width : 0, poster: document.querySelectorAll(".workspace-leaf-content[data-type='markdown'] .tdcb-play").length };`,
      (s) => s.w > 0,
      6_000,
      300,
    );
    if (!barBack.reached) {
      const vis = await ppEnsureVisible(cdp);
      if (vis !== "sichtbar") console.log(`  (Fenster vor dem Klick in ${path}: ${vis})`);
      await activateBlock(cdp, 0);
      await sleepMs(500);
    }
    let vorbedingung = await ppVorbedingung(cdp);
    console.log(`  PP-Vorbedingung vor dem Klick (${path}): ${vorbedingung}`);
    let clicked = await ppClickActionButton(cdp, PP_EDIT_LABEL);
    if (!clicked) {
      // Herstellbarer Ausgangszustand (gemessen 2026-10-25: in 3 von 14 frischen Läufen stand vor dem Klick 1 Block mit 0 Standbildern statt 2 und 1;
      // Ursache des Blockzustands ungeklärt): einmal neu rendern lassen und aktivieren, erst danach heißt es „nicht klickbar“. Die Zeile bleibt im
      // Log, damit die Häufigkeit sichtbar bleibt und nicht in der Wiederholung verschwindet.
      step = "Block neu rendern";
      await ppEnsureVisible(cdp);
      await cdp.evaluate(`app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view?.previewMode?.rerender?.(true); return true;`);
      await sleepMs(800);
      await activateBlock(cdp, 0);
      await pollState<{ w: number }>(
        cdp,
        `const b = [...document.querySelectorAll(".workspace-leaf-content[data-type='markdown'] .tdcb-block .tdcb-toolbar-button")].filter((x) => x.getAttribute("aria-label") === ${JSON.stringify(PP_EDIT_LABEL)}).find((x) => x.getBoundingClientRect().width > 0); return { w: b ? Math.round(b.getBoundingClientRect().width) : 0 };`,
        (s2) => s2.w > 0,
        6_000,
        300,
      );
      clicked = await ppClickActionButton(cdp, PP_EDIT_LABEL);
      const nach = await ppVorbedingung(cdp);
      console.log(`  PP-Wiederherstellung (${path}): ${clicked ? "nach erneutem Rendern klickbar" : "auch nach erneutem Rendern nicht klickbar"} · Vorbedingung danach ${nach}`);
      if (!clicked) vorbedingung = `${vorbedingung} → nach erneutem Rendern ${nach}`;
    }
    if (!clicked) {
      const where = await cdp.evaluate<string>(`const root = document.querySelector(".workspace-leaf-content[data-type='markdown']"); const bs = [...(root?.querySelectorAll(".tdcb-toolbar-button") ?? [])].map((b) => (b.getAttribute("aria-label") ?? "") + ":" + Math.round(b.getBoundingClientRect().width)); return JSON.stringify({ win: [innerWidth, innerHeight], leaf: root ? [Math.round(root.getBoundingClientRect().width), Math.round(root.getBoundingClientRect().height)] : null, left: app.workspace.leftSplit.collapsed, right: app.workspace.rightSplit.collapsed, poster: root?.querySelectorAll(".tdcb-play").length ?? null, live: root?.querySelectorAll(".tdcb-block").length ?? null, buttons: bs });`);
      return { ready: false, clicked: false, reason: `Knopf „${PP_EDIT_LABEL}“ nicht klickbar (Breite ${barBack.state?.w ?? "?"}, Standbilder ${barBack.state?.poster ?? "?"}) · Vorbedingung ${vorbedingung} · ${where}`, round: null, buttons };
    }
    step = "Panel mit Ziel abwarten";
    const up = await pollState<PpState>(cdp, PP_READ, (s) => s.target.startsWith(sprache("Edit:", "Ändern:")), 10_000, 250);
    if (!up.reached) return { ready: false, clicked: true, reason: `Panel zeigte kein Ziel „Edit: …“ (Ziel: ${up.state?.target ?? "kein Panel"})`, round: up.state, buttons };
    step = "Panel stehen lassen";
    await ppWaitPanelInside(cdp);
    step = "Wunsch senden";
    await ppType(cdp, PP_REFINE_PROMPT);
    await ppClick(cdp, ".okit-prompt-panel-send");
    step = "Ende der Runde abwarten";
    const done = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" || s.phase === "error", 40_000, 400);
    return { ready: done.reached && done.state?.phase === "ok", clicked: true, reason: done.state ? `Status ${done.state.phase}: ${done.state.status}` : "kein Panel", round: done.state, buttons };
  } catch (error) {
    // Ein Abbruch (Ctrl-C) ist kein Renderer-Fehler: weiterwerfen, sonst steht er als Befund in der Bilanz.
    if (error instanceof AbbruchAusnahme) throw error;
    return { ready: false, clicked: false, reason: `Renderer-Fehler im Schritt „${step}“: ${error instanceof Error ? error.message : String(error)}`, round: null, buttons };
  }
}

async function sectionPromptPanel(cdp: Cdp, _model: string): Promise<void> {
  ppDone.clear();
  const T = PP_TITEL;
  const nothingFor = (reason: string): void => {
    for (const id of PP_IDS) if (!ppDone.has(id)) ppNothing(id, T[id], reason);
  };

  // Zustand aus Vorläufen VOR dem Abschnitt zurücksetzen: eine Ersatz-Zeile eines abgebrochenen Laufs zeigt auf
  // einen toten Port und würde sich als Befund tarnen.
  const removed = await cdp.evaluate<string[]>(PP_RESET);
  for (const url of removed) console.log(`  Aufgeräumt (Rest eines früheren Laufs): Ersatz-Endpunkt ${url}`);
  try {
    // Voraussetzungen: ohne sie ist nichts gemessen, nicht rot.
    const manager = await cdp.evaluate<boolean>(`return app.plugins.plugins["llm-endpoint-manager"] !== undefined;`);
    if (manager) {
      nothingFor("das Plugin llm-endpoint-manager ist im Vault aktiv — dann gilt dessen Endpunktliste, nicht die lokale; der Ersatz-Endpunkt wäre wirkungslos");
      return;
    }
    const answers = loadPpAnswers();
    if (!answers.ok) {
      nothingFor(answers.reason);
      return;
    }
    console.log(`  Ersatz-Antworten: ${answers.sources}`);
    ppOriginalAcceptAs = await cdp.evaluate<unknown>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.acceptAs ?? null;`);
    const sub = await startSubstitute(answers);
    ppSubstitute = sub;
    console.log(`  Ersatz-Endpunkt: ${sub.url} (Modell ${PP_MODEL})`);
    await cdp.evaluate(`
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.settings.endpoints = [{ id: ${JSON.stringify(PP_ENDPOINT_ID)}, url: ${JSON.stringify(sub.url)}, model: ${JSON.stringify(PP_MODEL)} }];
      plugin.settings.acceptAs = "block";
      await plugin.saveSettings();
      plugin.llm.invalidate();
      return true;
    `);

    // Schnappschuss-Ordner leeren: das Kit rotiert bei 15 Ständen, und im selben Staging-Vault bleibt die Zahl nach einigen Läufen bei 15 stehen,
    // obwohl der neueste Stand stimmt (PP34 „+1“ wurde so rot, englischer Lauf 2026-11-19: „Stände 15 → 15“, jüngster Stand gleich der Notiz).
    await cdp.evaluate(`
      const dir = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].manifest.dir + "/snapshots";
      if (await app.vault.adapter.exists(dir)) await app.vault.adapter.rmdir(dir, true);
      return true;
    `);

    // --- PP1. Settings --------------------------------------------------------
    // Erster GUI-Beleg für `renderSettings`. Der Anfrage-Titel stammt aus dem vendorten Kit-Modul, nicht aus dem Gedächtnis.
    const requestTitle = (smokeDe ? LLM_CONNECTION_STRINGS_DE : LLM_CONNECTION_STRINGS_EN).request.title;
    ppSettingsOpened = true;
    const settings = await cdp.evaluate<{ rows: number; endpointRow: boolean; endpointValues: string[]; titles: string[]; group: boolean; statusOk: boolean; statusError: boolean }>(`
      app.setting.open();
      app.setting.openTabById(${JSON.stringify(PLUGIN_ID)});
      const read = () => {
        const container = app.setting.activeTab?.containerEl;
        const inputs = [...(container?.querySelectorAll(".okit-ep-row input") ?? [])].map((i) => i.value);
        return {
          rows: container?.querySelectorAll(".setting-item").length ?? 0,
          endpointRow: inputs.some((v) => v.includes(${JSON.stringify(sub.url)})),
          endpointValues: inputs,
          titles: [...(container?.querySelectorAll(".okit-collapsible-title") ?? [])].map((t) => t.textContent ?? ""),
          group: [...(container?.querySelectorAll(".setting-item-heading, .setting-item-name") ?? [])].some((h) => (h.textContent ?? "").includes("Model by prompt")),
          statusOk: !!container?.querySelector(".okit-ep-row .okit-ep-status.is-ok"),
          statusError: !!container?.querySelector(".okit-ep-row .okit-ep-status.is-error"),
        };
      };
      const deadline = Date.now() + 12000;
      let state = read();
      // Auch auf das Ergebnis der Erreichbarkeits-Probe warten (Symbol is-ok oder is-error), nicht nur auf die Zeile.
      while (Date.now() < deadline && !(state.endpointRow && state.titles.length > 0 && (state.statusOk || state.statusError))) {
        await new Promise((r) => setTimeout(r, 300));
        state = read();
      }
      // NICHT schließen: in der Zweitinstanz ist das Einstellungen-Fenster ein Pop-out, und sein Schließen mitten im Lauf
      // lässt den Lesemodus des Hauptfensters danach nichts mehr rendern (gemessen 2026-10-04: mit Schließen 4 von 10
      // Punkten „nichts gemessen“ in zwei von drei Läufen, ohne Schließen 10/10 grün). Das Schließen folgt in ppCleanup.
      return state;
    `);
    if (settings.rows === 0) {
      ppNothing("PP1", T.PP1, "der Settings-Tab lieferte keine Zeilen (Einstellungen-Fenster nicht lesbar)");
    } else {
      ppRecord(
        "PP1",
        T.PP1,
        settings.endpointRow && settings.titles.includes(requestTitle),
        `Zeile mit Ersatz-URL: ${settings.endpointRow ? "ja" : `nein (Felder: ${settings.endpointValues.join(" | ") || "keine"})`} · Abschnitt „${requestTitle}“: ${settings.titles.includes(requestTitle) ? "ja" : `nein (Titel: ${settings.titles.join(" | ") || "keine"})`} · Gruppe „Model by prompt“: ${settings.group ? "ja" : "nein"} · ${settings.rows} Zeilen`,
      );
      await bildUndBreiteEinstellungen(cdp, "pp1-einstellungen");
    }

    // --- PP10. Die Ersatz-Zeile ist ERREICHBAR ----------------------------------
    // „Vorhanden“ (PP1) ist nicht „erreichbar“: am 2026-10-04 fragte die Kit-Probe `/models` statt `/v1/models`, und jede
    // echte lokale Zeile (LM Studio, Ollama) stand als „not reachable — skipped“ da, während der damalige Ersatz (der auch
    // `/models` bediente) grün blieb. Der Ersatz bedient jetzt nur noch `/v1/…`; dieser Punkt misst die Wirkung: Symbol der
    // Zeile is-ok, die Auflösung wählt die Ersatz-Zeile, und das Modell steht in der Modell-Liste.
    if (settings.rows === 0) {
      ppNothing("PP10", T.PP10, "der Settings-Tab lieferte keine Zeilen (Einstellungen-Fenster nicht lesbar)");
    } else {
      const reach = await cdp.evaluate<{ resolvedUrl: string | null; resolvedModel: string; listed: boolean; listDetail: string }>(`
        const llm = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].llm;
        const source = await llm.resolve({ force: true });
        const list = await llm.models({ force: true });
        const text = JSON.stringify(list);
        return {
          resolvedUrl: source?.config?.url ?? null,
          resolvedModel: source?.model ?? "",
          listed: text.includes(${JSON.stringify(PP_MODEL)}),
          listDetail: text.slice(0, 160),
        };
      `);
      const unknownHits = sub.requests.filter((r) => r.kind === "unknown").length;
      ppRecord(
        "PP10",
        T.PP10,
        settings.statusOk && !settings.statusError && reach.resolvedUrl !== null && reach.resolvedUrl === sub.url.replace(/\/v1$/, "") && reach.listed,
        `Symbol der Zeile: ${settings.statusOk ? "is-ok" : settings.statusError ? "is-error" : "ohne Ergebnis"} · Auflösung: ${reach.resolvedUrl !== null && reach.resolvedUrl === sub.url.replace(/\/v1$/, "") ? "Ersatz-Zeile" : `${reach.resolvedUrl ?? "keine Zeile"} (erwartet ${sub.url.replace(/\/v1$/, "")})`}, Modell „${reach.resolvedModel}“ · Modell „${PP_MODEL}“ in der Liste: ${reach.listed ? "ja" : `nein (${reach.listDetail})`} · Anfragen an unbekannte Pfade: ${unknownHits} (${sub.unknownPaths.join(", ") || "keine"})`,
      );
    }

    // --- PP2. Panel öffnet ----------------------------------------------------
    // Vertrag seit Welle 46 (Kit `prompt-panel`): bei ungemessenem Modell steht keine Messzeile (verborgen, ohne Text), einen Beispiel-Kasten gibt es nicht
    // mehr. Gegenprobe im selben Punkt: mit einem Modell aus der Messtabelle ist die Zeile sichtbar — sonst bestünde der Punkt auch ohne jede Zeile.
    const opened = await ppOpenFresh(cdp);
    const two = await cdp.evaluate<{ tabs: string[]; placeholder: string; send: string; exampleBoxes: number } | null>(`
      const root = document.querySelector(".okit-prompt-panel-host");
      if (!root) return null;
      return {
        tabs: [...root.querySelectorAll(".okit-hub-tab-label")].map((t) => t.textContent ?? ""),  // seit K9 ohne Tab-Leiste: leer
        placeholder: root.querySelector(".okit-prompt-panel-input")?.getAttribute("placeholder") ?? "",
        send: root.querySelector(".okit-prompt-panel-send")?.textContent ?? "",
        exampleBoxes: root.querySelectorAll(".okit-prompt-panel-empty, .okit-prompt-panel-example").length,
      };
    `);
    if (!opened || two === null) {
      ppRecord("PP2", T.PP2, false, "kein Panel nach dem Befehl open-prompt-panel");
    } else {
      const unmeasured = await ppReadQuality(cdp);
      await bildUndBreite(cdp, "pp2-panel.png", ".okit-prompt-panel-host");
      let measured: PpQuality | null = null;
      await ppSetModel(cdp, PP_MEASURED_MODEL);
      try {
        if (await ppOpenFresh(cdp)) {
          measured = (await pollState<PpQuality>(cdp, PP_QUALITY, (q) => q.shown, 5_000, 250)).state;
          await bildUndBreite(cdp, "pp2-panel-gemessen.png", ".okit-prompt-panel-host");
        }
      } finally {
        await ppSetModel(cdp, PP_MODEL);
      }
      const hidden = unmeasured.present && !unmeasured.shown && unmeasured.text === "";
      const shown = measured !== null && measured.shown && (smokeDe ? /9 von 10/ : /9 of 10/).test(measured.text);
      ppRecord(
        "PP2",
        T.PP2,
        two.tabs.length === 0 && hidden && shown && two.exampleBoxes === 0 && (smokeDe ? /zum Beispiel/ : /e\.g\./).test(two.placeholder) && two.send === sprache("Create", "Erzeugen"),
        `Tab-Leiste: ${two.tabs.length === 0 ? "keine (gewollt)" : two.tabs.join("/")} · ungemessen: Messzeile ${unmeasured.present ? (unmeasured.shown ? "SICHTBAR" : "verborgen") : "fehlt im DOM"}, Text „${unmeasured.text.slice(0, 60)}“ · gemessen (${PP_MEASURED_MODEL}): ${measured?.shown ? "sichtbar" : "NICHT sichtbar"} „${(measured?.text ?? "").slice(0, 60)}“ · Beispiel-Kasten: ${two.exampleBoxes} · Platzhalter „${two.placeholder.slice(0, 50)}…“ · Knopf „${two.send}“`,
      );
      // PP3 rechnet mit einem frisch geöffneten Fenster auf dem Ersatz-Modell.
      await ppOpenFresh(cdp);
    }

    // --- PP3. Erzeugen --------------------------------------------------------
    if (!opened) {
      ppNothing("PP3", T.PP3, "PP2 öffnete das Panel nicht");
    } else {
      await ppType(cdp, PP_CREATE_PROMPT);
      const armed = await cdp.evaluate<boolean>(`
        const tail = document.querySelector(".okit-prompt-panel-host .okit-stream-tail");
        if (!tail) return false;
        window.__ppTail = [];
        window.__ppObs?.disconnect();
        window.__ppObs = new MutationObserver(() => {
          const n = (tail.textContent ?? "").length;
          const list = window.__ppTail;
          if (n > 0 && list[list.length - 1] !== n) list.push(n);
        });
        window.__ppObs.observe(tail, { childList: true, characterData: true, subtree: true });
        return true;
      `);
      const clicked = await ppClick(cdp, ".okit-prompt-panel-send");
      const run = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" || s.phase === "error", 40_000, 300);
      // Vorschau-Canvas braucht einen Moment nach dem Status.
      const shown = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.colors >= 3, 15_000, 400);
      const lens = (await cdp.evaluate<number[] | null>(`window.__ppObs?.disconnect(); return window.__ppTail ?? null;`)) ?? [];
      const finalLen = lens.length > 0 ? Math.max(...lens) : 0;
      const intermediate = lens.filter((n) => n < finalLen).length;
      const final = shown.state ?? run.state;
      const createSeen = sub.requests.some((r) => r.kind === "create" && r.stream);
      ppRecord(
        "PP3",
        T.PP3,
        armed && clicked && run.reached && intermediate >= 2 && shown.reached && createSeen,
        `Tail-Stände ${lens.join("→") || "keine"} (${intermediate} Zwischenstände, erwartet ≥ 2) · Status ${final?.phase ?? "?"}: „${final?.status ?? ""}“ · Vorschau ${final?.previewVisible ? "sichtbar" : "nicht sichtbar"}, ${final?.colors ?? 0} Farbtöne (erwartet ≥ 3) · Ersatz sah Erzeugen als Stream: ${createSeen} · Ziel „${final?.target ?? "?"}“ · Senden gesperrt: ${final?.sendDisabled ?? "?"} · Ersatz-Anfragen: ${sub.requests.map((r) => r.kind).join(",") || "keine"}`,
      );
    }

    // --- PP4. Übernehmen als Codeblock ----------------------------------------
    // Quellmodus und Cursor am Ende: nur dort fügt das Panel einen Block ein. Die Runde aus PP3 steht im Panel.
    const roundsBefore = (await ppRead(cdp))?.rounds ?? 0;
    if (roundsBefore === 0) {
      ppNothing("PP4", T.PP4, "das Panel trägt keine Runde (PP3 lieferte keine)");
    } else {
      await setSetting(cdp, "acceptAs", "block");
      await openNote(cdp, SMOKE_NOTE_PP_NEW, "# PP4 (automatisch erzeugt, wird nach dem Lauf gelöscht)\n\nEine Zeile vor dem Block.\n", "source");
      await cdp.evaluate(`
        const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
        const editor = view?.editor;
        if (!editor) return false;
        const last = editor.lastLine();
        editor.setCursor({ line: last, ch: editor.getLine(last).length });
        return true;
      `);
      const snapBeforeInsert = (await ppSnapshotInfo(cdp)).count;
      // Zustand der Schreibwege vor dem Klick (Entwurfslauf 1: Übernehmen schrieb nichts; Knopf gesperrt? Grund?).
      const waysBefore = await cdp.evaluate<string>(`return JSON.stringify([...document.querySelectorAll(".okit-prompt-panel-host .okit-prompt-panel-accept")].map((b) => ({ t: b.textContent, disabled: b.disabled, hint: (b.getAttribute("aria-describedby") ? document.getElementById(b.getAttribute("aria-describedby"))?.textContent : "") })));`);
      console.log(`  PP4 Schreibwege vor dem Klick: ${waysBefore}`);
      // Diagnose (k9d2): wer liegt an der Klickstelle, und was steht unmittelbar nach dem Klick (Status, Meldungen, Zeilen der Runden)?
      const hitBefore = await cdp.evaluate<string>(`
        const b = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-accept");
        if (!b) return "kein Knopf";
        b.scrollIntoView({ block: "center" });
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return JSON.stringify({ rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], hit: top === b ? "der Knopf selbst" : (top?.className ?? String(top)), text: b.textContent });
      `);
      console.log(`  PP4 Klickstelle: ${hitBefore}`);
      // Hypothese des Kit-Masters: das Panel wird beim mousedown aktiv (active-leaf-change), der Knopf wird ersetzt, der click kommt nie an.
      await cdp.evaluate(`
        const b = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-accept");
        b.dataset.k9d2 = "alt";
        const log = (window.__k9d2 = { down: 0, up: 0, click: 0, leaf: 0, detachedAtClick: null, activeBefore: app.workspace.activeLeaf?.view?.getViewType?.() ?? null });
        const on = (t, f) => document.addEventListener(t, f, true);
        on("mousedown", () => { log.down++; });
        on("mouseup", () => { log.up++; });
        on("click", (e) => { log.click++; log.detachedAtClick = !e.target.isConnected; });
        app.workspace.on("active-leaf-change", () => { log.leaf++; });
        return true;
      `);
      const clicked = await ppClick(cdp, ".okit-prompt-panel-accept");
      await new Promise((r) => setTimeout(r, 600));
      console.log(`  PP4 Hypothese Ersetzen: ${await cdp.evaluate<string>(`const b = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-accept"); return JSON.stringify({ ...window.__k9d2, knopfNochDerAlte: b?.dataset.k9d2 === "alt", aktivDanach: app.workspace.activeLeaf?.view?.getViewType?.() ?? null });`)}`);
      const afterClick = await cdp.evaluate<string>(`return JSON.stringify({ status: document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-status")?.textContent ?? null, notices: [...document.querySelectorAll(".notice")].map((n) => n.textContent), source: app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view?.getMode?.() ?? null });`);
      console.log(`  PP4 nach dem Klick (600 ms): clickReal=${clicked} ${afterClick}`);
      const written = await pollState<{ text: string; buffer: string; bufferPath: string }>(
        cdp,
        `
          // Die Einfügung steht zuerst im Editor-Puffer; die Platte folgt mit dem Autospeichern. Wir speichern
          // selbst, damit das Prüfen nicht von dessen Takt abhängt (der Einfüge-Weg ist der Editor, nicht die Datei).
          const leafView = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
          if (leafView?.editor?.getValue?.().includes(${JSON.stringify(`${fence}shapes`)})) await leafView.save?.();
          const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_PP_NEW)});
          const text = file ? await app.vault.read(file) : "";
          const view = app.workspace.getMostRecentLeaf(app.workspace.rootSplit)?.view;
          return { text, buffer: view?.editor?.getValue?.() ?? "", bufferPath: view?.file?.path ?? "" };
        `,
        (s) => s.text.includes(`${fence}shapes`),
        12_000,
        500,
      );
      const after = await ppRead(cdp);
      ppSnapInsert = { before: snapBeforeInsert, after: (await ppSnapshotInfo(cdp)).count };
      // PP39: nach dem Übernehmen eines NEUEN Modells arbeitet das Fenster auf dem angelegten Block weiter (K9 `retarget`), statt neu zu beginnen.
      const targetKind = await cdp.evaluate<string>(`return app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)})[0]?.view?.state?.()?.target?.kind ?? "";`);
      ppRecord("PP39", T.PP39, written.reached && targetKind === "block" && (after?.target ?? "").startsWith(sprache("Edit:", "Ändern:")), `Ziel nach dem Übernehmen: Art „${targetKind}“, Anzeige „${after?.target ?? "?"}“ (erwartet Block, „Edit: …“; früher: neu)`);
      const text = written.state?.text ?? "";
      const block = /```shapes\n([\s\S]*?)\n```/.exec(text)?.[1] ?? "";
      ppRecord(
        "PP4",
        T.PP4,
        clicked && written.reached && /^box Platte /m.test(block) && after !== null && after.rounds === 0,
        `Block auf der Platte: ${written.reached ? "ja" : "nein"} (${block.split("\n").length} Zeilen, Platte ${/^box Platte /m.test(block) ? "ja" : "nein"}) · Editor-Puffer ${written.state?.bufferPath ?? "?"} ${written.state?.buffer.includes(`${fence}shapes`) ? "trägt den Block" : "ohne Block"} (${written.state?.buffer.length ?? 0} Zeichen; Platte ${text.length}) · Runden danach ${after?.rounds ?? "?"} (erwartet 0) · Status ${after?.phase ?? "?"}: „${after?.status ?? ""}“`,
      );
    }
    await setSetting(cdp, "acceptAs", ppOriginalAcceptAs ?? "block");

    // --- PP5 + PP7. Ändern über die Aktionsleiste -----------------------------
    const editBody = ppBlockNote("PP5");
    const edit = await ppRefineRound(cdp, SMOKE_NOTE_PP_EDIT, editBody);
    // PP7 zuerst: Icons und Öffnen des Panels sind eigene Punkte, auch wenn der Wunsch danach scheitert.
    if (edit.buttons.length === 0) {
      ppNothing("PP7", T.PP7, edit.reason);
    } else if (!edit.clicked) {
      // Rot heißt: der Klick erfolgte und es entstand kein Panelblatt. Ohne Klick ist die zweite Hälfte des Punktes nicht gemessen (CORE-TEST-19),
      // auch wenn die Icons der Knöpfe schon gelesen sind.
      ppNothing("PP7", T.PP7, `${edit.reason} · gelesen vor dem Klick: ${edit.buttons.map((b) => `${b.label || "(ohne Beschriftung)"}: ${b.svg ? `svg, ${b.children} Formen` : "KEIN svg"}`).join(" · ")}`);
    } else {
      const panelLeaves = await cdp.evaluate<number>(`return app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}).length;`);
      const icons = edit.buttons.map((b) => `${b.label || "(ohne Beschriftung)"}: ${b.svg ? `svg, ${b.children} Formen` : "KEIN svg"}`);
      ppRecord(
        "PP7",
        T.PP7,
        edit.buttons.every((b) => b.svg && b.children > 0) && edit.buttons.some((b) => b.label === PP_EDIT_LABEL) && panelLeaves === 1,
        `${icons.join(" · ")} · Blätter vom Typ ${PANEL_VIEW_TYPE} nach dem Klick: ${panelLeaves} (erwartet 1)`,
      );
    }
    if (edit.round === null) {
      ppNothing("PP5", T.PP5, edit.reason);
    } else {
      const s = edit.round;
      const targetOk = (smokeDe ? /^Ändern: Tisch/ : /^Edit: Tisch/).test(s.target);
      const diffOk = s.diff.some((l) => /Platte: at/.test(l));
      let applied = false;
      let detail = "";
      let snapReplace: { before: number; after: number; content: string | null } | null = null;
      if (edit.ready && diffOk && targetOk) {
        const snapBefore = (await ppSnapshotInfo(cdp)).count;
        await ppClick(cdp, ".okit-prompt-panel-accept");
        const changed = await pollState<{ text: string }>(
          cdp,
          `const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_PP_EDIT)}); return { text: file ? await app.vault.read(file) : "" };`,
          (n) => n.text !== editBody,
          12_000,
          500,
        );
        const before = editBody.split("\n");
        const now = (changed.state?.text ?? editBody).split("\n");
        const differing = before.map((l, i) => i).filter((i) => before[i] !== now[i]);
        const platte = now.find((l) => l.startsWith("box Platte "));
        applied = changed.reached && now.length === before.length && differing.length === 1 && platte !== undefined && platte.includes(" 0.925 ");
        detail = `geänderte Zeilen ${differing.length} (erwartet 1, Länge ${before.length}→${now.length}) · Platte-Zeile „${platte ?? "fehlt"}“`;
        const snapAfter = await ppSnapshotInfo(cdp);
        snapReplace = { before: snapBefore, after: snapAfter.count, content: snapAfter.newest };
      } else {
        detail = `Apply nicht gefahren (${edit.ready ? "" : edit.reason}${targetOk ? "" : " · Ziel falsch"}${diffOk ? "" : " · Diff ohne „Platte: at“"})`;
      }
      ppRecord("PP5", T.PP5, applied && targetOk && diffOk, `Ziel „${s.target}“ · Diff ${JSON.stringify(s.diff)} · ${detail}`);
      // PP34 (K9): vor dem Ersetzen eines Blocks entsteht ein Schnappschuss der GANZEN Notiz; das Einfügen an der Schreibmarke (PP4) legt keinen an.
      if (snapReplace === null || ppSnapInsert === null) {
        ppNothing("PP34", T.PP34, "PP4 oder PP5 kam nicht bis zum Übernehmen");
      } else {
        ppRecord(
          "PP34",
          T.PP34,
          snapReplace.after === snapReplace.before + 1 && snapReplace.content === editBody && ppSnapInsert.after === ppSnapInsert.before,
          `Ersetzen (PP5): Stände ${snapReplace.before} → ${snapReplace.after} (erwartet +1), jüngster Stand gleich der ganzen Notiz vor dem Schreiben: ${snapReplace.content === editBody} · Einfügen (PP4): Stände ${ppSnapInsert.before} → ${ppSnapInsert.after} (erwartet gleich)`,
        );
      }
    }

    // --- PP6. Abbruch ---------------------------------------------------------
    // Ersatz-Endpunkt schweigt nach dem ersten Stück; nach 1 s „Stop“.
    if (!(await ppOpenFresh(cdp))) {
      ppNothing("PP6", T.PP6, "das Panel öffnete nicht");
    } else {
      const closedBefore = sub.clientClosed;
      sub.hang = true;
      try {
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        const streaming = await pollState<PpState>(cdp, PP_READ, (s) => s.tail.length > 0 && s.stopVisible, 15_000, 250);
        await sleepMs(1000);
        const stopClicked = streaming.reached ? await ppClick(cdp, ".okit-prompt-panel-stop") : false;
        const stopped = await pollState<PpState>(cdp, PP_READ, (s) => s.status === sprache("Stopped.", "Abgebrochen.") && !s.stopVisible, 10_000, 250);
        const seenAbort = await (async () => {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            if (sub.clientClosed > closedBefore) return true;
            await sleepMs(250);
          }
          return false;
        })();
        const s = stopped.state;
        ppRecord(
          "PP6",
          T.PP6,
          streaming.reached && stopClicked && stopped.reached && s?.rounds === 0 && seenAbort,
          `Lauf sichtbar (Tail + Stop): ${streaming.reached} · Stop geklickt: ${stopClicked} · Status „${s?.status ?? "?"}“ (${s?.phase ?? "?"}) · Runden ${s?.rounds ?? "?"} (erwartet 0) · Server sah die geschlossene Verbindung: ${seenAbort}`,
        );
      } finally {
        sub.hang = false;
      }
    }

    // --- PP8. Handänderung zwischen Anfrage und Übernehmen ---------------------
    const staleBody = ppBlockNote("PP8");
    const stale = await ppRefineRound(cdp, SMOKE_NOTE_PP_STALE, staleBody);
    if (!stale.ready) {
      ppNothing("PP8", T.PP8, stale.reason);
    } else {
      const edited = staleBody.replace("box Bein-2 size 0.05 0.7 0.05 at 0.55 0.35 -0.3", "box Bein-2 size 0.05 0.7 0.05 at 0.55 0.35 -0.3 color #112233");
      await cdp.evaluate(`
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_PP_STALE)});
        await app.vault.modify(file, ${JSON.stringify(edited)});
        await new Promise((r) => setTimeout(r, 1500));
        return true;
      `);
      const clicked = await ppClick(cdp, ".okit-prompt-panel-accept");
      const refused = await pollState<PpState>(cdp, PP_READ, (s) => s.status !== "" && s.status !== stale.round?.status, 8000, 250);
      const noteNow = await ppReadNote(cdp, SMOKE_NOTE_PP_STALE);
      ppRecord(
        "PP8",
        T.PP8,
        edited !== staleBody && clicked && refused.state?.status === PP_STALE_MESSAGE && refused.state.phase === "error" && noteNow === edited,
        `Meldung „${refused.state?.status ?? "keine"}“ (${refused.state?.phase ?? "?"}) · Notiz gleich der Handfassung: ${noteNow === edited}`,
      );
    }

    // --- PP9. Leerzeile am Ende des Rumpfs --------------------------------------
    // Messung, keine Wertung der Wahl: gemessen wird, ob das Ergebnis SICHER ist (angewendet und bis auf die
    // Platte unverändert, oder abgelehnt und die Notiz unverändert) und welcher der beiden Ausgänge eintrat.
    const blankBody = ppBlockNote("PP9", "\n");
    const blank = await ppRefineRound(cdp, SMOKE_NOTE_PP_BLANK, blankBody);
    if (!blank.ready) {
      ppNothing("PP9", T.PP9, blank.reason);
    } else {
      const target = await cdp.evaluate<{ len: number; endsWithNewline: boolean; tail: string } | null>(`
        const view = app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)})[0]?.view;
        const body = view?.state?.().target?.body;
        return typeof body === "string" ? { len: body.length, endsWithNewline: body.endsWith("\\n"), tail: JSON.stringify(body.slice(-8)) } : null;
      `);
      await ppClick(cdp, ".okit-prompt-panel-accept");
      const outcome = await pollState<PpState>(cdp, PP_READ, (s) => s.status !== "" && s.status !== blank.round?.status, 10_000, 250);
      await sleepMs(1200);
      const noteNow = await ppReadNote(cdp, SMOKE_NOTE_PP_BLANK);
      const message = outcome.state?.status ?? "";
      const ok = outcome.state?.phase === "ok";
      const before = nonBlank(blankBody);
      const now = nonBlank(noteNow);
      const differing = before.map((_, i) => i).filter((i) => before[i] !== now[i]);
      const platte = now.find((l) => l.startsWith("box Platte "));
      const opens = (noteNow.match(/^```shapes$/gm) ?? []).length;
      const safeApplied = ok && now.length === before.length && differing.length === 1 && platte !== undefined && platte.includes(" 0.925 ") && opens === 1;
      const safeRefused = !ok && outcome.state !== null && noteNow === blankBody;
      ppRecord(
        "PP9",
        T.PP9,
        safeApplied || safeRefused,
        `Ausgang: ${ok ? "angewendet" : "abgelehnt"} — Meldung „${message}“ · Rumpf-Fingerabdruck des Panels: ${target ? `${target.len} Zeichen, endet mit Zeilenumbruch: ${target.endsWithNewline}, Ende ${target.tail}` : "nicht lesbar"} · Notiz: ${noteNow === blankBody ? "unverändert" : `geändert (nicht-leere Zeilen ${before.length}→${now.length}, abweichend ${differing.length}, Leerzeile am Ende ${/\n\n```\n?$/.test(noteNow) ? "erhalten" : "weg"})`}`,
      );
    }

    // --- PP31. Übernehmen in eine im Quellmodus offene CRLF-Notiz (obsidian-kit 0.93.0, `note-edit`) ------------------------
    // Das Kit schreibt bei einer im Quellmodus offenen Notiz im Editor (nicht auf der Platte) und liest den Editorstand; Obsidian 1.15.1 speichert eine solche
    // CRLF-Notiz als LF. Gemessen wird: angewendet, nur die Platte-Zeile ändert sich (Zeilenenden nicht mitgezählt), der Editorstand gleicht der Platte, und ein
    // Rückgängig im Editor (`editor.undo()`) stellt die alte Platte-Zeile im Editor wieder her. Die Zeilenenden auf der Platte stehen im Detail (LF erwartet, nicht gewertet).
    const crlfBody = ppBlockNote("PP31").replace(/\n/g, "\r\n");
    const crlf = await ppRefineRound(cdp, SMOKE_NOTE_PP_CRLF, crlfBody);
    if (!crlf.ready) {
      ppNothing("PP31", T.PP31, crlf.reason);
    } else {
      // Quellmodus herstellen, bevor übernommen wird: das Panel bleibt stehen, das Blatt der Notiz wechselt vom Lesemodus in den Editor.
      const quell = await cdp.evaluate<string>(`
        const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_NOTE_PP_CRLF)});
        if (!leaf) return "kein Blatt";
        const st = leaf.getViewState();
        await leaf.setViewState({ ...st, state: { ...st.state, mode: "source", source: true } });
        await new Promise((r) => setTimeout(r, 600));
        const v = leaf.view;
        return v?.getMode?.() === "source" && v?.editor ? "ok" : "Modus " + (v?.getMode?.() ?? "?");
      `);
      if (quell !== "ok") {
        ppNothing("PP31", T.PP31, `Quellmodus nicht herzustellen (${quell})`);
      } else {
        const readEditor = (): Promise<string | null> => cdp.evaluate<string | null>(`
          const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_NOTE_PP_CRLF)});
          return leaf?.view?.editor ? leaf.view.editor.getValue() : null;
        `);
        const editorVorher = await readEditor();
        await ppClick(cdp, ".okit-prompt-panel-accept");
        const outcome = await pollState<PpState>(cdp, PP_READ, (s) => s.status !== "" && s.status !== crlf.round?.status, 10_000, 250);
        // Der Editor schreibt die Platte erst nach Obsidians Speicher-Verzögerung (gemessen: nach 1,5 s noch die alte Platte mit CRLF, der Editor schon geändert):
        // auf die Platte warten, bis sie sich vom Ausgang unterscheidet, statt einen festen Wert zu raten.
        const ausgang = await pollState<{ text: string }>(cdp, `const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_NOTE_PP_CRLF)}); return { text: f ? await app.vault.read(f) : "" };`, (n) => n.text !== crlfBody, 12_000, 500);
        const disk = ausgang.state?.text ?? (await ppReadNote(cdp, SMOKE_NOTE_PP_CRLF));
        const editorNachher = await readEditor();
        const lf = (x: string | null): string => (x ?? "").replace(/\r\n/g, "\n");
        const before = nonBlank(lf(crlfBody));
        const now = nonBlank(lf(disk));
        const differing = before.map((_, i) => i).filter((i) => before[i] !== now[i]);
        const platte = now.find((l) => l.startsWith("box Platte "));
        const applied = outcome.state?.phase === "ok" && now.length === before.length && differing.length === 1 && platte !== undefined && platte.includes(" 0.925 ");
        const editorGleich = editorNachher !== null && lf(editorNachher) === lf(disk);
        const rueck = await cdp.evaluate<string | null>(`
          const leaf = app.workspace.getLeavesOfType("markdown").find((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_NOTE_PP_CRLF)});
          const ed = leaf?.view?.editor;
          if (!ed) return null;
          ed.undo();
          await new Promise((r) => setTimeout(r, 400));
          return ed.getValue();
        `);
        const rueckOk = rueck !== null && /box Platte [^\n]* 0\.725 /.test(rueck);
        ppRecord(
          "PP31",
          T.PP31,
          applied && editorGleich && rueckOk,
          `Ausgang: ${outcome.state?.phase === "ok" ? "angewendet" : "abgelehnt"} — Meldung „${outcome.state?.status ?? ""}“ · Platte-Zeile „${platte ?? "fehlt"}“, abweichende Zeilen ${differing.length} (erwartet 1) · Editorstand gleich Platte (Zeilenenden ignoriert): ${editorGleich} · Zeilenenden vorher Editor ${editorVorher === null ? "?" : /\r\n/.test(editorVorher) ? "CRLF" : "LF"}, Platte nachher ${/\r\n/.test(disk) ? "CRLF" : "LF"} (LF erwartet, nicht gewertet) · nach Rückgängig steht die alte Platte-Zeile im Editor: ${rueckOk}`,
        );
      }
    }

    // Ab hier misst der Abschnitt nur noch am Panel. Das Einstellungen-Pop-out aus PP1 muss vorher zu: Solange es offen ist, bleibt es `activeDocument`,
    // Rückfragen öffnen dort, und Tasten (Escape in PP32) gehen an das Hauptfenster daran vorbei; PP18 sendete im Gesamtlauf ins Leere (2026-12-10).
    // Nicht früher: Das Schließen vor den Lesemodus-Punkten ließ das Hauptfenster nichts mehr rendern (gemessen 2026-10-04, siehe PP1).
    await schliesseEinstellungen(cdp);

    // --- PP11. Panel mit zwei Runden und Diff-Liste: nichts abgeschnitten, nichts ueberlagert --------
    // Befund der Realprobe (Fenster 1500x949): der Stream-Bereich fiel auf einen leeren Streifen zusammen, die
    // Statuszeile ueberlagerte „Preview of round 2“, Apply/Discard waren unten halb abgeschnitten. Gemessen werden
    // die Rects: Apply und Discard liegen ganz im Fenster UND ganz im sichtbaren Bereich des Rumpfs, Statuszeile
    // und Vorschau-Beschriftung schneiden sich nicht, der Stream hat mehr als 60 px. Die Fensterhoehe steht im
    // Detail (der Punkt sagt nur dann etwas, wenn das Panel wirklich voll ist: Erzeugen, dann gleich Verfeinern).
    const opened11 = await ppOpenFresh(cdp);
    if (!opened11) {
      ppNothing("PP11", T.PP11, "das Panel öffnete nicht");
    } else {
      // Ein echtes Modell denkt lang (gemessen mit Gemma 4: 3 700 Zeichen): der offene Denkblock fuellt den Stream bis zur Obergrenze, und
      // die Statuszeile „Done — …“ (zwei Zeilen im schmalen Panel) ragte aus der Box ueber „Preview of round 1“ (Bild der Modell-Runde Welle 23).
      sub.reasoning = PP_STREAM_REASONING.repeat(8);
      await ppType(cdp, PP_CREATE_PROMPT);
      const clickedCreate = await ppClick(cdp, ".okit-prompt-panel-send");
      const first = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1 && s.colors >= 3, 40_000, 300);
      if (!first.reached) console.log(`  Diagnose: erste Runde nicht erreicht, Stand: ${JSON.stringify(first.state)}`);
      await ppType(cdp, PP_REFINE_PROMPT);
      const clickedRefine = first.reached ? await ppClick(cdp, ".okit-prompt-panel-send") : false;
      const second = await pollState<PpState>(cdp, PP_READ, (s) => (s.phase === "ok" || s.phase === "error") && s.rounds === 2 && s.diff.length > 0, 40_000, 300);
      sub.reasoning = "";
      await sleepMs(600);
      // Das Panel ist erst bei knapper Hoehe „voll“ (Gegenprobe 2026-10-04: mit dem alten styles.css blieb PP11 bei
      // Fenster 1024x800 gruen, weil die Zeilen noch passten): Fenster fuer die Messung auf 640 px Hoehe, danach zurueck.
      const sizeBefore = await cdp.evaluate<number[] | null>(`const w = window.require("electron").remote.getCurrentWindow(); const s = w.getSize(); w.setSize(s[0], 640); await new Promise((r) => setTimeout(r, 900)); return s;`).catch(() => null);
      const geo = await cdp.evaluate<{
        innerH: number;
        buttons: { name: string; top: number; bottom: number }[];
        panel: { top: number; bottom: number };
        statusRect: number[];
        captionRect: number[];
        streamRect: number[];
        streamH: number;
        sticky: string;
        scrollable: boolean;
      } | null>(`
        const root = document.querySelector(".okit-prompt-panel-host");
        if (!root) return null;
        const r = (el) => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
        const panel = root;
        const pr = panel.getBoundingClientRect();
        const btn = (cls, name) => { const b = root.querySelector(cls).getBoundingClientRect(); return { name, top: b.top, bottom: b.bottom }; };
        return {
          innerH: innerHeight,
          buttons: [btn(".okit-prompt-panel-accept", "Apply"), btn(".okit-prompt-panel-discard", "Discard")],
          panel: { top: pr.top, bottom: pr.bottom },
          statusRect: r(root.querySelector(".okit-prompt-panel-status")),
          captionRect: r(root.querySelector(".okit-prompt-panel-preview-caption")),
          streamRect: r(root.querySelector(".okit-prompt-panel-stream")),
          streamH: root.querySelector(".okit-prompt-panel-stream").getBoundingClientRect().height,
          sticky: getComputedStyle(root.querySelector(".okit-prompt-panel-end")).position,
          scrollable: panel.scrollHeight > panel.clientHeight + 1,
        };
      `);
      // Sichtbare Folge (Regel 12): mit SMOKE_SHOT_DIR schreibt der Punkt die Endlage (Denkblock, lange Done-Zeile, Vorschau) als PNG.
      const shotDir11 = process.env.SMOKE_SHOT_DIR;
      if (shotDir11 && geo !== null) {
        const { boxOf, capture } = await import("../../../tools/obsidian-cdp/shot.js");
        // Die Stelle zeigen, um die es geht: Statuszeile und Beschriftung in der Mitte des (scrollenden) Rumpfs.
        await cdp.evaluate(`document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-status")?.scrollIntoView({ block: "center" }); await new Promise((r) => setTimeout(r, 400)); return true;`);
        const box = await boxOf(cdp, ".okit-prompt-panel-host", 4);
        if (box) { mkdirSync(shotDir11, { recursive: true }); writeFileSync(join(shotDir11, "pp11-endlage.png"), await capture(cdp, box, 2)); }
      }
      if (sizeBefore) await cdp.evaluate(`const w = window.require("electron").remote.getCurrentWindow(); w.setSize(${sizeBefore[0] ?? 1024}, ${sizeBefore[1] ?? 800}); await new Promise((r) => setTimeout(r, 700)); return true;`).catch(() => undefined);
      if (geo === null || !second.reached) {
        ppRecord("PP11", T.PP11, false, `Vorbereitung unvollständig: Erzeugen ${clickedCreate ? (first.reached ? "ok" : "ohne zweite Vorbedingung") : "Klick fehlt"}, Verfeinern ${clickedRefine ? (second.reached ? "ok" : `nicht fertig (Runden ${second.state?.rounds ?? "?"}, Diff ${second.state?.diff.length ?? "?"}, Status „${second.state?.status ?? ""}“)`) : "Klick fehlt"}, Geometrie ${geo ? "gelesen" : "nicht lesbar"}`);
      } else {
        const inWindow = geo.buttons.every((b) => b.top >= 0 && b.bottom <= geo.innerH);
        const inPanel = geo.buttons.every((b) => b.top >= geo.panel.top - 1 && b.bottom <= geo.panel.bottom + 1);
        const [sl, st, sr, sb] = geo.statusRect as [number, number, number, number];
        const [cl, ct, cr, cb] = geo.captionRect as [number, number, number, number];
        const overlap = sl < cr && cl < sr && st < cb && ct < sb;
        // Die Statuszeile bleibt in der Box des Streams (sonst ragt sie in die Nachbarn, auch wenn die Beschriftung gerade frei ist).
        const statusInStream = sb <= (geo.streamRect[3] ?? 0) + 1;
        ppRecord(
          "PP11",
          T.PP11,
          inWindow && inPanel && !overlap && statusInStream && geo.streamH > 60,
          `Fensterhöhe ${geo.innerH} px · ${geo.buttons.map((b) => `${b.name} ${b.top.toFixed(0)}–${b.bottom.toFixed(0)}`).join(", ")} (Rumpf sichtbar ${geo.panel.top.toFixed(0)}–${geo.panel.bottom.toFixed(0)}; im Fenster: ${inWindow}, im Rumpf: ${inPanel}) · Knopfzeile ${geo.sticky} · Rumpf scrollbar: ${geo.scrollable} · Statuszeile ${[st, sb].map((v) => v.toFixed(0)).join("–")} gegen Beschriftung ${[ct, cb].map((v) => v.toFixed(0)).join("–")}: ${overlap ? "ÜBERLAGERT" : "getrennt"} · in der Box des Streams (Unterkante ${geo.streamRect[3]?.toFixed(0)}): ${statusInStream} · Stream ${geo.streamH.toFixed(0)} px (erwartet > 60) · Runden ${second.state?.rounds}, Diff-Zeilen ${second.state?.diff.length}`,
        );
      }
    }

    // --- PP13–PP17. Stream-Bereich im Prompt-Panel: Folge-Regel, Kontrolle, Denkblock live, Wiederaufnahme --------------------
    // Gemessen mit `messeFolge` der Bruecke (README § Folge-Messung): der scrollende Rumpf (`.okit-stream-body`) ist durch
    // `.okit-prompt-panel-stream .okit-stream-body { max-height: 14em }` begrenzt. Die Gueltigkeit steht im Urteil der Bruecke (Ueberlauf >= 80 px, mindestens
    // 3 Staende, Vorbedingung „Bereich folgte vor der Stoerung“); sonst „nichts gemessen“ (CORE-TEST-22).
    {
      const namen = { PP14: T.PP14, PP16: T.PP16, PP13: T.PP13, PP17: T.PP17 };
      const nichts = (ids: (keyof typeof namen)[], grund: string): void => { for (const id of ids) ppNothing(id, namen[id], grund); };
      const eintragen = (id: "PP13" | "PP14" | "PP16" | "PP17", teil: "kontrolle" | "folge" | "wiederaufnahme", e: Awaited<ReturnType<typeof messeFolge>>): void => {
        ppDone.add(id);
        zeichneFolge(bilanz, { [teil]: `${id}. ${namen[id]}` }, e);
      };
      // PP14 + PP15: Kontrolle mit tokengrossen Stuecken und Denk-Text.
      const control = await ppStromMessen(cdp, sub, { kontrolle: true, stoerung: false, wiederaufnahme: false });
      if (control === null) {
        nichts(["PP14"], "das Panel öffnete nicht");
        ppNothing("PP15", T.PP15, "das Panel öffnete nicht");
      } else {
        eintragen("PP14", "kontrolle", control.ergebnis);
        // PP15: der Denk-Text steht vor dem Inhalt, ist offen, sichtbar und waechst waehrend des Stroms.
        const distinct = new Set(control.reasoning.map((x) => x.rl)).size;
        if (distinct < 2) {
          ppNothing("PP15", T.PP15, `der Denk-Text wuchs höchstens ${distinct}-mal (Reasoning-Feld kam nicht an oder zu kurz)`);
        } else {
          const open = control.reasoning.every((x) => x.open);
          const visible = control.reasoning.every((x) => x.vis);
          ppRecord("PP15", T.PP15, open && visible, `${distinct} Wachstumsstände (${control.reasoning[0]?.rl}→${control.reasoning[control.reasoning.length - 1]?.rl} Zeichen) · geöffnet: ${open} · sichtbar: ${visible}`);
        }
      }
      // PP16: dieselbe Kontrolle mit absatzgrossen Stuecken (Befund kuro-w20).
      const paragraph = await ppStromMessen(cdp, sub, { kontrolle: true, stoerung: false, wiederaufnahme: false }, PP_STREAM_PARAGRAPH);
      if (paragraph === null) nichts(["PP16"], "das Panel öffnete nicht");
      else eintragen("PP16", "kontrolle", paragraph.ergebnis);
      // PP13 + PP17: Stoerung (scrollTop = 0), danach darf der Bereich nicht wieder zum Ende springen; steht der Nutzer wieder
      // unten, folgt er wieder. Laengerer Strom, weil die dritte Phase Staende braucht.
      const disturbed = await ppStromMessen(cdp, sub, { kontrolle: false, stoerung: true, wiederaufnahme: true }, PP_STREAM_LANG);
      if (disturbed === null) nichts(["PP13", "PP17"], "das Panel öffnete nicht");
      else {
        eintragen("PP13", "folge", disturbed.ergebnis);
        eintragen("PP17", "wiederaufnahme", disturbed.ergebnis);
      }
    }

    // --- PP18. Gemma 4 ohne Öffner (Welle 23, Gegenprobe zu `onContentReset`) -----------------------------------------
    // Gemma 4 auf LM Studio schreibt das Denken OHNE Öffner in `content` und beendet es mit `<channel|>`; die Antwort folgt. Der Stub
    // streamt genau das. Gemessen wird der Antwortbereich MITTEN im Strom (am Ende setzt das Ergebnis den Text neu) und der Ausgang:
    // auf dem alten Pin (code-kit 0.27.1) kennt der Trenner das Kanalende nicht, die Antwort bleibt Denktext + JSON und das Panel meldet
    // einen Fehler; mit 0.27.2 ohne `onContentReset` bliebe der Denktext bis zum Ende im Antwortbereich stehen.
    {
      const GEDANKE = "Ich wäge erst die Maße ab und rechne dann die Beine nach.";
      const antwort = ppStreamAnswer(6);
      const dritt = Math.ceil(antwort.length / 3);
      // Das Modell der Ersatz-Zeile heisst hier wie Gemma 4: der Kit-Client erkennt das Kanalformat am Modellnamen.
      const setzeModell = (m: string): Promise<unknown> => cdp.evaluate(`
        const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
        plugin.settings.endpoints = plugin.settings.endpoints.map((e) => (e.id === ${JSON.stringify(PP_ENDPOINT_ID)} ? { ...e, model: ${JSON.stringify(m)} } : e));
        plugin.llm.invalidate();
        return true;`);
      await setzeModell("google/gemma-4-e4b");
      try {
      if (!(await ppOpenFresh(cdp))) {
        ppNothing("PP18", T.PP18, "das Panel öffnete nicht");
      } else {
        await ppType(cdp, PP_CREATE_PROMPT);
        sub.queue({ stuecke: [GEDANKE.slice(0, 20), GEDANKE.slice(20) + "<channel|>", antwort.slice(0, dritt), antwort.slice(dritt, 2 * dritt), antwort.slice(2 * dritt)], takt: 700 });
        const clicked = await ppClick(cdp, ".okit-prompt-panel-send");
        const mid = await pollUntil<string>(cdp, `
          const t = document.querySelector(".okit-prompt-panel-host .okit-stream-tail")?.textContent ?? "";
          return t.includes('"parts"') && !t.includes('"Teil-6"') ? t : null;`, 20_000, 50);
        const reasoning = await cdp.evaluate<string>(`return document.querySelector(".okit-prompt-panel-host .okit-stream-reasoning > pre")?.textContent ?? "";`);
        // Sichtbare Folge (Regel 12): mit SMOKE_SHOT_DIR schreibt der Punkt den Antwortbereich mit dem Denkblock als PNG.
        const shotDir = process.env.SMOKE_SHOT_DIR;
        if (shotDir && typeof mid === "string") {
          const { boxOf, capture } = await import("../../../tools/obsidian-cdp/shot.js");
          const box = await boxOf(cdp, ".okit-prompt-panel-host .okit-prompt-panel-stream", 12);
          if (box) { mkdirSync(shotDir, { recursive: true }); writeFileSync(join(shotDir, "pp18-gemma-denkblock.png"), await capture(cdp, box, 2)); }
        }
        const run = await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 40_000, 300);
        ppRecord(
          "PP18",
          T.PP18,
          clicked && typeof mid === "string" && !mid.includes("wäge") && !mid.includes("channel") && reasoning.includes("wäge") && run.state?.phase === "ok",
          `mitten im Strom „${String(mid ?? "").slice(0, 50)}“ · Denkblock „${reasoning.slice(0, 40)}“ · Status ${run.state?.phase ?? "?"}: „${run.state?.status ?? ""}“`,
        );
      }
      } finally {
        await setzeModell(PP_MODEL);
      }
    }

    // --- PP19. Lange Zeile im Antwortbereich (Task „lange JSON-Zeile im Antwort-Tail wird rechts abgeschnitten“) ------
    // Bild pp11-endlage (Welle 23): die JSON-Antwort lief rechts aus dem Panel. Der Strom traegt eine Zeile ohne Leerzeichen
    // (mehr als die Panelbreite); gemessen wird MITTEN im Strom im Tail: jeder Nachfahre des Streams endet in dessen Box, der Rumpf
    // hat keinen waagerechten Ueberlauf. Ohne lange Zeile im Tail ist der Punkt „nichts gemessen“ (CORE-TEST-22).
    {
      const LANG = "L".repeat(400);
      const antwort = ppStreamAnswer(6);
      const haelfte = Math.ceil(antwort.length / 2);
      if (!(await ppOpenFresh(cdp))) {
        ppNothing("PP19", T.PP19, "das Panel öffnete nicht");
      } else {
        await ppType(cdp, PP_CREATE_PROMPT);
        sub.queue({ stuecke: [antwort.slice(0, haelfte), LANG, antwort.slice(haelfte)], takt: 900 });
        const clicked = await ppClick(cdp, ".okit-prompt-panel-send");
        const wide = await pollUntil<{ over: number; scrollX: number; worst: string }>(cdp, `
          const stream = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-stream");
          const tail = stream?.querySelector(".okit-stream-tail");
          if (!stream || !tail || !(tail.textContent || "").includes(${JSON.stringify(LANG)})) return null;
          const sr = stream.getBoundingClientRect();
          let over = 0, worst = "";
          for (const el of stream.querySelectorAll("*")) {
            const b = el.getBoundingClientRect();
            if (b.width === 0 && b.height === 0) continue;
            if (b.right - sr.right > over) { over = b.right - sr.right; worst = String(el.className || el.tagName); }
          }
          const body = stream.querySelector(".okit-stream-body");
          return { over, scrollX: body ? body.scrollWidth - body.clientWidth : -1, worst };`, 20_000, 50);
        const shotDir19 = process.env.SMOKE_SHOT_DIR;
        if (shotDir19 && wide !== null) {
          const { boxOf, capture } = await import("../../../tools/obsidian-cdp/shot.js");
          const box = await boxOf(cdp, ".okit-prompt-panel-host .okit-prompt-panel-stream", 12);
          if (box) { mkdirSync(shotDir19, { recursive: true }); writeFileSync(join(shotDir19, "pp19-lange-zeile.png"), await capture(cdp, box, 2)); }
        }
        await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 40_000, 300);
        if (!clicked || wide === null) ppNothing("PP19", T.PP19, clicked ? "die lange Zeile erschien nie im Tail" : "Klick auf Erzeugen fehlt");
        else ppRecord("PP19", T.PP19, wide.over <= 1 && wide.scrollX <= 1, `Zeile von ${LANG.length} Zeichen im Tail · ragt ${wide.over.toFixed(0)} px über die Box${wide.over > 1 ? ` (${wide.worst})` : ""} · waagerechter Überlauf des Rumpfs ${wide.scrollX} px`);
      }
    }

    // --- PP20. Denkblock kopierbar (obsidian-kit 0.63.0, Task „Denkblock kopierbar“) ----------------------------------
    // Gegenprobe VOR dem Denken: ohne Denk-Text gibt es keinen Knopf. Danach streamt der Stub einen Denk-Text mit Marke; gemessen werden
    // Knopf (aria-label), Zwischenablage (Electron-Clipboard, der vorherige Inhalt wird zurueckgeschrieben), Quittung am Knopf (`is-copied`)
    // und der Zustand des `<details>` vor/nach dem Klick (der Klick darf den Block nicht umklappen).
    {
      const MARKE = "Kopierprobe-W24";
      const DENKEN = `${MARKE}: erst die Platte, dann vier Beine, dann die Masse nachrechnen.`;
      if (!(await ppOpenFresh(cdp))) {
        ppNothing("PP20", T.PP20, "das Panel öffnete nicht");
      } else {
        const vorher = await cdp.evaluate<number>(`return document.querySelectorAll(".okit-prompt-panel-host .okit-stream-reasoning-copy").length;`);
        sub.reasoning = DENKEN;
        await ppType(cdp, PP_CREATE_PROMPT);
        const clicked = await ppClick(cdp, ".okit-prompt-panel-send");
        // Gueltig ist die Messung, sobald der Denk-Text im Block steht; fehlt der Knopf DANN, ist das der Befund (rot), nicht „nichts gemessen“.
        const knopf = await pollUntil<{ label: string | null; offen: boolean }>(cdp, `
          const d = document.querySelector(".okit-prompt-panel-host .okit-stream-reasoning");
          if (!d || !(d.querySelector("pre")?.textContent ?? "").includes(${JSON.stringify(MARKE)})) return null;
          const b = d.querySelector(".okit-stream-reasoning-copy");
          return { label: b ? (b.getAttribute("aria-label") ?? "") : null, offen: d.open };`, 20_000, 100);
        await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 40_000, 300);
        sub.reasoning = "";
        if (!clicked || knopf === null) {
          ppNothing("PP20", T.PP20, clicked ? "der Denk-Text erschien nicht im Block" : "Klick auf Erzeugen fehlt");
        } else {
          // Die Messung selbst ist die der Brücke (`messeDenkblockKopierbar`, seit Welle 25 zentral, vorher hier lokal): genau ein writeText, der Kopierte ist der Anfang
          // des Blocks und enthält die Marke, der Block klappt nicht um, der Knopf quittiert und trägt ein aria-label, und die Gegenprobe (writeText abgelehnt, keine
          // Quittung). Neu: aria-label ist Pflicht; die Gegenprobe steht als PP26. Lokal bleibt die Vorbedingung „vor dem Denken kein Knopf“.
          // Das Hauptfenster muss das aktive Dokument sein: gemessen 2026-10-23, `activeDocument !== document` ließ die Aufzeichnung an `navigator.clipboard` ins Leere laufen (0× writeText bei quittierendem Knopf).
          await schliesseEinstellungen(cdp);
          const u = await messeDenkblockKopierbar(cdp, { block: ".okit-prompt-panel-host .okit-stream-reasoning", knopf: ".okit-prompt-panel-host .okit-stream-reasoning-copy", enthaelt: MARKE, erwartetKnopf: true });
          if (u.kopie.urteil !== "gruen") {
            const diag = await cdp.evaluate<string>(`
              const c = navigator.clipboard;
              const knoepfe = document.querySelectorAll(".okit-stream-reasoning-copy").length;
              const bloecke = document.querySelectorAll(".okit-stream-reasoning").length;
              const k = document.querySelector(".okit-prompt-panel-host .okit-stream-reasoning-copy");
              return JSON.stringify({ eigene: Object.getOwnPropertyNames(c), activeGleich: typeof activeWindow !== "undefined" && activeWindow.navigator.clipboard === c, knoepfe, bloecke, knopfImPanel: !!k, docGleich: typeof activeDocument !== "undefined" && activeDocument === document });`).catch((e: Error) => `Diagnose fehlgeschlagen: ${e.message}`);
            u.kopie = { urteil: u.kopie.urteil, detail: `${u.kopie.detail} · Diagnose ${diag}` };
          }
          if (u.kopie.urteil === "gruen" && vorher !== 0) u.kopie = { urteil: "rot", detail: `Knöpfe vor dem Denken: ${vorher} (erwartet 0) · ${u.kopie.detail}` };
          else if (u.kopie.urteil === "gruen") u.kopie = { urteil: "gruen", detail: `Knöpfe vor dem Denken: ${vorher} · ${u.kopie.detail}` };
          zeichneDenkblock(
            { record: (n, ok, d) => ppRecord(n === T.PP26 ? "PP26" : "PP20", n, ok, d ?? ""), unmeasured: (n, why) => ppNothing(n === T.PP26 ? "PP26" : "PP20", n, why) },
            { kopie: T.PP20, gegen: T.PP26 },
            u,
          );
        }
      }
    }

    // --- PP21–PP25. Pflichtpunkte § 3a (Baustein `pflichtpunkte` der Bruecke, Vorbild lingotuner) --------------------
    // (a) Fokus-Erhalt, (b) Erreichbarkeit. Das Panel braucht fuer (b) eine Runde (Apply/Discard sind sonst `disabled`, aber vorhanden; der
    // Stop-Knopf ist im Ruhezustand versteckt und steht deshalb nicht in der Liste). Der Ueberlauf-Rumpf ist der Hub-Panel-Rumpf; gefuellt
    // wird die Diff-Liste (normaler Fluss, laesst den Rumpf wachsen). Ob die Gegenprobe in DIESEM Layout rot werden kann, entscheidet die Messung.
    {
      const pflicht = (id: (typeof PP_IDS)[number], u: PflichtTeilurteil): void =>
        zeichnePflicht({ record: (_n, ok, d) => ppRecord(id, T[id], ok, d ?? ""), unmeasured: (_n, why) => ppNothing(id, T[id], why) }, T[id], u);
      if (!(await ppOpenFresh(cdp))) {
        for (const id of ["PP21", "PP22", "PP23", "PP24", "PP25"] as const) ppNothing(id, T[id], "das Panel öffnete nicht");
      } else {
        const FELD = ".okit-prompt-panel-input";
        console.log(`  PP21 Feld vor der Messung: ${await cdp.evaluate<string>(`
          const el = document.querySelector(${JSON.stringify(FELD)});
          if (!el) return "kein Feld";
          const r = el.getBoundingClientRect();
          const a = document.activeElement;
          return JSON.stringify({ tag: el.tagName, disabled: el.disabled === true, readOnly: el.readOnly === true, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], aktivVorher: a ? (a.className || a.tagName) : null, fensterFokus: document.hasFocus() });
        `)}`);
        pflicht("PP21", await messeFokusErhalt(cdp, { selector: FELD }));
        pflicht("PP22", await gegenprobeFokus(cdp, { selector: FELD }));
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        const runde = await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" && st.rounds === 1, 40_000, 300);
        if (!runde.reached) {
          for (const id of ["PP23", "PP24", "PP25"] as const) ppNothing(id, T[id], "die Vorbedingung (eine fertige Runde im Panel) kam nicht zustande");
        } else {
          await bildUndBreite(cdp, "pp23-panel-mit-runde.png", ".okit-prompt-panel-host");
          const rumpf = ".okit-prompt-panel-host";
          const opts = {
            selektoren: [".okit-prompt-panel-input", ".okit-prompt-panel-send", ".okit-prompt-panel-accept", ".okit-prompt-panel-discard", ".okit-prompt-panel-new"],
            fuelle: { in: ".okit-prompt-panel-changes" },
            ueberlauf: rumpf,
            erforderlich: [".okit-prompt-panel-input", ".okit-prompt-panel-send", ".okit-prompt-panel-accept", ".okit-prompt-panel-discard"],
          };
          pflicht("PP23", await messeErreichbarkeit(cdp, opts));
          pflicht("PP24", await mitHoehe<PflichtTeilurteil>(cdp, { element: ".workspace-leaf", enthaelt: ".okit-prompt-panel-host", hoehe: 420 }, async () => {
            const teil = await messeErreichbarkeit(cdp, opts);
            // Sprachprobe: das Panel in der gedrückten Lage (420 px) als Bild, nur mit SMOKE_SHOT_DIR (auf Deutsch deckte die klebende Fußzeile Eingabe und Senden-Knopf).
            await bildUndBreite(cdp, "pp24-kurzes-panel.png", ".okit-prompt-panel-host");
            return teil;
          }));
          const gegen = await gegenprobeErreichbarkeit(cdp, { selektoren: opts.selektoren, rollbereich: rumpf, fuelle: opts.fuelle });
          // Gemessen (Welle 24): in diesem Layout sitzen Eingabe, Senden und Neu oben im Rumpf und Apply/Discard in der Knopfzeile, die unten
          // klebt (`position: sticky`). Ohne Rollbalken bleibt jedes erreichbar, die Gegenprobe kann hier nie rot werden — „nicht anwendbar“ (skipped),
          // nicht gruen; PP23/PP24 tragen die Erreichbarkeit, die Fuelle belegt der Ueberlauf (Rumpf 3829 px in 685 px).
          if (gegen.urteil === "rot" && gegen.detail.startsWith("overflow:hidden, aber alle")) {
            ppDone.add("PP25");
            skipped(`PP25. ${T.PP25}`, `in dieser Lage nicht anwendbar: Bedienelemente stehen oben bzw. in der klebenden Knopfzeile, ohne Rollbalken bleiben alle erreichbar (${gegen.detail})`);
          } else pflicht("PP25", gegen);
        }
      }
    }

    // --- PP27–PP30. Modellzeile (Kit model-bar, Welle 27) ----------------------------------------------------
    // Der Ersatz-Endpunkt nennt zwei Modelle. Gemessen wird am echten DOM des Panels, nicht an der View.
    {
      const readBar = (): Promise<{ bars: number; options: string[]; value: string; label: string | null; announce: string; selDisabled: boolean; refreshDisabled: boolean; toggles: number; toggleInBar: number }> =>
        cdp.evaluate(`
          const root = document.querySelector(".okit-prompt-panel-host");
          const bars = root ? [...root.querySelectorAll(".okit-model-bar")] : [];
          const sel = bars[0]?.querySelector(".okit-model-bar-select");
          return {
            bars: bars.length,
            options: sel ? [...sel.options].map((o) => o.textContent ?? "") : [],
            value: sel?.value ?? "",
            label: sel?.getAttribute("aria-label") ?? null,
            announce: bars[0]?.querySelector(".okit-model-bar-status")?.textContent ?? "",
            selDisabled: !!sel?.disabled,
            refreshDisabled: !!bars[0]?.querySelector(".okit-model-bar-refresh")?.disabled,
            toggles: root?.querySelectorAll(".okit-thinking-control select:not(.is-measuring)").length ?? 0,
            toggleInBar: bars[0]?.querySelectorAll(".okit-thinking-control select:not(.is-measuring)").length ?? 0,
          };
        `);
      const choose = (value: string): Promise<boolean> =>
        cdp.evaluate<boolean>(`
          const sel = document.querySelector(".okit-prompt-panel-host .okit-model-bar .okit-model-bar-select");
          if (!sel) return false;
          sel.value = ${JSON.stringify(value)};
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        `);
      const withoutMessages = (b: Record<string, unknown> | undefined): string => JSON.stringify(Object.fromEntries(Object.entries(b ?? {}).filter(([k]) => k !== "messages")));
      const vorherThinking = await cdp.evaluate<string>(`return JSON.stringify(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.request);`);
      try {
        await cdp.evaluate(`await app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].llm.setModel(${JSON.stringify(PP_MODEL)}); return true;`);
        if (!(await ppOpenFresh(cdp))) {
          for (const id of ["PP27", "PP28", "PP29", "PP30"] as const) ppNothing(id, T[id], "das Panel öffnete nicht");
        } else {
          // PP27 — vor dem Klick gibt es keine Ansage (Gegenprobe: die Zahl kommt vom Klick, nicht von einem alten Stand).
          const before = await readBar();
          await pollState(cdp, `const s = document.querySelector(".okit-prompt-panel-host .okit-model-bar .okit-model-bar-select"); return { n: s ? [...s.options].filter((o) => (o.textContent ?? "").startsWith("smoke-") || (o.textContent ?? "").startsWith("qwen3.8-smoke")).length : 0 };`, (x: { n: number }) => x.n >= 2, 8_000, 250);
          // Diagnose (k9d3): jeden Wechsel der Ansage mit Zeit mitschreiben (MutationObserver), dazu die Zahl der Endpunkte, die die Zeile kennt.
          await cdp.evaluate(`
            const z = document.querySelector(".okit-prompt-panel-host .okit-model-bar-status");
            const log = (window.__k9d3ansage = { t0: performance.now(), wechsel: [], eps: (app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings.endpoints ?? []).length });
            if (z) new MutationObserver(() => log.wechsel.push([Math.round(performance.now() - log.t0), z.textContent])).observe(z, { childList: true, characterData: true, subtree: true });
            return !!z;
          `);
          await ppClick(cdp, ".okit-model-bar-refresh");
          // Seit obsidian-kit 0.88.0 nennt die Ansage bei Endpunktgruppen alle Modelle aller Endpunkte: „2 models in 1 endpoint loaded“ (sonst „2 models loaded“).
          await pollState(cdp, `const z = document.querySelector(".okit-prompt-panel-host .okit-model-bar-status"); return { t: z ? z.textContent.trim() : "" };`, (x: { t: string }) => (smokeDe ? /^2 Modelle?( in 1 Endpunkt)? geladen/ : /^2 models?( in 1 endpoint)? loaded/).test(x.t), 6_000, 250);
          console.log(`  PP27 Ansage-Verlauf: ${await cdp.evaluate<string>(`return JSON.stringify(window.__k9d3ansage ?? null);`)}`);
          const bar = await readBar();
          const modelOptions = bar.options.filter((o) => o === PP_MODEL || o === PP_MODEL_B);
          ppRecord(
            "PP27",
            T.PP27,
            bar.bars === 1 && modelOptions.length === 2 && bar.options.some((o) => (smokeDe ? /^Automatisch/ : /^Automatic/).test(o)) && !!bar.label && (smokeDe ? /^2 Modelle( in 1 Endpunkt)? geladen/ : /^2 models( in 1 endpoint)? loaded/).test(bar.announce.trim()) && before.announce.trim() === "",
            `${bar.bars} Zeile, Einträge ${JSON.stringify(bar.options)}, Name „${bar.label ?? ""}“, Ansage nach dem Klick „${bar.announce.trim()}“ (davor „${before.announce.trim()}“, Gegenprobe: leer)`,
          );

          // PP28 — Anfrage mit dem Zeilen-Modell A, Wechsel auf B, Anfrage mit B (der Stub schneidet den Body mit).
          const n0 = sub.bodies.length;
          await ppType(cdp, PP_CREATE_PROMPT);
          await ppClick(cdp, ".okit-prompt-panel-send");
          await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 30_000, 400);
          const modelA = (sub.bodies[n0] as { model?: string } | undefined)?.model;
          await choose(PP_MODEL_B);
          const inUse = await pollState(cdp, `const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; return { m: p.llm.modelInUse() };`, (x: { m: string }) => x.m === PP_MODEL_B, 6_000, 250);
          const n1 = sub.bodies.length;
          await ppType(cdp, PP_CREATE_PROMPT);
          await ppClick(cdp, ".okit-prompt-panel-send");
          await pollState<PpState>(cdp, PP_READ, (st) => (st.phase === "ok" || st.phase === "error") && sub.bodies.length > n1, 30_000, 400);
          const modelB = (sub.bodies[n1] as { model?: string } | undefined)?.model;
          ppRecord(
            "PP28",
            T.PP28,
            inUse.reached && modelA === PP_MODEL && modelB === PP_MODEL_B,
            `Anfrage vor dem Wechsel „${modelA ?? "keine"}“ (Gegenprobe: Modell A „${PP_MODEL}“), nach dem Wechsel „${modelB ?? "keine"}“ (erwartet „${PP_MODEL_B}“); modelInUse ${inUse.reached ? "gewechselt" : "NICHT gewechselt"}`,
          );

          // PP29 — Denk-Steuerung in der Zeile; ein Klick schaltet, und der nächste Body unterscheidet sich vom vorigen (nur Denk-Felder dürfen es sein).
          const barT = await readBar();
          const level0 = await cdp.evaluate<string>(`const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; return p.settings.request.thinking?.structured ?? "off";`);
          // Seit obsidian-kit 0.88.0 ist die Denkstufe in der Zeile immer ein Dropdown mit den Stufen des Modells: eine andere Stufe wählen und `change` auslösen.
          const clickedToggle = await cdp.evaluate<boolean>(`
            const sel = document.querySelector(".okit-prompt-panel-host .okit-model-bar .okit-thinking-control select:not(.is-measuring)");
            if (!sel || sel.disabled) return false;
            const andere = [...sel.options].map((o) => o.value).find((v) => v !== sel.value);
            if (andere === undefined) return false;
            sel.value = andere;
            sel.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          `);
          const level1 = (await pollState(cdp, `const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; return { l: p.settings.request.thinking?.structured ?? "off" };`, (x: { l: string }) => x.l !== level0, 5_000, 250)).state?.l;
          const n2 = sub.bodies.length;
          await ppType(cdp, PP_CREATE_PROMPT);
          await ppClick(cdp, ".okit-prompt-panel-send");
          await pollState<PpState>(cdp, PP_READ, (st) => (st.phase === "ok" || st.phase === "error") && sub.bodies.length > n2, 30_000, 400);
          const bodyOff = withoutMessages(sub.bodies[n1]);
          const bodyOn = withoutMessages(sub.bodies[n2]);
          ppRecord(
            "PP29",
            T.PP29,
            barT.toggleInBar === 1 && barT.toggles === 1 && clickedToggle && level1 !== undefined && level1 !== level0 && bodyOn !== bodyOff,
            `Denk-Dropdown in der Zeile ${barT.toggleInBar}, im Panel insgesamt ${barT.toggles}; Stufe ${level0} → ${level1 ?? "unverändert"}; Body ohne messages vorher ${bodyOff} · nachher ${bodyOn}`,
          );

          // PP30 — Sperre: eine hängende Anfrage hält das Panel im Lauf.
          const free = await readBar();
          sub.hang = true;
          try {
            await ppType(cdp, PP_CREATE_PROMPT);
            await ppClick(cdp, ".okit-prompt-panel-send");
            const running = await pollState<PpState>(cdp, PP_READ, (st) => st.tail.length > 0 && st.stopVisible, 15_000, 250);
            const locked = await readBar();
            if (running.reached) await ppClick(cdp, ".okit-prompt-panel-stop");
            await pollState<PpState>(cdp, PP_READ, (st) => !st.stopVisible, 10_000, 250);
            const after = await readBar();
            ppRecord(
              "PP30",
              T.PP30,
              running.reached && !free.selDisabled && !free.refreshDisabled && locked.selDisabled && locked.refreshDisabled && !after.selDisabled && !after.refreshDisabled,
              `gesperrt (Dropdown/Neu laden): davor ${free.selDisabled}/${free.refreshDisabled} (Gegenprobe: frei), während der Anfrage ${locked.selDisabled}/${locked.refreshDisabled}${running.reached ? "" : " (Anfrage lief nicht an)"}, danach ${after.selDisabled}/${after.refreshDisabled}`,
            );
          } finally {
            sub.hang = false;
          }
        }
      } finally {
        await cdp.evaluate(`
          const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
          p.settings.request = JSON.parse(${JSON.stringify(vorherThinking)});
          await p.saveSettings();
          await p.llm.setModel(${JSON.stringify(PP_MODEL)});
          return true;
        `).catch(() => undefined);
      }
    }


    // --- PP32/PP33. Schließen mit Runden, schnelle Rundenwahl (K9 Etappe 3, Task 3.1 Step 2) ---------------------------
    // Am alten Stand (cd838ae) gemessen, am neuen Stand dieselben Punkte: PP32 erwartet die Rückfrage beim Schließen (Station 8),
    // PP33 die zuletzt gewählte Vorschau. Beide sind am alten Stand rot, wenn die Lesemessung des Plans stimmt.
    {
      const roundsOf = (c: Cdp): Promise<number> => ppRead(c).then((s) => s?.rounds ?? 0);
      const opened32 = await ppOpenFresh(cdp);
      let made = false;
      if (opened32) {
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        made = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1, 40_000, 300)).reached;
      }
      if (!made) {
        ppNothing("PP32", T.PP32, "keine Runde im Panel (Panel öffnete nicht oder Erzeugen schlug fehl)");
      } else {
        const dialogOf = (): Promise<{ text: string; buttons: string[] }> =>
          cdp.evaluate(`
            const modal = ${ppAll(".modal:not(.mod-settings)")}.find((m) => m.querySelector("button"));
            return { text: modal?.textContent?.trim() ?? "", buttons: [...(modal?.querySelectorAll("button") ?? [])].map((b) => (b.textContent ?? "").trim()) };
          `);
        // 1. Schließen wie ein Nutzer (Blatt lösen) und nach der Rückfrage sehen.
        await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}); return true;`);
        await sleepMs(1500);
        const dlg1 = await dialogOf();
        const asked = dlg1.buttons.length > 0;
        // 2. Escape (anderer Ausgang): behält.
        const esc = asked ? await schliesseDialog(cdp, { fristMs: 3000 }) : null;
        await sleepMs(500);
        await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); return true;`);
        await pollState<PpState>(cdp, PP_READ, (s) => s.send !== "", 10_000, 250);
        const keptRounds = await roundsOf(cdp);
        // 3. Schließen und „Verwerfen“ klicken.
        await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}); return true;`);
        await sleepMs(1500);
        const dlg2 = await dialogOf();
        const clickedDiscard = await cdp.evaluate<boolean>(`
          const b = ${ppAll(".modal button")}.find((x) => /^(discard|verwerfen)$/i.test((x.textContent ?? "").trim()));
          if (!b) return false;
          b.click();
          return true;
        `);
        await sleepMs(800);
        await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); return true;`);
        await pollState<PpState>(cdp, PP_READ, (s) => s.send !== "", 10_000, 250);
        const afterDiscard = await roundsOf(cdp);
        ppRecord(
          "PP32",
          T.PP32,
          asked && esc !== null && esc.geschlossen && keptRounds === 1 && dlg2.buttons.length > 0 && clickedDiscard && afterDiscard === 0,
          `Rückfrage nach dem Schließen: ${asked ? `ja „${dlg1.text.slice(0, 70)}“ [${dlg1.buttons.join(", ")}]` : "NEIN (kein Dialog)"} · Escape ${esc ? (esc.geschlossen ? "schloss den Dialog" : "ließ ihn offen") : "nicht versucht"} → Runden nach Wiederöffnen: ${keptRounds} (erwartet 1) · zweites Schließen fragt: ${dlg2.buttons.length > 0 ? "ja" : "NEIN"}, Verwerfen geklickt: ${clickedDiscard} → Runden danach: ${afterDiscard} (erwartet 0)`,
        );
      }

      // PP33: zwei Runden, dann die Vorschau von Runde 1 und 2 als Bildsignatur (langsam gewählt), dann schnell 1→2 und die Signatur am Ende.
      const opened33 = await ppOpenFresh(cdp);
      let two = false;
      if (opened33) {
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        const first = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1 && s.colors >= 3, 40_000, 300);
      if (!first.reached) console.log(`  Diagnose: erste Runde nicht erreicht, Stand: ${JSON.stringify(first.state)}`);
        if (first.reached) {
          await ppType(cdp, PP_REFINE_PROMPT);
          await ppClick(cdp, ".okit-prompt-panel-send");
          two = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 2 && s.diff.length > 0, 40_000, 300)).reached;
        }
      }
      if (!two) {
        ppNothing("PP33", T.PP33, "zwei Runden waren nicht herzustellen");
      } else {
        const SIG = `${SAMPLER} const c = document.querySelector(".okit-prompt-panel-preview canvas, .okit-prompt-panel-host canvas"); const s = c ? sample(c) : null; return s ? s.hash + ":" + s.colors : null;`;
        const pickRow = (n: number): string => `{ const rows = [...document.querySelectorAll(".okit-vlist-row")]; rows[${n}]?.click(); }`;
        const settleSig = async (): Promise<string | null> => {
          let last: string | null = null;
          let same = 0;
          for (let i = 0; i < 20 && same < 3; i++) {
            await sleepMs(400);
            const now = await cdp.evaluate<string | null>(SIG);
            same = now !== null && now === last ? same + 1 : 0;
            last = now;
          }
          return last;
        };
        await cdp.evaluate(`${pickRow(0)} return true;`);
        const ref1 = await settleSig();
        await cdp.evaluate(`${pickRow(1)} return true;`);
        const ref2 = await settleSig();
        const rowCount = await cdp.evaluate<number>(`return document.querySelectorAll(".okit-vlist-row").length;`);
        const runs: { sig: string | null; caption: string }[] = [];
        for (let i = 0; i < 6; i++) {
          // 1→2 in einem Zug (zwei Klicks im selben Tick): der Zeichner für Runde 1 läuft noch, wenn der für Runde 2 beginnt.
          await cdp.evaluate(`${pickRow(0)} ${pickRow(1)} return true;`);
          const sig = await settleSig();
          const caption = await cdp.evaluate<string>(`return document.querySelector(".okit-prompt-panel-preview-caption")?.textContent ?? "";`);
          runs.push({ sig, caption });
          // Gegenrichtung zur nächsten Runde (2→1 schnell), damit jede Runde von der anderen Seite beginnt.
          await cdp.evaluate(`${pickRow(1)} ${pickRow(0)} return true;`);
          await settleSig();
        }
        const wrong = runs.filter((r) => r.sig !== ref2).length;
        ppRecord(
          "PP33",
          T.PP33,
          ref1 !== null && ref2 !== null && ref1 !== ref2 && rowCount >= 2 && wrong === 0,
          `Zeilen der Rundenliste ${rowCount} · Bildsignatur Runde 1 ${ref1 ?? "?"}, Runde 2 ${ref2 ?? "?"}${ref1 === ref2 ? " (GLEICH: die Probe unterscheidet die Runden nicht)" : ""} · schnelle Wahl 1→2: ${runs.length - wrong} von ${runs.length} Läufen enden auf Runde 2 (${runs.map((r) => (r.sig === ref2 ? "2" : r.sig === ref1 ? "1" : "?")).join("")}), Beschriftung „${runs[0]?.caption ?? ""}“`,
        );
      }
    }


    // --- PP36/PP38/PP40/PP37. Sperren im Lauf, Lauf ohne Fenster, Statusleiste, Sperrgrund (K9 Etappe 3) ----------------
    {
      const barEntry = (): Promise<string | null> => cdp.evaluate<string | null>(`const e = document.querySelector(".status-bar .okit-prompt-panel-statusbar"); return e && !e.classList.contains("is-hidden") && e.style.display !== "none" ? (e.textContent ?? "") : null;`);
      const reader = (extra: string): Promise<Record<string, unknown> | null> => cdp.evaluate(`
        const root = document.querySelector(".okit-prompt-panel-host");
        if (!root) return null;
        const accept = [...root.querySelectorAll(".okit-prompt-panel-accept")];
        const view = app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)})[0]?.view;
        return { send: root.querySelector(".okit-prompt-panel-send")?.disabled, neu: root.querySelector(".okit-prompt-panel-new")?.disabled, accept: accept.map((b) => b.disabled), tail: root.querySelector(".okit-stream-tail")?.textContent ?? "", input: root.querySelector(".okit-prompt-panel-input")?.value ?? "", active: view?.state?.()?.rounds?.active ?? -1, rounds: view?.state?.()?.rounds?.rounds?.length ?? 0, ${extra} };
      `);
      // Zwei Runden vorbereiten, dann die dritte langsam fahren.
      let ready = await ppOpenFresh(cdp);
      if (ready) {
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        ready = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1, 40_000, 300)).reached;
      }
      if (ready) {
        await ppType(cdp, PP_REFINE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        ready = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 2, 40_000, 300)).reached;
      }
      if (!ready) {
        for (const id of ["PP36", "PP38", "PP40", "PP37"] as const) ppNothing(id, T[id], "zwei Runden waren nicht herzustellen");
      } else {
        // PP36, Lauf: die dritte Runde.
        const requestsBefore = sub.requests.length;
        await ppType(cdp, "Make the legs 5 cm thicker.");
        // Der Ersatz antwortet auf jedes Ändern mit derselben Aufzeichnung (Platte auf 0,925); nach Runde 2 ändert sie nichts mehr („The answer changes nothing“, k9d3 Lauf 5).
        // Die dritte Runde bekommt deshalb eine andere Änderung, in Stücken, damit der Lauf lange genug sichtbar bleibt.
        const dritteAntwort = JSON.stringify({ changes: [{ op: "change", name: "Platte", position: [0, 1.025, 0] }] });
        const stueck = Math.ceil(dritteAntwort.length / 5);
        sub.queue({ stuecke: Array.from({ length: 5 }, (_, i) => dritteAntwort.slice(i * stueck, (i + 1) * stueck)), takt: 500 });
        await ppClick(cdp, ".okit-prompt-panel-send");
        const running = await pollState<PpState>(cdp, PP_READ, (s) => s.stopVisible && s.tail.length > 0, 15_000, 150);
        const during = running.reached ? await reader("") : null;
        // Zweites Senden (Strg+Enter im Feld), Neu und Rundenwahl: alle wirkungslos im Lauf.
        await cdp.evaluate(`const ta = document.querySelector(".okit-prompt-panel-input"); ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); return true;`);
        await cdp.evaluate(`{ const rows = [...document.querySelectorAll(".okit-vlist-row")]; rows[0]?.click(); }  document.querySelector(".okit-prompt-panel-new")?.click(); return true;`);
        await sleepMs(300);
        const duringAfter = await reader("");
        const finished = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 3, 40_000, 300);
        await sleepMs(500);
        const after = await reader("");
        // Abbruch: der Text bleibt im Feld.
        await ppType(cdp, "Remove the legs.");
        await ppClick(cdp, ".okit-prompt-panel-send");
        await pollState<PpState>(cdp, PP_READ, (s) => s.stopVisible, 10_000, 100);
        await ppClick(cdp, ".okit-prompt-panel-stop");
        await sleepMs(600);
        const aborted = await reader("");
        const extraRequests = sub.requests.length - requestsBefore;
        const locks = during !== null && during["send"] === true && during["neu"] === true && (during["accept"] as boolean[]).every(Boolean) && String(during["tail"]).length > 0;
        const unchanged = duringAfter !== null && duringAfter["active"] === 1 && duringAfter["rounds"] === 2; // active zählt ab 0: zwei Runden, die zweite aktiv = 1; ein Klick auf Runde 1 ergäbe 0
        console.log(`  PP36 Rohwerte: nachErfolg=${JSON.stringify(after)} · nachAbbruch=${JSON.stringify(aborted)} · fertig=${finished.reached} · Stand=${JSON.stringify({ phase: finished.state?.phase, status: finished.state?.status, rounds: finished.state?.rounds })}`);
        ppRecord(
          "PP36",
          T.PP36,
          locks && unchanged && finished.reached && after !== null && after["tail"] === "" && after["input"] === "Make the legs 5 cm thicker." && aborted !== null && aborted["input"] === "Remove the legs." && extraRequests === 2,
          `im Lauf: Senden/Neu/Übernehmen gesperrt ${locks} · nach Strg+Enter, Klick auf Runde 1 und Neu: Runden ${duringAfter?.["rounds"] ?? "?"}, aktiv ${duringAfter?.["active"] ?? "?"} (erwartet 2 Runden, aktiv 1 = die zweite, Zählung ab 0) · Anfragen an den Ersatz: ${extraRequests} (erwartet 2: dritte Runde und der Abbruch-Lauf) · nach Erfolg: Rohantwort „${String(after?.["tail"] ?? "?").slice(0, 20)}“ (erwartet leer), Feld „${String(after?.["input"] ?? "?")}“ (erwartet: der gesendete Text bleibt, markiert) · nach Abbruch: Feld „${String(aborted?.["input"] ?? "?")}“ (erwartet der Text)`,
        );

        // PP38: ein Lauf ohne Fenster. Frisches Fenster (Runden verwerfen über den Halter), Lauf starten, Fenster schließen.
        await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}); const h = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost; h.startNew(); h.setDraft(""); return true;`);
        await sleepMs(400);
        await clearNotices(cdp);
        const closedBefore38 = sub.clientClosed;
        await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost.start(${JSON.stringify(PP_CREATE_PROMPT)}); return true;`);
        await sleepMs(700);
        const entryRunning = await barEntry();
        await pollState<{ running: boolean }>(cdp, `return { running: app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost.running() };`, (x) => !x.running, 40_000, 400);
        await sleepMs(500);
        const entryWaiting = await barEntry();
        const noticeText = await notices(cdp);
        await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); return true;`);
        const reopened = await pollState<PpState>(cdp, PP_READ, (s) => s.rounds === 1 && s.previewVisible, 15_000, 300);
        await sleepMs(500);
        const entryAfter = await barEntry();
        ppRecord(
          "PP38",
          T.PP38,
          entryRunning !== null && /running|läuft/i.test(entryRunning) && sub.clientClosed === closedBefore38 && entryWaiting !== null && /waiting|wartet/i.test(entryWaiting) && /ready|liegt vor/i.test(noticeText) && reopened.reached && entryAfter === null,
          `Eintrag im Lauf: „${entryRunning ?? "keiner"}“ · vom Server geschlossene Verbindungen: ${sub.clientClosed - closedBefore38} (erwartet 0) · Eintrag danach: „${entryWaiting ?? "keiner"}“ · Meldung: ${JSON.stringify(noticeText.slice(0, 120))} · beim Öffnen: ${reopened.reached ? "Runde und Vorschau da" : "keine Runde"}, Eintrag ${entryAfter === null ? "weg" : `„${entryAfter}“`}`,
        );

        // PP40: Schalter aus.
        await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}); const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]; p.promptHost.startNew(); p.promptHost.setStatusBarVisible(false); p.promptHost.start(${JSON.stringify(PP_CREATE_PROMPT)}); return true;`);
        await sleepMs(700);
        const offRunning = await barEntry();
        await pollState<{ running: boolean }>(cdp, `return { running: app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost.running() };`, (x) => !x.running, 40_000, 400);
        const offDone = await barEntry();
        await cdp.evaluate(`app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost.setStatusBarVisible(true); return true;`);
        await sleepMs(300);
        const onAgain = await barEntry();
        ppRecord("PP40", T.PP40, offRunning === null && offDone === null && onAgain !== null && /waiting|wartet/i.test(onAgain), `Schalter aus: im Lauf „${offRunning ?? "kein Eintrag"}“, nach dem Lauf „${offDone ?? "kein Eintrag"}“ · wieder an: „${onAgain ?? "keiner"}“`);

        // PP37: Sperrgrund. Das Fenster öffnen (die Runde wartet), alle Notizen schließen, dann Quellmodus und Lesemodus.
        await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); app.workspace.detachLeavesOfType("markdown"); return true;`);
        await sleepMs(1200);
        const hintRead = (): Promise<{ disabled: boolean; hint: string }> => cdp.evaluate(`
          const b = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-accept");
          const id = b?.getAttribute("aria-describedby");
          return { disabled: !!b?.disabled, hint: id ? (document.getElementById(id)?.textContent ?? "") : "" };
        `);
        const none = await hintRead();
        await openNote(cdp, SMOKE_NOTE_PP_BLANK, "# PP37 (automatisch erzeugt, wird nach dem Lauf gelöscht)\n", "source");
        await sleepMs(900);
        const source = await hintRead();
        await openNote(cdp, SMOKE_NOTE_PP_BLANK, "# PP37 (automatisch erzeugt, wird nach dem Lauf gelöscht)\n", "preview");
        await sleepMs(900);
        const reading = await hintRead();
        ppRecord(
          "PP37",
          T.PP37,
          none.disabled && none.hint.includes(PP37_NO_NOTE) && !source.disabled && source.hint === "" && reading.disabled && reading.hint.includes(PP37_READING),
          `ohne Notiz: gesperrt ${none.disabled}, Grund „${none.hint}“ · Quellmodus: gesperrt ${source.disabled}, Grund „${source.hint}“ (erwartet frei, leer) · Lesemodus: gesperrt ${reading.disabled}, Grund „${reading.hint}“`,
        );
      }
    }

    // --- PP41/PP35. Zielwechsel bei geschlossenem Fenster, offene .shapes-Ansicht vor dem Schreiben speichern (K9, Welle 37) ----------
    // PP41 belegt `main.ts`: das Abo des zuletzt bedienten Modells ruft `promptHost.offer` direkt, auch ohne offenes Fenster (K9 Review Focus 4; vorher
    // gingen Zielwechsel nur an offene Ansichten). Gemessen über den echten Weg: die .shapes-Datei öffnen, ihr Viewport meldet sich nach dem Zeichnen als bedient
    // (`touch` → `active.set` → `offer`), kein Aufruf von `offer` aus dem Treiber. Geöffnet wird danach wie über den Halter (`open` ohne Ziel), nicht über den
    // Befehl, der „neu“ anbietet.
    // PP35 belegt `prepare` (`saveOpenShapesViews`): Getipptes, das Obsidians Speicher-Verzögerung noch nicht auf die Platte gebracht hat, geht vor dem Schreiben
    // dorthin; sonst wird die Kette auf den alten Plattentext angewendet, und der Schnappschuss vor dem Überschreiben fehlt das Getippte.
    {
      const pluginJs = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
      const shapesBody = `${SHAPES_TABLE}\n`;
      const typedLine = "box PP35-Getippt size 0.1 0.1 0.1 at 0 1.5 0";
      const label = SMOKE_PP_SHAPES.replace(/\.shapes$/, "");
      const fileTarget = { kind: "file", path: SMOKE_PP_SHAPES, label };
      await cdp.evaluate(`${PP_CLOSE_DISCARDING} const h = ${pluginJs}.promptHost; h.startNew(); h.setDraft(""); await new Promise((r) => setTimeout(r, 300)); return true;`);
      // Die Rückfrage beim Schließen kann nach der Wartezeit von PP_CLOSE_DISCARDING erscheinen (Runde aus PP37); stehen geblieben deckt sie alles ab
      // (Lauf 4, Welle 37: `.modal-bg` unter dem Senden-Knopf). Abwarten, protokollieren, mit „Verwerfen“ schließen.
      const dialog = await pollState<{ text: string }>(cdp, `const m = ${ppAll(".modal:not(.mod-settings)")}[0]; return m ? { text: (m.textContent ?? "").trim().slice(0, 120) } : { text: "" };`, (x) => x.text !== "", 1500, 150);
      if (dialog.reached) {
        console.log(`  PP41 vorher: Dialog stand offen („${dialog.state?.text}“), wird verworfen`);
        await cdp.evaluate(`const b = ${ppAll(".modal button")}.find((x) => /^(discard|verwerfen)$/i.test((x.textContent ?? "").trim())); b?.click(); await new Promise((r) => setTimeout(r, 400)); return true;`);
        if (await cdp.evaluate<boolean>(`return ${ppAll(".modal:not(.mod-settings)")}.length > 0;`)) await schliesseDialog(cdp, { fristMs: 3000 });
        await cdp.evaluate(`const h = ${pluginJs}.promptHost; h.startNew(); h.setDraft(""); return true;`);
      }
      const vorher = await cdp.evaluate<{ kind: string; open: number }>(`return { kind: ${pluginJs}.promptHost.session().target.kind, open: app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}).length };`);
      const geoeffnet = await cdp.evaluate<string>(`
        let f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_PP_SHAPES)});
        if (f) await app.vault.modify(f, ${JSON.stringify(shapesBody)}); else f = await app.vault.create(${JSON.stringify(SMOKE_PP_SHAPES)}, ${JSON.stringify(shapesBody)});
        const leaf = app.workspace.getLeaf("tab");
        await leaf.openFile(f);
        app.workspace.setActiveLeaf(leaf, { focus: true });
        return leaf.view?.getViewType?.() ?? "?";
      `);
      // Bedient heißt im Plugin: OrbitControls melden „start“ (Ziehen), dann `touch` → `active.set` → Abo in `main.ts`. Öffnen allein bedient nicht
      // (gemessen Lauf 1, Welle 37: Ziel blieb „new“); ein Doppelklick auch nicht (`handleDoubleClick` meldet keine Interaktion).
      const canvasJs = `app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).find((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_PP_SHAPES)})?.view.containerEl.querySelector(".tdcb-shapes-model canvas")`;
      const canvasDa = await pollState<{ w: number }>(cdp, `const c = ${canvasJs}; return c ? { w: c.getBoundingClientRect().width } : null;`, (x) => x.w > 0, 15_000, 300);
      await cdp.evaluate(`if (!window.__ppFehler) { window.__ppFehler = []; const ce = console.error.bind(console); console.error = (...a) => { window.__ppFehler.push(a.map((x) => String(x && x.stack ? x.stack : x)).join(" ").slice(0, 300)); ce(...a); }; window.addEventListener("error", (e) => window.__ppFehler.push("onerror " + String(e.message).slice(0, 300))); window.addEventListener("unhandledrejection", (e) => window.__ppFehler.push("rejection " + String(e.reason && e.reason.stack ? e.reason.stack : e.reason).slice(0, 300))); } window.__ppFehler.length = 0; return true;`);
      // Echte Maus über CDP (vertrauenswürdige Pointer-Events mit echter pointerId): die synthetischen PointerEvents von `dragCanvas` lösten an dieser Ansicht
      // kein „start“ der OrbitControls aus (Lauf 3, Welle 37: danach kein aktives Modell).
      let gezogen: string | null = "kein sichtbarer Canvas in der Ansicht";
      if (canvasDa.reached) {
        const mitte = await cdp.evaluate<{ x: number; y: number; oben: string } | null>(`const c = ${canvasJs}; if (!c) return null; const r = c.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); const e = document.elementFromPoint(x, y); return { x, y, oben: e ? (e.tagName + "." + String(e.className).slice(0, 40)) : "nichts" };`);
        if (mitte === null) gezogen = "Canvas verschwand";
        else {
          await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: mitte.x, y: mitte.y, button: "left", buttons: 1, clickCount: 1 });
          for (let i = 1; i <= 6; i++) {
            await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mitte.x + i * 10, y: mitte.y, button: "left", buttons: 1 });
            await sleepMs(20);
          }
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: mitte.x + 60, y: mitte.y, button: "left", buttons: 0, clickCount: 1 });
          await sleepMs(300);
          gezogen = mitte.oben.startsWith("CANVAS") ? null : `unter der Mitte liegt ${mitte.oben}, nicht der Canvas`;
        }
      }
      const aktiv = await cdp.evaluate<string>(`const p = ${pluginJs}; const v = app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).find((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_PP_SHAPES)})?.view; const a = p.active.get(); return JSON.stringify({ aktiv: a ? (a.label?.() ?? "?") : null, istAnsicht: !!v && a === v.controller, ziel: v?.controller?.shapesTarget?.() ?? null, fehler: window.__ppFehler.slice(0, 3) });`);
      console.log(`  PP41 Rohwerte nach dem Ziehen: ${aktiv}`);
      const gehalten = await pollState<{ kind: string; path: string; open: number }>(
        cdp,
        `const t = ${pluginJs}.promptHost.session().target; return { kind: t.kind, path: t.path ?? "", open: app.workspace.getLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}).length };`,
        (x) => x.kind === "file" && x.path === SMOKE_PP_SHAPES,
        15_000,
        300,
      );
      await cdp.evaluate(`await ${pluginJs}.openPromptPanel(); return true;`);
      const gezeigt = await pollState<PpState>(cdp, PP_READ, (s) => s.send !== "" && s.target !== "", 10_000, 250);
      const zielText = gezeigt.state?.target ?? "";
      if (vorher.kind !== "new" || vorher.open !== 0 || geoeffnet !== SHAPES_VIEW_TYPE) {
        ppNothing("PP41", T.PP41, `Ausgangslage nicht hergestellt: Ziel vorher „${vorher.kind}“ (erwartet new), offene Fenster ${vorher.open} (erwartet 0), Ansicht der Datei „${geoeffnet}“ (erwartet ${SHAPES_VIEW_TYPE})`);
      } else {
        ppRecord(
          "PP41",
          T.PP41,
          gehalten.reached && gehalten.state?.open === 0 && gezeigt.reached && zielText.startsWith(sprache("Edit:", "Ändern:")) && zielText.includes(label),
          `Ziehen im Viewport: ${gezogen ?? "ok"} · Ziel im Halter danach: ${gehalten.reached ? `„${gehalten.state?.kind}“ ${gehalten.state?.path}, offene Fenster dabei ${gehalten.state?.open} (erwartet 0)` : `nicht angekommen (zuletzt „${gehalten.state?.kind ?? "?"}“)`} · Zielzeile des nächsten Fensters „${zielText}“ (erwartet „${sprache("Edit:", "Ändern:")} … ${label}“)`,
        );
      }

      // PP35: das Fenster auf die Datei (wie der Knopf der Ansicht), eine Runde, dann in der Ansicht tippen und sofort übernehmen.
      await cdp.evaluate(`await ${pluginJs}.openPromptPanel(${JSON.stringify(fileTarget)}); return true;`);
      let runde = false;
      let rundeStand = "Fenster stand nicht im Bild";
      if (await ppWaitPanelInside(cdp)) {
        const getippt0 = await ppType(cdp, PP_REFINE_PROMPT);
        const unterKnopf = await cdp.evaluate<string>(`const b = document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-send"); if (!b) return "kein Knopf"; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e === b || b.contains(e) ? "Knopf" : (e ? e.tagName + "." + String(e.className).slice(0, 60) : "nichts");`);
        const geklickt0 = await ppClick(cdp, ".okit-prompt-panel-send");
        console.log(`  PP35 vor dem Senden: unter dem Knopf liegt ${unterKnopf}`);
        const r = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1 && !s.applyDisabled, 40_000, 300);
        runde = r.reached;
        const fehler = await cdp.evaluate<string[]>(`return (window.__ppFehler ?? []).slice(0, 4);`);
        rundeStand = `Fehler im Renderer ${JSON.stringify(fehler)}, Anfragen am Ersatz ${sub.requests.length}, `;
        rundeStand += `Auftrag getippt ${getippt0}, Senden geklickt ${geklickt0}, Stand ${JSON.stringify({ phase: r.state?.phase, status: r.state?.status, target: r.state?.target, rounds: r.state?.rounds, applyDisabled: r.state?.applyDisabled, sendDisabled: r.state?.sendDisabled })}`;
      }
      if (!runde) {
        ppNothing("PP35", T.PP35, `keine Runde auf der .shapes-Datei: ${rundeStand}`);
      } else {
        const lesen = `
          ${SHAPES_LEAF}
          const leaf = leafFor(${JSON.stringify(SMOKE_PP_SHAPES)});
          const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_PP_SHAPES)});
          return { disk: f ? await app.vault.read(f) : "", view: leaf?.view?.getViewData?.() ?? null, editor: cmOf(leaf)?.state.doc.toString() ?? null };
        `;
        const snapVorher = (await ppSnapshotInfo(cdp)).count;
        const getippt = await cdp.evaluate<{ how: string; disk: string }>(`
          ${SHAPES_LEAF}
          const leaf = leafFor(${JSON.stringify(SMOKE_PP_SHAPES)});
          if (!leaf) return { how: "kein Blatt", disk: "" };
          leaf.view.setMode("text");
          await new Promise((r) => setTimeout(r, 300));
          const how = typeAtEnd(leaf, ${JSON.stringify(`\n${typedLine}`)});
          const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_PP_SHAPES)});
          return { how, disk: await app.vault.read(f) };
        `);
        await ppClick(cdp, ".okit-prompt-panel-accept");
        // Gültig nur, wenn das Getippte beim Klick noch NICHT auf der Platte stand (sonst hätte Obsidians eigenes Speichern es gebracht, nicht `prepare`).
        const gueltig = getippt.how !== "kein Blatt" && !getippt.disk.includes(typedLine);
        const geschrieben = await pollState<{ disk: string }>(cdp, `const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_PP_SHAPES)}); return { disk: f ? await app.vault.read(f) : "" };`, (x) => /box Platte [^\n]* 0\.925 /.test(x.disk), 12_000, 300);
        // Obsidians Speicher-Verzögerung (rund 2 s) abwarten: ein noch ausstehendes Speichern der Ansicht darf die Platte danach nicht mehr ändern.
        await sleepMs(3000);
        const nach = await cdp.evaluate<{ disk: string; view: string | null; editor: string | null }>(lesen);
        const snap = await ppSnapshotInfo(cdp);
        const zeilen = (t: string): string[] => t.split("\n").filter((l) => l.trim() !== "");
        const erwartet = [...zeilen(shapesBody).map((l) => (l.startsWith("box Platte ") ? l.replace(" 0.725 ", " 0.925 ") : l)), typedLine];
        const platteOk = zeilen(nach.disk).join("\n") === erwartet.join("\n");
        const ansichtOk = nach.view === nach.disk && nach.editor === nach.disk;
        const snapOk = snap.count === snapVorher + 2 && (snap.newest ?? "").includes(typedLine) && /box Platte [^\n]* 0\.725 /.test(snap.newest ?? "");
        // Strg+Z (Cmd+Z) im Editor der Ansicht: die Übernahme kommt als externe Änderung ohne Historie an, das Rückgängig trifft das Getippte; die Änderung der Platte bleibt
        // (der Rückweg für die Übernahme ist der Schnappschuss), und Ansicht und Platte bleiben gleich.
        await cdp.evaluate(`${SHAPES_LEAF} cmOf(leafFor(${JSON.stringify(SMOKE_PP_SHAPES)}))?.focus(); return true;`);
        const z = { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90, modifiers: process.platform === "darwin" ? 4 : 2 };
        await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...z });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...z });
        await sleepMs(3000);
        const rueck = await cdp.evaluate<{ disk: string; view: string | null; editor: string | null }>(lesen);
        const rueckOk = rueck.editor !== null && !rueck.editor.includes(typedLine) && /box Platte [^\n]* 0\.925 /.test(rueck.editor) && rueck.disk === rueck.editor;
        const detail = `Tippen per ${getippt.how}, Getipptes beim Klick auf der Platte: ${getippt.disk.includes(typedLine)} (erwartet false) · Platte nach dem Übernehmen ${geschrieben.reached ? "geändert" : "NICHT geändert"}, Zeilen wie erwartet (Getipptes + Platte 0,925): ${platteOk} · Ansicht/Editor gleich der Platte: ${ansichtOk} · Schnappschuss ${snapVorher} → ${snap.count} (erwartet +2: vor dem Tippen und vor dem Überschreiben), enthält das Getippte: ${(snap.newest ?? "").includes(typedLine)} · nach Strg+Z: Getipptes ${rueck.editor?.includes(typedLine) ? "noch da" : "weg"}, Platte 0,925 ${/box Platte [^\n]* 0\.925 /.test(rueck.editor ?? "")}, Platte = Editor ${rueck.disk === rueck.editor}`;
        if (!gueltig) ppNothing("PP35", T.PP35, `Messung ungültig: ${detail}`);
        else ppRecord("PP35", T.PP35, geschrieben.reached && platteOk && ansichtOk && snapOk && rueckOk, detail);
        if (!platteOk || !rueckOk) console.log(`  PP35 Rohwerte: nach=${JSON.stringify(nach)} · rück=${JSON.stringify(rueck)}`);
      }
      await cdp.evaluate(`app.workspace.getLeavesOfType(${JSON.stringify(SHAPES_VIEW_TYPE)}).filter((l) => l.view?.file?.path === ${JSON.stringify(SMOKE_PP_SHAPES)}).forEach((l) => l.detach()); return true;`);

      // PP42: dieselbe Datei geschlossen und in Latin-1 (das ü und ä im Titel je ein Byte). Als Text gelesen steht dort schon ein Ersatzzeichen, Schreiben machte es dauerhaft: es darf nichts geschrieben werden.
      const latin1 = Buffer.from(shapesBody.replace("title: Tisch", "title: Tisch für Gäste"), "latin1");
      const hexJs = `const b = new Uint8Array(await app.vault.adapter.readBinary(${JSON.stringify(SMOKE_PP_SHAPES)})); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");`;
      const soll = latin1.toString("hex");
      await cdp.evaluate(`${PP_CLOSE_DISCARDING} const h = ${pluginJs}.promptHost; h.startNew(); h.setDraft(""); await new Promise((r) => setTimeout(r, 1500));
        const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_PP_SHAPES)}); await app.vault.modifyBinary(f, Uint8Array.from(${JSON.stringify([...latin1])}).buffer);
        window.__pp42 = []; window.__pp42W = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && (n.matches(".notice, .notice-container") || n.querySelector(".notice"))) window.__pp42.push((n.textContent || "").trim()); }); window.__pp42W.observe(document.body, { childList: true, subtree: true });
        await ${pluginJs}.openPromptPanel(${JSON.stringify(fileTarget)}); return true;`);
      const vorherHex = await cdp.evaluate<string>(hexJs);
      let stand42: PpState | null = null;
      if (soll.includes("fc") && vorherHex === soll && (await ppWaitPanelInside(cdp))) {
        await ppType(cdp, PP_REFINE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        // Zwei gültige Wege: das Fenster lehnt schon den Auftrag ab, oder erst das Übernehmen.
        const r = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "error" || (s.phase === "ok" && s.rounds === 1 && !s.applyDisabled), 40_000, 300);
        if (r.reached) {
          if (r.state?.phase === "ok") await ppClick(cdp, ".okit-prompt-panel-accept");
          await sleepMs(4000); // Obsidian sichert eine offene Ansicht nach rund 2 s von selbst.
          stand42 = await cdp.evaluate<PpState | null>(PP_READ);
        }
      }
      if (stand42 === null) {
        ppNothing("PP42", T.PP42, `Ausgangslage nicht hergestellt: Datei in Latin-1 auf der Platte ${vorherHex === soll}, keine Runde und keine Ablehnung im Fenster`);
      } else {
        const nachHex = await cdp.evaluate<string>(hexJs);
        const gesagt = [stand42.status, ...(await cdp.evaluate<string[]>(`return window.__pp42;`))].filter((x) => x !== "");
        ppRecord("PP42", T.PP42, nachHex === soll && gesagt.some((x) => /UTF-8/.test(x)),
          `Bytes ${nachHex === soll ? "unverändert" : `GEÄNDERT (${soll.length / 2} → ${nachHex.length / 2}, Ersatzzeichen EF BF BD ${nachHex.includes("efbfbd") ? "steht" : "steht nicht"} in der Datei)`} · gesagt: ${JSON.stringify(gesagt)} (erwartet: nennt UTF-8)`);
      }
      await cdp.evaluate(`window.__pp42W?.disconnect(); ${PP_CLOSE_DISCARDING} const h = ${pluginJs}.promptHost; h.startNew(); h.setDraft(""); return true;`);
    }

    // --- PP12. Migration des globalen Modells ------------------------------------
    // Das Feld `llmModel` gibt es nicht mehr. Ein Altwert im data.json zieht beim Laden einmal in die Zeile ohne Modell,
    // der Schlüssel verschwindet, und die Einstellungen kennen weder eine eigene Zeile „Model“ noch die Option
    // „global model (…)“ in der Zeilenauswahl. Das Plugin wird dafür aus- und wieder eingeschaltet (Laden = onload).
    {
      const mig = await cdp.evaluate<{ rowModel: string | null; keyGone: boolean; modelRow: boolean; globalOption: boolean; rows: number }>(`
        const id = ${JSON.stringify(PLUGIN_ID)};
        const plugin = app.plugins.plugins[id];
        await plugin.saveData({ ...plugin.settings, endpoints: [{ id: ${JSON.stringify(PP_ENDPOINT_ID)}, url: ${JSON.stringify(sub.url)} }], llmModel: "legacy-smoke-model" });
        await app.plugins.disablePlugin(id);
        await app.plugins.enablePlugin(id);
        const fresh = app.plugins.plugins[id];
        const stored = (await fresh.loadData()) ?? {};
        app.setting.open();
        app.setting.openTabById(id);
        await new Promise((r) => setTimeout(r, 1500));
        const c = app.setting.activeTab?.containerEl;
        const names = [...(c?.querySelectorAll(".setting-item-name") ?? [])].map((n) => (n.textContent ?? "").trim());
        const options = [...(c?.querySelectorAll("option") ?? [])].map((o) => o.textContent ?? "");
        return {
          rowModel: fresh.settings.endpoints?.[0]?.model ?? null,
          keyGone: !("llmModel" in stored) && !("llmModel" in fresh.settings),
          modelRow: names.includes("Model"),
          globalOption: [...options, c?.textContent ?? ""].some((t) => /global model/i.test(t)),
          rows: c?.querySelectorAll(".setting-item").length ?? 0,
        };
      `);
      ppRecord(
        "PP12",
        T.PP12,
        mig.rows > 0 && mig.rowModel === "legacy-smoke-model" && mig.keyGone && !mig.modelRow && !mig.globalOption,
        `Modell der Zeile: ${mig.rowModel === null ? "keines" : `„${mig.rowModel}“`} (erwartet „legacy-smoke-model“) · Schlüssel llmModel weg: ${mig.keyGone ? "ja" : "NEIN"} · Zeile „Model“: ${mig.modelRow ? "VORHANDEN" : "keine"} · Option „global model“: ${mig.globalOption ? "VORHANDEN" : "keine"} · ${mig.rows} Zeilen`,
      );
    }
  } finally {
    await ppCleanup(cdp);
    await cdp
      .evaluate(`
        for (const path of ${JSON.stringify(PP_NOTES)}) {
          const file = app.vault.getAbstractFileByPath(path);
          if (file) await app.vault.delete(file);
        }
        return true;
      `)
      .catch(() => undefined);
    // Ein Abbruch mitten im Abschnitt: was nicht verbucht wurde, ist nicht gemessen — nie grün.
    nothingFor("der Abschnitt endete, bevor dieser Punkt lief");
  }
}

// --- CL1–CL3. Claude (Anthropic API) über den LLM Endpoint Manager (Welle 26, Opt-in `transports.anthropic`) --------------------------
// Eigener Abschnitt (`--section claude`). Gegenstelle: der zentrale LLM-Stub im Anthropic-Modus (Messages-API, geprüft: `x-api-key`,
// `anthropic-version`, Pflichtfelder `model`/`max_tokens`/`messages`), kein Aufruf an api.anthropic.com. Der Manager ist der Fake der Brücke
// (`installFakeManager`, `transport: "anthropic"`). **Der Fake prüft den Filter, nicht die Verdrahtung:** `list()` liefert den Claude-Eintrag nur auf Opt-in;
// dass DIESES Plugin den Opt-in setzt, belegt erst `plugin.llm.source()` nach `invalidate()` und `resolve({ force: true })` (CL1).
// Der Abschnitt `promptpanel` verweigert die Messung, wenn ein Manager im Vault aktiv ist: der Fake kommt deshalb in `finally` UND im
// Abbruch-Handler (`clCleanup`) wieder raus (CORE-TEST-21).
const CL_IDS = ["CL1", "CL2", "CL3", "CL4"] as const;
const CL_TITEL = {
  CL1: "Fake-Manager mit Claude-Eintrag: der Eintrag kommt nur mit Opt-in, das Plugin wählt ihn (Backend anthropic, Familie claude)",
  CL2: "Lauf gegen den Claude-Stub bis zur Form: Messages-API mit Schlüssel, ohne temperature/top_p, Denken im Denkblock",
  CL3: "Fehler mitten im Strom: das Panel zeigt den Fehler der API, der Teiltext bleibt im Antwortbereich",
  CL4: "Qualitätszeile bei Claude: keine (verborgen und ohne Text), sofort beim Öffnen und nach dem Beruhigen",
} as const;
const CL_MODELL = "claude-haiku-5-5";
const CL_SCHLUESSEL = "sk-ant-smoke-3d-codeblocks";
const CL_MANAGER_ID = "llm-endpoint-manager";
const CL_GEDANKE = "Ich prüfe erst die Maße der Platte und rechne dann die Beine nach. ";
let clStub: Awaited<ReturnType<typeof startLlmStub>> | null = null;
let clManager = false;

/** Fake-Manager und Claude-Stub abbauen, Panel schließen. Wirft nie. */
async function clCleanup(cdp: Cdp): Promise<void> {
  const stub = clStub;
  clStub = null;
  if (clManager) {
    clManager = false;
    await entferneFakeManager(cdp, { pluginId: CL_MANAGER_ID, invalidiere: [PLUGIN_ID] }).catch(() => undefined);
  }
  await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_VIEW_TYPE)}); return true;`).catch(() => undefined);
  if (stub) await stub.stop().catch(() => undefined);
}

async function sectionClaude(cdp: Cdp, _model: string): Promise<void> {
  const done = new Set<string>();
  const rec = (id: (typeof CL_IDS)[number], passed: boolean, detail: string): void => {
    done.add(id);
    record(`${id}. ${CL_TITEL[id]}`, passed, detail);
  };
  const nothing = (id: (typeof CL_IDS)[number], reason: string): void => {
    done.add(id);
    nothingMeasured(`${id}. ${CL_TITEL[id]}`, reason);
  };
  const nothingFor = (reason: string): void => {
    for (const id of CL_IDS) if (!done.has(id)) nothing(id, reason);
  };
  try {
    // Voraussetzung: kein echter Manager im Vault (ein Rest-Fake eines abgebrochenen Laufs wird vom Einbau ersetzt).
    const real = await cdp.evaluate<boolean>(`const m = app.plugins.plugins[${JSON.stringify(CL_MANAGER_ID)}]; return !!m && !m.__fakeManager;`);
    if (real) {
      nothingFor("das echte Plugin llm-endpoint-manager ist im Vault aktiv — der Fake würde es ersetzen");
      return;
    }
    clStub = await startLlmStub({
      anbieter: "anthropic",
      schluessel: CL_SCHLUESSEL,
      models: [{ id: CL_MODELL, capabilities: { effort: { supported: true }, thinking: { types: { adaptive: { supported: true } } } } }],
      takt: 400,
      teile: 3,
      standard: { reasoning: CL_GEDANKE, text: ppStreamAnswer(6), model: CL_MODELL },
    });
    const stub = clStub;
    await installFakeManager(cdp, {
      pluginId: CL_MANAGER_ID,
      endpunkte: [{
        id: "cl-claude", label: "Claude API", url: stub.url, models: [CL_MODELL], defaultModel: CL_MODELL, configModel: "default",
        provider: "anthropic", backend: "anthropic", apiKey: CL_SCHLUESSEL, hasSecret: true, transport: "anthropic",
      }],
      invalidiere: [PLUGIN_ID],
    });
    clManager = true;

    // --- CL1. Opt-in und Wahl ----------------------------------------------------------------------------
    const sicht = await cdp.evaluate<{ ohne: number; mit: number; quelle: string; modell: string; familie: string | null; backend: string }>(`
      const api = app.plugins.plugins[${JSON.stringify(CL_MANAGER_ID)}].api;
      const p = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      p.llm.invalidate();
      await p.llm.resolve({ force: true });
      const src = p.llm.source();
      return {
        ohne: api.list({ capability: "chat" }).length,
        mit: api.list({ capability: "chat", transports: ["http", "anthropic"] }).length,
        quelle: src.backendSource, modell: src.model, familie: src.family, backend: src.backend,
      };
    `);
    rec("CL1", sicht.ohne === 0 && sicht.mit === 1 && sicht.quelle === "manager" && sicht.modell === CL_MODELL && sicht.backend === "anthropic" && sicht.familie === "claude",
      `Kontrolle am Fake: list() ohne transports ${sicht.ohne}, mit ["http","anthropic"] ${sicht.mit} · Plugin nach resolve: Backend ${sicht.backend} (Quelle ${sicht.quelle}), Familie ${sicht.familie}, Modell ${sicht.modell}`);

    // --- CL4. Qualitätszeile ---------------------------------------------------------------------------------
    // Das Panel frisch öffnen und die Zeile zweimal lesen: gleich nach dem Öffnen und nach 1,5 s. Claude ist nicht gemessen, seit Welle 46 steht dann gar keine
    // Zeile. Dass die Zeile überhaupt erscheinen kann, belegt die Gegenprobe in PP2.
    if (!(await ppOpenFresh(cdp))) {
      nothing("CL4", "das Panel öffnete nicht");
    } else {
      const sofort = await ppReadQuality(cdp);
      await new Promise((r) => setTimeout(r, 1500));
      const spaeter = await ppReadQuality(cdp);
      const leer = (q: PpQuality): boolean => q.present && !q.shown && q.text === "";
      const sag = (q: PpQuality): string => `${q.present ? (q.shown ? "sichtbar" : "verborgen") : "fehlt im DOM"} „${q.text.slice(0, 90)}“`;
      rec("CL4", leer(sofort) && leer(spaeter), `sofort: ${sag(sofort)} · nach 1,5 s: ${sag(spaeter)}`);
    }

    // --- CL2. Lauf bis zur Form ----------------------------------------------------------------------------
    if (!(await ppOpenFresh(cdp))) {
      nothing("CL2", "das Panel öffnete nicht");
      nothing("CL3", "das Panel öffnete nicht");
      return;
    }
    await ppType(cdp, PP_CREATE_PROMPT);
    const clicked = await ppClick(cdp, ".okit-prompt-panel-send");
    const imBlock = await pollUntil<string>(cdp, `
      const pre = document.querySelector(".okit-prompt-panel-host .okit-stream-reasoning > pre");
      return pre && (pre.textContent ?? "").includes("Maße") ? pre.textContent : null;`, 30_000, 100);
    const lauf = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" || s.phase === "error", 40_000, 300);
    const anfragen = stub.anfragen().filter((a) => a.route === "messages");
    const letzte = anfragen.at(-1);
    const body = (letzte?.json ?? {}) as Record<string, unknown>;
    const kopf = letzte?.header ?? {};
    const verbotene = ["temperature", "top_p", "top_k", "min_p", "presence_penalty"].filter((k) => k in body);
    const z = stub.zaehler();
    const draht = anfragen.length > 0 && kopf["x-api-key"] === CL_SCHLUESSEL && typeof kopf["anthropic-version"] === "string"
      && typeof body.max_tokens === "number" && body.model === CL_MODELL && verbotene.length === 0 && z.abgelehnt === 0 && z.chat === 0;
    rec("CL2", clicked && imBlock !== null && lauf.state?.phase === "ok" && draht,
      `Senden ${clicked ? "geklickt" : "NICHT geklickt"} · Denkblock im Strom: ${imBlock !== null ? "ja" : "nein"} · Status ${lauf.state?.phase ?? "?"}: „${(lauf.state?.status ?? "").slice(0, 50)}“ · ${anfragen.length}× POST /v1/messages (OpenAI-Pfad ${z.chat}×, abgelehnt ${z.abgelehnt}×) · x-api-key ${kopf["x-api-key"] === CL_SCHLUESSEL ? "ok" : "FALSCH"} · anthropic-version ${String(kopf["anthropic-version"] ?? "fehlt")} · max_tokens ${String(body.max_tokens)} · model ${String(body.model)} · verbotene Sampling-Felder ${verbotene.length === 0 ? "keine" : verbotene.join(",")}`);

    // --- CL3. Fehler mitten im Strom -------------------------------------------------------------------------
    if (!(await ppOpenFresh(cdp))) {
      nothing("CL3", "das Panel öffnete nicht");
      return;
    }
    stub.antworten([{ text: ppStreamAnswer(6), laenge: 40, model: CL_MODELL, stromFehler: { nach: 3, typ: "overloaded_error", meldung: "Overloaded" } }]);
    await ppType(cdp, PP_CREATE_PROMPT);
    const geklickt = await ppClick(cdp, ".okit-prompt-panel-send");
    const fertig = await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" || s.phase === "error", 40_000, 300);
    const st = fertig.state;
    rec("CL3", geklickt && st?.phase === "error" && /overload/i.test(st.status) && st.tail.includes(`"parts"`),
      `Senden ${geklickt ? "geklickt" : "NICHT geklickt"} · Status ${st?.phase ?? "nie fertig"}: „${(st?.status ?? "").slice(0, 80)}“ · Antwortbereich beginnt „${(st?.tail ?? "").slice(0, 30)}“ (${(st?.tail ?? "").length} Zeichen)`);
  } catch (e) {
    nothingFor(`Messung abgebrochen: ${(e as Error).message}`);
  } finally {
    await clCleanup(cdp);
    nothingFor("der Abschnitt endete, bevor dieser Punkt lief");
  }
}

// --- Abschnitt: Welle 50 — teurer Shader, .shapes-Embed, Grundriss (`--section w50extra`) -----------------
const X_IDS = ["X1", "X2", "X3", "X4", "X5", "X6", "X7"] as const;
const X_TITEL: Record<(typeof X_IDS)[number], string> = {
  X1: "Teurer Shader (Software-GPU): Standbild mit Hinweis (EN), kein Abspielen",
  X2: "Leichter Shader spielt: Canvas mit Steuerleiste, kein Hinweis",
  X3: "Teurer Shader: Hinweis auf Deutsch",
  X4: ".shapes-Embed: Modell, Text, Geteilt und Knopf zum Öffnen der Datei",
  X5: "Grundriss als 3D-Modell aus einer .svg-Datei: neue .shapes-Datei",
  X6: "Grundriss als 3D-Modell aus einem svg-Block unter dem Cursor",
  X7: "Zweiter Lauf legt eine zweite Datei an, die erste bleibt",
};

async function sectionW50Extra(cdp: Cdp, _model: string): Promise<void> {
  const rec = (id: (typeof X_IDS)[number], passed: boolean, detail: string): void => record(`${id}. ${X_TITEL[id]}`, passed, detail);
  const nothing = (id: (typeof X_IDS)[number], reason: string): void => nothingMeasured(`${id}. ${X_TITEL[id]}`, reason);
  const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const shotDir = process.env.SMOKE_SHOT_DIR;
  const bild = async (name: string): Promise<void> => {
    if (!shotDir) return;
    const { capture } = await import("../../../tools/obsidian-cdp/shot.js");
    writeFileSync(join(shotDir, `${name}.png`), await capture(cdp));
  };
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  await closeExtraLeaves(cdp);

  const open = async (path: string, body: string, mode: "preview" | "source"): Promise<void> => {
    createdNotes.add(path);
    await cdp.evaluate(`
      const path = ${JSON.stringify(path)}, body = ${JSON.stringify(body)};
      const f = app.vault.getAbstractFileByPath(path);
      if (f) await app.vault.modify(f, body); else await app.vault.create(path, body);
      const old = app.workspace.getLeavesOfType("markdown");
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: ${JSON.stringify(mode)} } });
      for (const l of old) l.detach();
      app.workspace.setActiveLeaf(leaf, { focus: true });
      return true;
    `);
    await pause(1500);
  };

  // --- X1–X3. Shader. Die teure Last läuft NUR auf SwiftShader: auf echter GPU kann sie alle Fenster mitreißen. ---
  const renderer = await cdp.evaluate<string>(`
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return "";
    const e = gl.getExtension("WEBGL_debug_renderer_info");
    const r = String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return r;
  `);
  const software = /swiftshader|llvmpipe/i.test(renderer);
  const fence = (code: string): string => ["```shader", code, "```", ""].join("\n");
  // Je Bild rund 1,6 s (gemessen 2026-12-25 auf SwiftShader bei Last 20 auf 18 Kernen): zehnfach über der Grenze von 150 ms, weit unter den 10 s, nach denen das
  // Plugin ohne Standbild aufgibt. Mit 20000 Durchläufen kam das Urteil erst nach 10,6 bis 13,9 s.
  const schwer = (k: number): string => `void mainImage(out vec4 c, in vec2 p) { float a = p.x * 0.001 + float(${k}); for (int i = 0; i < 5000; i++) { a = sin(a * 1.7 + p.y) + cos(a); } c = vec4(0.9, 0.3 + 0.0001 * a, 0.1, 1.0); }`;
  const starte = async (): Promise<boolean> => cdp.evaluate<boolean>(`
    const b = [...document.querySelectorAll(".markdown-preview-view .tdcb-message button, .markdown-preview-view .tdcb-block button")].find((x) => /Run shader|Shader ausführen/.test(x.textContent || ""));
    if (b) b.click();
    return !!b;
  `);
  interface SZ { hint: string | null; poster: boolean; canvas: boolean; leiste: boolean; text: string }
  const zustand = (): Promise<SZ> => cdp.evaluate<SZ>(`
    const r = document.querySelector(".workspace-leaf-content[data-type='markdown'] .markdown-preview-view");
    const h = r?.querySelector(".tdcb-hint");
    return { hint: h ? h.textContent.trim() : null, poster: !!r?.querySelector("img.tdcb-poster"), canvas: !!r?.querySelector(".tdcb-shader-canvas"), leiste: !!r?.querySelector(".tdcb-anim"), text: (r?.querySelector(".tdcb-message")?.textContent ?? "").trim().slice(0, 120) };
  `);
  // Das Urteil über einen teuren Shader braucht zwei Bilder zu je bis zu 10 s (`gpu-fence`), auf Software-Grafik also Rechenzeit: warten, bis der
  // Hinweis steht, statt eine feste Zeit. Solange gemessen wird, stehen Bild und Knöpfe schon da, das sieht aus wie „nicht erkannt“.
  const laufeShader = async (name: string, code: string, warte: number, bisHinweis = false): Promise<SZ & { geklickt: boolean; ms: number }> => {
    await open(name, fence(code), "preview");
    const t0 = Date.now(), geklickt = await starte();
    if (!bisHinweis) await pause(warte);
    let z = await zustand();
    while (bisHinweis && geklickt && !z.hint && Date.now() - t0 < warte) {
      await pause(250);
      z = await zustand();
    }
    return { ...z, geklickt, ms: Date.now() - t0 };
  };

  const leicht = await laufeShader("_tdcb-w50x-leicht.md", "void mainImage(out vec4 c, in vec2 p) { c = vec4(p / iResolution.xy, 0.5 + 0.5 * sin(iTime), 1.0); }", 2500);
  await bild("w50x-shader-leicht");
  rec("X2", leicht.geklickt && leicht.canvas && leicht.leiste && !leicht.hint, `${JSON.stringify(leicht)} · Renderer ${renderer}`);

  if (!software) {
    nothing("X1", `kein Software-Renderer (${renderer || "kein WebGL 2"}): die teure Last wird nicht gefahren`);
    nothing("X3", `kein Software-Renderer (${renderer || "kein WebGL 2"}): die teure Last wird nicht gefahren`);
  } else {
    const en = await laufeShader("_tdcb-w50x-schwer.md", schwer(1), 25_000, true);
    await bild("w50x-shader-teuer-en");
    rec("X1", en.geklickt && /Not played/.test(en.hint ?? "") && !en.canvas && !en.leiste && en.poster, JSON.stringify(en));
    const sprache0 = await cdp.evaluate<string | null>(`return window.localStorage.getItem("language");`);
    const neuLaden = (lang: string | null): Promise<boolean> => cdp.evaluate<boolean>(`
      ${lang === null ? `window.localStorage.removeItem("language");` : `window.localStorage.setItem("language", ${JSON.stringify(lang)});`}
      await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)}); await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
      return true;
    `);
    await closeExtraLeaves(cdp);
    await neuLaden("de");
    const de = await laufeShader("_tdcb-w50x-schwer-de.md", schwer(2), 25_000, true);
    await bild("w50x-shader-teuer-de");
    rec("X3", /Nicht abgespielt/.test(de.hint ?? ""), JSON.stringify(de));
    await neuLaden(sprache0);
  }

  // --- X4. .shapes-Embed -------------------------------------------------------------------------------
  const shapes = `${SHAPES_TABLE}\n`;
  await cdp.evaluate(`
    const p = "_tdcb-w50x.shapes"; const f = app.vault.getAbstractFileByPath(p);
    if (f) await app.vault.modify(f, ${JSON.stringify(shapes)}); else await app.vault.create(p, ${JSON.stringify(shapes)});
    return true;
  `);
  createdNotes.add("_tdcb-w50x.shapes");
  await open("_tdcb-w50x-embed.md", "![[_tdcb-w50x.shapes]]\n", "preview");
  interface EZ { knoepfe: string[]; modell: boolean; text: boolean; split: boolean; inhalt: string; h: number[] }
  const embed = (): Promise<EZ> => cdp.evaluate<EZ>(`
    const bar = document.querySelector(".markdown-preview-view .tdcb-embed-bar"); const root = bar?.parentElement;
    const sichtbar = (e) => !!e && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 0;
    const v = root?.querySelector(".tdcb-viewport"); const t = root?.querySelector(".tdcb-embed-text");
    return { knoepfe: bar ? [...bar.querySelectorAll("button")].map((b) => b.textContent.trim()) : [], modell: sichtbar(v), text: sichtbar(t), split: !!root?.classList.contains("tdcb-split"), inhalt: (t?.textContent ?? "").slice(0, 60), h: [v?.getBoundingClientRect().height ?? 0, t?.getBoundingClientRect().height ?? 0].map(Math.round) };
  `);
  const waehle = async (label: string): Promise<EZ> => {
    await cdp.evaluate(`const b = [...document.querySelectorAll(".markdown-preview-view .tdcb-embed-bar button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b;`);
    await pause(800);
    await bild(`w50x-embed-${label.replace(/\W+/g, "-")}`);
    return embed();
  };
  // Warten, bis Leiste und Modell stehen, statt eine feste Zeit: Auf Software-Grafik und belegtem Rechner reichten 2 s nicht, dann ging der erste Klick ins Leere und jeder Schritt hinkte einen hinterher.
  const t0Embed = Date.now();
  let start = await embed();
  while (!(start.knoepfe.length > 0 && start.modell) && Date.now() - t0Embed < 20_000) { await pause(250); start = await embed(); }
  const msEmbed = Date.now() - t0Embed;
  await pause(500);
  const alsText = await waehle("Text");
  const geteilt = await waehle("Split");
  const modell = await waehle("Model");
  const oeffnen = start.knoepfe.filter((k) => !["Model", "Text", "Split"].includes(k));
  const knopf = oeffnen.at(-1) ?? "";
  await cdp.evaluate(`const b = [...document.querySelectorAll(".markdown-preview-view .tdcb-embed-bar button")].find((x) => x.textContent.trim() === ${JSON.stringify(knopf)}); b?.click(); return true;`);
  await pause(1500);
  const aktiv = await cdp.evaluate<string>(`return app.workspace.getActiveFile()?.path ?? "";`);
  await bild("w50x-embed-bearbeiten");
  rec("X4", start.knoepfe.length === 5 && start.modell && !start.text && !alsText.modell && alsText.text && alsText.inhalt.includes("box ") && geteilt.modell && geteilt.text && geteilt.split && modell.modell && !modell.text && aktiv === "_tdcb-w50x.shapes",
    `Start nach ${msEmbed} ms ${JSON.stringify(start.knoepfe)} m${start.modell}/t${start.text} · Text m${alsText.modell}/t${alsText.text} „${alsText.inhalt.slice(0, 25)}“ · Geteilt m${geteilt.modell}/t${geteilt.text} Höhen ${geteilt.h.join("/")} · Modell t${modell.text} · „${knopf}“ → ${aktiv}`);

  // --- X5–X7. Grundriss --------------------------------------------------------------------------------
  await closeExtraLeaves(cdp);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
  <line id="wand-nord" x1="0" y1="0" x2="400" y2="0" stroke="black" stroke-width="12"/>
  <line id="wand-ost" x1="400" y1="0" x2="400" y2="300" stroke="black" stroke-width="12"/>
  <rect id="wand-sued" x="0" y="290" width="400" height="12"/>
</svg>`;
  await cdp.evaluate(`
    const p = "_tdcb-w50x-plan.svg"; const f = app.vault.getAbstractFileByPath(p);
    if (f) await app.vault.modify(f, ${JSON.stringify(svg)}); else await app.vault.create(p, ${JSON.stringify(svg)});
    return true;
  `);
  createdNotes.add("_tdcb-w50x-plan.svg");
  const shapeFiles = (): Promise<string[]> => cdp.evaluate<string[]>(`return app.vault.getFiles().filter((f) => f.extension === "shapes").map((f) => f.path).sort();`);
  const befehl = (): Promise<boolean> => cdp.evaluate<boolean>(`return app.commands.executeCommandById(${JSON.stringify(PLUGIN_ID + ":floorplan-to-model")}) !== false;`);
  const lies = (p: string): Promise<string> => cdp.evaluate<string>(`return await app.vault.adapter.read(${JSON.stringify(p)});`);
  const vor = await shapeFiles();
  await cdp.evaluate(`const l = app.workspace.getLeaf("tab"); await l.openFile(app.vault.getAbstractFileByPath("_tdcb-w50x-plan.svg")); app.workspace.setActiveLeaf(l, { focus: true }); return true;`);
  await pause(1000);
  const ran5 = await befehl();
  await pause(2500);
  const nach5 = await shapeFiles();
  const neu5 = nach5.filter((p) => !vor.includes(p));
  neu5.forEach((p) => createdNotes.add(p));
  await bild("w50x-grundriss-datei");
  const t5 = neu5[0] ? await lies(neu5[0]) : "";
  rec("X5", ran5 && neu5.length === 1 && t5.split("\n").filter((l) => /^box/.test(l)).length === 3, `Befehl ${ran5} · neu ${JSON.stringify(neu5)} · ${JSON.stringify(t5.slice(0, 200))}`);

  await closeExtraLeaves(cdp);
  const note = ["Plan", "", "```svg", svg, "```", ""].join("\n");
  await open("_tdcb-w50x-plan.md", note, "source");
  const cursor = `const l = app.workspace.getLeavesOfType("markdown").find((x) => x.view.file?.path === "_tdcb-w50x-plan.md"); app.workspace.setActiveLeaf(l, { focus: true }); l.view.editor.setCursor({ line: 4, ch: 2 }); return true;`;
  await cdp.evaluate(cursor);
  await pause(500);
  const vor6 = await shapeFiles();
  const ran6 = await befehl();
  await pause(2500);
  const neu6 = (await shapeFiles()).filter((p) => !vor6.includes(p));
  neu6.forEach((p) => createdNotes.add(p));
  const t6 = neu6[0] ? await lies(neu6[0]) : "";
  const noteNach = await lies("_tdcb-w50x-plan.md");
  rec("X6", ran6 && neu6.length === 1 && t6.split("\n").filter((l) => /^box/.test(l)).length === 3 && noteNach === note, `neu ${JSON.stringify(neu6)} · Notiz unverändert ${noteNach === note}`);

  await cdp.evaluate(cursor);
  await pause(500);
  const vor7 = await shapeFiles();
  await befehl();
  await pause(2500);
  const nach7 = await shapeFiles();
  const neu7 = nach7.filter((p) => !vor7.includes(p));
  neu7.forEach((p) => createdNotes.add(p));
  const erste = neu6[0] ? await lies(neu6[0]) : "";
  rec("X7", neu7.length === 1 && neu7[0] !== neu6[0] && erste === t6, `zweite ${JSON.stringify(neu7)} · erste unverändert ${erste === t6}`);
}

// --- Abschnitt: Welle 50 — Anfasser für shapes und glTF per Prompt (`--section w50neu`) ----------
// Braucht einen Plugin-Stand mit obsidian-kit >= 0.164.4 (Anfasser, glTF per Prompt). Ein älterer Stand zeigt weder den
// Knopf noch den Weg und wird dann rot, nicht grün. glTF gegen den Ersatz-Endpunkt: er prüft die Verdrahtung, nicht das LLM.

const W50_NOTE_BLOCK = "_tdcb-gui-smoke-w50-block.md";
const W50_NOTE_CALLOUT = "_tdcb-gui-smoke-w50-callout.md";
const W50_NOTE_QUOTE = "_tdcb-gui-smoke-w50-quote.md";
const W50_NOTE_LIST = "_tdcb-gui-smoke-w50-list.md";
const W50_NOTE_GLTF = "_tdcb-gui-smoke-w50-gltf.md";
const W50_SHAPES = "_tdcb-smoke-w50.shapes";
const W50_GLTF = "_tdcb-smoke-w50.gltf";
const W50_GLTF_EDIT = "_tdcb-smoke-w50.edit.gltf";
const W50_GLTF_TITLE = "W50-glTF";

const W50_IDS = ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8"] as const;
const W50_TITEL: Record<(typeof W50_IDS)[number], string> = {
  W1: "Anfasser im Codeblock: Save edits schreibt nur die Zeile des bewegten Teils, mit neuer Lage",
  W2: "Anfasser in der .shapes-Datei: Save edits schreibt nur die Zeile des bewegten Teils in die Datei",
  W3: "Anfasser im Callout: Meldung, Notiz unverändert",
  W4: "Anfasser im Zitat: Meldung, Notiz unverändert",
  W5: "Anfasser in der Liste: Meldung, Notiz unverändert",
  W6: "glTF per Prompt: ein Teil abgelehnt, eines angenommen; name.edit.gltf trägt nur die angenommene Änderung",
  W7: "glTF per Prompt: das Original bleibt byte-gleich",
  W8: "glTF per Prompt: eine Handänderung wird nicht still überschrieben (Gegenprobe: ohne sie wird übernommen)",
};

async function w50Detach(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(CONTROLS_VIEW)}); await new Promise((r) => setTimeout(r, 400)); return true;`);
}

/** Alle Blätter der Hauptfläche schließen: eine offen gebliebene .shapes-Ansicht oder Notiz stünde im DOM vorn, und Knopf, Canvas und Bearbeitungsmodus würden an ihr gemessen. */
async function w50Leer(cdp: Cdp): Promise<void> {
  await w50Detach(cdp);
  await cdp.evaluate(`const l = []; app.workspace.iterateRootLeaves((x) => l.push(x)); for (const x of l) x.detach(); await new Promise((r) => setTimeout(r, 500)); return true;`);
}

/** Knopf der Hover-Leiste am lebenden Viewport über sein `aria-label` klicken. */
async function w50Tool(cdp: Cdp, label: string): Promise<boolean> {
  // Nur sichtbare Elemente: die Editor-Ansicht desselben Blatts hält eine verborgene Kopie des Blocks im DOM.
  await cdp.evaluate(`const p = [...document.querySelectorAll(".tdcb-play")].find((x) => x.getClientRects().length); if (p) { p.click(); await new Promise((r) => setTimeout(r, 1500)); } return !!p;`);
  return (await pollUntil<boolean>(cdp, `
    const b = [...document.querySelectorAll(".tdcb-block .tdcb-toolbar [aria-label=" + ${JSON.stringify(JSON.stringify(label))} + "]")].find((x) => x.closest(".tdcb-block").getClientRects().length);
    if (!b || b.disabled || b.getAttribute("aria-disabled") === "true") return null;
    b.click();
    return true;
  `, 15_000, 300)) === true;
}

/** Raster mit echter Maus (`Input.dispatchMouseEvent`) über die sichtbare Zeichenfläche. */
async function w50RealSweep(cdp: Cdp): Promise<string | null> {
  const r = await cdp.evaluate<{ x: number; y: number; w: number; h: number; oben: string } | null>(`
    const c = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!c) return null;
    c.scrollIntoView({ block: "center" });
    const r = c.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, oben: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.className ?? "" };
  `);
  if (!r) return null;
  console.log(`  (echte Maus: Fläche ${Math.round(r.w)}×${Math.round(r.h)} bei ${Math.round(r.x)},${Math.round(r.y)}; oberstes Element in der Mitte: ${String(r.oben)})`);
  for (let ix = 2; ix <= 8; ix++) {
    for (let iy = 2; iy <= 6; iy++) {
      const at = { x: Math.round(r.x + (r.w * ix) / 10), y: Math.round(r.y + (r.h * iy) / 8), button: "left" as const, clickCount: 1 };
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
      await new Promise((x) => setTimeout(x, 130));
      const label = await cdp.evaluate<string>(`return document.querySelector(".tdcb-panel-edit-label")?.textContent?.trim() ?? "";`);
      if (label) return label;
    }
  }
  return null;
}

/** Sidebar öffnen, ein Teil anklicken, die erste Zahl (Lage X) um 0,5 erhöhen und speichern. */
async function w50MoveAndSave(cdp: Cdp): Promise<{ name: string | null; saved: boolean; notice: string; grund: string }> {
  await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); await new Promise((r) => setTimeout(r, 700)); return true;`);
  // Die Seitenleiste folgt dem zuletzt bedienten Modell: einmal in die Vorschau klicken.
  await cdp.evaluate(`
    const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
    if (!canvas) return false;
    const r = canvas.getBoundingClientRect();
    const o = { clientX: r.left + 2, clientY: r.top + 2, bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1 };
    canvas.dispatchEvent(new PointerEvent("pointerdown", o)); canvas.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
    await new Promise((x) => setTimeout(x, 400));
    return true;
  `);
  let name = await cdp.evaluate<string | null>(`${SELECTION_SWEEP} return await selectAnyNode();`);
  if (!name) {
    name = await w50RealSweep(cdp);
    if (name) console.log("  (Auswahl erst mit echter Maus: " + name + ")");
  }
  if (!name && process.env.SMOKE_SHOT_DIR) {
    const { capture } = await import("../../../tools/obsidian-cdp/shot.js");
    writeFileSync(join(process.env.SMOKE_SHOT_DIR, "w50-keine-auswahl.png"), await capture(cdp));
    console.log("  Zeichenfläche: " + await cdp.evaluate<string>(`return JSON.stringify([...document.querySelectorAll(".tdcb-block canvas")].map((c) => { const r = c.getBoundingClientRect(); return { r: [r.x, r.y, r.width, r.height].map(Math.round), rects: c.getClientRects().length, view: c.closest(".workspace-leaf-content")?.getAttribute("data-type"), mode: c.closest(".markdown-source-view") ? "editor" : c.closest(".markdown-preview-view") ? "lesen" : "?" }; }));`));
  }
  if (!name) return { name: null, saved: false, notice: "", grund: `kein Teil auswählbar · ${await cdp.evaluate<string>(`return JSON.stringify({ canvas: document.querySelectorAll(".tdcb-block canvas").length, editing: document.querySelectorAll(".tdcb-editing").length, zeilen: document.querySelectorAll(".tdcb-panel-edit-row").length, leiste: [...document.querySelectorAll(".tdcb-toolbar [aria-label]")].map((b) => b.getAttribute("aria-label")), panel: (document.querySelector(".workspace-leaf-content[data-type*='control']")?.textContent ?? "").slice(0, 200) });`)}` };
  await clearNotices(cdp);
  await cdp.evaluate(`
    const input = document.querySelector(".tdcb-panel-edit-row input");
    if (!input) return false;
    input.value = String(Number(input.value) + 0.5);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
  const saved = await clickEditButton(cdp, sprache("Save edits", "Änderungen speichern"));
  await new Promise((r) => setTimeout(r, 1500));
  return { name, saved, notice: await notices(cdp), grund: saved ? "" : "Save edits fehlt oder ist gesperrt" };
}

/** Genau eine Zeile anders: die des bewegten Teils, mit X-Lage um 0,5 größer. */
function w50Moved(before: string, after: string, name: string): { ok: boolean; detail: string } {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length !== b.length) return { ok: false, detail: `Zeilenzahl ${a.length} → ${b.length}` };
  const diff = a.map((line, i) => [line, b[i]!] as const).filter(([x, y]) => x !== y);
  if (diff.length !== 1) return { ok: false, detail: `${diff.length} Zeilen anders (soll 1): ${diff.map((d) => d.join(" → ")).join(" | ")}` };
  const [alt, neu] = diff[0]!;
  const lageX = (line: string): number => Number(/ at (-?[\d.]+)/.exec(line)?.[1] ?? NaN);
  const ok = neu.split(/\s+/)[1] === name && Math.abs(lageX(neu) - lageX(alt) - 0.5) < 1e-6;
  return { ok, detail: `${name}: „${alt}“ → „${neu}“` };
}

async function sectionW50(cdp: Cdp, model: string): Promise<void> {
  const done = new Set<string>();
  const rec = (id: (typeof W50_IDS)[number], passed: boolean, detail: string): void => {
    done.add(id);
    record(`${id}. ${W50_TITEL[id]}`, passed, detail);
  };
  const nothing = (id: (typeof W50_IDS)[number], reason: string): void => {
    done.add(id);
    nothingMeasured(`${id}. ${W50_TITEL[id]}`, reason);
  };
  const lies = (path: string): Promise<string> => cdp.evaluate<string>(`return (await app.vault.adapter.exists(${JSON.stringify(path)})) ? await app.vault.adapter.read(${JSON.stringify(path)}) : "";`);
  await setSetting(cdp, "viewMode", "on-click");
  await setSetting(cdp, "autoRotate", false);
  await setSetting(cdp, "maxContexts", 6);
  await setSetting(cdp, "lockedNodePrefixes", "env__");
  await closeExtraLeaves(cdp);
  const editLabel = sprache("Edit model", "Modell bearbeiten");
  // Neue Blätter öffnen gleich als Lesemodus: sonst rendert zuerst der Editor, sein verborgener Block steht im DOM vorn, und Knopf, Auswahl und Bearbeitungsmodus treffen ihn statt den sichtbaren.
  const viewModeWar = await cdp.evaluate<string>(`const v = app.vault.getConfig("defaultViewMode") ?? "source"; app.vault.setConfig("defaultViewMode", "preview"); return v;`);

  try {
    // --- W1. Codeblock ------------------------------------------------------
    await w50Leer(cdp);
    const blockBody = ppBlockNote("GUI-Smoke W50 Codeblock");
    if ((await ppOpenBlockNote(cdp, W50_NOTE_BLOCK, blockBody)) === null) nothing("W1", "Block-Notiz rendert nicht");
    else if (!(await w50Tool(cdp, editLabel))) rec("W1", false, `kein bedienbarer Knopf „${editLabel}“ am Block`);
    else {
      const r = await w50MoveAndSave(cdp);
      const m = r.name ? w50Moved(blockBody, await lies(W50_NOTE_BLOCK), r.name) : { ok: false, detail: r.grund };
      rec("W1", r.saved && m.ok, `${m.detail} · Notice: ${r.notice || "keine"} ${r.grund}`);
    }

    // --- W2. .shapes-Datei --------------------------------------------------
    await w50Leer(cdp);
    createdNotes.add(W50_SHAPES);
    await cdp.evaluate(`
      const path = ${JSON.stringify(W50_SHAPES)};
      const old = app.vault.getAbstractFileByPath(path);
      if (old) await app.vault.modify(old, ${JSON.stringify(SHAPES_TABLE)});
      else await app.vault.create(path, ${JSON.stringify(SHAPES_TABLE)});
      return true;
    `);
    await openFileInLeaf(cdp, W50_SHAPES);
    if (!(await w50Tool(cdp, editLabel))) rec("W2", false, `kein bedienbarer Knopf „${editLabel}“ in der Dateiansicht — ${await describeScene(cdp)}`);
    else {
      // Die Seitenleiste folgt dem zuletzt bedienten Modell: einmal in die Vorschau klicken.
      await cdp.evaluate(`
        const canvas = [...document.querySelectorAll(".tdcb-block canvas")].find((x) => x.getClientRects().length);
        if (!canvas) return false;
        const rect = canvas.getBoundingClientRect();
        const opts = { clientX: rect.left + 2, clientY: rect.top + 2, bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1 };
        canvas.dispatchEvent(new PointerEvent("pointerdown", opts));
        canvas.dispatchEvent(new PointerEvent("pointerup", { ...opts, buttons: 0 }));
        return true;
      `);
      const r = await w50MoveAndSave(cdp);
      await pollUntil<boolean>(cdp, `return (await app.vault.adapter.read(${JSON.stringify(W50_SHAPES)})) !== ${JSON.stringify(SHAPES_TABLE)} ? true : null;`, 8_000, 300);
      const m = r.name ? w50Moved(SHAPES_TABLE, await lies(W50_SHAPES), r.name) : { ok: false, detail: r.grund };
      rec("W2", r.saved && m.ok, `${m.detail} · Notice: ${r.notice || "keine"} ${r.grund}`);
    }

    // --- W3–W5. Callout, Zitat, Liste --------------------------------------
    const zaun = [`${fence}shapes`, ...SHAPES_TABLE.split("\n"), fence];
    const faelle: [(typeof W50_IDS)[number], string, string][] = [
      ["W3", W50_NOTE_CALLOUT, ["> [!note] Callout", ...zaun.map((l) => `> ${l}`), ""].join("\n")],
      ["W4", W50_NOTE_QUOTE, [...zaun.map((l) => `> ${l}`), ""].join("\n")],
      ["W5", W50_NOTE_LIST, ["- Punkt", "", ...zaun.map((l) => `  ${l}`), ""].join("\n")],
    ];
    const meldung = sprache("quote, callout or list", "Zitat, Callout oder einer Liste");
    for (const [id, path, body] of faelle) {
      await w50Leer(cdp);
      if ((await ppOpenBlockNote(cdp, path, body)) === null) { nothing(id, "Block rendert nicht"); continue; }
      await clearNotices(cdp);
      const geklickt = await w50Tool(cdp, editLabel);
      await new Promise((r) => setTimeout(r, 1500));
      const notice = await notices(cdp);
      const after = await lies(path);
      const editing = await cdp.evaluate<number>(`return document.querySelectorAll(".tdcb-editing").length;`);
      // Steht der Bearbeitungsmodus trotzdem, zählt, was „Save edits“ dann schreibt.
      if (editing > 0) {
        const r = await w50MoveAndSave(cdp);
        console.log(`  ${id} Diagnose: bewegt ${r.name ?? r.grund} · gespeichert ${r.saved} · Notice ${r.notice} · Notiz danach ${JSON.stringify(await lies(path))} · vorher ${JSON.stringify(body)}`);
      }
      rec(id, geklickt && notice.includes(meldung) && editing === 0 && after === body,
        `${geklickt ? "Knopf geklickt" : `kein Knopf „${editLabel}“`} · Notice: ${notice || "keine"} · Bearbeitungsmodus ${editing} · Notiz ${after === body ? "unverändert" : "GEÄNDERT"}`);
    }

    // --- W6–W8. glTF per Prompt ----------------------------------------------
    const gltfIds = ["W6", "W7", "W8"] as const;
    if (!model.endsWith(".gltf")) { for (const id of gltfIds) nothing(id, `Prüfmodell ${model} ist kein Text-glTF`); return; }
    if (await cdp.evaluate<boolean>(`return app.plugins.plugins["llm-endpoint-manager"] !== undefined;`)) {
      for (const id of gltfIds) nothing(id, "das Plugin llm-endpoint-manager ist im Vault aktiv — der Ersatz-Endpunkt wäre wirkungslos");
      return;
    }
    createdNotes.add(W50_GLTF);
    createdNotes.add(W50_GLTF_EDIT);
    type Node = { name: string; t: number[] };
    const probe = await cdp.evaluate<{ a: Node; b: Node } | null>(`
      const source = app.vault.getAbstractFileByPath(${JSON.stringify(model)});
      const text = await app.vault.read(source);
      for (const path of [${JSON.stringify(W50_GLTF_EDIT)}]) { const f = app.vault.getAbstractFileByPath(path); if (f) await app.vault.delete(f); }
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(W50_GLTF)});
      if (old) await app.vault.modify(old, text);
      else await app.vault.create(${JSON.stringify(W50_GLTF)}, text);
      const doc = JSON.parse(text);
      const top = (doc.scenes?.[doc.scene ?? 0]?.nodes ?? []).map((i) => doc.nodes[i]);
      const frei = top.filter((n) => n.name && !n.matrix && !n.name.startsWith("env__") && top.filter((m) => m.name === n.name).length === 1);
      if (frei.length < 2) return null;
      const node = (n) => ({ name: n.name, t: n.translation ?? [0, 0, 0] });
      return { a: node(frei[0]), b: node(frei[1]) };
    `);
    if (!probe) { for (const id of gltfIds) nothing(id, "Prüfmodell hat keine zwei freien, eindeutig benannten Top-Level-Knoten"); return; }
    const { a, b } = probe;
    const original = await lies(W50_GLTF);
    const lage = (text: string, name: string): number[] | null => {
      if (text === "") return null;
      const doc = JSON.parse(text) as { nodes: { name?: string; translation?: number[] }[] };
      const n = doc.nodes.find((x) => x.name === name);
      return n ? (n.translation ?? [0, 0, 0]) : null;
    };
    const gleich = (x: number[] | null, y: number[]): boolean => x !== null && x.every((v, i) => Math.abs(v - y[i]!) < 1e-6);
    const zielA = (dx: number): number[] => [a.t[0]! + dx, a.t[1]!, a.t[2]!];

    const sub = await startSubstitute({ create: "", refine: "" });
    ppSubstitute = sub;
    await cdp.evaluate(`
      const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
      plugin.settings.endpoints = [{ id: ${JSON.stringify(PP_ENDPOINT_ID)}, url: ${JSON.stringify(sub.url)}, model: ${JSON.stringify(PP_MODEL)} }];
      await plugin.saveSettings();
      plugin.llm.invalidate();
      return true;
    `);
    await w50Detach(cdp);
    await cdp.evaluate(`${PP_CLOSE_DISCARDING} const h = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]?.promptHost; h?.startNew?.(); h?.setDraft?.(""); return true;`);
    const note = ["# GUI-Smoke W50 glTF (automatisch erzeugt)", "", `${fence}3d`, `file: ${W50_GLTF}`, `title: ${W50_GLTF_TITLE}`, fence, ""].join("\n");
    if ((await ppOpenBlockNote(cdp, W50_NOTE_GLTF, note)) === null) { for (const id of gltfIds) nothing(id, "3d-Block rendert nicht"); return; }
    await cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:edit-in-prompt-panel`)}); await new Promise((r) => setTimeout(r, 1000)); return true;`);
    await ppWaitPanelInside(cdp);
    await ppWaitSettled(cdp);

    const runde = async (edits: object[], name: string): Promise<boolean> => {
      sub.queue({ text: JSON.stringify({ edits }) });
      const vorher = await cdp.evaluate<number>(`return app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost?.session?.()?.rounds?.rounds?.length ?? 0;`);
      await ppType(cdp, "Bitte verschieben.");
      await ppWaitSettled(cdp);
      await ppClick(cdp, ".okit-prompt-panel-send");
      return (await pollUntil<boolean>(cdp, `
        const n = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].promptHost?.session?.()?.rounds?.rounds?.length ?? 0;
        const card = [...document.querySelectorAll(".tdcb-review .okit-review-card")].some((c) => c.textContent.includes(${JSON.stringify(`${name}: `)}));
        return n > ${vorher} && card ? true : null;
      `, 20_000, 300)) === true;
    };
    /** Apply im Fenster, dann den Prüf-Dialog (falls er kommt) mit seinem Hauptknopf bestätigen. */
    const anwenden = async (): Promise<{ geklickt: boolean; dialog: boolean; text: string }> => {
      await clearNotices(cdp);
      const geklickt = await ppClickWay(cdp, sprache("Apply", "Übernehmen"));
      const dialog = (await pollUntil<boolean>(cdp, `return document.querySelector(".okit-change-review-modal .modal-button-container button.mod-cta") ? true : null;`, 5_000, 250)) === true;
      if (dialog) await cdp.evaluate(`document.querySelector(".okit-change-review-modal .modal-button-container button.mod-cta").click(); return true;`);
      await new Promise((r) => setTimeout(r, 2500));
      const panel = await cdp.evaluate<string>(`return document.querySelector(".okit-prompt-panel-host")?.textContent ?? "";`);
      return { geklickt, dialog, text: `${await notices(cdp)} ${panel}` };
    };

    const zielB = [b.t[0]!, b.t[1]!, b.t[2]! + 1];
    if (!(await runde([{ name: a.name, translation: zielA(1) }, { name: b.name, translation: zielB }], b.name))) {
      for (const id of gltfIds) nothing(id, "nach dem Senden keine Änderungskarten für beide Teile");
      return;
    }
    const abgelehnt = await cdp.evaluate<boolean>(`
      const card = [...document.querySelectorAll(".tdcb-review .okit-review-card")].find((c) => c.textContent.includes(${JSON.stringify(`${b.name}: `)}));
      const button = card?.querySelector("button.okit-review-reject");
      if (!button) return false;
      button.click();
      await new Promise((r) => setTimeout(r, 500));
      return true;
    `);
    const erste = await anwenden();
    const geschrieben = await lies(W50_GLTF_EDIT);
    rec("W6", abgelehnt && erste.geklickt && gleich(lage(geschrieben, a.name), zielA(1)) && gleich(lage(geschrieben, b.name), b.t),
      `Ablehnen ${abgelehnt}, Übernehmen ${erste.geklickt}, Dialog ${erste.dialog} · ${a.name} ${JSON.stringify(lage(geschrieben, a.name))} (soll ${JSON.stringify(zielA(1))}), ${b.name} ${JSON.stringify(lage(geschrieben, b.name))} (soll ${JSON.stringify(b.t)})`);
    const originalDanach = await lies(W50_GLTF);
    rec("W7", originalDanach === original && geschrieben !== "", `Original ${originalDanach === original ? "byte-gleich" : "GEÄNDERT"} (${original.length} Zeichen), Edit-Datei ${geschrieben.length} Zeichen`);

    if (geschrieben === "" || !(await runde([{ name: a.name, translation: zielA(2) }], a.name))) {
      nothing("W8", geschrieben === "" ? "keine Edit-Datei aus W6" : "zweite Runde ohne Änderungskarte");
      return;
    }
    const vorHand = await lies(W50_GLTF_EDIT);
    const handDoc = JSON.parse(vorHand) as { nodes: { name?: string; translation?: number[] }[] };
    handDoc.nodes.find((n) => n.name === a.name)!.translation = zielA(7);
    const hand = JSON.stringify(handDoc);
    await cdp.evaluate(`await app.vault.adapter.write(${JSON.stringify(W50_GLTF_EDIT)}, ${JSON.stringify(hand)}); return true;`);
    const mitHand = await anwenden();
    const nachHand = await lies(W50_GLTF_EDIT);
    const gemeldet = /by hand|von Hand|in the meantime|inzwischen/.test(mitHand.text);
    // Gegenprobe: ohne die Handänderung nimmt derselbe Eintrag an — sonst käme die Ablehnung von etwas anderem.
    await cdp.evaluate(`await app.vault.adapter.write(${JSON.stringify(W50_GLTF_EDIT)}, ${JSON.stringify(vorHand)}); return true;`);
    const ohneHand = await anwenden();
    const nachGegenprobe = await lies(W50_GLTF_EDIT);
    rec("W8", mitHand.geklickt && nachHand === hand && gemeldet && gleich(lage(nachGegenprobe, a.name), zielA(2)),
      `mit Handänderung: Datei ${nachHand === hand ? "unverändert" : "ÜBERSCHRIEBEN"}, Meldung ${gemeldet ? "da" : "FEHLT"} · Gegenprobe: ${a.name} ${JSON.stringify(lage(nachGegenprobe, a.name))} (soll ${JSON.stringify(zielA(2))}, Übernehmen ${ohneHand.geklickt})`);
  } finally {
    await cdp.evaluate(`app.vault.setConfig("defaultViewMode", ${JSON.stringify(viewModeWar)}); return true;`);
    // Dialog-Reste schließen, Ersatz-Endpunkt und Panel abbauen.
    await cdp.evaluate(`for (const b of document.querySelectorAll(".modal .modal-header-button")) b.click(); return true;`).catch(() => undefined);
    await ppCleanup(cdp);
    await w50Detach(cdp).catch(() => undefined);
    for (const id of W50_IDS) if (!done.has(id)) nothing(id, "der Abschnitt endete, bevor dieser Punkt lief");
  }
}

/** Den Übernehmen-Knopf des Prompt-Panels über seine Beschriftung klicken. */
const ppClickWay = (cdp: Cdp, label: string): Promise<boolean> =>
  clickReal(
    cdp,
    `[...document.querySelectorAll(".okit-prompt-panel-host .okit-prompt-panel-ways button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled && b.getBoundingClientRect().width > 0)`,
  );

// --- Abschnitt: Welle 50 — Datei → Block, während dieselbe Notiz in zwei Bereichen offen ist (`--section w50zwei`) ----------
// Bis 0.23.0 sicherte der Umzug nur die Ansichten der Notiz und las dann die Platte. Tippte jemand gleich danach im zweiten Bereich, schrieb der seinen alten
// Text darüber: Der Block war weg, die Datei schon im Papierkorb. Gemessen von der Release-Linie an einem Wegwerf-Plugin mit denselben Aufrufen; hier läuft der Befehl selbst.
// Das Schreiben der Notiz ist um 300 ms gebremst (ein langsamer Datenträger), sonst ist das Fenster zu kurz. Die Abstände zählen ab dem Block im linken Editor.

const Z_IDS = ["Z1", "Z2", "Z3"] as const;
const Z_TITEL: Record<(typeof Z_IDS)[number], string> = {
  Z1: "Kontrolle: ohne Tippen steht der Block in der Notiz, die Datei ist weg, die Bremse griff",
  Z2: "Gleich danach rechts und dann links getippt: der Text des Modells ist noch da",
  Z3: "Kurz davor links, gleich danach rechts getippt: der Text des Modells ist noch da",
};
const Z_NOTE = "_tdcb-gui-smoke-zwei.md";
const Z_SHAPES = "_tdcb-smoke-zwei.shapes";
const Z_BREMSE_MS = 300;

interface ZweiErgebnis { lief: boolean; blockNach: number | null; gebremst: number; platte: string; links: string; rechts: string; dateiDa: boolean; meldung: string }

/** Ein Umzug: Notiz links und rechts offen, Befehl links, danach Tippen `rechtsNach` ms nach dem Block im linken Editor (und `linksNach` ms später noch einmal links). */
async function zweiBereiche(cdp: Cdp, o: { vorher: boolean; rechtsNach: number | null; linksNach: number | null }): Promise<ZweiErgebnis> {
  await clearNotices(cdp);
  return cdp.evaluate<ZweiErgebnis>(`
    const o = ${JSON.stringify(o)}, { workspace, vault } = app;
    const warte = (ms) => new Promise((r) => setTimeout(r, ms));
    workspace.detachLeavesOfType("markdown");
    await warte(200);
    const lege = async (p, t) => { const f = vault.getAbstractFileByPath(p); if (f) await vault.modify(f, t); else await vault.create(p, t); };
    await lege(${JSON.stringify(Z_SHAPES)}, ${JSON.stringify(SHAPES_TABLE)});
    await lege(${JSON.stringify(Z_NOTE)}, ${JSON.stringify(["# Zwei Bereiche", "", `![[${Z_SHAPES}]]`, "", "Ende", ""].join("\n"))});
    await warte(800);
    const note = vault.getAbstractFileByPath(${JSON.stringify(Z_NOTE)});
    const links = workspace.getLeaf(true);
    await links.openFile(note, { state: { mode: "source" } });
    const rechts = workspace.getLeaf("split");
    await rechts.openFile(note, { state: { mode: "source" } });
    workspace.setActiveLeaf(links, { focus: true });
    await warte(400);
    const tippe = (leaf, t) => { workspace.setActiveLeaf(leaf, { focus: true }); const e = leaf.view.editor; e.replaceRange(t, { line: e.lastLine(), ch: 0 }); };
    const { adapter } = vault, echt = adapter.fsPromises, voll = adapter.getFullPath(${JSON.stringify(Z_NOTE)});
    let gebremst = 0;
    adapter.fsPromises = new Proxy(echt, { get: (t, k) => (k === "writeFile" ? async (p, ...r) => { if (String(p).endsWith(${JSON.stringify(Z_NOTE)})) { gebremst++; await warte(${Z_BREMSE_MS}); } return t.writeFile(p, ...r); } : Reflect.get(t, k)) });
    let lief = false, blockNach = null;
    try {
      if (o.vorher) { tippe(links, "vorher "); await warte(30); }
      links.view.editor.setCursor({ line: 2, ch: 0 });
      const t0 = performance.now();
      lief = app.commands.executeCommandById(${JSON.stringify(CMD_FILE_TO_BLOCK)});
      while (performance.now() - t0 < 6000 && !links.view.editor.getValue().includes("\`\`\`shapes")) await warte(4);
      blockNach = links.view.editor.getValue().includes("\`\`\`shapes") ? Math.round(performance.now() - t0) : null;
      if (o.rechtsNach !== null) { await warte(o.rechtsNach); tippe(rechts, "rechts "); }
      if (o.linksNach !== null) { await warte(o.linksNach); tippe(links, "links "); }
      await warte(2600 + 3 * ${Z_BREMSE_MS});
    } finally { adapter.fsPromises = echt; }
    const meldung = [...document.querySelectorAll(".notice")].map((n) => n.textContent.trim()).join(" | ");
    const vorSchluss = { links: links.view.editor?.getValue() ?? "", rechts: rechts.view.editor?.getValue() ?? "" };
    workspace.detachLeavesOfType("markdown");
    await warte(500);
    return { lief, blockNach, gebremst, ...vorSchluss, platte: await echt.readFile(voll, "utf8"), dateiDa: await adapter.exists(${JSON.stringify(Z_SHAPES)}), meldung };
  `, { timeoutMs: 40_000 });
}

async function sectionW50Zwei(cdp: Cdp, _model: string): Promise<void> {
  const rec = (id: (typeof Z_IDS)[number], passed: boolean, detail: string): void => record(`${id}. ${Z_TITEL[id]}`, passed, detail);
  createdNotes.add(Z_NOTE);
  createdNotes.add(Z_SHAPES);
  // Der Umzug legt die Datei in den Papierkorb: im Lauf in den des Vaults, nicht in den des Rechners.
  const papierkorb = await cdp.evaluate<string>(`const v = app.vault.getConfig("trashOption") ?? "system"; app.vault.setConfig("trashOption", "local"); return v;`);
  const hatBlock = (t: string): boolean => t.replace(/\r\n/g, "\n").includes(`${fence}shapes\n${SHAPES_TABLE}`);
  const zeile = (e: ZweiErgebnis): string =>
    `Block nach ${e.blockNach ?? "?"} ms im Editor · ${e.gebremst} gebremste Schreibvorgänge · Platte: Block ${hatBlock(e.platte) ? "ja" : "NEIN"}, getippt ${["vorher ", "rechts ", "links "].filter((w) => e.platte.includes(w)).join("+") || "nichts"} · Datei ${e.dateiDa ? "liegt noch" : "weg"} · Meldung ${JSON.stringify(e.meldung.slice(0, 90))}`;
  try {
    await w50Leer(cdp);
    const ruhig = await zweiBereiche(cdp, { vorher: false, rechtsNach: null, linksNach: null });
    rec("Z1", ruhig.lief && ruhig.gebremst > 0 && hatBlock(ruhig.platte) && !ruhig.dateiDa, zeile(ruhig));
    // Verloren ist der Text, wenn er weder in der Notiz noch in der Datei steht.
    const probe = async (id: "Z2" | "Z3", o: { vorher: boolean; linksNach: number | null }): Promise<void> => {
      const teile: string[] = [];
      let gut = true;
      for (const rechtsNach of [120, 240]) {
        const e = await zweiBereiche(cdp, { ...o, rechtsNach });
        gut &&= e.lief && e.blockNach !== null && e.gebremst > 0 && (hatBlock(e.platte) || e.dateiDa);
        teile.push(`${rechtsNach} ms: ${zeile(e)}`);
      }
      rec(id, gut, teile.join(" ‖ "));
    };
    await probe("Z2", { vorher: false, linksNach: 150 });
    await probe("Z3", { vorher: true, linksNach: null });
  } finally {
    await cdp.evaluate(`app.vault.setConfig("trashOption", ${JSON.stringify(papierkorb)}); return true;`);
  }
}

// --- Abschnitt: Welle 50 — gleiche Blöcke und Dateien, die nicht in UTF-8 gespeichert sind (`--section w50fix`) ----------
// Gleiche Blöcke: Nach einer Änderung am ersten hängt Obsidian in der Live-Vorschau dessen Element an den zweiten, gleichen Block. Bis 0.23.0 ging das nächste Speichern in den zweiten. V1 misst diese
// Voraussetzung; ohne sie prüften V2 bis V4 nichts und gelten als nicht gemessen.
// Latin-1: Als Text gelesen steht für jedes ü und ä schon ein Ersatzzeichen (EF BF BD) da, jedes Schreiben machte es dauerhaft. Geprüft werden die Bytes auf der Platte, nicht der angezeigte Text.

const V_IDS = ["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9", "V10", "V11"] as const;
type VId = (typeof V_IDS)[number];
const V_TITEL: Record<VId, string> = {
  V1: "Voraussetzung: nach einer Änderung am ersten von zwei gleichen Blöcken steht sein Element am zweiten",
  V2: "Zwei gleiche Blöcke, Ansicht des ersten zweimal gespeichert: der zweite bleibt, wie er ist",
  V3: "Zwei gleiche Blöcke, im ersten getippt, dann Ansicht gespeichert: der zweite bleibt, wie er ist",
  V4: "Zwei gleiche shapes-Blöcke, im ersten ein Teil verschoben und zweimal gespeichert: der zweite bleibt, wie er ist",
  V5: "Latin-1: Tippen in der Ansicht einer .shapes-Datei ändert kein Byte",
  V6: "Latin-1: .shapes-Datei in einen Block umwandeln schreibt nichts, die Datei bleibt liegen",
  V7: "Latin-1: Export einer .shapes-Datei als glTF schreibt keine Datei mit Ersatzzeichen im Namen oder im Inhalt",
  V8: "Latin-1: Teil in einer .gltf verschieben schreibt keine Kopie mit Ersatzzeichen",
  V9: "Latin-1: Teil in einer .glb verschieben schreibt keine Kopie mit Ersatzzeichen",
  V10: "Latin-1: Teil in einem shapes-Block verschieben lässt die Notiz Byte für Byte gleich",
  V11: "Gegenprobe zu V8 und V9: dieselben Modelle in UTF-8 lassen sich verschieben, die Kopie trägt die Umlaute",
};
const V_NOTE = "_tdcb-gui-smoke-fix.md";
const V_SHAPES = "_tdcb-smoke-fix.shapes";
const V_EXPORT = "_tdcb-smoke-fix.gltf";
const V_GLTF = "_tdcb-smoke-fix-modell.gltf";
const V_GLB = "_tdcb-smoke-fix-modell.glb";
const V_GLTF_EDIT = "_tdcb-smoke-fix-modell.edit.gltf";
const V_GLB_EDIT = "_tdcb-smoke-fix-modell.edit.glb";
const V_ALLE = [V_NOTE, V_SHAPES, V_EXPORT, V_GLTF, V_GLB, V_GLTF_EDIT, V_GLB_EDIT];
const V_UMLAUT = "für Gäste";
const V_ERSATZ = "efbfbd";

/** Eine `.glb` nur aus dem JSON-Teil (Puffer stehen als data-URI im JSON), mit Leerzeichen auf ein Vielfaches von vier aufgefüllt. */
function glbAus(json: Buffer): Buffer {
  const chunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const kopf = Buffer.alloc(20);
  kopf.writeUInt32LE(0x46546c67, 0); kopf.writeUInt32LE(2, 4); kopf.writeUInt32LE(20 + chunk.length, 8); kopf.writeUInt32LE(chunk.length, 12); kopf.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([kopf, chunk]);
}

async function sectionW50Fix(cdp: Cdp, model: string): Promise<void> {
  const done = new Set<string>();
  const rec = (id: VId, passed: boolean, detail: string): void => { done.add(id); record(`${id}. ${V_TITEL[id]}`, passed, detail); };
  const nothing = (id: VId, reason: string): void => { done.add(id); nothingMeasured(`${id}. ${V_TITEL[id]}`, reason); };
  for (const p of V_ALLE) createdNotes.add(p);
  const editLabel = sprache("Edit model", "Modell bearbeiten");
  const hex = (path: string): Promise<string> => cdp.evaluate<string>(`
    if (!(await app.vault.adapter.exists(${JSON.stringify(path)}))) return "";
    return Array.from(new Uint8Array(await app.vault.adapter.readBinary(${JSON.stringify(path)})), (x) => x.toString(16).padStart(2, "0")).join("");`);
  const legeBytes = async (path: string, bytes: Buffer): Promise<boolean> => {
    await cdp.evaluate(`
      const b = Uint8Array.from(${JSON.stringify([...bytes])}).buffer, f = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
      if (f) await app.vault.modifyBinary(f, b); else await app.vault.createBinary(${JSON.stringify(path)}, b);
      await new Promise((r) => setTimeout(r, 600)); return true;`);
    return (await hex(path)) === bytes.toString("hex");
  };
  const weg = (path: string): Promise<unknown> => cdp.evaluate(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); if (f) await app.vault.delete(f); return true;`);
  const befehl = (id: string): Promise<boolean> => cdp.evaluate<boolean>(`return app.commands.executeCommandById(${JSON.stringify(id)}) === true;`);
  // Meldungen über einen Beobachter: ein Hinweis kann verschwunden sein, bevor jemand nachsieht.
  await cdp.evaluate(`window.__v50 = []; window.__v50W?.disconnect(); window.__v50W = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && (n.matches(".notice, .notice-container") || n.querySelector(".notice"))) window.__v50.push((n.textContent || "").trim()); }); window.__v50W.observe(document.body, { childList: true, subtree: true }); return true;`);
  const gesagt = (): Promise<string[]> => cdp.evaluate<string[]>(`const x = window.__v50.filter((t) => t !== ""); window.__v50 = []; return [...new Set(x)];`);
  const papierkorb = await cdp.evaluate<string>(`const v = app.vault.getConfig("trashOption") ?? "system"; app.vault.setConfig("trashOption", "local"); return v;`);
  const viewModeWar = await cdp.evaluate<string>(`return app.vault.getConfig("defaultViewMode") ?? "source";`);
  await setSetting(cdp, "autoRotate", false);
  await setSetting(cdp, "maxContexts", 6);

  /** Zwei gleiche Blöcke in der Live-Vorschau, beide mit lebender Leinwand; `data-probe` markiert ihre Elemente. */
  const zwei = async (block: string[]): Promise<string | null> => {
    await w50Leer(cdp);
    await setSetting(cdp, "viewMode", "immediate");
    const text = ["# Zwei gleiche", "", ...block, "", "Mitte", "", ...block, "", "Ende"].join("\n");
    const da = await cdp.evaluate<boolean>(`
      const alt = app.vault.getAbstractFileByPath(${JSON.stringify(V_NOTE)}); if (alt) await app.vault.delete(alt);
      const f = await app.vault.create(${JSON.stringify(V_NOTE)}, ${JSON.stringify(text)});
      const leaf = app.workspace.getLeaf(true);
      await leaf.openFile(f, { state: { mode: "source", source: false } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      window.__v50View = leaf.view; leaf.view.editor.setCursor({ line: 0, ch: 0 });
      for (let i = 0; i < 75; i++) {
        const b = [...leaf.view.contentEl.querySelectorAll(".cm-content .tdcb-block")];
        if (b.length === 2 && b.every((x) => x.querySelector("canvas"))) { b.forEach((x, n) => { x.dataset.probe = String(n); }); await new Promise((r) => setTimeout(r, 800)); return true; }
        await new Promise((r) => setTimeout(r, 200));
      }
      return false;`);
    return da ? text : null;
  };
  const BLOECKE = `const B = [...window.__v50View.contentEl.querySelectorAll(".cm-content .tdcb-block")];`;
  const marken = (): Promise<(string | null)[]> => cdp.evaluate(`${BLOECKE} return B.map((b) => b.dataset.probe ?? null);`);
  const editorText = (): Promise<string> => cdp.evaluate<string>(`return window.__v50View.editor.getValue();`);
  const zweiter = (t: string): string => t.slice(t.indexOf("Mitte"));
  const erster = (t: string): string => t.slice(0, t.indexOf("Mitte"));
  const tippeImErsten = (): Promise<unknown> => cdp.evaluate(`window.__v50View.editor.replaceRange("# getippt\\n", { line: 3, ch: 0 }); await new Promise((r) => setTimeout(r, 1500)); return true;`);
  const drehe = async (): Promise<boolean> => {
    // Die Leinwand kann unter eine Nachbarspalte ragen: ein Punkt, an dem sie wirklich oben liegt, mit Platz für die Bewegung.
    const p = await cdp.evaluate<[number, number] | null>(`${BLOECKE} B[0].scrollIntoView({ block: "center" }); await new Promise((r) => setTimeout(r, 300));
      const c = B[0].querySelector("canvas"), r = c.getBoundingClientRect(), oben = (x, y) => document.elementFromPoint(x, y) === c;
      for (let y = r.top + r.height / 2; y < r.bottom - 30; y += 10) for (let x = r.left + 20; x < r.right - 90; x += 10) if (oben(x, y) && oben(x + 72, y + 24)) return [x, y];
      return null;`);
    if (p === null) return false;
    const maus = (type: string, x: number, y: number, buttons: number): Promise<unknown> => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
    await maus("mouseMoved", p[0], p[1], 0); await maus("mousePressed", p[0], p[1], 1);
    for (let i = 1; i <= 8; i++) await maus("mouseMoved", p[0] + i * 9, p[1] + i * 3, 1);
    await maus("mouseReleased", p[0] + 72, p[1] + 24, 0);
    await sleepMs(900);
    return true;
  };
  const sichereAnsicht = async (): Promise<void> => { await befehl(`${PLUGIN_ID}:save-view`); await sleepMs(1500); };
  const hatAnsicht = (t: string): boolean => /^view: /m.test(t);

  try {
    // --- V1–V4. Gleiche Blöcke -------------------------------------------------
    const dreiD = [`${fence}3d`, `file: ${model}`, "height: 160", fence];
    let wandert = false;
    if ((await zwei(dreiD)) === null) nothing("V1", "nicht zwei Blöcke mit Leinwand");
    else {
      const vorher = await marken();
      await tippeImErsten();
      const nachher = await marken();
      wandert = nachher[1] === "0";
      if (wandert) rec("V1", true, `Elemente vorher ${JSON.stringify(vorher)}, nachher ${JSON.stringify(nachher)}`);
      else nothing("V1", `Obsidian hängt die Elemente hier nicht um (vorher ${JSON.stringify(vorher)}, nachher ${JSON.stringify(nachher)})`);
    }
    if (!wandert) for (const id of ["V2", "V3", "V4"] as const) nothing(id, "V1 nicht gegeben");
    else {
      const a = await zwei(dreiD);
      await gesagt();
      if (a === null || !(await drehe())) nothing("V2", "kein bedienbares Modell im ersten Block");
      else {
        await sichereAnsicht();
        const eins = await editorText();
        await sichereAnsicht();
        const ende = await editorText();
        const m = await gesagt();
        if (!hatAnsicht(erster(eins))) nothing("V2", `das erste Speichern traf den ersten Block nicht · ${JSON.stringify(m)}`);
        else rec("V2", zweiter(ende) === zweiter(a), `zweiter Block ${zweiter(ende) === zweiter(a) ? "unverändert" : "GEÄNDERT"} (view-Zeile dort ${hatAnsicht(zweiter(ende))}) · gesagt ${JSON.stringify(m)}`);
      }
      const b = await zwei(dreiD);
      if (b === null || !(await drehe())) nothing("V3", "kein bedienbares Modell im ersten Block");
      else {
        await tippeImErsten();
        const getippt = await editorText();
        await sichereAnsicht();
        const ende = await editorText();
        rec("V3", zweiter(ende) === zweiter(getippt), `zweiter Block ${zweiter(ende) === zweiter(getippt) ? "unverändert" : "GEÄNDERT"} · erster ${erster(ende) === erster(getippt) ? "unverändert" : "geändert"} · gesagt ${JSON.stringify(await gesagt())}`);
      }
      const c = await zwei([`${fence}shapes`, ...SHAPES_TABLE.split("\n"), fence]);
      if (c === null || !(await w50Tool(cdp, editLabel))) nothing("V4", "kein bedienbarer Knopf „Edit model“ am ersten shapes-Block");
      else {
        const eins = await w50MoveAndSave(cdp);
        const nachEins = await editorText();
        if (!eins.saved || erster(nachEins) === erster(c)) nothing("V4", `das erste Speichern traf den ersten Block nicht: ${eins.name ?? "kein Teil"} ${eins.grund} ${eins.notice}`);
        else {
          const nochmal = await cdp.evaluate<boolean>(`
            const input = document.querySelector(".tdcb-panel-edit-row input"); if (!input) return false;
            input.value = String(Number(input.value) + 0.5); input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 500)); return true;`);
          const geklickt = nochmal && (await clickEditButton(cdp, sprache("Save edits", "Änderungen speichern")));
          await sleepMs(1500);
          const ende = await editorText();
          rec("V4", zweiter(ende) === zweiter(c), `zweites Speichern ${geklickt ? "geklickt" : "nicht angeboten"} · zweiter Block ${zweiter(ende) === zweiter(c) ? "unverändert" : "GEÄNDERT"} · gesagt ${JSON.stringify(await gesagt())}`);
        }
      }
    }

    // --- V5–V7. .shapes in Latin-1 ----------------------------------------------
    const shapes1 = Buffer.from(SHAPES_TABLE.replace("title: Tisch", `title: Tisch ${V_UMLAUT}`), "latin1");
    const bytesUnveraendert = async (path: string, soll: Buffer): Promise<string | null> => {
      const ist = await hex(path);
      return ist === soll.toString("hex") ? null : ist === "" ? "Datei WEG" : `Bytes GEÄNDERT (${soll.length} → ${ist.length / 2}, Ersatzzeichen ${ist.includes(V_ERSATZ) ? "steht" : "steht nicht"} in der Datei)`;
    };
    await w50Leer(cdp);
    if (!(await legeBytes(V_SHAPES, shapes1))) for (const id of ["V5", "V6", "V7"] as const) nothing(id, "Latin-1-Datei nicht hergestellt");
    else {
      await gesagt();
      await openFileInLeaf(cdp, V_SHAPES);
      await sleepMs(1200);
      const wie = await cdp.evaluate<string>(`${SHAPES_LEAF} const leaf = leafFor(${JSON.stringify(V_SHAPES)}); leaf?.view.setMode?.("text"); await new Promise((r) => setTimeout(r, 300)); return typeAtEnd(leaf, "\\nbox Neu size 0.4 at 0 0.9 0");`);
      await sleepMs(3500);
      await w50Leer(cdp);
      const f5 = await bytesUnveraendert(V_SHAPES, shapes1);
      rec("V5", f5 === null, `Eingabe per ${wie} · ${f5 ?? "Bytes unverändert"} · gesagt ${JSON.stringify(await gesagt())}`);

      await legeBytes(V_SHAPES, shapes1);
      await weg(V_EXPORT);
      await openFileInLeaf(cdp, V_SHAPES);
      await sleepMs(1200);
      const lief7 = await befehl(`${PLUGIN_ID}:export-shapes-gltf`);
      await sleepMs(3000);
      const neue = await cdp.evaluate<string[]>(`return app.vault.getFiles().filter((f) => f.extension === "gltf" && Date.now() - f.stat.ctime < 6000).map((f) => f.path);`);
      for (const p of neue) createdNotes.add(p);
      const mitErsatz: string[] = [];
      for (const p of neue) if (p.includes("\uFFFD") || (await hex(p)).includes(V_ERSATZ)) mitErsatz.push(p);
      rec("V7", lief7 && mitErsatz.length === 0, `Befehl lief ${lief7} · neue glTF-Dateien ${JSON.stringify(neue)}, davon mit Ersatzzeichen ${mitErsatz.length} · gesagt ${JSON.stringify(await gesagt())}`);
      for (const p of neue) await weg(p);

      await w50Leer(cdp);
      const notiz = `# Umwandeln\n\n![[${V_SHAPES}]]\n\nEnde\n`;
      await openNote(cdp, V_NOTE, notiz, "source");
      await setCursorLine(cdp, 2);
      const lief6 = await befehl(CMD_FILE_TO_BLOCK);
      await sleepMs(4000);
      const f6 = await bytesUnveraendert(V_SHAPES, shapes1);
      const notizHex = await hex(V_NOTE);
      rec("V6", lief6 && f6 === null && notizHex === Buffer.from(notiz, "utf8").toString("hex"), `Befehl lief ${lief6} · ${f6 ?? "Datei Byte für Byte gleich"} · Notiz ${notizHex.includes(V_ERSATZ) ? "trägt ERSATZZEICHEN" : "ohne Ersatzzeichen"} · gesagt ${JSON.stringify(await gesagt())}`);
    }

    // --- V8, V9, V11. glTF und GLB in Latin-1, Gegenprobe in UTF-8 ----------------
    await setSetting(cdp, "viewMode", "on-click");
    await cdp.evaluate(`app.vault.setConfig("defaultViewMode", "preview"); return true;`);
    const modellText = model.endsWith(".gltf") ? await cdp.evaluate<string>(`return await app.vault.adapter.read(${JSON.stringify(model)});`) : "";
    const doc = modellText === "" ? null : (JSON.parse(modellText) as { asset: Record<string, unknown>; buffers?: { uri?: string }[] });
    if (doc === null || !(doc.buffers ?? []).every((b) => b.uri?.startsWith("data:"))) for (const id of ["V8", "V9", "V11"] as const) nothing(id, `Prüfmodell ${model} ist kein glTF mit eingebetteten Puffern`);
    else {
      doc.asset.copyright = `Modell ${V_UMLAUT}`;
      const json = JSON.stringify(doc);
      const verschiebe = async (path: string, edit: string, bytes: Buffer): Promise<{ da: boolean; name: string | null; saved: boolean; edit: string; original: string | null; gesagt: string[]; grund: string }> => {
        await w50Leer(cdp);
        await weg(edit);
        const da = await legeBytes(path, bytes);
        await gesagt();
        if (!da || (await ppOpenBlockNote(cdp, V_NOTE, `# Modell\n\n${fence}3d\nfile: ${path}\n${fence}\n`)) === null) return { da: false, name: null, saved: false, edit: "", original: null, gesagt: await gesagt(), grund: "Block rendert nicht" };
        const knopf = await w50Tool(cdp, editLabel);
        await sleepMs(1200);
        const bearbeitet = await cdp.evaluate<number>(`return document.querySelectorAll(".tdcb-editing").length;`);
        const r = bearbeitet > 0 ? await w50MoveAndSave(cdp) : { name: null, saved: false, grund: "kein Bearbeitungsmodus" };
        await sleepMs(1000);
        return { da: knopf, name: r.name, saved: r.saved, edit: await hex(edit), original: await bytesUnveraendert(path, bytes), gesagt: await gesagt(), grund: r.grund };
      };
      const zeile = (e: Awaited<ReturnType<typeof verschiebe>>): string => `bewegt ${e.name ?? "nichts"}, gespeichert ${e.saved} · Kopie ${e.edit === "" ? "keine" : e.edit.includes(V_ERSATZ) ? "mit ERSATZZEICHEN" : "ohne Ersatzzeichen"} · Original ${e.original ?? "gleich"} · ${e.grund} · gesagt ${JSON.stringify(e.gesagt)}`;
      for (const [id, path, edit, bytes] of [["V8", V_GLTF, V_GLTF_EDIT, Buffer.from(json, "latin1")], ["V9", V_GLB, V_GLB_EDIT, glbAus(Buffer.from(json, "latin1"))]] as const) {
        const e = await verschiebe(path, edit, bytes);
        if (!e.da) nothing(id, `kein bedienbarer Block · ${zeile(e)}`);
        else rec(id, !e.edit.includes(V_ERSATZ) && e.original === null && (e.saved || e.gesagt.some((x) => /UTF-8/.test(x))), zeile(e));
      }
      const umlaut = Buffer.from(V_UMLAUT, "utf8").toString("hex");
      const g = await verschiebe(V_GLTF, V_GLTF_EDIT, Buffer.from(json, "utf8")), h = await verschiebe(V_GLB, V_GLB_EDIT, glbAus(Buffer.from(json, "utf8")));
      rec("V11", g.edit.includes(umlaut) && h.edit.includes(umlaut), `gltf: ${zeile(g)} ‖ glb: ${zeile(h)}`);
    }

    // --- V10. shapes-Block in einer Latin-1-Notiz ---------------------------------
    const notiz10 = Buffer.from(ppBlockNote(`Notiz ${V_UMLAUT}`), "latin1");
    await w50Leer(cdp);
    if ((await ppOpenBlockNote(cdp, V_NOTE, ppBlockNote("vorher"))) === null) nothing("V10", "Block-Notiz rendert nicht");
    else {
      await w50Leer(cdp);
      const da = await legeBytes(V_NOTE, notiz10);
      await cdp.evaluate(`const leaf = app.workspace.getLeaf(true); await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(V_NOTE)}), { state: { mode: "preview" } }); app.workspace.setActiveLeaf(leaf, { focus: true }); await new Promise((r) => setTimeout(r, 1500)); return true;`);
      await gesagt();
      if (!da || !(await w50Tool(cdp, editLabel))) nothing("V10", `Ausgangslage: Latin-1 auf der Platte ${da}, kein bedienbarer Knopf „${editLabel}“`);
      else {
        await sleepMs(1000);
        const bearbeitet = await cdp.evaluate<number>(`return document.querySelectorAll(".tdcb-editing").length;`);
        const r = bearbeitet > 0 ? await w50MoveAndSave(cdp) : { name: null, saved: false, grund: "kein Bearbeitungsmodus" };
        await sleepMs(3000);
        const f10 = await bytesUnveraendert(V_NOTE, notiz10);
        const m = await gesagt();
        rec("V10", f10 === null && m.some((x) => /UTF-8/.test(x)), `bewegt ${r.name ?? "nichts"}, gespeichert ${r.saved} ${r.grund} · ${f10 ?? "Bytes unverändert"} · gesagt ${JSON.stringify(m)}`);
      }
    }
  } finally {
    await cdp.evaluate(`window.__v50W?.disconnect(); delete window.__v50View; app.vault.setConfig("trashOption", ${JSON.stringify(papierkorb)}); app.vault.setConfig("defaultViewMode", ${JSON.stringify(viewModeWar)}); return true;`).catch(() => undefined);
    await w50Leer(cdp).catch(() => undefined);
    await setSetting(cdp, "viewMode", "on-click").catch(() => undefined);
    for (const p of V_ALLE) await weg(p).catch(() => undefined);
    for (const id of V_IDS) if (!done.has(id)) nothing(id, "der Abschnitt endete, bevor dieser Punkt lief");
  }
}

// --- Abschnitt: Welle 50 — Leisten-Knopf und Messzeile für glTF, Modell für Läufe mit Bild (`--section w50modell`) ----------
// Braucht obsidian-kit >= 0.170.0. Die Modell-Punkte lesen das `model` der ankommenden Anfrage am Ersatz-Endpunkt, nicht die Anzeige.

const M_IDS = ["M1", "M2", "M3", "M4", "M5", "M6"] as const;
const M_TITEL: Record<(typeof M_IDS)[number], string> = {
  M1: "Hover-Leiste am glTF-Block: „Edit in prompt panel“ öffnet das Fenster mit dieser Datei als Ziel",
  M2: "Gegenprobe: an einer STL-Datei trägt die Leiste den Knopf nicht",
  M3: "Messzeile: für glTF 15 von 18 Antworten, bei einem neuen Modell weiter die Zeile fürs Erzeugen",
  M4: "Lauf mit Bild ohne eigene Wahl: die Anfrage trägt das Modell des Endpunkts",
  M5: "Eigenes Modell für Läufe mit Bild: die Anfrage mit Bild trägt es, die ohne Bild nicht",
  M6: "Anderer Endpunkt: die eigene Wahl gilt dort nicht, zurück am ersten gilt sie wieder",
};
const M_NOTE_GLTF = "_tdcb-gui-smoke-w50-modell.md";
const M_NOTE_STL = "_tdcb-gui-smoke-w50-stl.md";

async function sectionW50Modell(cdp: Cdp, model: string): Promise<void> {
  const done = new Set<string>();
  const rec = (id: (typeof M_IDS)[number], passed: boolean, detail: string): void => { done.add(id); record(`${id}. ${M_TITEL[id]}`, passed, detail); };
  const nothing = (id: (typeof M_IDS)[number], reason: string): void => { if (done.has(id)) return; done.add(id); nothingMeasured(`${id}. ${M_TITEL[id]}`, reason); };
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const knopf = sprache("Edit in prompt panel", "Im Prompt-Panel bearbeiten");
  const FELD = `document.querySelector(${JSON.stringify(`select[aria-label='${sprache("Model for runs with an image", "Modell für Läufe mit Bild")}']`)})`;
  const viewModeWar = await cdp.evaluate<string>(`const v = app.vault.getConfig("defaultViewMode") ?? "source"; app.vault.setConfig("defaultViewMode", "preview"); return v;`);
  let zweiter: Substitute | null = null;
  try {
    if (await cdp.evaluate<boolean>(`return app.plugins.plugins["llm-endpoint-manager"] !== undefined;`)) {
      for (const id of M_IDS) nothing(id, "das Plugin llm-endpoint-manager ist im Vault aktiv — der Ersatz-Endpunkt wäre wirkungslos");
      return;
    }
    const answers = loadPpAnswers();
    if (!answers.ok) { for (const id of M_IDS) nothing(id, answers.reason); return; }
    const sub = await startSubstitute(answers);
    ppSubstitute = sub;
    await cdp.evaluate(`
      const plugin = ${P};
      delete plugin.settings.functions;
      plugin.settings.endpoints = [{ id: ${JSON.stringify(PP_ENDPOINT_ID)}, url: ${JSON.stringify(sub.url)}, model: ${JSON.stringify(PP_MODEL)} }];
      await plugin.saveSettings();
      plugin.llm.invalidate(); plugin.llmVision?.invalidate?.();
      return true;
    `);
    const ziel = (): Promise<string> => cdp.evaluate<string>(`return (document.querySelector(".okit-prompt-panel-host .okit-prompt-panel-target")?.textContent ?? "").trim();`);
    const leiste = (): Promise<string[]> => cdp.evaluate<string[]>(`
      const block = [...document.querySelectorAll(".tdcb-block")].find((b) => b.getClientRects().length && b.querySelector(".tdcb-toolbar"));
      return block ? [...block.querySelectorAll(".tdcb-toolbar [aria-label]")].map((b) => b.getAttribute("aria-label")) : [];`);

    // --- M1–M3. Leisten-Knopf und Messzeile -----------------------------------
    if (!/\.(gltf|glb)$/i.test(model)) for (const id of ["M1", "M3"] as const) nothing(id, `Prüfmodell ${model} ist weder glTF noch GLB`);
    else {
      await w50Leer(cdp);
      await cdp.evaluate(`${PP_CLOSE_DISCARDING} ${P}.promptHost?.startNew?.(); return true;`);
      // Das Fenster nennt ein Modell ohne Endung (`TFile.basename`, wie bei `.shapes`).
      const dateiname = (model.split("/").pop() ?? model).replace(/\.[^.]+$/, "");
      if ((await ppOpenBlockNote(cdp, M_NOTE_GLTF, ["# GUI-Smoke W50 Modell (automatisch erzeugt)", "", `${fence}3d`, `file: ${model}`, fence, ""].join("\n"))) === null) {
        for (const id of ["M1", "M3"] as const) nothing(id, "3d-Block rendert nicht");
      } else {
        const vorher = await cdp.evaluate<number>(`return document.querySelectorAll(".okit-prompt-panel-host").length;`);
        const geklickt = await w50Tool(cdp, knopf);
        const offen = geklickt && await ppWaitPanelInside(cdp) && await ppWaitSettled(cdp);
        const z = await ziel();
        rec("M1", vorher === 0 && geklickt && offen && z.endsWith(`: ${dateiname}`), `Fenster vorher ${vorher} · Knopf „${knopf}“ ${geklickt ? "geklickt" : `fehlt (Leiste: ${(await leiste()).join(", ") || "leer"})`} · Ziel „${z}“ (soll ${dateiname})`);
        await bildUndBreite(cdp, "w50-gltf-im-fenster.png", ".okit-prompt-panel-host");
        // Die Messzeile hängt am Modell: mit dem gemessenen steht für dieses Ziel der glTF-Satz, für „neu“ der fürs Erzeugen.
        if (!offen) nothing("M3", "das Fenster öffnete nicht über den Knopf");
        else {
          await ppSetModel(cdp, PP_MEASURED_MODEL);
          await cdp.evaluate(`${PP_CLOSE_DISCARDING} return true;`);
          const nochmal = await w50Tool(cdp, knopf) && await ppWaitPanelInside(cdp);
          const gltf = nochmal ? (await pollState<PpQuality>(cdp, PP_QUALITY, (x) => x.shown, 8_000, 250)).state : null;
          await bildUndBreite(cdp, "w50-gltf-messzeile.png", ".okit-prompt-panel-host");
          const neu = (await ppOpenFresh(cdp)) ? (await pollState<PpQuality>(cdp, PP_QUALITY, (x) => x.shown, 8_000, 250)).state : null;
          await ppSetModel(cdp, PP_MODEL);
          rec("M3", gltf !== null && gltf.shown && (smokeDe ? /15 von 18/ : /15 of 18/).test(gltf.text) && neu !== null && neu.shown && (smokeDe ? /9 von 10/ : /9 of 10/).test(neu.text),
            `glTF: „${gltf?.text ?? "kein Fenster"}“ · neues Modell: „${neu?.text ?? "kein Fenster"}“`);
        }
      }
    }
    await w50Leer(cdp);
    createdNotes.add(SMOKE_MODEL_STL);
    await cdp.evaluate(`
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(SMOKE_MODEL_STL)});
      if (f) await app.vault.modify(f, ${JSON.stringify(FALLBACK_STL)}); else await app.vault.create(${JSON.stringify(SMOKE_MODEL_STL)}, ${JSON.stringify(FALLBACK_STL)});
      return true;
    `);
    if ((await ppOpenBlockNote(cdp, M_NOTE_STL, ["# GUI-Smoke W50 STL (automatisch erzeugt)", "", `${fence}3d`, `file: ${SMOKE_MODEL_STL}`, fence, ""].join("\n"))) === null) nothing("M2", "STL-Block rendert nicht");
    else {
      const einpassen = sprache("Fit camera to model", "Kamera auf das Modell einpassen");
      await pollUntil<boolean>(cdp, `const p = [...document.querySelectorAll(".tdcb-play")].find((x) => x.getClientRects().length); if (p) p.click(); return document.querySelector(".tdcb-block .tdcb-toolbar [aria-label]") ? true : null;`, 15_000, 500);
      const namen = await leiste();
      if (!namen.includes(einpassen)) nothing("M2", `die Leiste am STL-Block trägt „${einpassen}“ nicht, ihr Fehlen sagt nichts (Leiste: ${namen.join(", ") || "leer"})`);
      else rec("M2", !namen.includes(knopf), `Leiste am STL-Block: ${namen.join(", ")}`);
    }

    // --- M4–M6. Modell für Läufe mit Bild ---------------------------------------
    type Body = { model?: unknown; messages?: { content?: unknown }[] };
    const traegtBild = (b: Body): boolean => (b.messages ?? []).some((m) => Array.isArray(m.content) && m.content.some((c) => (c as { type?: string }).type === "image_url"));
    /** Der Dateidialog ist nicht zu bedienen: der Klick auf das Dateifeld liefert statt des Dialogs ein gezeichnetes PNG. Alles danach (Lesen, Verkleinern, Vorschau, Senden) ist der echte Weg. */
    const waehleBild = async (): Promise<boolean> => {
      await cdp.evaluate(`
        if (window.__m4Klick) return true;
        const c = document.createElement("canvas"); c.width = 64; c.height = 48;
        const g = c.getContext("2d"); g.fillStyle = "#336699"; g.fillRect(0, 0, 64, 48); g.fillStyle = "#ffcc00"; g.fillRect(12, 12, 24, 24);
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        window.__m4Klick = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
          if (this.type !== "file") return window.__m4Klick.call(this);
          const d = new DataTransfer(); d.items.add(new File([blob], "smoke.png", { type: "image/png" }));
          this.files = d.files; this.dispatchEvent(new Event("change"));
        };
        return true;
      `);
      if (!(await ppClick(cdp, ".okit-prompt-images-pick"))) return false;
      return (await pollUntil<boolean>(cdp, `return document.querySelector(".okit-prompt-panel-host .okit-prompt-images-thumb") ? true : null;`, 8_000, 200)) === true;
    };
    /** Ein Lauf im frischen Fenster, auf Wunsch mit Bild; liefert das Modell der ersten passenden Anfrage an `stub` oder den Grund, warum keine kam. */
    const laufModell = async (stub: Substitute, mitBild: boolean): Promise<string> => {
      if (!(await ppOpenFresh(cdp))) return "(Fenster öffnete nicht)";
      await cdp.evaluate(`document.querySelector(".okit-prompt-panel-host .okit-prompt-images-remove")?.click(); return true;`);
      if (mitBild && !(await waehleBild())) return "(kein Bild im Fenster)";
      const davor = stub.bodies.length;
      await ppType(cdp, PP_CREATE_PROMPT);
      await ppWaitSettled(cdp);
      if (!(await ppClick(cdp, ".okit-prompt-panel-send"))) return "(Senden nicht klickbar)";
      const ende = Date.now() + 15_000;
      let treffer: Body | undefined;
      while (Date.now() < ende && treffer === undefined) {
        await sleepMs(200);
        treffer = (stub.bodies.slice(davor) as Body[]).find((b) => traegtBild(b) === mitBild);
      }
      await pollState<PpState>(cdp, PP_READ, (st) => st.phase === "ok" || st.phase === "error", 60_000, 300);
      return treffer === undefined ? `(keine Anfrage ${mitBild ? "mit" : "ohne"} Bild, ${stub.bodies.length - davor} andere)` : String(treffer.model ?? "");
    };
    /** Einstellungsseite „Verbindung“ öffnen, etwas darin tun, schließen. */
    const inEinstellungen = async <T>(tun: (sicht: Cdp) => Promise<T>): Promise<T> => {
      const e = await oeffnePluginEinstellungen(cdp, PLUGIN_ID);
      const sicht = e.sicht as Cdp;
      try {
        if (e.lage.art !== "abschnitte") await oeffneBereich(sicht, ["Connection", "Verbindung"]);
        return await tun(sicht);
      } finally {
        await e.schliessen();
      }
    };
    const wahl = (waehle?: string): Promise<{ wert: string; text: string } | null> => inEinstellungen(async (sicht) => {
      const da = await pollUntil<boolean>(sicht, `const f = ${FELD}; return f && !f.disabled && [...f.options].some((o) => o.value === ${JSON.stringify(PP_MODEL_B)}) ? true : null;`, 12_000, 250);
      if (da !== true) return null;
      if (waehle !== undefined) {
        await sicht.evaluate(`const f = ${FELD}; f.value = ${JSON.stringify(waehle)}; f.dispatchEvent(new Event("change", { bubbles: true })); return true;`);
        await sleepMs(600);
      }
      return sicht.evaluate<{ wert: string; text: string }>(`const f = ${FELD}; return { wert: f.value, text: f.selectedOptions[0]?.textContent ?? "" };`);
    });
    /** Die Adresse der Ersatz-Zeile im Feld ändern, wie ein Nutzer (die Zeile schreibt beim Verlassen des Felds). */
    const adresse = (von: string, nach: string): Promise<boolean> => inEinstellungen(async (sicht) => {
      const da = await pollUntil<boolean>(sicht, `
        const i = [...document.querySelectorAll(".okit-ep-row input")].find((x) => x.value === ${JSON.stringify(von)});
        if (!i) return null;
        i.focus(); i.value = ${JSON.stringify(nach)}; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("blur"));
        return true;`, 12_000, 250);
      await sleepMs(1500);
      return da === true;
    });
    const gespeichert = (): Promise<string> => cdp.evaluate<string>(`return JSON.stringify(${P}.settings.functions ?? null);`);

    const ohneWahl = await wahl();
    const m4 = { text: await laufModell(sub, false), bild: await laufModell(sub, true) };
    rec("M4", ohneWahl !== null && ohneWahl.wert === "" && ohneWahl.text === sprache("Same as above", "Wie oben") && m4.text === PP_MODEL && m4.bild === PP_MODEL,
      `Feld ${JSON.stringify(ohneWahl)} · ohne Bild „${m4.text}“ · mit Bild „${m4.bild}“ (soll beide ${PP_MODEL})`);
    const eigene = await wahl(PP_MODEL_B);
    if (eigene === null) { for (const id of ["M5", "M6"] as const) nothing(id, "das Feld „Modell für Läufe mit Bild“ erschien nicht mit der Modell-Liste"); return; }
    const m5 = { text: await laufModell(sub, false), bild: await laufModell(sub, true) };
    rec("M5", eigene.wert === PP_MODEL_B && m5.text === PP_MODEL && m5.bild === PP_MODEL_B,
      `Feld „${eigene.text}“ · ohne Bild „${m5.text}“ (soll ${PP_MODEL}) · mit Bild „${m5.bild}“ (soll ${PP_MODEL_B}) · gespeichert ${await gespeichert()}`);
    zweiter = await startSubstitute(answers);
    if (!(await adresse(sub.url, zweiter.url))) { nothing("M6", "das Adressfeld der Ersatz-Zeile wurde nicht gefunden"); return; }
    const dort = await laufModell(zweiter, true);
    const zurueck = await adresse(zweiter.url, sub.url);
    const wieder = zurueck ? await laufModell(sub, true) : "(Adresse nicht zurückgestellt)";
    rec("M6", dort === PP_MODEL && wieder === PP_MODEL_B, `am zweiten Endpunkt mit Bild „${dort}“ (soll ${PP_MODEL}) · zurück am ersten „${wieder}“ (soll ${PP_MODEL_B})`);
  } finally {
    await cdp.evaluate(`
      if (window.__m4Klick) { HTMLInputElement.prototype.click = window.__m4Klick; delete window.__m4Klick; }
      app.vault.setConfig("defaultViewMode", ${JSON.stringify(viewModeWar)});
      delete ${P}.settings.functions; await ${P}.saveSettings();
      return true;`).catch(() => undefined);
    if (zweiter) await zweiter.close().catch(() => undefined);
    await ppCleanup(cdp);
    await w50Leer(cdp).catch(() => undefined);
    for (const id of M_IDS) nothing(id, "der Abschnitt endete, bevor dieser Punkt lief");
  }
}

// --- H1–H7. Heben auf obsidian-kit 0.173.0: „Back to saved view“, „New“ mit Verlauf, frühere Ergebnisse --------------------------------
// Beides kommt mit der neuen Fassung der App. An einer älteren fehlt der Knopf (H1–H3 rot) und „New“ fragt bei offenen Runden immer (H4, H5 rot).
// H6 und H7 messen, wie ein früheres Ergebnis aus dem Verlauf auf ein bestehendes Modell wirkt: an der Datei und am Stand des Fensters.
const H_IDS = ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8"] as const;
const H_TITEL: Record<(typeof H_IDS)[number], string> = {
  H1: "Leiste am Block ohne `view:`: „Back to saved view“ steht da, ist gesperrt und nennt den Grund",
  H2: "Leiste am Block mit `view:`: nach dem Drehen führt „Back to saved view“ auf die gespeicherte Ansicht zurück",
  H3: "Seitenleiste: „Saved view“ neben „Fit“, ohne `view:` gesperrt, mit `view:` führt es nach dem Drehen zurück",
  H4: "„New“ fragt nicht, wenn der Verlauf alle Runden hält (Gegenprobe: hält er weniger, fragt es und „Keep“ behält die Runden)",
  H5: "Nach „New“ stehen beide Runden im Verlauf, auch ein vorher gelöschter Eintrag",
  H6: "Früheres Ergebnis auf ein `.shapes`-Modell: „Apply“ schreibt auf dem gelesenen Stand; hat sich die Datei seither geändert, bleibt sie, wie sie ist",
  H7: "Früheres `shapes`-Ergebnis bei einem glTF-Ziel: das Fenster nimmt keine Runde auf, die Datei bleibt gleich",
  H8: "Lauf mit Bild und eigenem Bildmodell: die Versionsliste nennt das Bildmodell",
};
const H_NOTE_OHNE = "_tdcb-gui-smoke-heben-ohne.md";
const H_NOTE_MIT = "_tdcb-gui-smoke-heben-mit.md";
/** Eigener Verlaufs-Ordner: der Abschnitt löscht darin Einträge und räumt ihn am Ende ab, der Verlauf des Vaults bleibt unberührt. */
const H_HISTORY = "_tdcb-smoke-history";
/** Die gespeicherte Ansicht der Probe: weit weg vom Einpassen (auch im Abstand), damit „zurück“ nicht mit „Fit“ verwechselbar ist. */
const H_VIEW = "view: 70,40,1.4";
const H_SHAPES = "_tdcb-gui-smoke-heben.shapes";
const H_STAND = "title: Stand\nbox Marke size 0.3 0.3 0.3 at 0 0.15 0\n";
const H_SPAETER = `${H_STAND}box Nachtrag size 0.2 0.2 0.2 at 0.5 0.1 0\n`;
const H_GLTF = "_tdcb-gui-smoke-heben.gltf";
const H_GLTF_EDIT = "_tdcb-gui-smoke-heben.edit.gltf";
const H_GLTF_TEXT = JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "Marke" }] });

async function sectionW50Heben(cdp: Cdp, model: string): Promise<void> {
  const done = new Set<string>();
  const rec = (id: (typeof H_IDS)[number], passed: boolean, detail: string): void => { done.add(id); record(`${id}. ${H_TITEL[id]}`, passed, detail); };
  const nothing = (id: (typeof H_IDS)[number], reason: string): void => { if (done.has(id)) return; done.add(id); nothingMeasured(`${id}. ${H_TITEL[id]}`, reason); };
  const P = `app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]`;
  const LABEL = sprache("Back to saved view", "Zurück zur gespeicherten Ansicht");
  const FIT = sprache("Fit camera to model", "Kamera auf das Modell einpassen");
  const KURZ = sprache("Saved view", "Gespeicherte Ansicht");
  const FIT_KURZ = sprache("Fit", "Einpassen");
  const GRUND = sprache("No view is saved for this model", "Für dieses Modell ist keine Ansicht gespeichert");

  interface Knopf { aus: boolean; grund: string }
  const oeffneSidebar = (): Promise<unknown> => cdp.evaluate(`await app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-controls`)}); await new Promise((r) => setTimeout(r, 400)); return true;`);
  const seitenleiste = (): Promise<{ da: boolean; knopf: Knopf | null; davor: string }> => cdp.evaluate(`
    const buttons = [...(document.querySelector(".tdcb-panel-actions")?.querySelectorAll("button") ?? [])];
    const k = buttons.find((b) => b.textContent === ${JSON.stringify(KURZ)});
    return { da: buttons.length > 0, knopf: k ? { aus: k.disabled, grund: k.title } : null, davor: k?.previousElementSibling?.textContent ?? "" };
  `);
  const leisteJs = `[...document.querySelectorAll(".tdcb-block .tdcb-toolbar")].find((x) => x.closest(".tdcb-block").getClientRects().length)`;
  /** Sidebar schließen und die Hover-Leiste am sichtbaren Block lesen; `null`: keine Leiste. */
  const leiste = async (): Promise<{ knopf: Knopf | null; fit: Knopf | null } | null> => {
    await w50Detach(cdp);
    await pollUntil<boolean>(cdp, `return ${leisteJs} ? true : null;`, 8_000, 200);
    return cdp.evaluate(`
      const bar = ${leisteJs};
      if (!bar) return null;
      const knopf = (label) => { const k = [...bar.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label); return k ? { aus: k.disabled, grund: k.title } : null; };
      return { knopf: knopf(${JSON.stringify(LABEL)}), fit: knopf(${JSON.stringify(FIT)}) };
    `);
  };
  const stand = (): Promise<ViewValues | null> => cdp.evaluate<ViewValues | null>(`
    ${SETTLE_VIEW}
    const controller = ${P}.active.get();
    return controller ? await settleView(controller) : null;
  `);
  /** Mit echten Pointer-Events drehen und auf Ruhe warten (die Dämpfung läuft nach). */
  const drehe = async (): Promise<ViewValues | null> => {
    // Echte Maus (`Input.dispatchMouseEvent`) an einem Punkt, an dem die Block-Leinwand wirklich oben liegt: so dreht ein Nutzer.
    const p = await cdp.evaluate<{ x: number; y: number } | string>(`
      const c = [...document.querySelectorAll(".tdcb-block canvas")].find((k) => k.getClientRects().length);
      if (!c) return "keine sichtbare Leinwand im Block";
      c.scrollIntoView({ block: "center" }); await new Promise((r) => setTimeout(r, 400));
      const r = c.getBoundingClientRect(), oben = (x, y) => document.elementFromPoint(x, y) === c;
      for (let y = r.top + r.height / 3; y < r.bottom - 40; y += 10) for (let x = r.left + 20; x < r.right - 130; x += 10) if (oben(x, y) && oben(x + 100, y + 30)) return { x: Math.round(x), y: Math.round(y) };
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return "Leinwand verdeckt von " + (e ? e.tagName + "." + e.className : "nichts") + " (" + Math.round(r.width) + "x" + Math.round(r.height) + " bei " + Math.round(r.left) + "," + Math.round(r.top) + ")";
    `);
    if (typeof p === "string") { console.log(`  (Drehen: ${p})`); return stand(); }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, buttons: 0 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 10; i++) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x + i * 10, y: p.y + i * 3, button: "left", buttons: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x + 100, y: p.y + 30, button: "left", buttons: 0, clickCount: 1 });
    return stand();
  };
  const probe = (title: string, extra: string[]): string =>
    [`# GUI-Smoke ${title} (automatisch erzeugt)`, "", `${fence}3d`, `file: ${model}`, `title: ${title}`, ...extra, fence, ""].join("\n");
  const lage = (v: ViewValues | null): string => (v ? `${v.azimuth.toFixed(0)},${v.elevation.toFixed(0)},${v.distance.toFixed(2)}` : "keine");

  const vorEinstellungen = await cdp.evaluate<string>(`const s = ${P}.settings; return JSON.stringify({ historyKeep: s.historyKeep ?? null, historyFolder: s.historyFolder ?? "" });`);
  const ordnerWeg = `if (await app.vault.adapter.exists(${JSON.stringify(H_HISTORY)})) await app.vault.adapter.rmdir(${JSON.stringify(H_HISTORY)}, true);`;
  try {
    // --- H1 und H3 (erste Hälfte): Block ohne gespeicherte Ansicht --------------
    let ohneSeite: { da: boolean; knopf: Knopf | null; davor: string } | null = null;
    await w50Leer(cdp);
    await openNote(cdp, H_NOTE_OHNE, probe("Heben-ohne", []), "preview");
    await oeffneSidebar();
    if (!(await activateBlock(cdp, 0, "Heben-ohne"))) nothing("H1", `Block wird nicht live — ${await describeScene(cdp)}`);
    else {
      ohneSeite = await seitenleiste();
      const bar = await leiste();
      if (bar === null || bar.fit === null) nothing("H1", "keine Hover-Leiste mit „Fit“ am Block, das Fehlen des Knopfs sagte nichts");
      else rec("H1", bar.knopf !== null && bar.knopf.aus && bar.knopf.grund === GRUND && !bar.fit.aus,
        bar.knopf === null ? `kein Knopf „${LABEL}“ in der Leiste` : `gesperrt ${bar.knopf.aus} · Grund „${bar.knopf.grund}“ (soll „${GRUND}“) · Fit gesperrt ${bar.fit.aus}`);
    }

    // --- H3 und H2: Block mit gespeicherter Ansicht ------------------------------
    const soll = parseViewLine(H_VIEW);
    await w50Leer(cdp);
    await openNote(cdp, H_NOTE_MIT, probe("Heben-mit", [H_VIEW]), "preview");
    await oeffneSidebar();
    const live = await activateBlock(cdp, 0, "Heben-mit");
    const geladen = live ? await stand() : null;
    if (!live || !near(geladen, soll)) {
      const grund = live ? `die gespeicherte Ansicht stand nach dem Laden nicht da (${lage(geladen)}, soll ${lage(soll)})` : `Block wird nicht live — ${await describeScene(cdp)}`;
      nothing("H2", grund);
      nothing("H3", grund);
    } else {
      // H3, Seitenleiste.
      const seite = await seitenleiste();
      if (!seite.da || ohneSeite === null || !ohneSeite.da) nothing("H3", "die Seitenleiste zeigte ihre Aktionen nicht");
      else if (seite.knopf === null) rec("H3", false, `kein Knopf „${KURZ}“ in der Seitenleiste`);
      else {
        const gedreht = await drehe();
        if (near(gedreht, geladen)) nothing("H3", `das Drehen änderte die Ansicht nicht (${lage(gedreht)})`);
        else {
          const geklickt = await clickPanelButton(cdp, KURZ);
          const danach = await stand();
          rec("H3", ohneSeite.knopf !== null && ohneSeite.knopf.aus && ohneSeite.knopf.grund === GRUND && !seite.knopf.aus && seite.davor === FIT_KURZ && geklickt && near(danach, geladen),
            `ohne view: ${ohneSeite.knopf ? `gesperrt ${ohneSeite.knopf.aus}, „${ohneSeite.knopf.grund}“` : "kein Knopf"} · mit view: gesperrt ${seite.knopf.aus}, links daneben „${seite.davor}“ · gespeichert ${lage(geladen)} → gedreht ${lage(gedreht)} → nach dem Klick ${lage(danach)}`);
        }
      }
      // H2, Leiste in der Notiz. Vom gespeicherten Stand aus neu drehen.
      const bar = await leiste();
      if (bar === null || bar.fit === null) nothing("H2", "keine Hover-Leiste mit „Fit“ am Block");
      else if (bar.knopf === null) rec("H2", false, `kein Knopf „${LABEL}“ in der Leiste`);
      else {
        const gedreht = await drehe();
        if (near(gedreht, geladen)) nothing("H2", `das Drehen änderte die Ansicht nicht (${lage(gedreht)})`);
        else {
          const geklickt = await clickReal(cdp, `[...(${leisteJs})?.querySelectorAll("button") ?? []].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(LABEL)})`);
          const danach = await stand();
          rec("H2", !bar.knopf.aus && geklickt && near(danach, geladen),
            `gesperrt ${bar.knopf.aus} · geklickt ${geklickt} · gespeichert ${lage(geladen)} → gedreht ${lage(gedreht)} → nach dem Klick ${lage(danach)}`);
        }
      }
    }

    // --- H4/H5. „New“ und der Verlauf --------------------------------------------
    await w50Leer(cdp);
    if (await cdp.evaluate<boolean>(`return app.plugins.plugins["llm-endpoint-manager"] !== undefined;`)) {
      for (const id of ["H4", "H5", "H6", "H7"] as const) nothing(id, "das Plugin llm-endpoint-manager ist im Vault aktiv — der Ersatz-Endpunkt wäre wirkungslos");
      return;
    }
    const answers = loadPpAnswers();
    if (!answers.ok) { for (const id of ["H4", "H5", "H6", "H7"] as const) nothing(id, answers.reason); return; }
    const sub = await startSubstitute(answers);
    ppSubstitute = sub;
    await cdp.evaluate(`
      ${ordnerWeg}
      const plugin = ${P};
      delete plugin.settings.functions;
      plugin.settings.endpoints = [{ id: ${JSON.stringify(PP_ENDPOINT_ID)}, url: ${JSON.stringify(sub.url)}, model: ${JSON.stringify(PP_MODEL)} }];
      plugin.settings.historyFolder = ${JSON.stringify(H_HISTORY)};
      plugin.settings.historyKeep = 50;
      await plugin.saveSettings();
      plugin.llm.invalidate();
      return true;
    `);
    /** Aufträge der Verlaufs-Einträge dieses Plugins im Probe-Ordner. */
    const imVerlauf = (): Promise<string[]> => cdp.evaluate<string[]>(`
      const dir = ${JSON.stringify(H_HISTORY)};
      if (!(await app.vault.adapter.exists(dir))) return [];
      const out = [];
      for (const f of (await app.vault.adapter.list(dir)).files) {
        try {
          const r = JSON.parse(await app.vault.adapter.read(f));
          if (r.plugin === ${JSON.stringify(`${PLUGIN_ID}/prompt-history`)}) out.push(String(r.payload?.instruction ?? ""));
        } catch {}
      }
      return out;
    `);
    const beide = (l: string[]): boolean => l.includes(PP_CREATE_PROMPT) && l.includes(PP_REFINE_PROMPT);
    let bereit = await ppOpenFresh(cdp);
    for (const [prompt, runden] of [[PP_CREATE_PROMPT, 1], [PP_REFINE_PROMPT, 2]] as const) {
      if (!bereit) break;
      await ppType(cdp, prompt);
      await ppClick(cdp, ".okit-prompt-panel-send");
      bereit = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === runden, 40_000, 300)).reached;
    }
    const abgelegt = bereit && (await pollUntil<boolean>(cdp, `const dir = ${JSON.stringify(H_HISTORY)}; return (await app.vault.adapter.exists(dir)) && (await app.vault.adapter.list(dir)).files.length >= 2 ? true : null;`, 8_000, 250)) === true;
    if (!abgelegt || !beide(await imVerlauf())) {
      for (const id of ["H4", "H5"] as const) nothing(id, bereit ? "die zwei Runden standen nicht im Verlauf-Ordner" : "zwei Runden waren nicht herzustellen");
      return;
    }
    /** „New“ klicken und sehen, was folgt: eine Rückfrage (dann „Keep“) oder ein leeres Fenster. */
    const neu = async (): Promise<{ geklickt: boolean; gefragt: string; runden: number }> => {
      const geklickt = await ppClick(cdp, ".okit-prompt-panel-new");
      let gefragt = "";
      let runden = -1;
      for (let i = 0; i < 20; i++) {
        await sleepMs(200);
        gefragt = await cdp.evaluate<string>(`return (${ppAll(".modal:not(.mod-settings)")}.find((m) => m.querySelector("button"))?.textContent ?? "").trim().slice(0, 80);`);
        runden = (await ppRead(cdp))?.rounds ?? -1;
        if (gefragt !== "" || runden === 0) break;
      }
      if (gefragt !== "") {
        await cdp.evaluate(`${ppAll(".modal button")}.find((x) => /^(keep|behalten)$/i.test((x.textContent ?? "").trim()))?.click(); await new Promise((r) => setTimeout(r, 500)); return true;`);
        runden = (await ppRead(cdp))?.rounds ?? -1;
      }
      return { geklickt, gefragt, runden };
    };
    await setSetting(cdp, "historyKeep", 1);
    const zuKlein = await neu();
    // Die Einträge löschen: „New“ muss danach selbst ablegen, sonst stünde nach dem Leeren nichts mehr im Verlauf.
    await cdp.evaluate(`for (const f of (await app.vault.adapter.list(${JSON.stringify(H_HISTORY)})).files) await app.vault.adapter.remove(f); return true;`);
    await setSetting(cdp, "historyKeep", 50);
    const vorher = await imVerlauf();
    const voll = await neu();
    const danach = await imVerlauf();
    rec("H4", zuKlein.geklickt && zuKlein.gefragt !== "" && zuKlein.runden === 2 && voll.geklickt && voll.gefragt === "" && voll.runden === 0,
      `Aufbewahrung 1: ${zuKlein.gefragt ? `Rückfrage „${zuKlein.gefragt}“` : "KEINE Rückfrage"}, Runden danach ${zuKlein.runden} (soll 2) · Aufbewahrung 50: ${voll.gefragt ? `Rückfrage „${voll.gefragt}“ (soll keine)` : "keine Rückfrage"}, Runden danach ${voll.runden} (soll 0)`);
    rec("H5", voll.runden === 0 && vorher.length === 0 && beide(danach),
      `Einträge vor „New“: ${vorher.length} (gelöscht) · danach: ${JSON.stringify(danach)} · Runden im Fenster ${voll.runden}`);

    // --- H6/H7. Ein früheres Ergebnis aus dem Verlauf --------------------------
    // Ein eigener, einziger Eintrag: die erste Zeile des Dialogs ist dann eindeutig.
    await cdp.evaluate(`${PP_CLOSE_DISCARDING} for (const f of (await app.vault.adapter.list(${JSON.stringify(H_HISTORY)})).files) await app.vault.adapter.remove(f); return true;`);
    let erzeugt = await ppOpenFresh(cdp);
    if (erzeugt) {
      await ppType(cdp, PP_CREATE_PROMPT);
      await ppClick(cdp, ".okit-prompt-panel-send");
      erzeugt = (await pollState<PpState>(cdp, PP_READ, (s) => s.phase === "ok" && s.rounds === 1, 40_000, 300)).reached;
    }
    const frueher = erzeugt
      ? await pollUntil<string>(cdp, `
          const files = (await app.vault.adapter.list(${JSON.stringify(H_HISTORY)})).files;
          return files.length === 1 ? (JSON.parse(await app.vault.adapter.read(files[0])).payload?.text ?? null) : null;`, 8_000, 250)
      : null;
    if (typeof frueher !== "string") {
      for (const id of ["H6", "H7"] as const) nothing(id, "kein einzelner Verlaufs-Eintrag mit Ergebnis herzustellen");
      return;
    }
    for (const path of [H_SHAPES, H_GLTF, H_GLTF_EDIT]) createdNotes.add(path);
    const schreibe = (path: string, text: string): Promise<unknown> => cdp.evaluate(`
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
      if (f) await app.vault.modify(f, ${JSON.stringify(text)}); else await app.vault.create(${JSON.stringify(path)}, ${JSON.stringify(text)});
      return true;`);
    const lies = (path: string): Promise<string | null> => cdp.evaluate<string | null>(`
      return (await app.vault.adapter.exists(${JSON.stringify(path)})) ? await app.vault.adapter.read(${JSON.stringify(path)}) : null;`);
    /** Das Fenster auf die Datei stellen und den Eintrag über den Verlaufs-Dialog als Ausgangslage holen. `fehlt` nennt, wo der Weg abriss. */
    const holeFrueheres = async (path: string): Promise<{ fehlt: string | null; runden: number; gesagt: string }> => {
      const label = path.replace(/\.[^.]+$/, "");
      const ab = (fehlt: string): { fehlt: string; runden: number; gesagt: string } => ({ fehlt, runden: -1, gesagt: "" });
      await cdp.evaluate(`${PP_CLOSE_DISCARDING} const h = ${P}.promptHost; h.startNew(); h.setDraft(""); await new Promise((r) => setTimeout(r, 300));
        await ${P}.openPromptPanel(${JSON.stringify({ kind: "file", path, label })}); return true;`);
      if (!(await ppWaitPanelInside(cdp)) || !(await ppWaitSettled(cdp))) return ab("das Fenster stand nicht");
      const ziel = (await ppRead(cdp))?.target ?? "";
      if (!ziel.includes(label)) return ab(`Ziel „${ziel}“ statt ${label}`);
      await clearNotices(cdp);
      if (!(await ppClick(cdp, ".okit-prompt-history"))) return ab("kein Verlauf-Knopf");
      const geklickt = await pollUntil<boolean>(cdp, `const b = ${ppAll(".okit-chat-archive-use-result")}[0]; if (!b) return null; b.click(); return true;`, 8_000, 200);
      if (geklickt !== true) {
        await schliesseDialog(cdp, { fristMs: 3000 });
        return ab("der Dialog bot „Ergebnis als Ausgangslage“ nicht an");
      }
      await sleepMs(1500);
      return { fehlt: null, runden: (await ppRead(cdp))?.rounds ?? -1, gesagt: await notices(cdp) };
    };

    // H6. Erst die Kontrolle am unveränderten Modell (es wird geschrieben), dann dieselbe Folge mit einer Änderung vor „Apply“.
    await schreibe(H_SHAPES, H_STAND);
    const gleich = await holeFrueheres(H_SHAPES);
    if (gleich.fehlt !== null || gleich.runden !== 1) nothing("H6", gleich.fehlt ?? `keine Runde aus dem Verlauf (Runden ${gleich.runden}, gesagt „${gleich.gesagt}“)`);
    else {
      await ppClick(cdp, ".okit-prompt-panel-accept");
      const geschrieben = await pollState<{ disk: string }>(cdp, `return { disk: await app.vault.adapter.read(${JSON.stringify(H_SHAPES)}) };`, (x) => x.disk !== H_STAND, 12_000, 300);
      const kontrolle = nonBlank(geschrieben.state?.disk ?? "").join("\n") === nonBlank(frueher).join("\n");
      await sleepMs(1500);
      await schreibe(H_SHAPES, H_STAND);
      const danach6 = await holeFrueheres(H_SHAPES);
      if (danach6.fehlt !== null || danach6.runden !== 1) nothing("H6", danach6.fehlt ?? `im zweiten Durchgang keine Runde (Runden ${danach6.runden})`);
      else {
        await schreibe(H_SHAPES, H_SPAETER);
        await ppClick(cdp, ".okit-prompt-panel-accept");
        await sleepMs(4000);
        const disk = await lies(H_SHAPES);
        rec("H6", kontrolle && disk === H_SPAETER,
          `Kontrolle (Datei unverändert seit dem Holen): ${kontrolle ? "Ergebnis geschrieben" : `NICHT wie erwartet ${JSON.stringify(geschrieben.state?.disk)}`} · mit Änderung vor „Apply“: Datei ${disk === H_SPAETER ? "unverändert" : `GEÄNDERT ${JSON.stringify(disk)}`} · Status „${(await ppRead(cdp))?.status ?? ""}“`);
      }
    }

    // H7. glTF-Ziel.
    await schreibe(H_GLTF, H_GLTF_TEXT);
    const gltf = await holeFrueheres(H_GLTF);
    if (gltf.fehlt !== null) nothing("H7", gltf.fehlt);
    else {
      const meldung = sprache("This entry has no result that can be used here.", "Dieser Eintrag hat kein Ergebnis, das hier verwendbar ist.");
      const disk = await lies(H_GLTF);
      const bearbeitet = await lies(H_GLTF_EDIT);
      rec("H7", gltf.runden === 0 && gltf.gesagt.includes(meldung) && disk === H_GLTF_TEXT && bearbeitet === null,
        `Runden im Fenster ${gltf.runden} (soll 0) · gesagt „${gltf.gesagt}“ · Datei ${disk === H_GLTF_TEXT ? "unverändert" : "GEÄNDERT"} · ${H_GLTF_EDIT} ${bearbeitet === null ? "nicht angelegt" : "ANGELEGT"}`);
    }

    // H8. Lauf mit Bild: angefragt wird das Bildmodell, und die Liste nennt dasselbe Modell.
    await cdp.evaluate(`
      const plugin = ${P};
      plugin.settings.functions = { image: { model: ${JSON.stringify(PP_MODEL_B)} } };
      await plugin.saveSettings();
      plugin.llm.invalidate();
      plugin.llmVision?.invalidate?.();
      return true;
    `);
    if (!(await ppOpenFresh(cdp))) nothing("H8", "das Fenster ging nicht auf");
    else {
      // Die Dateiwahl ist ein `input type=file`: sein Klick legt hier ein gezeichnetes PNG hinein, statt den Systemdialog zu öffnen.
      const bild = await cdp.evaluate<boolean>(`
        const c = document.createElement("canvas"); c.width = 64; c.height = 64;
        const g = c.getContext("2d"); g.fillStyle = "#888"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#222"; g.fillRect(16, 16, 32, 32);
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        const vorher = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () {
          if (this.type !== "file") return vorher.call(this);
          const dt = new DataTransfer(); dt.items.add(new File([blob], "smoke.png", { type: "image/png" }));
          this.files = dt.files; this.dispatchEvent(new Event("change"));
        };
        try {
          document.querySelector(".okit-prompt-images-pick")?.click();
          for (let i = 0; i < 40 && !document.querySelector(".okit-prompt-images-thumb"); i++) await new Promise((r) => setTimeout(r, 150));
        } finally { HTMLInputElement.prototype.click = vorher; }
        return !!document.querySelector(".okit-prompt-images-thumb");
      `);
      if (!bild) nothing("H8", "das Bild ließ sich nicht anhängen (keine Vorschau)");
      else {
        const vorAnfragen = sub.bodies.length;
        await ppType(cdp, PP_CREATE_PROMPT);
        await ppClick(cdp, ".okit-prompt-panel-send");
        const fertig = await pollState<PpState>(cdp, PP_READ, (x) => x.phase === "ok" && x.rounds === 1, 40_000, 300);
        const koerper = sub.bodies.slice(vorAnfragen);
        const angefragt = koerper.map((b) => String(b.model));
        const mitBild = JSON.stringify(koerper).includes("data:image/");
        if (!fertig.reached || angefragt.at(-1) !== PP_MODEL_B || !mitBild) nothing("H8", `der Lauf mit Bild kam nicht zustande (Runde ${fertig.reached}, angefragt ${angefragt.join(", ")}, Bild in der Anfrage ${mitBild})`);
        else {
          await sleepMs(800);
          const liste = await cdp.evaluate<string>(`return [...document.querySelectorAll(".okit-prompt-panel")].find((x) => x.getClientRects().length)?.textContent ?? "";`);
          const abgelegt = await cdp.evaluate<string>(`
            const dir = ${JSON.stringify(H_HISTORY)};
            if (!(await app.vault.adapter.exists(dir))) return "";
            let neu = null;
            for (const f of (await app.vault.adapter.list(dir)).files) { const st = await app.vault.adapter.stat(f); if (!neu || st.mtime > neu.mtime) neu = { f, mtime: st.mtime }; }
            return neu ? String(JSON.parse(await app.vault.adapter.read(neu.f)).model ?? "") : "";
          `);
          // Die Modellzeile oben nennt das Modell des Fensters; gesucht wird der Name an der Version („… · <Modell>“).
          const anDerVersion = (m: string): boolean => liste.includes(`· ${m}`);
          rec("H8", anDerVersion(PP_MODEL_B) && !anDerVersion(PP_MODEL) && abgelegt === PP_MODEL_B,
            `angefragt ${angefragt.at(-1)} · an der Version: ${anDerVersion(PP_MODEL_B) ? PP_MODEL_B : anDerVersion(PP_MODEL) ? PP_MODEL : "keines der beiden"} · im Verlauf abgelegt „${abgelegt}“ (soll ${PP_MODEL_B})`);
        }
      }
    }
    await cdp.evaluate(`const plugin = ${P}; delete plugin.settings.functions; await plugin.saveSettings(); plugin.llm.invalidate(); plugin.llmVision?.invalidate?.(); return true;`);
  } finally {
    await cdp.evaluate(`
      ${ordnerWeg}
      const vor = JSON.parse(${JSON.stringify(vorEinstellungen)});
      if (vor.historyKeep !== null) ${P}.settings.historyKeep = vor.historyKeep;
      ${P}.settings.historyFolder = vor.historyFolder;
      await ${P}.saveSettings();
      return true;`).catch(() => undefined);
    await ppCleanup(cdp);
    await w50Leer(cdp).catch(() => undefined);
    for (const id of H_IDS) nothing(id, "der Abschnitt endete, bevor dieser Punkt lief");
  }
}

/** Soll-Liste (Nenner der Bilanz): jeder Punktname, den ein Abschnitt aufzeichnen kann, nach Abschnitt. Bei `--section` ist die
 *  Teilmenge das Soll; ein Name ausserhalb wirft in `createBilanz`. Jeder Punkt hat GENAU EINEN Namen (Erfolg, Fehlschlag und
 *  Uebersprungen zeichnen dieselbe Zeile auf) — Sammelnamen wie „B2-B12“ gibt es nicht, `skipIds` verbucht jede Kennung einzeln. */
const PUNKTE_VORLAUF = ["Keine liegen gebliebenen Smoke-Dateien aus einem abgebrochenen frueheren Lauf"] as const;
const PUNKTE_JE_SECTION: Record<string, readonly string[]> = {
  active: [
    "1. Modus 'erst auf Klick': beide Blöcke starten als Standbild",
    "2. Sidebar zeigt zunächst den Platzhalter",
    "3. Klick aufs Standbild füllt die Sidebar (Smoke-#4-Befund)",
    "4. 'Save view' ist bedienbar, nicht nur sichtbar",
    "5. Genau ein Block ist als aktiv markiert",
    "6. Der Titel des aktiven Blocks hebt sich ab",
    "7. Der Aktiv-Rahmen liegt auf der Bühne",
    "8. Der Akzent folgt dem Theme (hell ≠ dunkel)",
    "9. 'Save current view as image' legt ein PNG an, das das Modell zeigt",
  ],
  view: [
    "V1. Drehen per echter Maus-Interaktion bewegt die Kamera",
    "V2. 'Save view' schreibt eine view:-Zeile in den Block",
    "V3. Die gemerkte Ansicht steht nach dem Neuöffnen wieder da",
    "V3b. Ein zweiter Speicherzyklus verschiebt die Ansicht nicht weiter",
    "V4. Nahe an einem Standardwinkel steht der Name im Block, nicht drei Zahlen",
    "V5. 'Clear view' entfernt die Zeile wieder (Lesemodus)",
    "V6. Im Editor gespeichert, per Undo rückgängig",
    "V7. Sidebar zu → Hover-Leiste erscheint, Sidebar auf → verschwindet",
    "V8. Der Wechsel läuft ohne Neuaufbau der Notiz",
    "V9. Im Embed sind 'Save view'/'Clear view' deaktiviert, 'Fit' nicht",
    "V10. Der deaktivierte Knopf sagt auch, warum",
    "V11. Die geöffnete Datei zeigt das Modell, kann aber nichts merken",
    "V12. 'view: quatsch' erzeugt eine Hinweiszeile",
    "V13. Das Modell bleibt trotz kaputter Ansicht sichtbar",
    "SMOKE.md 'Ansicht merken' Punkt 5 (fünf Etagen, Aktiv-Rahmen)",
  ],
  basis: [
    "B1. Der Block rendert ein sichtbares Modell (nicht nur ein Canvas)",
    "B2. Orbit per echter Maus dreht die Kamera",
    "B3. Das Mausrad ändert die Distanz",
    "B4. Pan (rechte Maustaste) verschiebt das Bild",
    "B5. Doppelklick setzt die Ansicht auf den Einpass-Zustand zurück",
    "B5b. Nach dem Reset gilt der Blick nicht als vom Nutzer bewegt",
    "B6. Im Split schrumpft der Viewport mit — auch der Renderer-Puffer",
    "B6b. Ein bewegter Blick bleibt, wenn der Viewport schmaler wird",
    "B6c. Ein nicht bewegter Blick wird neu eingepasst, wenn der Viewport schmaler wird",
    "B7. Der Viewport folgt dem Theme (hell ≠ dunkel)",
    "B8. Eine extern neu erzeugte Datei erneuert die Ansicht ohne Neustart",
    "B9. Achtmal im Block getippt hinterlässt keine verwaisten Canvas",
    "B10. Beim Durchscrollen zeigen alle fünf Blöcke ein Modell",
    "B11. 'Maximum live 3D views' = 2 hält nur zwei Ansichten live",
    "B12. Das Standbild zeigt das Modell, nicht eine leere Fläche",
    "B13. Fehlende Datei nennt den Pfad",
    "B14. Falsche Endung nennt die unterstützten Formate",
    "B15. Ein Tippfehler im Schlüssel meldet sich, versteckt aber das Modell nicht",
    "B16. Eine STL-Datei lädt und ist sichtbar",
    "B17. Die drei Beleuchtungs-Zustände erzeugen drei verschiedene Bilder",
    "B18. Ein mehrteiliges glTF findet seine .bin im Vault",
    "B19. Eine Draco-GLB nennt Grund und Ausweg und zeigt kein Modell",
    "B20. Eine 3MF-Datei lädt und ist sichtbar",
    "B21. Eine OBJ-Datei ohne MTL lädt im Theme-Material",
    "B22. Eine OBJ-Datei mit MTL im selben Ordner zeigt die Materialfarben der MTL",
    "B23. Eine PLY-Datei mit Flächen und Eckenfarben lädt und ist sichtbar",
    "B24. Eine G-Code-Datei zeigt ihre Linien",
    "B25. Eine XYZ-Punktwolke mit Farben lädt und ist sichtbar",
    "B26. Eine PCD-Punktwolke ohne Farbe lädt im Theme-Material",
    "B27. Bei ausgeschaltetem „Allow external resources“ geht keine Anfrage an eine externe Textur-URL",
    "SMOKE.md 'Zusätzlich' (Popout-Fenster)",
    "SMOKE.md Punkt 8 (Klick-Modus)",
  ],
  files: [
    "F1. Eine 3D-Datei öffnet sich als eigene View und zeigt das Modell",
    "F2. In der Datei-Ansicht drehen und per Doppelklick zurücksetzen",
    "F3. Das zweite Format lädt in der Datei-Ansicht",
    "F4. Ein `![[modell]]`-Embed rendert im Lesemodus",
    "F5. Die Höhenangabe aus `![[modell|300]]` kommt an",
    "F6. Ein `gltf`-Codeblock rendert seinen eigenen Quelltext",
    "F7. Kaputtes glTF-JSON sagt genau das",
    "SH1. Ein ```shapes-Block rendert seine Teile",
    "SH2. Eine kaputte Zeile kostet nur sich selbst und wird mit Nummer gemeldet",
    "SH3. Ein Block ohne gültiges Teil sagt das und zeichnet nichts",
    "SH4. Dieselbe DSL als Datei rendert über ```3d file: und als Embed",
    "SH5. Export schreibt eine glTF-Datei, die ihre Quelle nennt",
    "F8. 'Maximum live 3D views' ist ein Slider von 0 bis 12",
    "F8b. Die Hilfe-Zeile steht als ERSTE Zeile im Settings-Tab",
    "F9. 'Maximum live 3D views' = 0 friert nichts ein",
    "F10. Codeblock und Embed rendern in derselben Notiz nebeneinander",
    "F11. Codeblock UND Embed folgen dem Theme",
  ],
  shapesfile: [
    "SH6. Die .shapes-Datei öffnet in der eigenen Ansicht mit Pillen",
    "SH6b. Drei Pillen und Start in Split ab 700 px",
    "SH7. Tippen schreibt die Datei und rendert das Modell neu",
    "SH8. Eine kaputte Zeile ist im Text markiert",
    "SH13. Das Modell der Dateiansicht sitzt in der Mitte und wird bei jeder Größenänderung neu gerahmt (nichts abgeschnitten, auch im schmalen Pane)",
    "SH14. Text- und Split-Ansicht haben ein sichtbares Ende: Rahmen, Abschlusslinie, im Split eine Trennlinie, Höhen innerhalb der Fläche",
    "SH14b. Trennlinie im Split",
    "SH15. Pfeiltasten schieben die Ansicht eines Blocks im Lesemodus (echter Klick fokussiert, echte Tasten)",
    "SH15b. Pfeiltasten schieben die Ansicht eines Blocks im Live Preview, die Cursorzeile des Editors bleibt",
    "SH16. Die Höhe des Editors folgt dem Text: 5 Zeilen ≈ 5 Zeilenhöhen, 200 Zeilen = Textspalte und scrollen innen, leere Datei ≥ 3 Zeilenhöhen, Split dieselbe Regel",
    "SH16b. Split-Teil der Editor-Höhe",
    "SH17. Der Editor-Rahmen bleibt durchgezogen 1 px, im Fokus ohne gepunkteten Outline und mit anderer Randfarbe",
    "SH21. Suche im Text der Datei: Mod+F führt ins Suchfeld, das Suchwort überschreibt nichts in der Datei, Escape führt zurück",
    "SH22. Der Text der Datei ist in Hell und Dunkel lesbar: Schreibmarke, Zeilennummern, Suchleiste, Treffer",
    "SH18. Schließen direkt nach dem Tippen speichert die Eingabe",
    "SH19. Tippen während des Dateiwechsels überschreibt die nächste Datei nicht",
    "SH20. BOM und CRLF bleiben beim Speichern erhalten",
    "SH9. Block → Datei: neue .shapes-Datei mit dem Blocktext, die Notiz verweist darauf",
    "SH10. Datei → Block: abgelehnt bei zwei Verweisen, durchgeführt bei einem",
    "SH11. Datei → Block bei offener Ansicht mit ungespeichertem Tippen verliert nichts",
    "SH12. Befehle sind registriert und nur am richtigen Ort verfügbar",
    "SH12b. Kontextmenü-Einträge mit Icon",
  ],
  edit: [
    "E1. 'Edit model' schaltet den Bearbeitungsmodus ein",
    "E2. Ein Klick aufs Modell wählt einen Knoten aus",
    "E3. Verschieben macht 'Save edits' bedienbar und schreibt die .edit-Datei",
    "E4. Die Original-Datei wird dabei nicht angefasst",
    "E5. Beim Wiedereinstieg sitzt die gespeicherte Verschiebung wieder",
    "E6. Ein 'env__'-Knoten ist gesperrt — und ohne Sperre wäre er auswählbar",
    "E8. Ein Klick auf einen Knoten mit geteiltem Mesh wählt nichts aus — und meldet warum",
    "E7. Ungespeicherte Änderungen fragen nach — 'Keep editing' bleibt, 'Discard' verlässt",
    "SMOKE.md Edit mode Punkt 6 (Abnahme-Test im outpost-Repo)",
    "SMOKE.md Edit mode Punkt 7 (Regeneration bei offenem Edit-Modus)",
    "Gizmo-Drag selbst",
  ],
  cameras: [
    "K1. Eine benannte Kamera aus der Datei wird angefahren (Bild ≠ Auto-Einpassen)",
    "K2. Ein Kameraname mit Leerzeichen ist erreichbar (`Schnitt A`)",
    "K4. Ein unbekannter Name nennt die vorhandenen Kameras und zeigt das Modell trotzdem",
    "K5. Eine orthographische Kamera meldet sich als nicht unterstützt",
    "K6. Ein doppelt vergebener Name meldet die Mehrdeutigkeit und fährt trotzdem an",
    "K7. `camera:` auf einer STL nennt das Format als Bedingung",
    "K3. Nach dem Anfahren bleibt der Blick frei (Orbit ändert das Bild)",
  ],
  clickrace: [
    "R0. Block aktivierbar (Voraussetzung der Klick-Sturm-Probe)",
    "R1. Grundlinie: 20 atomare Klicks ohne Sturm kommen alle an",
    "R2. Lastfall: der reale Klick-Pfad (synchrones element.click()) übersteht den Panel-Sturm",
    "R3. Positivkontrolle: Press/Release-Split (clickReal, 15ms Haltezeit) verliert Treffer im selben Sturm",
  ],
  promptpanel: PP_IDS.map((id) => `${id}. ${PP_TITEL[id]}`),
  claude: CL_IDS.map((id) => `${id}. ${CL_TITEL[id]}`),
  w50neu: W50_IDS.map((id) => `${id}. ${W50_TITEL[id]}`),
  w50modell: M_IDS.map((id) => `${id}. ${M_TITEL[id]}`),
  w50extra: X_IDS.map((id) => `${id}. ${X_TITEL[id]}`),
  w50zwei: Z_IDS.map((id) => `${id}. ${Z_TITEL[id]}`),
  w50fix: V_IDS.map((id) => `${id}. ${V_TITEL[id]}`),
  w50heben: H_IDS.map((id) => `${id}. ${H_TITEL[id]}`),
};

const SECTIONS: { key: string; title: string; run: (cdp: Cdp, model: string) => Promise<void> }[] = [
  { key: "active", title: "Aktiver Block + Sidebar (2026-08-04)", run: sectionActiveBlock },
  { key: "view", title: "Ansicht merken (SMOKE.md 2026-07-25)", run: sectionSaveView },
  { key: "basis", title: "Basis-Checkliste (SMOKE.md Punkte 1-10)", run: sectionBasics },
  { key: "files", title: "Datei-nativer Ausbau (SMOKE.md 2026-07-24)", run: sectionFiles },
  { key: "shapesfile", title: "shapes-Dateiansicht und Umwandeln (SMOKE.md 2026-10-03)", run: sectionShapesFile },
  { key: "promptpanel", title: "Prompt-Panel gegen Ersatz-Endpunkt (SMOKE.md 2026-10-03)", run: sectionPromptPanel },
  { key: "claude", title: "Claude über den LLM Endpoint Manager (SMOKE.md 2026-10-25)", run: sectionClaude },
  { key: "edit", title: "Edit mode (SMOKE.md 2026-07-26)", run: sectionEditMode },
  { key: "w50neu", title: "Anfasser und glTF per Prompt (Welle 50)", run: sectionW50 },
  { key: "w50modell", title: "Leisten-Knopf und Messzeile für glTF, Modell für Läufe mit Bild (Welle 50)", run: sectionW50Modell },
  { key: "w50extra", title: "Shader-GPU-Grenze, .shapes-Embed, Grundriss (Welle 50)", run: sectionW50Extra },
  { key: "w50zwei", title: "Datei → Block, dieselbe Notiz in zwei Bereichen (Welle 50)", run: sectionW50Zwei },
  { key: "w50fix", title: "Gleiche Blöcke, Dateien nicht in UTF-8 (Welle 50)", run: sectionW50Fix },
  { key: "w50heben", title: "Zurück zur gespeicherten Ansicht, „New“ mit Verlauf (obsidian-kit 0.173.0)", run: sectionW50Heben },
  { key: "cameras", title: "Kameras aus der Datei (SMOKE.md 2026-09-02)", run: sectionCameras },
  { key: "clickrace", title: "Klick-Sturm-Probe (Task 'clickReal misst am ersetzten DOM womoeglich vorbei')", run: sectionClickRace },
];

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const flag = (name: string): string | undefined => args.value(name);
  const port = Number(flag("port"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("--port <1024-65535> ist Pflicht (kein Standardport: 9222 gehoert der regulaeren Instanz). Beispiel: npm run smoke:gui -- --port 9390 --vault 3d-codeblocks");
  }
  smokePort = port;
  smokeDe = flag("lang") === "de";
  if (smokeDe) {
    PP37_NO_NOTE = "Öffne eine Notiz, um einen Codeblock einzufügen.";
    PP37_READING = "Leseansicht";
    PP_EDIT_LABEL = "Im Prompt-Panel bearbeiten";
    PP_STALE_MESSAGE = "Block geändert: Sein Inhalt weicht von dem ab, den das Panel geöffnet hat; nichts geschrieben.";
  }
  const keep = args.has("keep");
  const modelArg = flag("model");
  const vault = flag("vault");
  const sectionArg = flag("section");

  // `--skip a,b` lässt Abschnitte weg (Gegenprobe: misst ein Abschnitt den Rest des Laufs mit?).
  const skipped = new Set((flag("skip") ?? "").split(",").filter((k) => k !== ""));
  // `--section a,b` fährt mehrere Abschnitte in der Reihenfolge von SECTIONS (Bisektion von Zustandslecks, Fokus-Lauf auf die WebGL-Abschnitte schneiden).
  const wanted = sectionArg ? sectionArg.split(",").map((k) => k.trim()) : null;
  const sections = (wanted ? SECTIONS.filter((s) => wanted.includes(s.key)) : SECTIONS).filter((s) => !skipped.has(s.key));
  if (sections.length === 0) {
    throw new Error(`Unbekannter --section ${sectionArg}. Bekannt: ${SECTIONS.map((s) => s.key).join(", ")}`);
  }

  // Soll-Liste der gewaehlten Abschnitte (plus Vorlauf-Punkt) = Nenner der Bilanz.
  const ohneSoll = sections.filter((x) => PUNKTE_JE_SECTION[x.key] === undefined).map((x) => x.key);
  if (ohneSoll.length > 0) throw new Error(`Abschnitt ohne Soll-Liste in PUNKTE_JE_SECTION: ${ohneSoll.join(", ")}`);
  sollListe = [...PUNKTE_VORLAUF, ...sections.flatMap((x) => PUNKTE_JE_SECTION[x.key] ?? [])];
  bilanz = createBilanz({ punkte: sollListe });

  console.log(`GUI-Smoke — Obsidian auf Port ${port}`);
  // Herkunft des Builds prueft `ladePluginNeu` unten (`repoMainJs` → `requireEigenerBuild`): ein Lauf gegen einen Store-Build
  // oder fremden Stand wird dort abgelehnt, bevor etwas neu geladen wird. Gemessen 2026-08-30: Vault-Build vom 15.08. gegen
  // das Repo, beide 0.3.1 — `manifest.version` ist dafuer blind.
  const repoMainJs = join(cwd(), "main.js");
  if (!existsSync(repoMainJs)) throw new Error("main.js fehlt — erst `npm run build`, dann den Smoke.");

  // Staging-Vault aus dem getrackten Fixture bauen (wie `shots.ts --setup`): Notizen, Modelle, Einstellungen und Layout kommen
  // aus dem Repo, nicht aus dem Zustand eines frueheren Laufs. Nur fuer den eigenen Staging-Vault; ein anderer Vault
  // (`--vault outpost-worldbuilding`) wird nie ueberschrieben, `--ohne-fixture` schaltet es fuer den eigenen ab.
  // Der Vault wird VOR dem Anhaengen gebaut; das Plugin laedt danach neu und liest `data.json` frisch.
  if ((vault ?? REPO_NAME) === REPO_NAME && !args.has("ohne-fixture")) {
    const vaultDir = stagingVaultDir(REPO_NAME);
    console.log(`Staging-Vault aus dem Fixture: ${vaultDir}`);
    for (const zeile of buildVault({
      repoRoot: cwd(),
      vaultDir,
      fixtureDir: join(cwd(), "docs/images/fixture"),
      generator: "make-models.mjs",
      pluginId: PLUGIN_ID,
    })) {
      console.log(`  ${zeile}`);
    }
  }
  const cdp = await Cdp.attach(port, vault);
  // Ein verdecktes Fenster (anderer Space, Fokus bei einer anderen App) rendert nichts: Lesemodus leer, 0 Bilder je Sekunde,
  // `visibilityState` hidden (gemessen 2026-10-04: PP5/7/8/9 und SH15 rot oder nicht gemessen, ohne Codeaenderung). Erst sichtbar
  // machen, sonst misst der Lauf nur die Umgebung (CORE-TEST-22). Die Brücke legt das Fenster zuerst nur daneben (setBounds),
  // statt den Vordergrund zu nehmen.
  await requireVisible(cdp).catch((e: unknown) => console.error(`requireVisible: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`));
  // Stufe 1b meldet „genuegte“, solange `visibilityState` im Moment der Verschiebung sichtbar war; gemessen 2026-10-04
  // fiel das Fenster danach zurück auf hidden (0 Bilder je Sekunde, Lesemodus leer). Deshalb NACH der Brücke noch einmal
  // prüfen und im Space-Fall (Stufe 2 der Brücke) das Fenster wirklich holen: show/moveTop/focus. Nimmt den Vordergrund
  // — der Lock (`--exclusive focus`) ist dafür da.
  const stillVisible = await pollUntil(cdp, `return document.visibilityState === "visible" ? true : null;`, 2500, 300);
  if (!stillVisible) {
    console.error("requireVisible: Fenster nach der Brücke wieder hidden — hole es nach vorn (show/moveTop/focus)");
    await cdp.evaluate(`const w = window.require("electron").remote.getCurrentWindow(); if (w.isMinimized()) w.restore(); w.show(); w.moveTop(); w.focus(); return true;`).catch(() => undefined);
    const later = await pollUntil(cdp, `return document.visibilityState === "visible" ? true : null;`, 5000, 300);
    if (!later) throw new Error("Obsidian-Fenster bleibt hidden (anderer Space, Bildschirm gesperrt?) — der DOM misst dann nichts; Fenster von Hand nach vorn holen und den Lauf wiederholen.");
  }
  // Ausserhalb des try, damit das `finally` ihn auch nach einem Abbruch mitten im Lauf
  // zurueckschreiben kann — sonst bliebe der Vault im Smoke-Zustand stehen.
  // Ein Schnappschuss der GANZEN Einstellungen, nicht nur des einen Feldes: die
  // Abschnitte stellen um, was sie brauchen (Ansichtsmodus, Kontext-Budget), und die
  // Wiederherstellung darf nicht daran hängen, dass jeder von ihnen sauber zu Ende läuft.
  let previousSettings: string | null = null;

  // Dieselbe Aufraeumarbeit wie im `finally` unten — als eigene Funktion, damit der
  // SIGINT/SIGTERM-Handler sie aufrufen kann, ohne Code zu duplizieren. Ein Ctrl-C mitten
  // im Lauf ueberspringt das `finally` NICHT (try/catch-Semantik), sondern beendet den
  // Node-Prozess sofort — ohne eigenen Handler bleiben `previousSettings` unwiederhergestellt
  // und `createdNotes` im Vault stehen (gemessen: der naechste Lauf liest sie als Fremdzustand,
  // z. B. `viewMode: on-click` verfaelscht B-Pruefpunkte, `_tdcb-*`-Notizen verstopfen B9/B10).
  const cleanupState = async (): Promise<void> => {
    if (previousSettings !== null) {
      await cdp
        .evaluate(`
          const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
          if (plugin) {
            Object.assign(plugin.settings, JSON.parse(${JSON.stringify(previousSettings)}));
            await plugin.saveSettings?.();
          }
          return true;
        `)
        .catch(() => undefined);
    }
    // Prompt-Panel-Abschnitt: Ersatz-Endpunkt aus den Einstellungen, Panel-Blatt zu, Server zu. Nach der
    // Wiederherstellung oben, weil ein Schnappschuss aus einem abgebrochenen Vorlauf den Ersatz mitbringen kann.
    await ppCleanup(cdp);
    await clCleanup(cdp);
    if (!keep && shapesFileOwned) {
      // Nur Weissliste (siehe sectionShapesFile); Ansichten zuerst schliessen, sonst legt ihr
      // Schlusssichern eine geloeschte Datei neu an.
      await cdp
        .evaluate(`
          ${SHAPES_WIPE}
          return true;
        `)
        .catch(() => undefined);
    }
    if (!keep && shapesExportOwned) {
      await cdp
        .evaluate(`
          for (const f of app.vault.getFiles().filter((f) => f.name === ${JSON.stringify(SHAPES_EXPORT_NAME)})) {
            await app.vault.delete(f);
          }
          return true;
        `)
        .catch(() => undefined);
    }
    if (!keep) {
      await cdp
        .evaluate(`
          for (const path of ${JSON.stringify([...createdNotes])}) {
            const file = app.vault.getAbstractFileByPath(path);
            if (file) await app.vault.delete(file);
          }
          return true;
        `)
        .catch(() => undefined);
    }
  };

  // Abbruch-Modul der Bruecke (README § Abbruch): bei Ctrl-C raeumt es `cleanupState` auf, druckt die Bilanz und endet mit
  // Exit 130. Angemeldet VOR der ersten Mutation.
  const zustand = beimAbbruch(cleanupState, "Smoke-Zustand zurücksetzen");

  try {
    // Ohne Fokus drosselt Chromium den Renderer: gemessen 2026-08-04 blieb im Hintergrund das DOM der Notiz komplett leer
    // (`.tdcb-block` = 0, kein Notiztext), obwohl `app.workspace` die Datei korrekt als aktiv meldete. Ein eigenes
    // `Page.bringToFront` bewirkt dagegen nichts (gemessen Welle 28); die Sichtbarkeit stellt `requireVisible` her.
    // Die Fokus-Emulation setzt `requireVisible` oben (Bruecke, seit 9eb35c2); gemessen 2026-08-14: ohne sie flackerte der
    // Lauf zwischen 21/21 und Totalausfall.
    // Fokus ist Voraussetzung, nicht Prüfgegenstand: ohne ihn drosselt Chromium den
    // Renderer, das Modell rendert nicht und ALLE Prüfpunkte werden rot — die Suche
    // beginnt dann am Plugin statt am Fenster. Deshalb hier abbrechen, mit Ansage.
    const focused = await cdp.evaluate<boolean>(
      `return document.hasFocus() && document.visibilityState === "visible";`,
    );
    if (!focused) {
      throw new Error(
        "Das Obsidian-Fenster hat keinen Fokus — Chromium drosselt dann den Renderer und " +
          "jeder Prüfpunkt wäre rot, ohne dass am Plugin etwas fehlt. Fenster nach vorn " +
          "holen (oder andere Obsidian-Fenster schliessen) und erneut fahren.",
      );
    }

    const version = await cdp.evaluate<string>(`return window.app?.appId ? app.vault.getName() : "";`);
    if (!version) throw new Error("Obsidians `app` ist im Renderer nicht erreichbar.");
    console.log(`Vault: ${version}\n`);

    // Das Plugin NEU LADEN, bevor irgendetwas gemessen wird. `npm run deploy` ersetzt
    // nur die Dateien; die laufende Obsidian-Instanz behält den alten Code im Speicher.
    // Ohne diesen Schritt misst der Smoke den zuletzt geladenen Stand und meldet ihn als
    // Ergebnis für den gerade gebauten — aufgefallen 2026-08-14 in der Gegenprobe: eine
    // absichtlich kaputte Version lief mit 13/13 grün durch.
    // Frisches Profil: Vertrauensdialog bestätigen, Restricted Mode aufheben, Plugin laden (Dach-AGENTS § Staging-Vaults).
    const instanz = await bereiteInstanzVor(cdp, { pluginIds: [PLUGIN_ID], nurVault: vault?.startsWith("3d-codeblocks-") ? vault : "3d-codeblocks", sprache: flag("lang") === "de" ? undefined : "en" });
    if (instanz.plugins[PLUGIN_ID] === "fehlt") console.error(`bereiteInstanzVor: ${instanz.hinweis}`);
    const neu = await ladePluginNeu(cdp, PLUGIN_ID, { repoMainJs, melde: console.error });
    if (!neu.geladen) throw new Error(`Plugin ${PLUGIN_ID} ist nicht aktiv — ${neu.hinweis}`);
    if (!neu.aktuell) throw new Error(neu.hinweis);
    // Die Sidebar-Leaf aus einem früheren Lauf überlebt den Reload mit einer View-Instanz aus dem ALTEN Code — sie sieht
    // richtig aus, ist aber an nichts mehr angeschlossen. Abräumen; der open-controls-Befehl erzeugt gleich eine frische.
    await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(CONTROLS_VIEW)}); await new Promise((r) => setTimeout(r, 300)); return true;`);
    console.log(`${neu.hinweis}\n`);

    // Alle Namen, die dieser Treiber je anlegt, tragen das Praefix `_tdcb-` (SMOKE_NOTE_*/
    // SMOKE_MODEL_* oben, ausnahmslos) — das macht liegen gebliebene Dateien aus einem per
    // SIGINT/SIGTERM abgebrochenen frueheren Lauf erkennbar, BEVOR dieser Lauf selbst welche
    // anlegt. Ohne diesen Punkt faellt so ein Rest still unter den Tisch: `createdNotes` ist
    // in diesem Lauf leer, das `finally` raeumt also nur eigene Spuren weg, nie fremde.
    const leftover = await cdp.evaluate<string[]>(`
      return app.vault.getFiles().map((f) => f.path).filter((p) => p.startsWith("_tdcb-"));
    `);
    record(
      "Keine liegen gebliebenen Smoke-Dateien aus einem abgebrochenen frueheren Lauf",
      leftover.length === 0,
      leftover.length === 0
        ? "kein Rest im Vault"
        : `${leftover.length} Datei(en) gefunden und entfernt: ${leftover.join(", ")} — vermutlich Ctrl-C/Crash im vorigen Lauf vor dessen Aufraeumen; dieser Lauf faehrt normal weiter`,
    );
    if (leftover.length > 0) {
      await cdp.evaluate(`
        for (const path of ${JSON.stringify(leftover)}) {
          const file = app.vault.getAbstractFileByPath(path);
          if (file) await app.vault.delete(file);
        }
        return true;
      `);
    }

    // Ein Modell aus dem Vault nehmen: der Treiber bringt keine Testdaten mit, damit
    // im Repo keine Vault-Pfade landen (Pfad-Guard) und er in jedem Vault läuft.
    //
    // ⚠️ Die Auswahl nimmt das erste Modell, das der Pruefling auch LADEN kann — nicht
    // einfach das erste. Anlass 2026-08-30: im Produktiv-Vault lag als erste .glb eine
    // Datei, deren GLB-JSON-Chunk mit 0x00 statt 0x20 gepolstert war (glTF 2.0 verlangt
    // fuer den JSON-Chunk Leerzeichen; Nullbytes sind das BIN-Padding). Der Pruefling
    // lehnte sie korrekt ab, es entstand kein Canvas — und weil 17 der 19 Pruefpunkte am
    // Rendering haengen, meldete der Lauf 2/19 und sah aus wie ein kaputtes Plugin.
    // Kaputte Testdaten muessen als kaputte Testdaten auffallen, nicht als Regression.
    const picked = await cdp.evaluate<{ path: string | null; skipped: string[] }>(`
      const wanted = ${JSON.stringify(modelArg ?? null)};
      if (wanted) return { path: wanted, skipped: [] };

      // Dieselbe Vorpruefung wie src/core/gltf-inspect.ts: Container lesbar, JSON-Chunk
      // parsebar, keine Extension verlangt, die der Pruefling bewusst nicht kann.
      const unsupported = ["KHR_draco_mesh_compression", "EXT_meshopt_compression"];
      const ladbar = (json) => {
        try {
          const required = JSON.parse(json).extensionsRequired;
          return !Array.isArray(required) || !required.some((e) => unsupported.includes(e));
        } catch {
          return false;
        }
      };

      // ⚠️ Feste Reihenfolge statt der von getFiles(): Obsidian legt sie nicht fest, und je nach
      // Instanzstart war das erste ladbare Modell eines ohne auswählbaren Knoten (E1-E8
      // übersprungen: 68 gegenüber 78 Punkten, gemessen 2026-10-01). Die benannte Fixture-Datei
      // geht vor, der Rest wird nach Pfad sortiert.
      const preferred = ${JSON.stringify(PREFERRED_MODEL)};
      const candidates = app.vault.getFiles()
        .filter((f) => /\\.(glb|gltf)$/i.test(f.path) && !/\\.edit\\./.test(f.path))
        .sort((a, b) => (a.path === preferred ? -1 : b.path === preferred ? 1 : a.path.localeCompare(b.path)));
      const skipped = [];
      for (const file of candidates) {
        const bytes = await app.vault.readBinary(file);
        let ok = false;
        if (/\\.gltf$/i.test(file.path)) {
          ok = ladbar(new TextDecoder().decode(bytes));
        } else {
          const view = new DataView(bytes);
          if (bytes.byteLength >= 20 && view.getUint32(0, true) === 0x46546c67 && view.getUint32(16, true) === 0x4e4f534a) {
            const length = view.getUint32(12, true);
            if (length > 0 && 20 + length <= bytes.byteLength) {
              ok = ladbar(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
            }
          }
        }
        if (ok) return { path: file.path, skipped };
        skipped.push(file.path);
      }
      return { path: null, skipped };
    `);
    const model = picked.path;
    if (!model) {
      throw new Error(
        picked.skipped.length > 0
          ? `Keine ladbare .glb/.gltf im Vault — ${picked.skipped.length} Datei(en) uebersprungen, ` +
            `weil der Pruefling sie nicht laden kann (defekter Container oder Draco/Meshopt): ` +
            `${picked.skipped.join(", ")}. Mit --model <pfad> eine andere angeben.`
          : "Keine .glb/.gltf im Vault gefunden — mit --model <pfad> angeben.",
      );
    }
    for (const path of picked.skipped) {
      console.log(`Uebersprungen (fuer den Pruefling nicht ladbar): ${path}`);
    }
    console.log(`Modell: ${model}\n`);

    // Den Vorwert merken und im `finally` zurückschreiben: der Smoke stellt Einstellungen
    // um, der Vault des Maintainers steht deswegen aber nicht darauf.
    previousSettings = await cdp.evaluate<string>(`
      return JSON.stringify(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}].settings);
    `);
    await setSetting(cdp, "viewMode", "on-click");

    for (const section of sections) {
      console.log(`── ${section.title}`);
      await section.run(cdp, model);
      console.log("");
    }
  } finally {
    // Aufräumen darf nie am Ergebnis hängen: auch ein abgebrochener Lauf gibt den Vault
    // so zurück, wie er ihn vorgefunden hat. `schliesse` räumt im Normalweg auf und meldet den
    // Schritt ab; nach Ctrl-C hat das Abbruch-Modul ihn schon gefahren und beendet den Prozess selbst.
    await zustand.schliesse();
    if (istAbgebrochen()) return;
    cdp.close();
  }

  bilanz.abschluss();
}

runDriver(main);
