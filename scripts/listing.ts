/**
 * Aufnahmen für die Store-Bilder und den README-Clip: dunkel, ohne Seitenleisten, am Desktop und in der Mobil-Emulation.
 * Die README-Bilder bleiben bei `shots.ts`, das hier nicht angefasst wird. Vertrag: `docs/images/README.md` § Store listing.
 * Gemeinsame Schritte (dunkel, Fenstermaß, Herkunft, Bild samt JSON): `tools/obsidian-cdp/listing.ts` im Dach.
 *
 * Die Modelle sind selbst erzeugt (`fixture/make-models.mjs`), die Notizen liegen in `fixture/listing/`. Gedreht, getippt und
 * geklickt wird mit echten Ereignissen, nicht über die Schnittstelle des Plugins.
 *
 * Model by prompt rechnet auf einem echten Modell in LM Studio: `LISTING_MODELL` (Vorgabe `qwen/qwen3.8-27b`) muss geladen
 * sein, der Treiber lädt und entlädt nichts. Dazwischen steht nur ein Durchreicher auf 127.0.0.1, der die CORS-Kopfzeilen ergänzt.
 *
 * ```bash
 * npm run build && npm run shots -- --setup
 * # Zweitinstanz mit eigenem Profil und Port, Lock, Arbeitsbaum committet (Dach: tools/obsidian-cdp/messlauf.sh, RUNNER=listing)
 * npm run listing -- --port <port> [--only beschreiben,prompt,prompt-mobil]
 * ```
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { argv, cwd, env, exit } from "node:process";

import { type Cdp, attachTo, bereiteInstanzVor, pollUntil, requireVisible } from "../../../tools/obsidian-cdp/cdp.js";
import { mobilAus, mobilEin } from "../../../tools/obsidian-cdp/chat-layout.js";
import { bereichSetzen, dunkelBereit, herkunftAus, nimmMotiv, schriftAn, sequenzSchrift, type Herkunft, type Motiv } from "../../../tools/obsidian-cdp/listing.js";
import type { Schritt } from "../../../tools/obsidian-cdp/sequenz.js";
import { aufnehmen, ergebnisSchreiben } from "../../../tools/obsidian-cdp/sequenz-aufnahme.js";
import type { Rect } from "../../../tools/obsidian-cdp/shot.js";
import { buildHerkunft, stagingVaultDir } from "../../../tools/obsidian-cdp/vault.js";
import { listingHouseGltf } from "../docs/images/fixture/make-models.mjs";
import { parseShapes } from "../src/vendor/kit-app/three-d-codeblocks/core/shapes/parse";

const PLUGIN_ID = "three-d-codeblocks";
const REPO_NAME = "3d-codeblocks";
const OUT_DIR = "out/listing";
const LISTING = "docs/images/fixture/listing";
const MODELL = "house.gltf";
/** Notizschrift in CSS-Pixeln (normale Obsidian-Einstellung); die Ausschnitte in clipwerk sind darauf gerechnet. */
const SCHRIFT = 20;
/** Obsidian setzt Code kleiner als Fließtext (mit 20 px Grundschrift 17,5 px); mit dieser Grundschrift erreicht die Codezeile 20 px. */
const SCHRIFT_QUELLE = 23;
/** Bildpunkte je CSS-Pixel der Standbilder. */
const DICHTE = 4;
const TELEFON: Rect = { x: 0, y: 0, width: 440, height: 956 };
/** Clip: Notiz links, Prompt-Panel rechts. */
const SEQUENZ = { name: "beschreiben", breite: 790, hoehe: 314, leiste: 330, dichte: 3, notiz: "Side table.md", blockHoehe: 200 };
/** Standbild Bild 3: nur das Panel, hoch genug für Vorschau, Änderungen, Runden und die Übernehmen-Leiste. */
const PANEL_BILD = { gesamt: 760, leiste: 450, hoehe: 530 };
const WUNSCH = "A small round table";
const AENDERUNG = "Make the top red";
const SPRACHMODELL = env.LISTING_MODELL ?? "qwen/qwen3.8-27b";
const FRIST_ANTWORT_MS = 420_000;
const KONFIG = ["theme", "cssTheme", "showRibbon", "readableLineLength", "showInlineTitle", "baseFontSize", "livePreview"];
const PANEL_TYP = "tdcb-prompt-panel";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const BLATT = `app.workspace.getMostRecentLeaf(app.workspace.rootSplit)`;
/** Erstes sichtbares Element im Hauptbereich (Obsidian hält auch geschlossene Inhalte im DOM). */
const sichtbar = (selektor: string): string =>
  `[...document.querySelectorAll(${JSON.stringify(selektor)})].find((e) => e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1)`;
const CANVAS = sichtbar(".tdcb-block canvas");

/** Ob die Werkzeugleiste in diesem Lauf per `opacity: 1` sichtbar geschaltet werden musste. */
let leisteGesetzt = false;

// --- Prüfungen: jede wirft, dann entsteht kein Bild --------------------------

function erwarte(ok: unknown, was: string): void {
  if (!ok) throw new Error(was);
}

