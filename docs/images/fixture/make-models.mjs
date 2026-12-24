/**
 * Erzeugt das Demo-Material fuer die README-Aufnahmen (docs/images/README.md).
 *
 * Warum ein Generator statt getrackter Modelldateien: die Modelle sollen im Repo
 * lesbar und aenderbar sein, nicht als undurchsichtige Datenblobs liegen. Der
 * Aufnahme-Vault entsteht daraus (`npm run shots -- --setup`) und ist jederzeit
 * wegwerfbar.
 *
 * Warum ueberhaupt eigenes Material: der GUI-Smoke faehrt bisher gegen ein Modell aus
 * dem echten Vault des Maintainers (`weltmodell/3d/eg.gltf`). Fuer ein Bild, das in
 * einem oeffentlichen README landet, geht das nicht — Screenshots duerfen nichts
 * Privates zeigen, und ein Aufnahme-Vault ohne eigene Inhalte ist nicht reproduzierbar.
 *
 * Aufruf: node docs/images/fixture/make-models.mjs <zielverzeichnis>
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { argv, exit } from "node:process";
import { fileURLToPath } from "node:url";

// --- Geometrie: ein Einheitswuerfel, von allen Knoten geteilt -----------------
// Ein einziges Mesh pro Material, instanziiert ueber benannte Top-Level-Knoten. Genau
// diese Struktur braucht der Edit-Modus (er bewegt Top-Level-Knoten und ordnet sie
// beim Wiedereinlesen ueber ihren NAMEN zu) — ein Modell aus einem einzigen
// verschmolzenen Mesh waere fuer den Edit-Screenshot unbrauchbar.

const P = [
  // +X, -X, +Y, -Y, +Z, -Z — je vier Ecken, damit jede Flaeche eigene Normalen hat
  [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5],
  [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, -0.5],
  [-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5],
  [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5],
  [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5],
];
const N = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
].flatMap((n) => [n, n, n, n]);
const IDX = [0, 1, 2, 3, 4, 5].flatMap((f) => {
  const o = f * 4;
  return [o, o + 1, o + 2, o, o + 2, o + 3];
});

/** Farben bewusst fuer das helle Standard-Theme gewaehlt (Aufnahme-Kanon): gedeckte
 *  Bautoene mit zwei Akzenten, die sich auch in Graustufen noch unterscheiden. */
const MATERIALS = [
  { name: "Floor", color: [0.839, 0.796, 0.722, 1] },
  { name: "Wall", color: [0.910, 0.902, 0.882, 1] },
  { name: "Partition", color: [0.788, 0.769, 0.733, 1] },
  { name: "Stairs", color: [0.604, 0.627, 0.651, 1] },
  { name: "Furniture", color: [0.420, 0.549, 0.686, 1] },
  { name: "Accent", color: [0.753, 0.478, 0.369, 1] },
];

/** Ein Erdgeschoss: Boden, vier Aussenwaende, zwei Trennwaende, Treppe, drei Moebel.
 *  Benannte Knoten, weil der Edit-Modus sie einzeln greift.
 *
 *  Namen ohne Leerzeichen: three.js' GLTFLoader ersetzt sie beim Laden durch
 *  Unterstriche. Das ist fuer das Plugin harmlos (es adressiert ueber tdcbNodeIndex,
 *  und die Edit-Zuordnung vergleicht JSON-Namen mit JSON-Namen) — aber ein Screenshot,
 *  in dem die Sidebar "Wall_north" zeigt, waehrend die Datei "Wall north" sagt, waere
 *  eine Falle fuer jeden, der das Bild spaeter nachbaut. */
const NODES = [
  ["Floor", 0, [0, -0.1, 0], [8, 0.2, 6]],
  ["Wall_north", 1, [0, 1.2, -3], [8, 2.4, 0.2]],
  ["Wall_south", 1, [0, 1.2, 3], [8, 2.4, 0.2]],
  ["Wall_west", 1, [-4, 1.2, 0], [0.2, 2.4, 6]],
  ["Wall_east", 1, [4, 1.2, 0], [0.2, 2.4, 6]],
  ["Partition_hall", 2, [-0.8, 1.1, 0], [0.16, 2.2, 4.2]],
  ["Partition_bath", 2, [1.8, 1.1, -1.4], [5, 2.2, 0.16]],
  ["Stairs", 3, [-2.6, 0.55, 1.9], [1.6, 1.1, 2.2]],
  ["Table", 4, [1.9, 0.38, 1.3], [1.8, 0.08, 1.0]],
  ["Bed", 4, [2.6, 0.25, -2.1], [1.4, 0.5, 2.0]],
  ["Stove", 5, [-2.6, 0.45, -2.2], [0.9, 0.9, 0.7]],
];

