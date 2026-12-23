/**
 * Aufnahmen für die Store-Bilder und den README-Clip: dunkel, ohne Seitenleisten, am Desktop und in der Mobil-Emulation.
 * Die README-Bilder bleiben bei `shots.ts`, das hier nicht angefasst wird. Vertrag: `docs/images/README.md` § Store listing.
 * Gemeinsame Schritte (dunkel, Fenstermaß, Herkunft, Bild samt JSON): `tools/obsidian-cdp/listing.ts` im Dach.
 *
 * Die Modelle sind selbst erzeugt (`fixture/make-models.mjs`), die Notizen liegen in `fixture/listing/`. Gedreht, gezoomt und
 * gespeichert wird mit echten Maus-Ereignissen, nicht über die Schnittstelle des Plugins.
 *
 * ```bash
 * npm run build && npm run shots -- --setup
 * # Zweitinstanz mit eigenem Profil und Port, Lock, Arbeitsbaum committet (Dach: tools/obsidian-cdp/messlauf.sh, RUNNER=listing)
 * npm run listing -- --port <port> [--only drehen-speichern,ergebnis]
 * ```
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
/** Clip: Quelltext links, Modell rechts. */
const SEQUENZ = { name: "drehen-speichern", breite: 800, hoehe: 316, dichte: 3, notiz: "Turn and save.md" };
const KONFIG = ["theme", "cssTheme", "showRibbon", "readableLineLength", "showInlineTitle", "baseFontSize", "livePreview"];
const PIN = `.tdcb-toolbar button[aria-label="Save view"]`;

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

const canvasDaten = (cdp: Cdp): Promise<string> => cdp.evaluate<string>(`return ${CANVAS}?.toDataURL() ?? "";`);