async function rect(cdp: Cdp, ausdruck: string): Promise<Rect | null> {
  return cdp.evaluate<Rect | null>(`const e = ${ausdruck}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
}

/** `ausdruck` liefert ein Element, das ganz in `box` liegt; gibt sein Rechteck zurück. */
async function ganzIn(cdp: Cdp, ausdruck: string, box: Rect, was: string): Promise<Rect> {
  const r = await rect(cdp, ausdruck);
  if (!r) throw new Error(`${was} fehlt`);
  const drin = r.x >= box.x - 1 && r.y >= box.y - 1 && r.x + r.width <= box.x + box.width + 1 && r.y + r.height <= box.y + box.height + 1;
  erwarte(drin, `${was} ist angeschnitten: ${JSON.stringify(r)} in ${JSON.stringify(box)}`);
  return r;
}

const canvasDaten = (cdp: Cdp, canvas: string): Promise<string> => cdp.evaluate<string>(`return ${canvas}?.toDataURL() ?? "";`);

/** Wartet, bis das sichtbare Canvas gezeichnet ist (nicht einfarbig) und sich nicht mehr ändert; liefert seinen Inhalt. */
const canvasRuhig = (cdp: Cdp, was: string): Promise<string> => canvasRuhig_(cdp, CANVAS, was);

async function canvasRuhig_(cdp: Cdp, canvas: string, was: string): Promise<string> {
  const ende = Date.now() + 20_000;
  let vorher = "";
  while (Date.now() < ende) {
    const gezeichnet = await cdp.evaluate<boolean>(`
      const c = ${canvas};
      if (!c || !(c.width > 0)) return false;
      const k = document.createElement("canvas"); k.width = 64; k.height = 64;
      const g = k.getContext("2d"); g.drawImage(c, 0, 0, 64, 64);
      const d = g.getImageData(0, 0, 64, 64).data;
      const farben = new Set();
      for (let i = 0; i < d.length; i += 4) farben.add(d[i] + "," + d[i + 1] + "," + d[i + 2] + "," + d[i + 3]);
      return farben.size > 2;
    `);
    const jetzt = gezeichnet ? await canvasDaten(cdp, canvas) : "";
    if (jetzt !== "" && jetzt === vorher) return jetzt;
    vorher = jetzt;
    await sleep(150);
  }
  throw new Error(`${was}: kein ruhiges, gezeichnetes Canvas`);
}

/** Zeilen des sichtbaren Quelltexts. */
const zeilenText = (cdp: Cdp): Promise<string> => cdp.evaluate<string>(`return [...document.querySelectorAll(".cm-line")].filter((e) => e.getBoundingClientRect().width > 1).map((e) => e.textContent).join("\\n");`);

// --- Maus --------------------------------------------------------------------

interface Punkt { x: number; y: number }

async function maus(cdp: Cdp, type: string, p: Punkt, extra: Record<string, unknown> = {}): Promise<void> {
  await cdp.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });
}
const zeige = (cdp: Cdp, p: Punkt): Promise<void> => maus(cdp, "mouseMoved", p, { button: "none", buttons: 0 });
const zeigerWeg = (cdp: Cdp): Promise<void> => zeige(cdp, { x: 1, y: 1 });
const druecke = (cdp: Cdp, p: Punkt): Promise<void> => maus(cdp, "mousePressed", p, { button: "left", buttons: 1, clickCount: 1 });
const ziehe = (cdp: Cdp, p: Punkt): Promise<void> => maus(cdp, "mouseMoved", p, { button: "left", buttons: 1 });
const loslassen = (cdp: Cdp, p: Punkt): Promise<void> => maus(cdp, "mouseReleased", p, { button: "left", buttons: 0, clickCount: 1 });
const mitte = (r: Rect): Punkt => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** Die Leiste muss zu sehen sein. Greift `:hover` in der Zweitinstanz nicht, wird sie auf `opacity: 1` gesetzt (im Vertrag genannt). */
async function leisteSichtbar(cdp: Cdp): Promise<void> {
  await sleep(250);
  const stand = await cdp.evaluate<string>(`
    const t = ${sichtbar(".tdcb-toolbar")};
    if (!t) return "fehlt";
    if (Number(getComputedStyle(t).opacity) > 0.99) return "da";
    t.style.opacity = "1";
    return "gesetzt";
  `);
  erwarte(stand !== "fehlt", "Werkzeugleiste fehlt");
  if (stand === "gesetzt") leisteGesetzt = true;
  if (stand === "gesetzt") await sleep(250);
}

/** Anteil von Breite und Höhe, den das Modell im Canvas einnimmt (alles, was nicht die Farbe der Ecke hat). */
async function fuelle(cdp: Cdp): Promise<{ breite: number; hoehe: number; amRand: boolean }> {
  return cdp.evaluate(`
    const c = ${CANVAS};
    const k = document.createElement("canvas"); k.width = c.width; k.height = c.height;
    const g = k.getContext("2d"); g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, k.width, k.height).data;
    let l = k.width, r = -1, o = k.height, u = -1;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) <= 6) continue;
      const x = (i / 4) % k.width, y = Math.floor(i / 4 / k.width);
      if (x < l) l = x; if (x > r) r = x; if (y < o) o = y; if (y > u) u = y;
    }
    return { breite: Math.max(0, r - l + 1) / k.width, hoehe: Math.max(0, u - o + 1) / k.height, amRand: l <= 1 || o <= 1 || r >= k.width - 2 || u >= k.height - 2 };
  `);
}

async function nichtAngeschnitten(cdp: Cdp, was: string): Promise<void> {
  erwarte(!(await fuelle(cdp)).amRand, `${was}: das Modell stößt an den Rand des Canvas`);
}

/**
 * Anfangsblick wie von Hand eingestellt: ein kurzer Zug nach unten hebt den Blick um rund 10 Grad, dann holt das Mausrad das
 * Modell heran, bis es `anteil` der Höhe oder Breite füllt. Beides echte Maus-Ereignisse; in der Notiz steht danach nichts.
 */
async function heran(cdp: Cdp, anteil: number): Promise<void> {
  const c = await rect(cdp, CANVAS);
  if (!c) throw new Error("Canvas fehlt");
  await canvasRuhig(cdp, "Anfangsblick");
  const start = { x: c.x + c.width * 0.6, y: c.y + c.height * 0.5 };
  await zeige(cdp, start);
  await druecke(cdp, start);
  for (let i = 1; i <= 4; i++) await ziehe(cdp, { x: start.x, y: start.y + (c.height * 10 * i) / 360 / 4 });
  await loslassen(cdp, { x: start.x, y: start.y + (c.height * 10) / 360 });
  let stand = { breite: 0, hoehe: 0, amRand: false };
  for (let i = 0; i < 40; i++) {
    await canvasRuhig(cdp, "Anfangsblick");
    stand = await fuelle(cdp);
    if (Math.max(stand.breite, stand.hoehe) >= anteil) break;
    await maus(cdp, "mouseWheel", start, { deltaX: 0, deltaY: -50 });
  }
  erwarte(Math.max(stand.breite, stand.hoehe) >= anteil && !stand.amRand, `Anfangsblick: Modell füllt ${stand.breite.toFixed(2)} × ${stand.hoehe.toFixed(2)}${stand.amRand ? " und stößt an den Rand" : ""}`);
}

// --- Zustände ----------------------------------------------------------------

const notizText = (name: string): string => readFileSync(join(cwd(), LISTING, name), "utf-8");

async function lege(cdp: Cdp, pfad: string, text: string): Promise<void> {
  await cdp.evaluate(`
    const alt = app.vault.getAbstractFileByPath(${JSON.stringify(pfad)});
    if (alt) await app.vault.delete(alt);
    await app.vault.create(${JSON.stringify(pfad)}, ${JSON.stringify(text)});
    return true;
  `);
}

async function loesche(cdp: Cdp, pfad: string): Promise<void> {
  await cdp.evaluate(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(pfad)}); if (f) await app.vault.delete(f); return true;`);
}

/**
 * Ein einziges Blatt im Hauptbereich, frisch geleert. Bewusst ohne `detachLeavesOfType("markdown")`: danach rendert das nächste
 * Blatt nichts mehr (siehe `shots.ts`).
 */
async function einBlatt(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`
    const haupt = ${BLATT};
    const weg = [];
    app.workspace.iterateRootLeaves((l) => { if (l !== haupt) weg.push(l); });
    weg.forEach((l) => l.detach());
    app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_TYP)});
    app.workspace.rightSplit.collapse();
    await haupt.setViewState({ type: "empty" });
    app.workspace.setActiveLeaf(haupt, { focus: true });
    await new Promise((r) => setTimeout(r, 400));
    return true;
  `);
}

const ANSICHT = { lesen: { mode: "preview" }, quelle: { mode: "source", source: true } } as const;

/** Notiz frisch aus der Fixture anlegen und im einzigen Blatt öffnen. */
async function oeffne(cdp: Cdp, name: string, ansicht: keyof typeof ANSICHT): Promise<void> {
  await einBlatt(cdp);
  await lege(cdp, name, notizText(name));
  await zeige_(cdp, name, ansicht);
}