export function groundFloorGltf() {
  return boxSceneGltf(MATERIALS, NODES);
}

/** Quader-Szene aus Materialliste und benannten Knoten `[name, material, position, masse]`. */
function boxSceneGltf(materials, boxes) {
  const floats = [...P.flat(), ...N.flat()];
  const bytes = Buffer.concat([
    Buffer.from(new Float32Array(floats).buffer),
    Buffer.from(new Uint16Array(IDX).buffer),
  ]);
  const posLen = P.length * 3 * 4;
  const nrmLen = N.length * 3 * 4;

  return {
    asset: {
      version: "2.0",
      generator: "3d-codeblocks docs/images/fixture/make-models.mjs",
      extras: {
        note: "Demo-Material fuer die README-Aufnahmen. Frei erzeugt, nichts Privates.",
      },
    },
    scene: 0,
    scenes: [{ name: "Ground_floor", nodes: boxes.map((_n, i) => i) }],
    nodes: boxes.map(([name, mat, t, s]) => ({
      name,
      mesh: mat,
      translation: t,
      scale: s,
    })),
    meshes: materials.map((m, i) => ({
      name: m.name,
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: i }],
    })),
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        metallicFactor: 0.0,
        roughnessFactor: 0.85,
      },
    })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: P.length, type: "VEC3",
        min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: N.length, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: IDX.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posLen, target: 34962 },
      { buffer: 0, byteOffset: posLen, byteLength: nrmLen, target: 34962 },
      { buffer: 0, byteOffset: posLen + nrmLen, byteLength: IDX.length * 2, target: 34963 },
    ],
    buffers: [{
      byteLength: bytes.length,
      uri: "data:application/octet-stream;base64," + bytes.toString("base64"),
    }],
  };
}

// --- Haus fuer die Store-Bilder ----------------------------------------------

/** `#rrggbb` (wie es am Bildschirm aussehen soll) nach linear — `baseColorFactor` ist in glTF linear. */
const linear = (hex) => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255;
  return Number((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).toFixed(4));
}).concat(1);

/** Kraeftige mittlere Toene: helle Flaechen brennen unter Umgebungs- und Fuelllicht zu Weiss aus. */
const HAUS_MATERIALIEN = [
  ["Floor", "#76553a"], ["Wall", "#2f6f7e"], ["Partition", "#9c4a34"], ["Wood", "#8a5a24"],
  ["Blue", "#31559c"], ["Red", "#a3323f"], ["Green", "#3f7d3c"], ["Yellow", "#b08417"], ["Slate", "#4a4f5c"],
].map(([name, hex]) => ({ name, color: linear(hex) }));

/** Ein kleines Haus als Puppenhaus: niedrige Waende, damit der Raum von jeder Seite offen bleibt, wenn man das Haus dreht. */
const HAUS_KNOTEN = [
  ["Floor", 0, [0, -0.15, 0], [6, 0.3, 5]],
  ["Wall_north", 1, [0, 0.65, -2.4], [6, 1.3, 0.2]],
  ["Wall_west", 1, [-2.9, 0.65, 0.1], [0.2, 1.3, 4.8]],
  ["Wall_south", 1, [0, 0.25, 2.4], [5.6, 0.5, 0.2]],
  ["Wall_east", 1, [2.9, 0.25, 0.1], [0.2, 0.5, 4.8]],
  ["Partition", 2, [0.2, 0.55, -1.15], [0.18, 1.1, 2.3]],
  ["Chimney", 8, [-2.35, 1.2, -1.85], [0.7, 2.4, 0.7]],
  ["Bed", 4, [1.7, 0.3, -1.3], [1.5, 0.6, 1.9]],
  ["Pillow", 7, [1.7, 0.7, -1.95], [1.1, 0.2, 0.45]],
  ["Sofa_seat", 5, [-2.25, 0.3, 0.75], [0.9, 0.6, 2.0]],
  ["Sofa_back", 5, [-2.62, 0.75, 0.75], [0.25, 0.9, 2.0]],
  ["Rug", 7, [-0.85, 0.02, 0.8], [1.6, 0.04, 2.0]],
  ["Table_top", 3, [1.35, 0.8, 0.95], [1.5, 0.12, 1.1]],
  ["Table_foot", 3, [1.35, 0.37, 0.95], [0.3, 0.74, 0.3]],
  ["Shelf", 3, [-0.8, 0.75, -2.05], [1.4, 1.5, 0.45]],
  ["Plant_pot", 2, [2.4, 0.25, 1.9], [0.45, 0.5, 0.45]],
  ["Plant", 6, [2.4, 0.85, 1.9], [0.65, 0.75, 0.65]],
];