/** Wartet, bis das sichtbare Canvas gezeichnet ist (nicht einfarbig) und sich nicht mehr ändert; liefert seinen Inhalt. */
async function canvasRuhig(cdp: Cdp, was: string): Promise<string> {
  const ende = Date.now() + 20_000;
  let vorher = "";
  while (Date.now() < ende) {
    const gezeichnet = await cdp.evaluate<boolean>(`
      const c = ${CANVAS};
      if (!c || !(c.width > 0)) return false;
      const k = document.createElement("canvas"); k.width = 64; k.height = 64;
      const g = k.getContext("2d"); g.drawImage(c, 0, 0, 64, 64);
      const d = g.getImageData(0, 0, 64, 64).data;
      const farben = new Set();
      for (let i = 0; i < d.length; i += 4) farben.add(d[i] + "," + d[i + 1] + "," + d[i + 2] + "," + d[i + 3]);
      return farben.size > 2;
    `);
    const jetzt = gezeichnet ? await canvasDaten(cdp) : "";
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

/** Echtes Ziehen über dem Modell, damit ein eigener Blickwinkel entsteht. */
async function drehe(cdp: Cdp, anteil = -0.28): Promise<void> {
  const c = await rect(cdp, CANVAS);
  if (!c) throw new Error("Canvas fehlt");
  const vorher = await canvasRuhig(cdp, "Drehen");
  const start = { x: c.x + c.width * 0.6, y: c.y + c.height * 0.6 };
  await zeige(cdp, start);
  await druecke(cdp, start);
  for (let i = 1; i <= 12; i++) await ziehe(cdp, { x: start.x + (c.height * anteil * i) / 12, y: start.y });
  await loslassen(cdp, { x: start.x + c.height * anteil, y: start.y });
  erwarte((await canvasRuhig(cdp, "Drehen")) !== vorher, "Ziehen ändert das Bild nicht");
}

/** Pin klicken und warten, bis die `view:`-Zeile in der Notiz steht. */
async function speichere(cdp: Cdp, name: string): Promise<void> {
  const pin = await rect(cdp, sichtbar(PIN));
  if (!pin) throw new Error("Pin-Knopf fehlt");
  await zeige(cdp, mitte(pin));
  await druecke(cdp, mitte(pin));
  await loslassen(cdp, mitte(pin));
  const da = await pollUntil<boolean>(cdp, `return /\\nview:/.test(await app.vault.adapter.read(${JSON.stringify(name)}));`, 10_000, 200);
  erwarte(da, `${name}: nach dem Klick auf den Pin steht keine view:-Zeile in der Notiz`);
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

async function mitLeiste(cdp: Cdp): Promise<void> {
  await nah(cdp);
  await drehe(cdp);
  await nichtAngeschnitten(cdp, "bedienung");
  await zeige(cdp, mitte((await rect(cdp, CANVAS)) as Rect));
  await leisteSichtbar(cdp);
  erwarte(await cdp.evaluate<boolean>(`const b = ${sichtbar(PIN)}; return Boolean(b) && !b.disabled && !b.classList.contains("is-disabled");`), "Pin-Knopf ist nicht bedienbar");
}

async function quelle(cdp: Cdp): Promise<void> {
  await oeffne(cdp, "House.md", "quelle");
  const text = await zeilenText(cdp);
  erwarte(text.includes("```3d") && text.includes(`file: ${MODELL}`), `Quelltext zeigt den Block nicht: ${text}`);
}

const BLATT_ZEILE = [458, 340] as const;
const BLATT_BEDIENUNG = [420, 580] as const;

async function gespeicherteZeile(cdp: Cdp): Promise<void> {
  // Derselbe Blick im selben Maß wie im Motiv `bedienung`, damit die vergrößerte Zeile zum Modell dahinter passt. Gedreht wird
  // ohnehin in einem hohen Blatt: im niedrigen Blatt des Bildes liegt die Ziehstelle unter dem Fensterrand.
  await bereichSetzen(cdp, ...BLATT_BEDIENUNG);
  await mitLeiste(cdp);
  await speichere(cdp, "House.md");
  await zeigerWeg(cdp);
  await zeige_(cdp, "House.md", "quelle");
  erwarte((await zeilenText(cdp)).includes("view:"), "die view:-Zeile steht nicht im Quelltext");
  await bereichSetzen(cdp, ...BLATT_ZEILE);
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
  d("bedienung", BLATT_BEDIENUNG, H, { ...haus, leiste: sichtbar(".tdcb-toolbar") }, mitLeiste),
  d("bedienung-zeile", BLATT_ZEILE, ".cm-line", { dateizeile: zeile("file:"), viewzeile: zeile("view:") }, gespeicherteZeile),
  d("stl", [282, 320], H2, haus, modell("STL.md")),
  d("punkte", [282, 320], H2, haus, modell("Point clouds.md")),
  d("gcode", [282, 320], H2, haus, modell("G-code paths.md")),
  d("shapes", [282, 320], H2, haus, modell("Text shapes.md")),
  m("ergebnis", H, haus, nah),
  m("vorher", ".cm-line", VORHER, quelle),
  m("nachher", H, haus, modell("House.md")),
  m("bedienung", H, { ...haus, leiste: sichtbar(".tdcb-toolbar") }, mitLeiste),
  m("stl", H2, haus, modell("STL.md")),
  m("punkte", H2, haus, modell("Point clouds.md")),
  m("gcode", H2, haus, modell("G-code paths.md")),
];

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

/** Quelltext links (aktiv beim Messen), Leseansicht rechts; liefert das Rechteck über beide Blätter. */
async function geteilt(cdp: Cdp): Promise<Rect> {
  await oeffne(cdp, SEQUENZ.notiz, "quelle");
  await cdp.evaluate(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(SEQUENZ.notiz)});
    const links = ${BLATT};
    const rechts = app.workspace.createLeafBySplit(links, "vertical");
    await rechts.openFile(f, { state: { mode: "preview" } });
    window.tdcbListing = { links, rechts };
    app.workspace.setActiveLeaf(links, { focus: true });
    document.activeElement?.blur();
    await new Promise((r) => setTimeout(r, 900));
    return true;
  `);
  const messen = (): Promise<Rect & { links: number; geordnet: boolean }> => cdp.evaluate(`
    const q = window.tdcbListing.links.view.contentEl.getBoundingClientRect();
    const v = window.tdcbListing.rechts.view.contentEl.getBoundingClientRect();
    return { x: q.x, y: q.y, width: v.right - q.x, height: q.height, links: q.width, geordnet: q.width > 1 && v.width > 1 && q.right <= v.x + 2 };
  `);
  for (let i = 0; i < 6; i++) {
    const u = await messen();
    erwarte(u.geordnet, "geteilte Ansicht: Quelltext steht nicht links neben der Leseansicht");
    if (Math.abs(u.width - SEQUENZ.breite) < 2 && Math.abs(u.height - SEQUENZ.hoehe) < 2) return { x: u.x, y: u.y, width: u.width, height: u.height };
    // Beide Blätter teilen sich die Fensterbreite, das linke wächst deshalb um die halbe Differenz; die Schleife holt den Rest.
    await bereichSetzen(cdp, Math.round(u.links + (SEQUENZ.breite - u.width) / 2), SEQUENZ.hoehe).catch(() => undefined);
  }
  const u = await messen();
  throw new Error(`geteilte Ansicht: ${Math.round(u.width)} × ${Math.round(u.height)} statt ${SEQUENZ.breite} × ${SEQUENZ.hoehe}`);
}

/** Zeit auf dem Raster von 15 Bildern je Sekunde, auf drei Stellen abgerundet (sonst rutscht ein Bild um einen Frame). */
const takt = (n: number): number => Math.floor((n * 1000) / 15) / 1000;

/**
 * Ziehen, Zoomen, Pin: je Bild eine Mausbewegung. Neben der Sequenz entsteht `clip.json` mit `marken`, `zeiger`, `klicks`, `tasten`
 * und `schritte` für `plugins/<id>/stueck.json`; die Zeiten gelten für den Clip, nicht für die Aufnahme.
 */
async function sequenz(cdp: Cdp, herkunft: Herkunft): Promise<string> {
  leisteGesetzt = false;
  await zeigerWeg(cdp);
  await dunkelBereit(cdp, { zoom: 1, schriftPx: SCHRIFT });
  const box = await geteilt(cdp);
  // Bild 0 zeigt das Haus schon groß: rund zwei Drittel der Höhe, Luft bleibt für den Zoom im Clip.
  await heran(cdp, 0.68);
  await zeigerWeg(cdp);
  await canvasRuhig(cdp, "Sequenz");
  const c = await ganzIn(cdp, CANVAS, box, "Modell");
  await ganzIn(cdp, zeile("file:"), box, "Dateizeile");

  const anteil = (p: Punkt): Punkt => ({ x: Number(((p.x - box.x) / box.width).toFixed(4)), y: Number(((p.y - box.y) / box.height).toFixed(4)) });
  const marken: { bild: number; t: number }[] = [{ bild: 0, t: 0 }];
  const zeiger: { t: number; x: number; y: number }[] = [];
  const schritte: Schritt[] = [];
  /** Ein Bild zur Clip-Zeit `n/15`; `aktion` bewegt den Zeiger und liefert, wo er danach steht. */
  const bild = (n: number, aktion: () => Promise<Punkt>): void => {
    const key = `bild-${schritte.length + 1}`;
    const t = takt(n);
    marken.push({ bild: schritte.length + 1, t });
    schritte.push({ key, kind: "key", target: key, halt: 0, aktion: async () => { zeiger.push({ t, ...anteil(await aktion()) }); } });
  };

  const griff = { x: c.x + c.width * 0.66, y: c.y + c.height * 0.62 };
  const weg = c.height * 0.28; // Drehung um rund 100 Grad (OrbitControls: volle Höhe = 360 Grad)
  let vorDrehen = "";
  bild(29, async () => { await zeige(cdp, griff); await leisteSichtbar(cdp); vorDrehen = await canvasRuhig(cdp, "vor dem Ziehen"); return griff; });
  for (let i = 0; i <= 30; i++) {
    const p = { x: griff.x - (weg * i) / 30, y: griff.y };
    bild(30 + i, async () => {
      if (i === 0) await druecke(cdp, p);
      else await ziehe(cdp, p);
      const stand = await canvasRuhig(cdp, `Ziehen ${i}`);
      if (i === 30) {
        erwarte(stand !== vorDrehen, "Ziehen ändert das Bild nicht");
        await nichtAngeschnitten(cdp, "nach dem Ziehen");
        await loslassen(cdp, p);
      }
      await leisteSichtbar(cdp);
      return p;
    });
  }
  const rad = { x: griff.x - weg, y: griff.y };
  let vorZoom = "";
  for (let i = 0; i <= 10; i++) {
    bild(66 + i, async () => {
      if (i === 0) { await zeige(cdp, rad); vorZoom = await canvasRuhig(cdp, "vor dem Zoom"); }
      await maus(cdp, "mouseWheel", rad, { deltaX: 0, deltaY: -24 });
      const stand = await canvasRuhig(cdp, `Zoom ${i}`);
      if (i === 10) {
        erwarte(stand !== vorZoom, "das Mausrad ändert das Bild nicht");
        await nichtAngeschnitten(cdp, "nach dem Zoom");
      }
      await leisteSichtbar(cdp);
      return rad;
    });
  }
  let pin: Rect = { x: 0, y: 0, width: 0, height: 0 };
  for (let i = 1; i <= 9; i++) {
    bild(92 + i, async () => {
      if (i === 1) pin = await ganzIn(cdp, sichtbar(PIN), box, "Pin-Knopf");
      const z = mitte(pin);
      const p = { x: rad.x + ((z.x - rad.x) * i) / 9, y: rad.y + ((z.y - rad.y) * i) / 9 };
      await zeige(cdp, p);
      await leisteSichtbar(cdp);
      return p;
    });
  }
  bild(105, async () => { erwarte(!(await zeilenText(cdp)).includes("view:"), "view:-Zeile steht schon vor dem Klick"); return mitte(pin); });
  /** Rechteck des Texts der `view:`-Zeile (die Zeile selbst reicht über das ganze Blatt). */
  let viewText: Rect = { x: 0, y: 0, width: 0, height: 0 };
  bild(114, async () => {
    await speichere(cdp, SEQUENZ.notiz);
    erwarte(await pollUntil<boolean>(cdp, `return Boolean(${zeile("view:")});`, 10_000, 200), "die view:-Zeile erscheint links nicht");
    // Der Block wird nach dem Speichern neu gerendert.
    await sleep(600);
    await canvasRuhig(cdp, "nach dem Speichern");
    await zeige(cdp, mitte(pin));
    await leisteSichtbar(cdp);
    await ganzIn(cdp, zeile("view:"), box, "view:-Zeile");
    viewText = await cdp.evaluate<Rect>(`const bereich = document.createRange(); bereich.selectNodeContents(${zeile("view:")}); const r = bereich.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
    await ganzIn(cdp, CANVAS, box, "Modell nach dem Speichern");
    return mitte(pin);
  });

  const dpr = await cdp.evaluate<number>("return window.devicePixelRatio;");
  const herk: Record<string, unknown> = { ...herkunft, license: "AGPL-3.0-or-later", theme: "Standard dunkel (Obsidian)", zoom: 1, inhalt: "selbst erzeugtes Modell (make-models.mjs)" };
  const ergebnis = await aufnehmen(cdp, SEQUENZ.name, schritte, { outDir: join(OUT_DIR, SEQUENZ.name), modus: "schritt", clip: box, scale: SEQUENZ.dichte / dpr, anschlag: 0, vorhalt: 0, herkunft: { ...herk } });
  const schrift = await sequenzSchrift(cdp, quellSchrift, ergebnis.pixel_je_css);
  erwarte(Math.abs(schrift.dichte - SEQUENZ.dichte) < 0.05, `Sequenz: Dichte ${schrift.dichte} statt ${SEQUENZ.dichte}`);
  const meldung = ergebnisSchreiben(join(OUT_DIR, SEQUENZ.name), { ...ergebnis, ...schrift });

  const dichte = SEQUENZ.dichte;
  // Maße des Bildes selbst: die Aufnahme rundet den Ausschnitt auf ganze Fensterpixel (945 statt 316 × 3 = 948 Zeilen).
  const [breite, hoehe] = [(ergebnis.daten[0] as Buffer).readUInt32BE(16), (ergebnis.daten[0] as Buffer).readUInt32BE(20)];
  const stelle = (r: Rect): number[] => {
    const [x = 0, y = 0, b = 0, h = 0] = inPixeln(r, box, dichte);
    return [x, y, Math.min(b, breite - x), Math.min(h, hoehe - y)];
  };
  const rechts = await cdp.evaluate<Rect>(`const r = window.tdcbListing.rechts.view.contentEl.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height };`);
  // Die Ansage braucht Platz über der Stelle, deshalb beginnt das Licht unter dem oberen Rand des Modellfelds.
  const haus: Rect = { x: rechts.x, y: c.y + c.height * 0.22, width: rechts.width, height: box.y + box.height - (c.y + c.height * 0.22) - 5 };
  const leiste: Rect = { x: rechts.x, y: pin.y - 15, width: rechts.width, height: box.y + box.height - (pin.y - 15) - 5 };
  const zeileView: Rect = { x: viewText.x - 8, y: viewText.y - 4, width: viewText.width + 16, height: viewText.height + 8 };
  const start = zeiger[0] as { x: number; y: number };
  const ende = zeiger[zeiger.length - 1] as { x: number; y: number };
  const clip = {
    marken,
    // Der letzte Eintrag hält den Punkt bis zum Ende der letzten Ansage.
    zeiger: [...zeiger, { t: 9.4, x: ende.x, y: ende.y }],
    klicks: [{ x: start.x, y: start.y, t: takt(29) }, { x: ende.x, y: ende.y, t: takt(105) }],
    tasten: [{ name: "Drag", t: takt(30), bis: 4.0 }, { name: "Scroll", t: takt(65), bis: 5.15 }],
    // Jede Handlung beginnt frühestens 1 s nach ihrer Ansage. Erst liegt das Licht auf der Ursache (Pin), dann auf der Wirkung (Zeile).
    schritte: [
      { text: "Drag to turn, *scroll to zoom*", stelle: stelle(haus), seite: "oben", ab: 0.9, bis: 5.2 },
      { text: "Save the angle *to your note*", stelle: stelle(leiste), seite: "oben", ab: 5.2, bis: 7.5 },
      { text: "Now it's *in your note*", stelle: stelle(zeileView), seite: "rechts", ab: 7.5, bis: 9.5 },
    ],
    leiste_per_opacity: leisteGesetzt,
  };
  writeFileSync(join(OUT_DIR, SEQUENZ.name, "clip.json"), `${JSON.stringify(clip, null, 2)}\n`);
  return meldung;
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
  const namen = [SEQUENZ.name, ...VORLAGEN.map((v) => v.name)];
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
        const v = VORLAGEN.find((x) => x.name === name);
        try {
          if (v?.mobil && !istMobil) {
            istMobil = true;
            cdp = await mobilEin(cdp, haenge, { dichte: DICHTE, breite: TELEFON.width, hoehe: TELEFON.height });
            await bereit(cdp);
          }
          if (!v) console.log(`  ✓ ${await sequenz(cdp, herkunft)}`);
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
      for (const n of [MODELL, "House.md", SEQUENZ.notiz, "STL.md", "Point clouds.md", "G-code paths.md", "Text shapes.md"]) await loesche(cdp, n);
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
    cdp.close();
  }
  if (fehler > 0) throw new Error(`${fehler} Motiv(e) offen`);
  console.log("\nJetzt die Bilder ANSEHEN.");
}

main().then(() => exit(0), (e: Error) => { console.error(e.message); exit(1); });