/** Die vorhandene Notiz in diesem Blatt in einer Ansicht zeigen. */
async function zeige_(cdp: Cdp, name: string, ansicht: keyof typeof ANSICHT): Promise<void> {
  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(name)});
    const blatt = ${BLATT};
    await blatt.setViewState({ type: "empty" });
    await blatt.openFile(f, { state: ${JSON.stringify(ANSICHT[ansicht])} });
    app.workspace.setActiveLeaf(blatt, { focus: true });
    document.activeElement?.blur();
    await new Promise((r) => setTimeout(r, 900));
    return true;
  `);
}

// --- Prompt-Panel ------------------------------------------------------------

let endpunkt = "";
/** Was das Modell je Lauf geliefert hat; geht nach `out/listing/modell.json`. */
const protokoll: Record<string, unknown> = {};

async function modellGeladen(): Promise<void> {
  const antwort = await fetch("http://127.0.0.1:1234/api/v0/models").catch(() => null);
  erwarte(antwort?.ok, "LM Studio antwortet nicht auf 127.0.0.1:1234");
  const { data } = (await (antwort as Response).json()) as { data: { id: string; state: string }[] };
  const geladen = data.filter((m) => m.state === "loaded").map((m) => m.id);
  erwarte(geladen.includes(SPRACHMODELL), `${SPRACHMODELL} ist in LM Studio nicht geladen (geladen: ${geladen.join(", ") || "nichts"}); der Treiber lädt keines`);
}

async function durchreicher(): Promise<{ url: string; close: () => void }> {
  const server = createServer((ein, aus) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" };
    if (ein.method === "OPTIONS") { aus.writeHead(204, cors); aus.end(); return; }
    const weiter = request({ host: "127.0.0.1", port: 1234, path: ein.url, method: ein.method, headers: { ...ein.headers, host: "127.0.0.1:1234" } }, (antwort) => {
      aus.writeHead(antwort.statusCode ?? 502, { ...antwort.headers, ...cors });
      antwort.pipe(aus);
    });
    weiter.on("error", () => { if (!aus.headersSent) aus.writeHead(502, cors); aus.end(); });
    aus.on("close", () => weiter.destroy());
    ein.pipe(weiter);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const adresse = server.address();
  if (!adresse || typeof adresse !== "object") throw new Error("Durchreicher ohne Port");
  return { url: `http://127.0.0.1:${adresse.port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const imPanel = (selektor: string): string => sichtbar(`.okit-prompt-panel-host ${selektor}`);
const EINGABE = imPanel(".okit-prompt-panel-input");
const SENDEN = imPanel(".okit-prompt-panel-send");
const UEBERNEHMEN = imPanel(".okit-prompt-panel-accept");
const VORSCHAU = imPanel(".okit-prompt-panel-preview-host canvas");
const NOTIZ_CANVAS = sichtbar(".workspace-split.mod-root .tdcb-block canvas");

async function lage(cdp: Cdp, ausdruck: string, was: string): Promise<Rect> {
  const r = await rect(cdp, ausdruck);
  if (!r) throw new Error(`${was} fehlt`);
  return r;
}

async function klick(cdp: Cdp, ausdruck: string, was: string): Promise<Punkt> {
  // Liegt das Ziel außerhalb des rollenden Panels, rollt ein Mensch erst hin; sichtbar bleibt sonst alles stehen.
  await cdp.evaluate(`(${ausdruck})?.scrollIntoView({ block: "nearest" }); return true;`);
  const p = mitte(await lage(cdp, ausdruck, was));
  await zeige(cdp, p);
  await druecke(cdp, p);
  await loslassen(cdp, p);
  return p;
}

/**
 * Plugin frisch laden, mit dem Durchreicher als einzigem Endpunkt: kein Ziel und keine Runde aus einem früheren Motiv.
 * `hoehe` ist die Einstellung *Default height* für Blöcke ohne `height:`.
 */
async function panelFrisch(cdp: Cdp, hoehe: number): Promise<void> {
  await cdp.evaluate(`app.workspace.detachLeavesOfType(${JSON.stringify(PANEL_TYP)}); await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)}); return true;`);
  writeFileSync(pluginDatei("data.json"), JSON.stringify({ endpoints: [{ url: endpunkt, model: SPRACHMODELL }], defaultHeight: hoehe, showStatusBar: false }));
  await cdp.evaluate(`await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)}); await new Promise((r) => setTimeout(r, 1200)); return true;`);
}

async function panelOeffnen(cdp: Cdp): Promise<void> {
  await cdp.evaluate(`app.commands.executeCommandById(${JSON.stringify(`${PLUGIN_ID}:open-prompt-panel`)}); return true;`);
  const da = await pollUntil<boolean>(cdp, `return Boolean(${EINGABE}) && Boolean(${SENDEN}) && (${imPanel(".okit-model-bar-select")})?.value !== undefined;`, 15_000, 200);
  erwarte(da, "das Prompt-Panel ist nicht offen");
  // Die Modellliste kommt über den Endpunkt; ohne sie stünde eine leere Modellzeile im Bild.
  erwarte(await pollUntil<boolean>(cdp, `return (${imPanel(".okit-model-bar-select")}).textContent.includes(${JSON.stringify(SPRACHMODELL.split("/").pop())});`, 15_000, 200), "die Modellzeile nennt das Modell nicht");
}

/** Echter Klick ins Feld, dann Zeichen für Zeichen über die Eingabe des Fensters; `je` läuft nach jedem Zeichen. */
async function tippe(cdp: Cdp, text: string): Promise<void> {
  for (const zeichen of text) await cdp.send("Input.insertText", { text: zeichen });
  erwarte(await cdp.evaluate<boolean>(`return (${EINGABE}).value === ${JSON.stringify(text)};`), "der Wunsch steht nicht im Feld");
}

interface Runde { kind: string; text: string; diff?: string[]; model: string }

/** Wartet auf die Runde Nummer `n`; wirft mit der Meldung des Panels, wenn der Lauf ohne sie endet. */
async function runde(cdp: Cdp, n: number): Promise<Runde> {
  const ansicht = `app.workspace.getLeavesOfType(${JSON.stringify(PANEL_TYP)})[0].view`;
  const ende = await pollUntil<boolean>(cdp, `const v = ${ansicht}; return v.state().rounds.rounds.length >= ${n} || (!v.running() && Boolean(document.querySelector(".okit-prompt-panel-status.is-error")));`, FRIST_ANTWORT_MS, 100);
  const meldung = await cdp.evaluate<string>(`return (${imPanel(".okit-prompt-panel-status")})?.textContent ?? "";`);
  erwarte(ende && (await cdp.evaluate<number>(`return ${ansicht}.state().rounds.rounds.length;`)) >= n, `keine Runde ${n}: ${meldung || "Frist abgelaufen"}`);
  await cdp.evaluate(`await ${ansicht}.settled(); return true;`);
  return cdp.evaluate<Runde>(`const r = ${ansicht}.state().rounds; return r.rounds[r.active];`);
}