/** Das Haus der Store-Bilder und des Clips (`docs/images/fixture/listing/`). */
export function listingHouseGltf() {
  return boxSceneGltf(HAUS_MATERIALIEN, HAUS_KNOTEN);
}

// Oktaeder-Geometrie, geteilt zwischen dem einfarbigen (ASCII) und dem farbigen
// (binaeren "Magics") STL — dieselbe Form, damit ein Bildvergleich zwischen beiden
// nur die Farbe zeigt, nicht auch noch eine andere Silhouette.
const OKTA_V = [
  [0, 1.4, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1.4, 0],
];
const OKTA_FACES = [
  [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
  [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4],
];

/** Echte Flaechennormale aus dem Kreuzprodukt. `facet normal 0 0 0` waere syntaktisch
 *  gueltig, laesst das Modell im Viewer aber unbeleuchtet — es laedt und ist trotzdem
 *  nicht zu sehen. Genau das ist am 2026-08-15 im GUI-Smoke aufgefallen, nachdem ein
 *  Unit-Test, der nur die Positionen prueft, es fuer in Ordnung erklaert hatte. */
function oktaNormale(a, b, c) {
  const u = [OKTA_V[b][0] - OKTA_V[a][0], OKTA_V[b][1] - OKTA_V[a][1], OKTA_V[b][2] - OKTA_V[a][2]];
  const w = [OKTA_V[c][0] - OKTA_V[a][0], OKTA_V[c][1] - OKTA_V[a][1], OKTA_V[c][2] - OKTA_V[a][2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const len = Math.hypot(...n) || 1;
  return n.map((x) => x / len);
}

/** Ein ASCII-STL: das Format kennt keine Materialien, der Prueffall fuer das
 *  theme-abhaengige Default-Material. Ein Oktaeder — erkennbar dreidimensional,
 *  ohne Achsen-Symmetrie, die eine schiefe Kamera kaschieren wuerde. */
export function octahedronStl() {
  const out = ["solid demo"];
  for (const [a, b, c] of OKTA_FACES) {
    out.push(` facet normal ${oktaNormale(a, b, c).map((x) => x.toFixed(6)).join(" ")}`, "  outer loop");
    for (const i of [a, b, c]) out.push(`   vertex ${OKTA_V[i].join(" ")}`);
    out.push("  endloop", " endfacet");
  }
  out.push("solid demo".replace("solid", "endsolid"), "");
  return out.join("\n");
}

/** Dasselbe Oktaeder, aber als BINAERES STL im "Magics"-Farbformat (Header `COLOR=`,
 *  je Facet ein RGB555-Wert mit Bit 15 aus — siehe `STLLoader.js`, `tests/viewer/loaders.test.ts`).
 *  Acht Facetten, acht Farben aus der Bau-Palette oben: der Prueffall fuer
 *  "STL files that carry their own colours now show them" (0.4.0) — ASCII-STL kann das
 *  Format nicht tragen, deshalb ein zweiter Generator statt eines Flags am ersten. */
export function colouredOctahedronStl() {
  const FARBEN = MATERIALS.slice(0, 6).concat([
    { color: [0.361, 0.612, 0.416, 1] },
    { color: [0.702, 0.345, 0.643, 1] },
  ]);
  const pack555 = (rgba) => {
    const to5 = (x) => Math.round(Math.min(1, Math.max(0, x)) * 31);
    // r in Bits 0-4, g in 5-9, b in 10-14 (STLLoader.js Z. 217-219) — Bit 15 bleibt 0,
    // sonst gilt die Farbe als "kein eigenes Facet" und der Default-Header greift.
    return to5(rgba[0]) | (to5(rgba[1]) << 5) | (to5(rgba[2]) << 10);
  };

  const buffer = new ArrayBuffer(84 + OKTA_FACES.length * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // "COLOR=" + Default-RGBA (0-255) — greift nur, wenn eine Facet KEINE eigene Farbe traegt.
  bytes.set([0x43, 0x4f, 0x4c, 0x4f, 0x52, 0x3d, 200, 200, 200, 255], 0);
  view.setUint32(80, OKTA_FACES.length, true);

  OKTA_FACES.forEach(([a, b, c], i) => {
    const start = 84 + i * 50;
    const n = oktaNormale(a, b, c);
    view.setFloat32(start, n[0], true);
    view.setFloat32(start + 4, n[1], true);
    view.setFloat32(start + 8, n[2], true);
    [a, b, c].forEach((idx, vi) => {
      const off = start + 12 + vi * 12;
      view.setFloat32(off, OKTA_V[idx][0], true);
      view.setFloat32(off + 4, OKTA_V[idx][1], true);
      view.setFloat32(off + 8, OKTA_V[idx][2], true);
    });
    view.setUint16(start + 48, pack555(FARBEN[i].color), true);
  });
  return buffer;
}

/** Ein einzelner Wuerfel mit metallischem Material (metallicFactor 1, niedrige Rauheit)
 *  — der Prueffall fuer "Metallic models are no longer black" (0.4.0). Ohne Umgebung
 *  (Lighting: Off) hat eine polierte Metallflaeche nichts zu spiegeln und rendert
 *  schwarz; mit Umgebung (Faithful colors, Default) zeigt sie Reflexionen. Dieselbe
 *  Wuerfelgeometrie wie `groundFloorGltf`, aber ein einzelner Knoten — die Aussage ist
 *  die Materialeigenschaft, nicht der Raum drumherum. */
export function metallicOrbGltf() {
  const floats = [...P.flat(), ...N.flat()];
  const bytes = Buffer.concat([
    Buffer.from(new Float32Array(floats).buffer),
    Buffer.from(new Uint16Array(IDX).buffer),
  ]);
  const posLen = P.length * 3 * 4;
  const nrmLen = N.length * 3 * 4;

  return {
    asset: {
      version: "2.0",
      generator: "3d-codeblocks docs/images/fixture/make-models.mjs",
      extras: { note: "Demo-Material fuer die README-Aufnahmen. Frei erzeugt, nichts Privates." },
    },
    scene: 0,
    scenes: [{ name: "Metallic_orb", nodes: [0] }],
    nodes: [{ name: "Orb", mesh: 0, scale: [1.6, 1.6, 1.6] }],
    meshes: [{ name: "Orb", primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{
      name: "Polished",
      pbrMetallicRoughness: {
        baseColorFactor: [0.75, 0.75, 0.78, 1],
        metallicFactor: 1.0,
        roughnessFactor: 0.15,
      },
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: P.length, type: "VEC3",
        min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: N.length, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: IDX.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posLen, target: 34962 },
      { buffer: 0, byteOffset: posLen, byteLength: nrmLen, target: 34962 },
      { buffer: 0, byteOffset: posLen + nrmLen, byteLength: IDX.length * 2, target: 34963 },
    ],
    buffers: [{
      byteLength: bytes.length,
      uri: "data:application/octet-stream;base64," + bytes.toString("base64"),
    }],
  };
}

/** Dasselbe Erdgeschoss, aber mit Kameras im Dokument — das Pruefmaterial fuer
 *  `view: camera:<name>` (Roadmap S5).
 *
 *  Die Auswahl der Kameras ist nicht dekorativ, jede steht fuer einen Fall, den der
 *  GUI-Smoke messen muss:
 *  - `Front` — die normale, benannte perspektivische Kamera. Sie blickt frontal aus
 *    z=+12; der Auto-Einpass-Blick kommt dagegen schraeg von vorn-oben (`DIRECTION` in
 *    `core/camera-fit.ts`). Nur weil sich beide Bilder unterscheiden, kann ein
 *    Pruefpunkt "die Kamera wurde angefahren" ueberhaupt messen.
 *  - `Schnitt A` — **mit Leerzeichen**, und das ist der Punkt: three.js' Loader macht
 *    daraus im geladenen Objekt `Schnitt_A` (`PropertyBinding.sanitizeNodeName`). Ein
 *    Plugin, das gegen den Szenengraph sucht statt gegen das rohe JSON, macht genau
 *    diesen Namen unerreichbar — den ein Autor in Blender aber vergibt.
 *  - `Doppel` (zweimal) — zwei Knoten mit demselben Namen. three haengt beim Laden
 *    einen Zaehler an (`createUniqueName`), die Dublette waere im Objekt also gar nicht
 *    mehr als Dublette zu erkennen. Der Pruefling muss den ersten Treffer nehmen und
 *    die Mehrdeutigkeit melden.
 *  - `Plan` — orthographisch. Wird gefunden, aber nicht angefahren; der Fall existiert,
 *    damit die Meldung dafuer einen Gegenstand hat.
 *
 *  Alle Blickrichtungen zeigen auf das Haus. Eine Kamera, die daneben blickt, waere
 *  syntaktisch gueltig und fuer jeden Bild-Pruefpunkt wertlos.
 *
 *  Kamera-Konvention in glTF: der Knoten blickt entlang seiner lokalen **-Z**-Achse.
 *  Die Quaternionen unten sind deshalb Vierteldrehungen um Y bzw. X, keine Willkuer:
 *  `[0,-0.7071,0,0.7071]` = -90° um Y (Blick nach +X), `[0,1,0,0]` = 180° um Y (Blick
 *  nach +Z), `[-0.7071,0,0,0.7071]` = -90° um X (Blick nach unten).
 */
const CAMERA_NODES = [
  // name, camera-Index, translation, rotation (oder null fuer "blickt nach -Z")
  ["Front", 0, [0, 1.6, 12], null],
  ["Schnitt A", 0, [-12, 1.6, 0], [0, -0.7071068, 0, 0.7071068]],
  ["Doppel", 0, [0, 1.6, -12], [0, 1, 0, 0]],
  ["Doppel", 0, [0, 11, 0], [-0.7071068, 0, 0, 0.7071068]],
  ["Plan", 1, [0, 14, 0], [-0.7071068, 0, 0, 0.7071068]],
];

export function cameraFloorGltf() {
  const doc = groundFloorGltf();
  doc.scenes[0].name = "Ground_floor_with_cameras";
  doc.cameras = [
    // yfov 0.7 rad = 40°, spuerbar enger als die 50° des Viewport-Defaults — damit
    // traegt der Bildvergleich auch dann, wenn eine Position einmal aehnlich liegt.
    { type: "perspective", perspective: { yfov: 0.7, znear: 0.05, zfar: 200 } },
    { type: "orthographic", orthographic: { xmag: 6, ymag: 6, znear: 0.05, zfar: 200 } },
  ];
  const erster = doc.nodes.length;
  for (const [name, camera, translation, rotation] of CAMERA_NODES) {
    const node = { name, camera, translation };
    if (rotation) node.rotation = rotation;
    doc.nodes.push(node);
  }
  for (let i = erster; i < doc.nodes.length; i += 1) doc.scenes[0].nodes.push(i);
  return doc;
}

/** Dasselbe Erdgeschoss mit GENAU EINER benannten Kamera ("Overview") — reines
 *  Doku-Material fuer `docs/images/camera-view.png`, absichtlich GETRENNT von
 *  `cameraFloorGltf()`: dessen fuenf Knoten sind Pruefmaterial fuer den GUI-Smoke-
 *  Abschnitt `cameras` (Namen, Mehrdeutigkeit, Bild-Hash-Schwelle,
 *  `tests/fixture-models.test.ts`) und duerfen sich nicht fuer ein huebscheres
 *  Screenshot-Framing verschieben.
 *
 *  Position/Rotation folgen demselben Schema wie die uebrigen Aufnahmen (`blickwinkel()` in
 *  `scripts/shots.ts`: Auto-Einpassung mit 50°-FOV, dann auf 0.82x der Distanz
 *  heranzoomen) — nur mit Azimut 140° statt 320°, damit das Bild sichtbar eine
 *  ANDERE Ecke des Hauses zeigt als der Standard-Blick. Koordinaten einmalig mit
 *  `core/camera-fit.ts`-Formel + three.js' `Camera.lookAt` fuer die Quaternion
 *  berechnet (nicht per Hand geraten — ein erster Versuch mit Handrechnung landete
 *  zu flach und zu weit weg, kaum mehr als ein duenner Streifen Haus im Bild). */
export function docCameraGltf() {
  const doc = groundFloorGltf();
  doc.scenes[0].name = "Ground_floor_with_doc_camera";
  doc.cameras = [{
    type: "perspective",
    perspective: { yfov: (50 * Math.PI) / 180, znear: 0.05, zfar: 200 },
  }];
  const index = doc.nodes.length;
  doc.nodes.push({
    name: "Overview",
    camera: 0,
    translation: [5.27, 9.58, -6.28],
    rotation: [-0.13355729035887742, 0.8650880063959113, 0.36692140686772257, 0.3148870790682802],
  });
  doc.scenes[0].nodes.push(index);
  return doc;
}

/** Eine `.edit.gltf` neben dem Modell: dasselbe Dokument mit einem verschobenen Knoten.
 *
 *  Das Plugin zeigt daraufhin das Abzeichen „Unapplied edits" — der Zustand „neben der
 *  Datei liegt eine Aenderungsanfrage". Fuer das Bild ist das der billige Weg: den
 *  Edit-Modus dafuer durchzuspielen hiesse, Gizmo-Ziehen zu automatisieren. */
export function groundFloorEditGltf() {
  const doc = groundFloorGltf();
  const stairs = doc.nodes.find((n) => n.name === "Stairs");
  if (stairs) stairs.translation = [-2.6, 0.55, 0.4];
  return doc;
}

/**
 * Dasselbe Erdgeschoss, aber mit ausgelagerter Geometrie: `ground-floor.gltf` +
 * `ground-floor.bin` daneben. Das ist die Form, die JEDER Blender-Export erzeugt — und
 * bis 2026-08-30 lud sie dieses Plugin nicht, weil der Loader mit leerem Basis-Pfad
 * parste und die `.bin` deshalb gegen die App-Wurzel suchte statt gegen den Vault.
 * Das Fixture ist der Waechter dagegen: ohne Resolver muss es scheitern.
 */
export function splitGroundFloor() {
  const gltf = groundFloorGltf();
  const embedded = gltf.buffers[0].uri;
  const bin = Buffer.from(embedded.slice(embedded.indexOf(",") + 1), "base64");

  gltf.buffers = [{ byteLength: bin.length, uri: "ground-floor.bin" }];
  return { gltf, bin };
}

/**
 * Ein GLB-Container, dessen JSON-Chunk `KHR_draco_mesh_compression` als PFLICHT-Erweiterung deklariert — ohne BIN-Chunk
 * und ohne echte Draco-Nutzlast. Das reicht fuer das, was der Pruefling vor dem Loader tut (`inspectGlb` liest
 * `extensionsRequired` und bricht mit der Draco-Meldung ab); der Decoder selbst ist nie beteiligt. Eine echte
 * Draco-Datei braucht `gltf-transform` (keine Repo-Abhaengigkeit) und bewiese hier nichts Zusaetzliches.
 */
export function dracoDeclaredGlb() {
  const json = JSON.stringify({
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_draco_mesh_compression"],
    extensionsRequired: ["KHR_draco_mesh_compression"],
    scene: 0,
    scenes: [{ nodes: [] }],
  });
  // JSON-Chunk wird laut Spec mit Leerzeichen (0x20) auf 4 Byte aufgefuellt.
  const padded = json + " ".repeat((4 - (json.length % 4)) % 4);
  const body = Buffer.from(padded, "utf8");
  const out = Buffer.alloc(12 + 8 + body.length);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(body.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  body.copy(out, 20);
  return new Uint8Array(out);
}

// --- Weitere Formate (Roadmap S7): je Format eine kleine, echte Beispieldatei ---------------------------------------------
// Alle als Generatoren, nicht als getrackte Blobs (wie die uebrigen Modelle). Die Koerper sind absichtlich einfach, aber sichtbar gross
// im Bild: der GUI-Smoke misst Deckungsgrad und Farbtoene.

const CUBE_CORNERS = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
// Flaechen als Vierecke (gegen den Uhrzeigersinn von aussen), je Flaeche ein Material.
const CUBE_FACES = [
  { q: [0, 3, 2, 1], m: "rot" }, { q: [4, 5, 6, 7], m: "gruen" }, { q: [0, 1, 5, 4], m: "blau" },
  { q: [2, 3, 7, 6], m: "rot" }, { q: [1, 2, 6, 5], m: "gruen" }, { q: [3, 0, 4, 7], m: "blau" },
];

/** OBJ mit zugehoeriger MTL (`mtllib colored-cube.mtl`): ein Wuerfel, drei Materialien. */
export function coloredCubeObj() {
  const lines = ["# 3d-codeblocks fixture: colored cube", "mtllib colored-cube.mtl", "o Cube"];
  for (const [x, y, z] of CUBE_CORNERS) lines.push(`v ${x} ${y} ${z}`);
  let current = "";
  for (const f of CUBE_FACES) {
    if (f.m !== current) { lines.push(`usemtl ${f.m}`); current = f.m; }
    lines.push(`f ${f.q.map((i) => i + 1).join(" ")}`);
  }
  const mtl = [
    "newmtl rot", "Kd 0.85 0.1 0.1", "newmtl gruen", "Kd 0.1 0.7 0.2", "newmtl blau", "Kd 0.15 0.25 0.9",
  ].join("\n") + "\n";
  return { obj: lines.join("\n") + "\n", mtl, mtlName: "colored-cube.mtl" };
}

/** PLY (ASCII) mit Flaechen und Farben je Ecke: ein Oktaeder. */
export function octahedronPly() {
  const v = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const col = [[230, 60, 60], [60, 200, 90], [60, 90, 230], [240, 200, 40], [200, 80, 220], [60, 210, 210]];
  const f = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  return [
    "ply", "format ascii 1.0", `element vertex ${v.length}`,
    "property float x", "property float y", "property float z", "property uchar red", "property uchar green", "property uchar blue",
    `element face ${f.length}`, "property list uchar int vertex_indices", "end_header",
    ...v.map((p, i) => `${p.join(" ")} ${col[i].join(" ")}`),
    ...f.map((t) => `3 ${t.join(" ")}`),
  ].join("\n") + "\n";
}

/** Punkte auf einer Kugel (Fibonacci-Gitter): `n` Stuecke, Radius 1 — Rohstoff fuer XYZ, PCD und PLY ohne Flaechen. */
function spherePoints(n) {
  const out = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const t = golden * i;
    out.push([Math.cos(t) * r, y, Math.sin(t) * r]);
  }
  return out;
}

/** XYZ: eine Zeile je Punkt, mit Farbe (`x y z r g b`): Himmelsrichtung als Farbverlauf. */
export function sphereXyz() {
  return spherePoints(4000).map(([x, y, z]) => {
    const c = [x, y, z].map((q) => Math.round(((q + 1) / 2) * 255));
    return `${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)} ${c.join(" ")}`;
  }).join("\n") + "\n";
}

/** PCD (ASCII, v0.7) ohne Farbe: dieselbe Kugel — misst nebenbei den Theme-Farben-Pfad der Punktwolke. */
export function spherePcd() {
  const pts = spherePoints(4000);
  return [
    "# .PCD v0.7 - Point Cloud Data file format", "VERSION 0.7", "FIELDS x y z", "SIZE 4 4 4", "TYPE F F F", "COUNT 1 1 1",
    `WIDTH ${pts.length}`, "HEIGHT 1", "VIEWPOINT 0 0 0 1 0 0 0", `POINTS ${pts.length}`, "DATA ascii",
    ...pts.map((p) => p.map((q) => q.toFixed(4)).join(" ")),
  ].join("\n") + "\n";
}

/** G-Code: ein Turm aus 40 quadratischen Schichten (Z oben, Millimeter), je Schicht Umriss + Fuellung — dicht genug, dass die Linien im Bild tragen. */
export function towerGcode() {
  const lines = ["; 3d-codeblocks fixture: tower", "G21", "G90", "M82", "G92 E0"];
  let e = 0;
  const move = (x, y, z, extrude) => {
    if (extrude) e += 0.4;
    lines.push(`G1 X${x} Y${y} Z${z}${extrude ? ` E${e.toFixed(2)}` : ""} F1500`);
  };
  for (let layer = 0; layer < 40; layer += 1) {
    const z = ((layer + 1) * 0.3).toFixed(2);
    move(0, 0, z, false);
    for (const [x, y] of [[20, 0], [20, 20], [0, 20], [0, 0]]) move(x, y, z, true);
    for (let k = 2; k < 20; k += 2) {
      move(k, 0, z, false);
      move(layer % 2 === 0 ? k : 0, layer % 2 === 0 ? 20 : k, z, true);
    }
  }
  return lines.join("\n") + "\n";
}

// --- 3MF = ZIP: ein Schreiber ohne Kompression ("stored") reicht, die Bibliothek (fflate) liest ihn wie jeden anderen -------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function storedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const body = Buffer.from(data, "utf8");
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(nameBytes.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** 3MF (ZIP mit `3D/3dmodel.model`): ein Wuerfel aus 12 Dreiecken, 20 mm, mit Basismaterial (Farbe). */
export function cube3mf() {
  const v = CUBE_CORNERS.map(([x, y, z]) => [(x + 1) * 10, (y + 1) * 10, (z + 1) * 10]);
  const tris = CUBE_FACES.flatMap((f) => [[f.q[0], f.q[1], f.q[2]], [f.q[0], f.q[2], f.q[3]]]);
  const model = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    "<resources>",
    '<basematerials id="1"><base name="orange" displaycolor="#E8742AFF"/></basematerials>',
    '<object id="2" type="model" pid="1" pindex="0"><mesh><vertices>',
    ...v.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`),
    "</vertices><triangles>",
    ...tris.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`),
    "</triangles></mesh></object></resources>",
    '<build><item objectid="2"/></build></model>',
  ].join("\n");
  const types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  return new Uint8Array(storedZip([
    { name: "[Content_Types].xml", data: types },
    { name: "_rels/.rels", data: rels },
    { name: "3D/3dmodel.model", data: model },
  ]));
}

/** Schreibt die Modelle nach <ziel>/models/ und meldet die Pfade. */
export function writeModels(target) {
  const modelPath = join(target, "models", "ground-floor.gltf");
  // EIGENE Kopie fuer die Edit-Demo. Laege die .edit.gltf neben dem gemeinsam genutzten
  // Modell, traege JEDES Bild das Abzeichen „Unapplied edits" — gemessen am 2026-08-15,
  // als es unverhofft in sidebar-controls.png stand und dort nichts zu suchen hatte.
  const editBase = join(target, "models", "edited-floor.gltf");
  const editPath = join(target, "models", "edited-floor.edit.gltf");
  const stlPath = join(target, "models", "octahedron.stl");
  const splitPath = join(target, "models", "ground-floor-split.gltf");
  const splitBin = join(target, "models", "ground-floor.bin");
  const cameraPath = join(target, "models", "camera-floor.gltf");
  const docCameraPath = join(target, "models", "doc-camera-floor.gltf");
  const colouredStlPath = join(target, "models", "colored-octahedron.stl");
  const metallicPath = join(target, "models", "metallic-orb.gltf");
  const cube = coloredCubeObj();
  const formatPaths = [
    [join(target, "models", "colored-cube.obj"), cube.obj],
    [join(target, "models", cube.mtlName), cube.mtl],
    [join(target, "models", "octahedron.ply"), octahedronPly()],
    [join(target, "models", "sphere.xyz"), sphereXyz()],
    [join(target, "models", "sphere.pcd"), spherePcd()],
    [join(target, "models", "tower.gcode"), towerGcode()],
    [join(target, "models", "cube.3mf"), cube3mf()],
  ];
  mkdirSync(dirname(modelPath), { recursive: true });
  writeFileSync(modelPath, JSON.stringify(groundFloorGltf(), null, 1) + "\n");
  writeFileSync(editBase, JSON.stringify(groundFloorGltf(), null, 1) + "\n");
  writeFileSync(editPath, JSON.stringify(groundFloorEditGltf(), null, 1) + "\n");
  writeFileSync(stlPath, octahedronStl());
  writeFileSync(cameraPath, JSON.stringify(cameraFloorGltf(), null, 1) + "\n");
  writeFileSync(docCameraPath, JSON.stringify(docCameraGltf(), null, 1) + "\n");
  writeFileSync(colouredStlPath, Buffer.from(colouredOctahedronStl()));
  writeFileSync(metallicPath, JSON.stringify(metallicOrbGltf(), null, 1) + "\n");
  for (const [path, data] of formatPaths) writeFileSync(path, data);

  // Mehrteiliger Export: die `.bin` MUSS `ground-floor.bin` heissen und daneben liegen —
  // der Dateiname steht im JSON und wird relativ zur Modelldatei aufgeloest.
  const split = splitGroundFloor();
  writeFileSync(splitPath, JSON.stringify(split.gltf, null, 1) + "\n");
  writeFileSync(splitBin, split.bin);

  return [
    modelPath, editBase, editPath, stlPath, cameraPath, docCameraPath, splitPath, splitBin,
    colouredStlPath, metallicPath, ...formatPaths.map(([path]) => path),
  ];
}

// Nur beim direkten Aufruf ausfuehren — der Fixture-Test importiert dieses Modul, und
// ein Modul, das beim Import `exit(1)` ruft, ist nicht testbar.
//
// ⚠️ Der Dateiname im Vergleich ist nicht Zierde, sondern der eigentliche Schutz: wird
// dieses Modul in einen Treiber GEBUENDELT (`scripts/gui-smoke.ts` importiert
// `cameraFloorGltf`), zeigt `import.meta.url` auf das Bundle — und das ist dann
// zufaellig genau `argv[1]`. Der Guard griff dadurch beim Bundle-Start und schrieb die
// Modelle nach `argv[2]`, also in das erste beliebige Kommandozeilen-Argument des
// Treibers: `npm run smoke:gui -- --section cameras` legte im Repo ein Verzeichnis
// `--section/models/` an (gemessen 2026-09-02). Ein Generator darf nur laufen, wenn er
// SELBST aufgerufen wurde, nicht wenn irgendetwas laeuft, das ihn enthaelt.
if (argv[1] && fileURLToPath(import.meta.url) === argv[1] && argv[1].endsWith("make-models.mjs")) {
  const target = argv[2];
  if (!target) {
    console.error("Aufruf: node docs/images/fixture/make-models.mjs <zielverzeichnis>");
    exit(1);
  }
  for (const pfad of writeModels(target)) console.log(`  ${pfad}`);
}