/** Brauchbar heißt: mindestens drei Teile, keines unter dem Boden. */
function pruefeModell(r: Runde, was: string): number {
  const teile = parseShapes(r.text).parts;
  erwarte(teile.length >= 3, `${was}: nur ${teile.length} Teile:\n${r.text}`);
  for (const t of teile) {
    const h = t.kind === "sphere" ? 2 * (t.size[0] ?? 0) : (t.size[1] ?? 0);
    erwarte((t.at[1] ?? 0) - h / 2 >= -0.05, `${was}: ${t.name} steht unter dem Boden:\n${r.text}`);
  }
  return teile.length;
}

/** Die Änderung hat wirklich die oberste Fläche rot gefärbt. */
function pruefeRot(r: Runde): void {
  erwarte(r.kind === "refine" && (r.diff?.length ?? 0) > 0, "die zweite Runde ist keine Änderung");
  const teile = parseShapes(r.text).parts;
  const oben = (t: (typeof teile)[number]): number => (t.at[1] ?? 0) + (t.kind === "sphere" ? (t.size[0] ?? 0) : (t.size[1] ?? 0) / 2);
  const top = [...teile].sort((a, b) => oben(b) - oben(a))[0];
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(top?.color ?? "");
  const [rot = 0, gruen = 255, blau = 255] = m ? m.slice(1).map((x) => parseInt(x, 16)) : [];
  erwarte(rot > 150 && gruen < 90 && blau < 90, `das oberste Teil ist nicht rot (${top?.name} ${top?.color}); Änderungen: ${r.diff?.join(" | ")}`);
}

/** Rollt das Panel so, dass die Vorschau (mit ihrer Überschrift) `abstand` CSS-Pixel unter seiner Oberkante beginnt. */
async function rolleZurVorschau(cdp: Cdp, abstand: number): Promise<void> {
  await cdp.evaluate(`
    const wurzel = ${sichtbar(".okit-prompt-panel-host")};
    const v = ${imPanel(".okit-prompt-panel-preview")};
    wurzel.scrollTop += v.getBoundingClientRect().top - wurzel.getBoundingClientRect().top - ${abstand};
    await new Promise((r) => setTimeout(r, 500));
    return true;
  `);
}

/** Canvas der Vorschau gezeichnet, und das Modell liegt ganz zwischen Panel-Oberkante und Übernehmen-Leiste. */
async function vorschauGanz(cdp: Cdp, was: string): Promise<void> {
  const ende = Date.now() + 20_000;
  let alt = "";
  for (;;) {
    const neu = await cdp.evaluate<string>(`return (${VORSCHAU})?.toDataURL() ?? "";`);
    if (neu !== "" && neu === alt) break;
    erwarte(Date.now() < ende, `${was}: die Vorschau wird nicht ruhig`);
    alt = neu;
    await sleep(200);
  }
  const lageModell = await cdp.evaluate<{ leer: boolean; oben: number; unten: number; grenzeOben: number; grenzeUnten: number }>(`
    const c = ${VORSCHAU};
    const k = document.createElement("canvas"); k.width = c.width; k.height = c.height;
    const g = k.getContext("2d"); g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, k.width, k.height).data;
    let o = k.height, u = -1;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) + Math.abs(d[i + 3] - d[3]) <= 6) continue;
      const y = Math.floor(i / 4 / k.width);
      if (y < o) o = y; if (y > u) u = y;
    }
    const r = c.getBoundingClientRect(), f = r.height / k.height;
    const wurzel = (${sichtbar(".okit-prompt-panel-host")}).getBoundingClientRect();
    const fuss = (${imPanel(".okit-prompt-panel-end")})?.getBoundingClientRect();
    return { leer: u < 0, oben: r.top + o * f, unten: r.top + u * f, grenzeOben: wurzel.top, grenzeUnten: Math.min(wurzel.bottom, fuss && fuss.height > 0 ? fuss.top : wurzel.bottom) };
  `);
  erwarte(!lageModell.leer, `${was}: das Canvas der Vorschau ist leer`);
  erwarte(lageModell.oben >= lageModell.grenzeOben - 1 && lageModell.unten <= lageModell.grenzeUnten + 1, `${was}: das Modell ist verdeckt ${JSON.stringify(lageModell)}`);
}

// --- Motive ------------------------------------------------------------------

interface Vorlage {
  name: string;
  mobil: boolean;
  /** Maß des Blatts in CSS-Pixeln (nur Desktop; mobil ist es das Telefon). */
  blatt: readonly [number, number];
  hauptstelle: string;
  stelle(cdp: Cdp): Promise<void>;
  /** Was im Ausschnitt ganz zu sehen sein muss; landet mit Rechteck in `stellen.json`. */
  zeigt: Record<string, string>;
}

const TITEL = sichtbar(".markdown-preview-view h1, .markdown-preview-view h2");
const zeile = (teil: string): string => `[...document.querySelectorAll(".cm-line")].find((e) => e.getBoundingClientRect().width > 1 && e.textContent.includes(${JSON.stringify(teil)}))`;

async function gerendert(cdp: Cdp, notiz: string): Promise<void> {
  await oeffne(cdp, notiz, "lesen");
  await canvasRuhig(cdp, notiz);
}

const modell = (notiz: string) => async (cdp: Cdp): Promise<void> => { await gerendert(cdp, notiz); };

async function nah(cdp: Cdp): Promise<void> {
  await gerendert(cdp, "House.md");
  await heran(cdp, 0.8);
}

async function quelle(cdp: Cdp): Promise<void> {
  await oeffne(cdp, "House.md", "quelle");
  const text = await zeilenText(cdp);
  erwarte(text.includes("```3d") && text.includes(`file: ${MODELL}`), `Quelltext zeigt den Block nicht: ${text}`);
}

const haus = { titel: TITEL, modell: CANVAS };
/** Im Quelltext ist die erste Zeile die größere Überschrift; gemessen wird deshalb an der Zeile des Blocks. */
const quellSchrift = (cdp: Cdp): Promise<number> => cdp.evaluate<number>(`return parseFloat(getComputedStyle(${zeile("file:")}).fontSize);`);

const d = (name: string, blatt: readonly [number, number], hauptstelle: string, zeigt: Record<string, string>, stelle: Vorlage["stelle"]): Vorlage => ({ name, mobil: false, blatt, hauptstelle, zeigt, stelle });
const m = (name: string, hauptstelle: string, zeigt: Record<string, string>, stelle: Vorlage["stelle"]): Vorlage => ({ name: `${name}-mobil`, mobil: true, blatt: [TELEFON.width, TELEFON.height], hauptstelle, zeigt, stelle });

const H = ".markdown-preview-view h1";
const H2 = ".markdown-preview-view h2";
const VORHER = { dateizeile: zeile("file:"), zaun: zeile("```3d") };

const VORLAGEN: Vorlage[] = [
  d("ergebnis", [480, 540], H, haus, nah),
  d("vorher", [390, 540], ".cm-line", VORHER, quelle),
  d("nachher", [390, 540], H, haus, modell("House.md")),
  d("stl", [282, 320], H2, haus, modell("STL.md")),
  d("punkte", [282, 320], H2, haus, modell("Point clouds.md")),
  d("gcode", [282, 320], H2, haus, modell("G-code paths.md")),
  d("shapes", [282, 320], H2, haus, modell("Text shapes.md")),
  m("ergebnis", H, haus, nah),
  m("vorher", ".cm-line", VORHER, quelle),
  m("nachher", H, haus, modell("House.md")),
  m("stl", H2, haus, modell("STL.md")),
  m("punkte", H2, haus, modell("Point clouds.md")),
  m("gcode", H2, haus, modell("G-code paths.md")),
];

// --- Standbild: Model by prompt ----------------------------------------------

/** Zwei echte Runden: erzeugen, dann ändern. Danach steht die Vorschau mit Änderung, Runden und Übernehmen. */
async function zweiRunden(cdp: Cdp, name: string): Promise<void> {
  await klick(cdp, EINGABE, "Eingabefeld");
  await tippe(cdp, WUNSCH);
  const t0 = Date.now();
  await klick(cdp, SENDEN, "Create");
  const erste = await runde(cdp, 1);
  const t1 = Date.now();
  const teile = pruefeModell(erste, name);
  await klick(cdp, EINGABE, "Eingabefeld");
  await tippe(cdp, AENDERUNG);
  const t2 = Date.now();
  await klick(cdp, SENDEN, "Change");
  const zweite = await runde(cdp, 2);
  pruefeRot(zweite);
  protokoll[name] = { modell: SPRACHMODELL, wunsch: WUNSCH, teile, wartezeit_ms: t1 - t0, aenderung: AENDERUNG, aenderungen: zweite.diff, wartezeit_aenderung_ms: Date.now() - t2, text: zweite.text };
  console.log(`      · ${name}: ${teile} Teile nach ${t1 - t0} ms, Änderung: ${zweite.diff?.join(" | ")}`);
}

const PANEL_SCHRIFT = ".okit-prompt-panel-changes li";

function panelMotiv(mobil: boolean): Motiv<Cdp> {
  const name = mobil ? "prompt-mobil" : "prompt";
  return {
    name, mobil, hauptstelle: PANEL_SCHRIFT,
    async run(cdp) {
      await zeigerWeg(cdp);
      await einBlatt(cdp);
      await dunkelBereit(cdp, { zoom: 1, schriftPx: SCHRIFT });
      await panelFrisch(cdp, 400);
      // Eine offene Notiz im Bearbeitungsmodus: sonst steht neben *Insert code block* ein Sperrgrund im Bild.
      await oeffne(cdp, SEQUENZ.notiz, "quelle");
      await panelOeffnen(cdp);
      if (!mobil) {
        await cdp.evaluate(`const rs = app.workspace.rightSplit; for (let i = 0; i < 3; i++) { rs.setSize(${PANEL_BILD.leiste}); await new Promise((r) => setTimeout(r, 300)); } return true;`);
        await bereichSetzen(cdp, PANEL_BILD.gesamt, PANEL_BILD.hoehe, { umfang: "mit-leiste" });
      }
      await zweiRunden(cdp, name);
      // Am Telefon liegt in clipwerk die Lupe (die vergrößerte Vorschau) über der Mitte: die Vorschau beginnt dort, Änderungen und Runden darunter.
      await rolleZurVorschau(cdp, mobil ? 170 : 4);
      await vorschauGanz(cdp, name);
      await zeigerWeg(cdp);
      await sleep(400);
      const box = mobil ? TELEFON : await lage(cdp, sichtbar(".okit-prompt-panel-host"), "Panel");
      const stellen: Record<string, number[]> = {};
      const soll = { vorschau: imPanel(".okit-prompt-panel-preview"), aenderungen: imPanel(".okit-prompt-panel-changes"), runden: imPanel(".okit-prompt-panel-rounds"), uebernehmen: UEBERNEHMEN };
      // Erst alle Rechtecke merken, dann prüfen: bei einem roten Lauf stehen die Maße in `stellen.json`.
      for (const [was, ausdruck] of Object.entries(soll)) stellen[was] = inPixeln(await lage(cdp, ausdruck, `${name}: ${was}`), box, DICHTE);
      merkeStellen(name, stellen);
      const fussOben = (await lage(cdp, imPanel(".okit-prompt-panel-end"), "Fußzeile")).y;
      for (const was of ["aenderungen", "runden"] as const) {
        const r = await ganzIn(cdp, soll[was], box, `${name}: ${was}`);
        erwarte(r.y + r.height <= fussOben + 1, `${name}: ${was} liegt unter der Übernehmen-Leiste (${Math.ceil(r.y + r.height - fussOben)} px); stellen.json`);
      }
      await ganzIn(cdp, UEBERNEHMEN, box, `${name}: Übernehmen`);
      return box;
    },
  };
}

/** Rechtecke je Motiv in Bildpunkten des Bildes, für die Ausschnitte in clipwerk. */
function merkeStellen(name: string, werte: Record<string, unknown>): void {
  const datei = join(cwd(), OUT_DIR, "stellen.json");
  const alt = existsSync(datei) ? (JSON.parse(readFileSync(datei, "utf-8")) as Record<string, unknown>) : {};
  writeFileSync(datei, `${JSON.stringify({ ...alt, [name]: werte }, null, 2)}\n`);
}

const inPixeln = (r: Rect, box: Rect, dichte: number): number[] => [r.x - box.x, r.y - box.y, r.width, r.height].map((n) => Math.round(n * dichte));

/**
 * Die Grundschrift noch einmal setzen, wenn die Notiz offen ist, und warten, bis sie an der gemessenen Stelle ankommt. Vor dem Öffnen
 * gesetzt, kann sie verloren gehen: gemessen im ersten Motiv eines Laufs (16 px statt 23, Codezeile 14 px), ein späteres Motiv
 * derselben Instanz hatte sie.
 */
async function schriftDa(cdp: Cdp, name: string, px: number, messen: () => Promise<number>): Promise<void> {
  let stand = 0;
  for (let i = 0; i < 10; i++) {
    stand = await messen();
    if (stand >= SCHRIFT) return;
    await cdp.evaluate(`app.vault.setConfig("baseFontSize", ${px}); app.updateFontSize?.(); document.body.style.setProperty("--font-text-size", "${px}px"); return true;`);
    await sleep(500);
  }
  const lage = await cdp.evaluate<string>(`return JSON.stringify({ baseFontSize: app.vault.getConfig("baseFontSize"), variable: getComputedStyle(document.body).getPropertyValue("--font-text-size") });`);
  throw new Error(`${name}: Notizschrift ${stand} px statt mindestens ${SCHRIFT} (${lage})`);
}

function motiv(v: Vorlage): Motiv<Cdp> {
  return {
    name: v.name, mobil: v.mobil, hauptstelle: v.hauptstelle, ...(v.hauptstelle === ".cm-line" ? { schrift: quellSchrift } : {}),
    async run(cdp) {
      leisteGesetzt = false;
      await zeigerWeg(cdp);
      await einBlatt(cdp);
      await dunkelBereit(cdp, { zoom: 1, schriftPx: v.hauptstelle === ".cm-line" ? SCHRIFT_QUELLE : SCHRIFT });
      // Erst das Maß, dann der Zustand: das Modell passt sich sonst nach dem Ziehen nicht mehr neu ein.
      const box = v.mobil ? TELEFON : await bereichSetzen(cdp, ...v.blatt);
      await v.stelle(cdp);
      const messen = (): Promise<number> => (v.hauptstelle === ".cm-line" ? quellSchrift(cdp) : schriftAn(cdp, v.hauptstelle));
      await schriftDa(cdp, v.name, v.hauptstelle === ".cm-line" ? SCHRIFT_QUELLE : SCHRIFT, messen);
      // Auf dem Desktop erscheint die Leiste nur unter dem Zeiger; er bleibt dort stehen, wo sie im Bild ist.
      if (!("leiste" in v.zeigt)) await zeigerWeg(cdp);
      await sleep(400);
      const stellen: Record<string, number[]> = {};
      for (const [was, ausdruck] of Object.entries(v.zeigt)) stellen[was] = inPixeln(await ganzIn(cdp, ausdruck, box, `${v.name}: ${was}`), box, DICHTE);
      merkeStellen(v.name, { ...stellen, leiste_per_opacity: leisteGesetzt });
      // Dasselbe Maß noch einmal: erst jetzt hat das Blatt die Ansicht, die aufgenommen wird.
      return v.mobil ? box : bereichSetzen(cdp, ...v.blatt);
    },
  };
}

// --- Sequenz -----------------------------------------------------------------

/** Zeit auf dem Raster von 15 Bildern je Sekunde, auf drei Stellen abgerundet (sonst rutscht ein Bild um einen Frame). */
const takt = (n: number): number => Math.floor((n * 1000) / 15) / 1000;

/**
 * Wunsch tippen, *Create*, Vorschau prüfen, *Insert code block*, das Modell in der Notiz drehen. Neben der Sequenz entsteht `clip.json`
 * mit `marken`, `zeiger`, `klicks`, `tasten` und `schritte` für `plugins/<id>/stueck.json`; die Zeiten gelten für den Clip, nicht für die
 * Aufnahme. Die Wartezeit auf das Modell ist gekürzt, der gemessene Wert steht in `herkunft.wartezeit_ms`.
 */
async function sequenz(cdp: Cdp, herkunft: Herkunft): Promise<string> {
  await zeigerWeg(cdp);
  await einBlatt(cdp);
  await dunkelBereit(cdp, { zoom: 1, schriftPx: SCHRIFT });
  await cdp.evaluate(`app.vault.setConfig("livePreview", true); return true;`);
  try {
    await panelFrisch(cdp, SEQUENZ.blockHoehe);
    await lege(cdp, SEQUENZ.notiz, notizText(SEQUENZ.notiz));
    await cdp.evaluate(`
      const blatt = ${BLATT};
      await blatt.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(SEQUENZ.notiz)}), { state: { mode: "source", source: false } });
      app.workspace.setActiveLeaf(blatt, { focus: true });
      // Ohne Überschrift und eine Leerzeile tief: Der Block steht dann ganz im 314 px hohen Fenster, mit Luft darüber und darunter.
      blatt.view.editor.setCursor({ line: 1, ch: 0 });
      await new Promise((r) => setTimeout(r, 600));
      return true;
    `);
    await panelOeffnen(cdp);
    await cdp.evaluate(`const rs = app.workspace.rightSplit; for (let i = 0; i < 3; i++) { rs.setSize(${SEQUENZ.leiste}); await new Promise((r) => setTimeout(r, 300)); } document.activeElement?.blur(); return true;`);
    const box = await bereichSetzen(cdp, SEQUENZ.breite, SEQUENZ.hoehe, { umfang: "mit-leiste" });
    // Mit Qualitätszeile ist der Kopf des Panels höher; dann rollt der Treiber, bis *Create* ganz im Ausschnitt steht.
    await cdp.evaluate(`(${SENDEN})?.scrollIntoView({ block: "nearest" }); return true;`);
    await sleep(600);

    const anteil = (p: Punkt): Punkt => ({ x: Number(((p.x - box.x) / box.width).toFixed(4)), y: Number(((p.y - box.y) / box.height).toFixed(4)) });
    const marken: { bild: number; t: number }[] = [{ bild: 0, t: 0 }];
    const zeiger: { t: number; x: number; y: number }[] = [];
    const klicks: { x: number; y: number; t: number }[] = [];
    const schritte: Schritt[] = [];
    let zeigt: Punkt = { x: 0, y: 0 };
    /** Ein Bild zur Clip-Zeit `n/15`; `aktion` handelt und liefert, wo der Zeiger danach steht (nichts: wo er war). */
    const bild = (n: number, aktion: () => Promise<Punkt | void>): void => {
      const key = `bild-${schritte.length + 1}`;
      const t = takt(n);
      marken.push({ bild: schritte.length + 1, t });
      schritte.push({ key, kind: "key", target: key, halt: 0, aktion: async () => { zeigt = (await aktion()) ?? zeigt; if (zeigt.x > 0) zeiger.push({ t, ...anteil(zeigt) }); } });
    };
    const geklickt = (n: number, p: Punkt): Punkt => { klicks.push({ ...anteil(p), t: takt(n) }); return p; };

    let auftrag: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let ergebnisFeld: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let notizFeld: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let gestartet = 0;
    let fertig = 0;
    let teile = 0;
    let cursorVersetzt = false;

    bild(20, async () => {
      const feld = await ganzIn(cdp, EINGABE, box, "Eingabefeld");
      const knopf = await ganzIn(cdp, SENDEN, box, "Create");
      auftrag = { x: feld.x, y: feld.y, width: feld.width, height: knopf.y + knopf.height - feld.y };
      return geklickt(20, await klick(cdp, EINGABE, "Eingabefeld"));
    });
    [...WUNSCH].forEach((zeichen, i) => bild(22 + i, async () => { await cdp.send("Input.insertText", { text: zeichen }); }));
    bild(45, async () => {
      erwarte(await cdp.evaluate<boolean>(`return (${EINGABE}).value === ${JSON.stringify(WUNSCH)};`), "der Wunsch steht nicht im Feld");
      const p = mitte(await lage(cdp, SENDEN, "Create"));
      await zeige(cdp, p);
      return p;
    });
    bild(48, async () => { gestartet = Date.now(); return geklickt(48, await klick(cdp, SENDEN, "Create")); });
    bild(58, async () => undefined);
    bild(69, async () => {
      const r = await runde(cdp, 1);
      fertig = Date.now();
      teile = pruefeModell(r, "Clip");
      await rolleZurVorschau(cdp, 0);
      await vorschauGanz(cdp, "Clip");
      const v = await lage(cdp, imPanel(".okit-prompt-panel-preview"), "Vorschau");
      const knopf = await ganzIn(cdp, UEBERNEHMEN, box, "Insert code block");
      erwarte(await cdp.evaluate<boolean>(`return !(${UEBERNEHMEN}).disabled;`), "Insert code block ist gesperrt");
      ergebnisFeld = { x: v.x, y: v.y + 4, width: v.width, height: knopf.y + knopf.height - v.y - 4 };
    });
    bild(87, async () => { const p = mitte(await lage(cdp, UEBERNEHMEN, "Insert code block")); await zeige(cdp, p); return p; });
    bild(93, async () => geklickt(93, await klick(cdp, UEBERNEHMEN, "Insert code block")));
    bild(104, async () => {
      erwarte(await pollUntil<boolean>(cdp, `return (await app.vault.adapter.read(${JSON.stringify(SEQUENZ.notiz)})).includes("\`\`\`shapes") || (${BLATT}).view.editor.getValue().includes("\`\`\`shapes");`, 10_000, 200), "der Block steht nicht in der Notiz");
      // Live Preview zeigt den Quelltext, solange die Schreibmarke im Block steht.
      await sleep(500);
      if (!(await rect(cdp, NOTIZ_CANVAS))) {
        cursorVersetzt = true;
        await cdp.evaluate(`const e = (${BLATT}).view.editor; e.setCursor({ line: e.lastLine(), ch: 0 }); return true;`);
      }
      erwarte(await pollUntil<boolean>(cdp, `return Boolean(${NOTIZ_CANVAS});`, 10_000, 200), "der Block ist in der Notiz nicht gerendert");
      await cdp.evaluate(`document.activeElement?.blur(); return true;`);
      await canvasRuhig_(cdp, NOTIZ_CANVAS, "Block in der Notiz");
      notizFeld = await ganzIn(cdp, NOTIZ_CANVAS, box, "Modell in der Notiz");
    });
    bild(126, async () => undefined);
    const weg = 15;
    let vorZiehen = "";
    for (let i = 0; i <= weg; i++) {
      bild(127 + i, async () => {
        const c = notizFeld;
        // Schräg nach unten: ein rundes Modell sieht beim waagrechten Drehen unverändert aus, das Kippen sieht man immer.
        const p = { x: c.x + c.width * 0.62 - (c.height * 0.2 * i) / weg, y: c.y + c.height * 0.45 + (c.height * 0.07 * i) / weg };
        if (i === 0) { vorZiehen = await canvasRuhig_(cdp, NOTIZ_CANVAS, "vor dem Ziehen"); await zeige(cdp, p); await druecke(cdp, p); } else await ziehe(cdp, p);
        const stand = await canvasRuhig_(cdp, NOTIZ_CANVAS, `Ziehen ${i}`);
        if (i === weg) { erwarte(stand !== vorZiehen, "Ziehen ändert das Bild nicht"); await loslassen(cdp, p); }
        return p;
      });
    }

    const dpr = await cdp.evaluate<number>("return window.devicePixelRatio;");
    const herk: Record<string, unknown> = { ...herkunft, license: "AGPL-3.0-or-later", theme: "Standard dunkel (Obsidian)", zoom: 1, inhalt: LISTING, modell: SPRACHMODELL, endpunkt: "LM Studio, lokal (Durchreicher nur für CORS)", wunsch: WUNSCH };
    const ergebnis = await aufnehmen(cdp, SEQUENZ.name, schritte, { outDir: join(OUT_DIR, SEQUENZ.name), modus: "schritt", clip: box, scale: SEQUENZ.dichte / dpr, anschlag: 0, vorhalt: 0, herkunft: herk });
    herk.wartezeit_ms = fertig - gestartet;
    herk.teile = teile;
    protokoll[SEQUENZ.name] = { modell: SPRACHMODELL, wunsch: WUNSCH, teile, wartezeit_ms: fertig - gestartet, cursor_versetzt: cursorVersetzt };
    const schrift = await sequenzSchrift(cdp, () => schriftAn(cdp, ".okit-prompt-panel-host .okit-prompt-panel-input"), ergebnis.pixel_je_css);
    erwarte(Math.abs(schrift.dichte - SEQUENZ.dichte) < 0.05, `Sequenz: Dichte ${schrift.dichte} statt ${SEQUENZ.dichte}`);
    const meldung = ergebnisSchreiben(join(OUT_DIR, SEQUENZ.name), { ...ergebnis, ...schrift });

    const [breite, hoehe] = [(ergebnis.daten[0] as Buffer).readUInt32BE(16), (ergebnis.daten[0] as Buffer).readUInt32BE(20)];
    const stelle = (r: Rect): number[] => {
      const [x = 0, y = 0, b = 0, h = 0] = inPixeln(r, box, SEQUENZ.dichte);
      // Ein gerolltes Feld kann über den Ausschnitt hinausragen (gemessen: y -96); das Licht liegt nur auf dem sichtbaren Teil.
      const links = Math.max(x, 0), oben = Math.max(y, 0);
      return [links, oben, Math.min(x + b, breite) - links, Math.min(y + h, hoehe) - oben];
    };
    const fahrt = takt(127);
    const clip = {
      marken,
      zeiger,
      klicks,
      tasten: [{ name: "Drag", t: fahrt, bis: takt(127 + weg) }],
      schritte: [
        { text: "Describe *a model*", stelle: stelle(auftrag), seite: "links", ab: 0.3, bis: 4.6 },
        { text: "Check it, *then apply*", stelle: stelle(ergebnisFeld), seite: "links", ab: 4.6, bis: 6.6 },
        { text: "Drag *to turn it*", stelle: stelle(notizFeld), seite: "rechts", ab: 6.6, bis: 9.5 },
      ],
      wartezeit_ms: fertig - gestartet,
    };
    writeFileSync(join(OUT_DIR, SEQUENZ.name, "clip.json"), `${JSON.stringify(clip, null, 2)}\n`);
    console.log(`      · Wartezeit Create bis Vorschau ${fertig - gestartet} ms, ${teile} Teile${cursorVersetzt ? ", Schreibmarke nach dem Einfügen ans Ende versetzt" : ""}`);
    return meldung;
  } finally {
    await cdp.evaluate(`app.vault.setConfig("livePreview", false); return true;`);
  }
}

// --- Lauf --------------------------------------------------------------------

const pluginDatei = (name: string): string => join(stagingVaultDir(REPO_NAME), ".obsidian", "plugins", PLUGIN_ID, name);

/** Nur zur Fehlersuche: bei rotem Motiv Fensterbild, Rechtecke und HTML in `LISTING_DIAGNOSE` (außerhalb des Repos). */
async function diagnose(cdp: Cdp, name: string): Promise<void> {
  const ordner = env.LISTING_DIAGNOSE;
  if (!ordner) return;
  const lage = await cdp.evaluate<{ masse: unknown; html: string }>(`
    const r = (e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round); };
    const masse = {};
    for (const s of [".view-content", ".markdown-preview-view h1", ".markdown-preview-view h2", ".cm-line", ".tdcb-block", ".tdcb-block canvas", ".tdcb-toolbar", ".tdcb-message"]) {
      masse[s] = [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().width > 1).slice(0, 6).map(r);
    }
    const html = [...document.querySelectorAll(".workspace-leaf-content .view-content")].filter((e) => e.getBoundingClientRect().width > 1).map((e) => e.outerHTML.slice(0, 6000)).join("\\n\\n");
    return { masse, html };
  `);
  console.log(`      · Diagnose ${name}: ${JSON.stringify(lage.masse)}`);
  writeFileSync(join(ordner, `${name}.masse.json`), JSON.stringify(lage.masse, null, 2));
  writeFileSync(join(ordner, `${name}.html`), lage.html);
  const bildschirm = await cdp.send("Page.captureScreenshot", { format: "png" }) as { result?: { data?: string } };
  if (bildschirm.result?.data) writeFileSync(join(ordner, `${name}.png`), Buffer.from(bildschirm.result.data, "base64"));
}

async function main(): Promise<void> {
  const panel = [panelMotiv(false), panelMotiv(true)];
  // Desktop zuerst, dann die Mobil-Emulation (einmal umschalten).
  const namen = [SEQUENZ.name, ...VORLAGEN.filter((v) => !v.mobil).map((v) => v.name), "prompt", ...VORLAGEN.filter((v) => v.mobil).map((v) => v.name), "prompt-mobil"];
  if (argv.includes("--list")) { console.log(namen.join("\n")); return; }
  const port = Number(flag("--port"));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("--port <1024-65535> ist Pflicht (Port der eigenen Zweitinstanz), es gibt keinen Standardport.");
  const nur = flag("--only")?.split(",");
  const unbekannt = (nur ?? []).filter((n) => !namen.includes(n));
  if (unbekannt.length > 0) throw new Error(`Unbekanntes Motiv ${unbekannt.join(", ")}; bekannt: ${namen.join(", ")}`);
  const dran = namen.filter((n) => !nur || nur.includes(n));
  // Ein liegengebliebenes Bild eines früheren Laufs sähe nach Erfolg aus.
  for (const n of dran) for (const f of [`${n}.png`, `${n}.json`, ...(n === SEQUENZ.name ? [n] : [])]) rmSync(join(cwd(), OUT_DIR, f), { recursive: true, force: true });

  const vault = stagingVaultDir(REPO_NAME);
  const build = buildHerkunft(pluginDatei("main.js"), join(cwd(), "main.js"));
  erwarte(build.art === "deployt", `Der Vault trägt nicht den gebauten Stand (${build.art}): npm run build && npm run shots -- --setup`);
  erwarte(existsSync(join(vault, "models", "tower.gcode")), "Modelle fehlen im Vault: npm run shots -- --setup");

  /** Nach `emulateMobile` lädt Obsidian neu, dann wird neu angehängt. */
  const haenge = async (): Promise<Cdp> => {
    const c = await attachTo("workspace", port, REPO_NAME);
    if (!c) throw new Error(`Kein Obsidian-Fenster mit dem Vault "${REPO_NAME}" auf Port ${port}.`);
    await requireVisible(c);
    console.log(`Instanz: ${(await bereiteInstanzVor(c, { pluginIds: [PLUGIN_ID], nurVault: REPO_NAME, sprache: "en" })).hinweis}`);
    return c;
  };
  const bereit = async (c: Cdp): Promise<void> => {
    await c.evaluate(`for (const [k, v] of [["showRibbon", false], ["readableLineLength", false], ["showInlineTitle", false], ["livePreview", false]]) app.vault.setConfig(k, v); return true;`);
    await dunkelBereit(c, { zoom: 1, schriftPx: SCHRIFT });
  };

  const braucht = dran.some((n) => n === SEQUENZ.name || n.startsWith("prompt"));
  if (braucht) await modellGeladen();
  const reicher = braucht ? await durchreicher() : null;
  endpunkt = reicher?.url ?? "";

  let cdp = await haenge();
  let istMobil = false;
  let fehler = 0;
  try {
    erwarte(await cdp.evaluate<string>("return app.vault.adapter.basePath;") === vault, `Die Instanz auf Port ${port} hat nicht den Staging-Vault geöffnet`);
    const herkunft = await herkunftAus(cdp, cwd(), PLUGIN_ID);

    // Stand des Vaults merken: am Ende steht er wieder so da.
    const daten = existsSync(pluginDatei("data.json")) ? readFileSync(pluginDatei("data.json")) : null;
    const konfig = await cdp.evaluate<unknown[]>(`return ${JSON.stringify(KONFIG)}.map((k) => app.vault.getConfig(k) ?? null);`);
    try {
      await lege(cdp, MODELL, JSON.stringify(listingHouseGltf()));
      await bereit(cdp);
      for (const name of dran) {
        const p = panel.find((x) => x.name === name);
        const v = VORLAGEN.find((x) => x.name === name);
        try {
          if ((p?.mobil ?? v?.mobil) && !istMobil) {
            istMobil = true;
            cdp = await mobilEin(cdp, haenge, { dichte: DICHTE, breite: TELEFON.width, hoehe: TELEFON.height });
            await bereit(cdp);
          }
          if (p) console.log(`  ✓ ${await nimmMotiv(cdp, p, { outDir: OUT_DIR, dichte: DICHTE, herkunft: { ...herkunft, modell: SPRACHMODELL } as Herkunft })}`);
          else if (!v) console.log(`  ✓ ${await sequenz(cdp, herkunft)}`);
          else {
            console.log(`  ✓ ${await nimmMotiv(cdp, motiv(v), { outDir: OUT_DIR, dichte: DICHTE, herkunft })}`);
          }
        } catch (e) {
          fehler++;
          rmSync(join(cwd(), OUT_DIR, `${name}.png`), { force: true });
          console.log(`  ✗ ${name}: ${(e as Error).message}`);
          await diagnose(cdp, name).catch((x: Error) => console.log(`      · Diagnose scheitert: ${x.message}`));
        }
      }
    } finally {
      if (istMobil) {
        await mobilAus(cdp);
        istMobil = false;
        cdp.close();
        cdp = await haenge();
      }
      await einBlatt(cdp);
      for (const n of [MODELL, "House.md", SEQUENZ.notiz, "Turn and save.md", "STL.md", "Point clouds.md", "G-code paths.md", "Text shapes.md"]) await loesche(cdp, n);
      if (daten) writeFileSync(pluginDatei("data.json"), daten);
      else rmSync(pluginDatei("data.json"), { force: true });
      await cdp.evaluate(`
        const werte = ${JSON.stringify(konfig)};
        ${JSON.stringify(KONFIG)}.forEach((k, i) => app.vault.setConfig(k, werte[i] ?? undefined));
        app.updateTheme();
        document.body.style.removeProperty("--font-text-size");
        await app.plugins.disablePlugin(${JSON.stringify(PLUGIN_ID)});
        await app.plugins.enablePlugin(${JSON.stringify(PLUGIN_ID)});
        return true;
      `);
    }
  } finally {
    if (Object.keys(protokoll).length > 0) {
      mkdirSync(join(cwd(), OUT_DIR), { recursive: true });
      writeFileSync(join(cwd(), OUT_DIR, "modell.json"), `${JSON.stringify(protokoll, null, 2)}\n`);
    }
    reicher?.close();
    cdp.close();
  }
  if (fehler > 0) throw new Error(`${fehler} Motiv(e) offen`);
  console.log("\nJetzt die Bilder ANSEHEN.");
}

main().then(() => exit(0), (e: Error) => { console.error(e.message); exit(1); });
