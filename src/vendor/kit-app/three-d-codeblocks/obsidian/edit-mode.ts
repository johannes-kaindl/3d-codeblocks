// vendored from obsidian-kit@0.171.1, src/apps/three-d-codeblocks/obsidian/edit-mode.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Orchestriert den Edit-Modus: Betreten (mit Overlay), Speichern (Patch aufs frisch
// gelesene Original), Verwerfen, Reload-Ueberleben. I/O und Host sind injiziert —
// die Klasse ist ohne Obsidian und ohne three testbar.
import { TFile, type App } from "obsidian";
import { editFormatFor, editTargetPath } from "../core/edit-target";
import { EditSession, type EditRigLike, type EditUiModel } from "../core/edit-session";
import {
  analyzeTopLevelNodes,
  extractTrsByName,
  patchGlbContainer,
  patchGltfJson,
  type NodeTrs,
  type TrsEdit,
} from "../core/gltf-patch";
import { glbIsUtf8, glbJsonText } from "../../../kit/glb-json";
import type { EditRigCallbacks } from "../viewer/edit-controls";
import { t } from "../strings";
import { bytesEqual } from "../../../kit/bytes-equal";
import { errorMessage } from "../../../kit/error-message";
import { createExclusive, pathReserved, reservePath } from "../../../kit-obsidian/path-reservation";
import { readUtf8 } from "../../../kit-obsidian/read-utf8";
import { noteNotUtf8Text } from "../../../kit-obsidian/write-ports";
import { NoteNotUtf8Error } from "../../../kit/note-edit";

export const editUnavailableFormat = (): string => t("edit.unavailableFormat");
export const editUnavailableLoading = (): string => t("reason.modelLoading");
export const editStaleOnDisk = (): string => t("edit.staleOnDisk");
export const editBlockedDuplicate = (): string => t("edit.blockedDuplicate");

const same = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
  a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function trsEqual(a: NodeTrs, b: NodeTrs): boolean {
  return same(a.translation, b.translation) && same(a.scale, b.scale);
}

/** Vergleicht zwei Changesets Wert-fuer-Wert — Referenzgleichheit reicht nicht: `save()`
 * ruft `session.changes()` zweimal ab (vor und nach dem I/O), um einen waehrend des
 * Schreibens gelandeten Edit zu erkennen (Fix #5, Task-9-Review). */
function trsEditsEqual(a: TrsEdit[], b: TrsEdit[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (edit, i) => edit.index === b[i]!.index && trsEqual(edit, b[i]!),
  );
}

/** Overlay-Eintraege fuer Nodes, die JETZT gesperrt sind, aber im Edit-File unveraendert
 * mitgeschrieben wurden, sind kein Datenverlust — der Patch schreibt immer das GANZE
 * Dokument, also taucht z.B. jeder `env__`-Node in jedem Edit-File auf. `EditSession.
 * applyOverlay` klassifiziert Gesperrtes VOR der Unveraendert-Pruefung als "lost"; ohne
 * diesen Vorfilter meldet enter() bei JEDEM Wiederbetreten faelschlich "N no longer
 * match" fuer exakt die Nodes, die der Nutzer nie anfassen durfte (Fix #3). */
function dropUnchangedLockedEntries(
  overlay: Map<string, NodeTrs>,
  session: EditSession,
): Map<string, NodeTrs> {
  const byName = new Map(session.list().map((n) => [n.name, n]));
  const filtered = new Map<string, NodeTrs>();
  for (const [name, trs] of overlay) {
    const node = byName.get(name);
    const unchangedLocked = node !== undefined && node.lock !== null && trsEqual(trs, node.base);
    if (!unchangedLocked) filtered.set(name, trs);
  }
  return filtered;
}

/** Zeigt jeder Edit-Index im FRISCH gelesenen Original noch auf den Node, den die
 * Session dort erwartet? Der Patch adressiert nach Index, die Session haelt aber
 * Indizes vom Zeitpunkt des Betretens (bzw. des letzten Reapply). Wurde die Datei
 * dazwischen mit umsortierten, eingefuegten oder entfernten Nodes regeneriert, schriebe
 * `patchGltfJson` TRS auf die FALSCHEN JSON-Nodes — und zwar still: Namen sind vom
 * Patch per Kontrakt unberuehrt, der nachgelagerte Diff verschoebe also einfach den
 * falschen Raum. Der Name an der Indexstelle ist der billigste vollstaendige Beweis,
 * dass Index und Node noch zusammengehoeren.
 *
 * Bewusst konservativ: fehlt der Index in der frischen Analyse (Node aus der Szene
 * geflogen, Datei strukturell defekt), gilt das als Nichtuebereinstimmung. */
function indicesStillMatch(
  freshJson: unknown,
  session: EditSession,
  edits: TrsEdit[],
  lockedPrefixes: string[],
): boolean {
  const fresh = new Map(analyzeTopLevelNodes(freshJson, lockedPrefixes).map((n) => [n.index, n.name]));
  const known = new Map(session.list().map((n) => [n.index, n.name]));
  return edits.every((edit) => {
    const name = known.get(edit.index);
    return name !== undefined && fresh.get(edit.index) === name;
  });
}

export interface EditIo {
  exists(path: string): boolean;
  /** Wirft `NoteNotUtf8Error`, wenn die Datei nicht in UTF-8 gespeichert ist: Jeder Text von hier wird wieder geschrieben. */
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  writeText(path: string, text: string): Promise<void>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  /** Anlegen ohne je zu überschreiben; `false`: der Pfad ist inzwischen belegt, nichts geschrieben. */
  createExclusive(path: string, data: string | ArrayBuffer): Promise<boolean>;
}

/** Ein GLB und sein JSON (`null`: kein gültiger Container). Wirft wie `EditIo.readText`, wenn das JSON nicht UTF-8 ist: Auch dieser Text wird wieder geschrieben, und der Grund gehört vor das Bearbeiten, nicht ans Speichern. */
export async function readGlb(io: EditIo, path: string): Promise<{ data: ArrayBuffer; json: string | null }> {
  const data = await io.readBinary(path);
  const json = glbJsonText(data);
  if (json !== null && !glbIsUtf8(data, json)) throw new NoteNotUtf8Error(path, noteNotUtf8Text(path));
  return { data, json };
}

export function vaultEditIo(app: App): EditIo {
  const fileAt = (path: string): TFile | null => app.vault.getFileByPath(path);
  /** Ändern oder anlegen. Anlegen reserviert den Pfad (Kit `path-reservation`): legt ein anderer Schreiber ihn gerade an, wird gewartet und danach
   *  geändert statt ein zweites `create` zu rufen, das den ersten Inhalt still überschriebe (obsidian-kit 0.114.0). Kein `createNote`: die Edit-Datei
   *  hat einen festen Pfad neben dem Original und wird bewusst fortgeschrieben, ein nummerierter Name wäre falsch. */
  const write = async (path: string, modify: (file: TFile) => Promise<void>, create: () => Promise<unknown>): Promise<void> => {
    for (;;) {
      const file = fileAt(path);
      if (file) return modify(file);
      const release = reservePath(app, path);
      if (release === null) {
        await pathReserved(app, path);
        continue;
      }
      try {
        await create();
        return;
      } finally {
        release();
      }
    }
  };
  return {
    exists: (path) => fileAt(path) !== null,
    readText: async (path) => {
      const file = fileAt(path);
      if (!file) throw new Error(t("edit.fileNotFound", path));
      const text = await readUtf8(app, file);
      if (text === null) throw new NoteNotUtf8Error(path, noteNotUtf8Text(path));
      return text;
    },
    readBinary: async (path) => {
      const file = fileAt(path);
      if (!file) throw new Error(t("edit.fileNotFound", path));
      return app.vault.readBinary(file);
    },
    writeText: (path, text) => write(path, (file) => app.vault.modify(file, text), () => app.vault.create(path, text)),
    writeBinary: (path, data) => write(path, (file) => app.vault.modifyBinary(file, data), () => app.vault.createBinary(path, data)),
    createExclusive: async (path, data) => (await createExclusive(app, path, data)) !== null,
  };
}

export interface EditHostLike {
  createEditRig(cb: EditRigCallbacks): EditRigLike | null;
  pin(on: boolean): void;
}

export interface EditModeDeps {
  io: EditIo;
  filePath: () => string | null;
  host: () => EditHostLike | null;
  lockedPrefixes: () => string[];
  notice: (message: string) => void;
  confirmDiscard: () => Promise<boolean>;
  onChange: () => void;
  /** Sichert die `.edit.`-Datei, die gleich überschrieben wird; `false` heißt: nicht schreiben. */
  snapshot?: (path: string, content: { text: string } | { data: ArrayBuffer }) => Promise<boolean>;
  /** `false` nach dem Entladen des Plugins: dann wird nicht mehr geschrieben. */
  alive?: () => boolean;
}

/** Inhalt der Datei, auf die gespeichert wird: fehlt, ist da (Text oder Bytes) oder ließ sich nicht lesen. */
type Stand = null | "unreadable" | { text: string } | { data: ArrayBuffer };

function sameStand(a: Stand, b: Stand): boolean {
  if (a === null || b === null) return a === b;
  if (a === "unreadable" || b === "unreadable") return false;
  if ("text" in a) return "text" in b && a.text === b.text;
  return "data" in b && bytesEqual(new Uint8Array(a.data), new Uint8Array(b.data));
}

const standJson = (s: { text: string } | { data: ArrayBuffer }): string => {
  const json = "text" in s ? s.text : glbJsonText(s.data);
  if (json === null) throw new Error(t("edit.invalidGlb"));
  return json;
};

/** Die Werte der bearbeitbaren Knoten, eingefroren: Verwerfen oder Ziehen während des Speicherns ändert sie nicht mehr. */
type SessionValue = { name: string; changed: boolean; current: NodeTrs };

function sessionValues(session: EditSession): SessionValue[] {
  const changed = new Set(session.changes().map((e) => e.index));
  return session.list().flatMap((node) => {
    const current = session.current(node.index);
    return node.lock !== null || current === null ? [] : [{ name: node.name, changed: changed.has(node.index), current }];
  });
}

/** Die Werte der Session auf die vorhandene `.edit.`-Datei, per Name: alles, was dort sonst von Hand steht, bleibt. `missing`: geänderte Objekte, die es dort nicht gibt. */
function editsForFile(json: string, values: SessionValue[], lockedPrefixes: string[]): { edits: TrsEdit[]; missing: string[] } {
  const parts = new Map(analyzeTopLevelNodes(JSON.parse(json), lockedPrefixes).map((n) => [n.name, n]));
  const edits: TrsEdit[] = [];
  const missing: string[] = [];
  for (const { name, changed, current } of values) {
    const part = parts.get(name);
    if (part === undefined || part.lock !== null) {
      if (changed) missing.push(name);
    } else if (!trsEqual(part.base, current)) edits.push({ index: part.index, ...current });
  }
  return { edits, missing };
}

export class EditCoordinator {
  private session: EditSession | null = null;
  private rig: EditRigLike | null = null;
  private selected: number | null = null;
  private mode: "translate" | "scale" = "translate";
  // Monotoner Zaehler gegen Ueberholung ueber awaits hinweg (Fix #1, Task-9-Review):
  // enter()/reapplyAfterReload() ziehen ihn VOR dem ersten await, exitSilently() erhoeht
  // ihn ebenfalls. Jede Fortsetzung prueft danach, ob sie noch die aktuelle ist — sonst
  // bricht sie ab, statt verwaisten Rig/Pin-Zustand ueber einen laengst verlassenen oder
  // erneut betretenen Modus zu legen.
  private epoch = 0;
  /** Stand der Zieldatei beim Betreten bzw. der zuletzt selbst geschriebene. Weicht die Datei beim Speichern davon ab, hat jemand anderes geschrieben
   *  (Prompt-Fenster, Texteditor, Sync): dann wird nicht überschrieben. */
  private editBaseline: Stand = null;
  private saving = false;
  /** Zählt Betreten und Verlassen (nicht den Viewer-Reload): nur dieselbe Sitzung zieht ihren Grundstand nach. */
  private visit = 0;
  /** Zieldatei, deren Entfernen die Meldung über fehlende Objekte angeraten hat. */
  private missingReported: string | null = null;

  constructor(private readonly deps: EditModeDeps) {}

  get active(): boolean {
    return this.session !== null;
  }

  availability(): { ok: boolean; reason: string | null } {
    const path = this.deps.filePath();
    if (path === null || editFormatFor(path) === null) {
      return { ok: false, reason: editUnavailableFormat() };
    }
    if (this.deps.host() === null) return { ok: false, reason: editUnavailableLoading() };
    return { ok: true, reason: null };
  }

  uiModel(): EditUiModel {
    const session = this.session;
    const availability = this.availability();
    const selection =
      session && this.selected !== null
        ? {
            name: session.list().find((n) => n.index === this.selected)?.name ?? `#${this.selected}`,
            trs: session.current(this.selected) ?? { translation: [0, 0, 0], scale: [1, 1, 1] },
          }
        : null;
    return {
      active: this.active,
      disabledReason: availability.reason,
      mode: this.mode,
      dirty: session?.dirty ?? false,
      selection,
      enter: () => void this.enter(),
      save: () => void this.save(),
      discard: () => void this.discard(),
      setMode: (mode) => this.setMode(mode),
      reset: () => this.resetSelected(),
      applyTrs: (trs) => this.applyFieldEdit(trs),
    };
  }

  async enter(): Promise<void> {
    if (this.active) return;
    const availability = this.availability();
    if (!availability.ok) {
      this.deps.notice(availability.reason ?? editUnavailableFormat());
      return;
    }
    const path = this.deps.filePath();
    if (path === null) return;
    // Epoch VOR dem ersten await ziehen — ein zweiter enter() (Doppelklick) oder ein
    // exitSilently() waehrend des Wartens erhoeht ihn erneut; diese Fortsetzung erkennt
    // daran, ueberholt zu sein (Fix #1).
    const epoch = ++this.epoch;
    this.visit += 1;
    this.missingReported = null;

    const target = editTargetPath(path);
    let json: unknown;
    let baseline: Stand;
    try {
      json = JSON.parse(await this.readOriginalText(path));
      // Eine `.edit.`-Datei, die nicht UTF-8 ist, lässt sich nie speichern: gleich ablehnen, bevor jemand etwas verschiebt.
      baseline = target ? await this.readStand(target.path) : null;
    } catch (error) {
      if (epoch === this.epoch) {
        this.deps.notice(t("edit.readFailed", errorMessage(error)));
      }
      return;
    }
    if (epoch !== this.epoch) return;

    const session = new EditSession(analyzeTopLevelNodes(json, this.deps.lockedPrefixes()));
    if (target && !target.inPlace && this.deps.io.exists(target.path)) {
      await this.applyEditFileOverlay(target.path, session);
      if (epoch !== this.epoch) return;
    }

    // Host frisch lesen statt den vor den awaits gefangenen Wert wiederzuverwenden — er
    // kann sich waehrend des Wartens geaendert haben (neuer Viewport, Teardown).
    const host = this.deps.host();
    if (host === null) return;
    const rig = host.createEditRig(this.rigCallbacks());
    if (!rig) {
      // Kein Rig → kein stiller "aktiv, aber ohne Gizmo"-Zustand (Fix #4).
      this.deps.notice(editUnavailableLoading());
      return;
    }

    this.editBaseline = baseline;
    this.session = session;
    this.rig = rig;
    for (const edit of session.changes()) {
      rig.applyTrs(edit.index, { translation: edit.translation, scale: edit.scale });
    }
    host.pin(true);
    this.deps.onChange();
  }

  /** Wirft nur bei einer Datei, die nicht UTF-8 ist: „hat sich geändert, öffne neu“ wäre dort der falsche Rat. */
  private async readStand(path: string): Promise<Stand> {
    if (!this.deps.io.exists(path)) return null;
    try {
      return editFormatFor(path) === "gltf-json" ? { text: await this.deps.io.readText(path) } : { data: (await readGlb(this.deps.io, path)).data };
    } catch (error) {
      if (error instanceof NoteNotUtf8Error) throw error;
      return "unreadable";
    }
  }

  async save(): Promise<void> {
    const session = this.session;
    const path = this.deps.filePath();
    // Ein zweites Speichern während des ersten liefe gegen den alten Grundstand.
    if (!session || path === null || this.saving) return;
    const target = editTargetPath(path);
    if (!target) return;

    // Vor dem I/O einfrieren: laendet waehrend des Schreibens noch ein Edit (z.B. ein
    // Gizmo-Drag), darf `markSaved()` das nicht stillschweigend mit-baselinen — sonst
    // gilt ein nie geschriebener Edit als gespeichert (Fix #5, kein Datenverlust §5).
    const snapshot = session.changes();
    const values = sessionValues(session);
    const visit = this.visit;
    this.saving = true;

    try {
      // Original frisch lesen — und danach PRUEFEN, ob die Indizes der Session dort
      // ueberhaupt noch dieselben Nodes bezeichnen (s. `indicesStillMatch`). Ohne diese
      // Pruefung ist "frisch lesen" ein halber Schutz: der Inhalt ist aktuell, die
      // Adressen sind es nicht.
      const format = editFormatFor(path);
      let originalText: string;
      let originalBinary: ArrayBuffer | null = null;
      if (format === "gltf-json") {
        originalText = await this.deps.io.readText(path);
      } else {
        const { data, json } = await readGlb(this.deps.io, path);
        if (json === null) throw new Error(t("edit.invalidGlb"));
        originalBinary = data;
        originalText = json;
      }

      if (!indicesStillMatch(JSON.parse(originalText), session, snapshot, this.deps.lockedPrefixes())) {
        // Nicht schreiben, Modus und Session unangetastet lassen: der Nutzer behaelt
        // seine ungespeicherten Edits (bleibt dirty) und kann nach einem Neubetreten
        // — das die Session per Name auf den neuen Stand legt — erneut speichern.
        this.deps.notice(editStaleOnDisk());
        this.deps.onChange();
        return;
      }

      const current = await this.readStand(target.path);
      const removedAsAdvised = current === null && this.missingReported === target.path;
      if (current === "unreadable" || (!removedAsAdvised && !sameStand(current, this.editBaseline))) {
        this.deps.notice(editStaleOnDisk());
        this.deps.onChange();
        return;
      }

      // Grundlage ist die vorhandene `.edit.`-Datei, sonst das Original.
      let written: { text: string } | { data: ArrayBuffer };
      if (current !== null && !target.inPlace) {
        const { edits, missing } = editsForFile(standJson(current), values, this.deps.lockedPrefixes());
        if (missing.length > 0) {
          this.missingReported = target.path;
          this.deps.notice(t("edit.missingInEditFile", target.path, missing.join(", ")));
          this.deps.onChange();
          return;
        }
        written = "text" in current ? { text: patchGltfJson(current.text, edits) } : { data: patchGlbContainer(current.data, edits) };
      } else {
        written = originalBinary === null ? { text: patchGltfJson(originalText, snapshot) } : { data: patchGlbContainer(originalBinary, snapshot) };
      }

      if (current !== null && this.deps.snapshot && !(await this.deps.snapshot(target.path, current))) {
        this.deps.notice(t("panel.gltfSnapshotFailed", target.path));
        this.deps.onChange();
        return;
      }
      // Während des Sicherns kann ein anderer geschrieben haben (Sync, Prompt, Editor).
      if (current !== null && !sameStand(await this.readStand(target.path), current)) {
        this.deps.notice(editStaleOnDisk());
        this.deps.onChange();
        return;
      }
      if (this.deps.alive?.() === false) return;
      if (current === null) {
        if (!(await this.deps.io.createExclusive(target.path, "text" in written ? written.text : written.data))) {
          this.deps.notice(editStaleOnDisk());
          this.deps.onChange();
          return;
        }
      } else if ("text" in written) await this.deps.io.writeText(target.path, written.text);
      else await this.deps.io.writeBinary(target.path, written.data);
      // Der geschriebene Inhalt ist der neue Grundstand (nicht neu gelesen), und nur, wenn die Sitzung noch dieselbe ist (auch nach einem Viewer-Reload).
      if (visit === this.visit) this.editBaseline = written;
      // Nur baselinen, wenn sich waehrend des Schreibens nichts mehr veraendert hat —
      // sonst bleibt die Session bewusst dirty, statt den neuen Edit zu verschlucken.
      if (trsEditsEqual(session.changes(), snapshot)) session.markSaved();
      this.deps.notice(t("edit.saved", target.path));
    } catch (error) {
      // Modus und Session bleiben erhalten — kein Datenverlust (Spec §5).
      this.deps.notice(t("edit.saveFailed", errorMessage(error)));
    } finally {
      this.saving = false;
    }
    this.deps.onChange();
  }

  async discard(): Promise<void> {
    const session = this.session;
    if (!session) return;
    if (session.dirty) {
      // NUR lesen, nicht erhoehen (Task-10-Review, Fix #2): `discard()` installiert
      // selbst keinen neuen Zustand, bevor der Confirm-Await zurueckkommt — anders als
      // enter()/reapplyAfterReload() ist es kein Invalidator, nur ein Beobachter. Ein
      // `++this.epoch` hier wuerde ein *gleichzeitig laufendes* reapplyAfterReload()
      // ausbremsen: reapply bumpt zuerst (N), disposed das alte Rig, haengt im eigenen
      // Read-Await; discard() bumpt dann noch einmal (N+1) und haengt im Confirm-Dialog;
      // reapply wacht auf, sieht `epoch !== this.epoch` (N vs. N+1) und bricht VOR dem
      // Installieren von Session/Rig ab — der Nutzer bricht den Dialog ab und die
      // Session bleibt unwiederbringlich verwaist (kein Rig, aber `pinned`/`active`
      // weiter true). Nur-Lesen laesst reapply seinen eigenen Bump unangetastet; der
      // bestehende Regressionstest bleibt gruen, weil reapplyAfterReload()s EIGENER
      // Bump die hier nur gelesene Epoche trotzdem entwertet.
      const epoch = this.epoch;
      if (!(await this.deps.confirmDiscard())) return;
      if (epoch !== this.epoch) {
        // Waehrend der Dialog offen war, hat ein Reload die Session ersetzt (Epoch
        // gewechselt). Der Abbruch ist korrekt — aber STUMM sah er im GUI-Smoke wie
        // ein toter Discard-Knopf aus: Edits bleiben, Modus bleibt an, nichts meldet
        // sich. Melden statt schlucken; ein erneutes Discard trifft die frische Session.
        this.deps.notice(t("edit.reloadedDuringDialog"));
        return;
      }
    }
    for (const edit of session.changes()) {
      session.resetNode(edit.index);
      const base = session.current(edit.index);
      if (base) this.rig?.applyTrs(edit.index, base);
    }
    this.exitSilently();
  }

  /** Nach Regenerierung + Viewer-Reload: Session per Name auf den neuen Stand legen. */
  async reapplyAfterReload(): Promise<void> {
    const old = this.session;
    const path = this.deps.filePath();
    if (!old || path === null || this.deps.host() === null) return;
    // Gleicher Epoch-Schutz wie enter() (Fix #1): exitSilently() waehrend des Wartens
    // darf diese Fortsetzung nicht mehr auf einen laengst verlassenen Modus anwenden.
    const epoch = ++this.epoch;

    const byName = old.editsByName();
    this.disposeRig();

    const inPlace = editTargetPath(path)?.inPlace === true;
    let json: unknown;
    let stand: Stand = null;
    try {
      json = JSON.parse(await this.readOriginalText(path));
      if (inPlace) stand = await this.readStand(path);
    } catch {
      if (epoch === this.epoch) {
        this.deps.notice(t("edit.rereadFailed"));
        this.exitSilently();
      }
      return;
    }
    if (epoch !== this.epoch) return;

    if (inPlace) this.editBaseline = stand;
    const session = new EditSession(analyzeTopLevelNodes(json, this.deps.lockedPrefixes()));
    const { lost } = session.applyOverlay(byName);
    if (lost.length > 0) this.deps.notice(t("edit.lostNodes", lost.length, lost.join(", ")));
    this.session = session;
    this.selected = null;

    // Host frisch lesen statt den vor dem Warten gefangenen Wert — er kann sich waehrend
    // des Reloads geaendert haben (neuer Viewport, Teardown).
    const host = this.deps.host();
    if (host === null) {
      this.deps.onChange();
      return;
    }
    const rig = host.createEditRig(this.rigCallbacks());
    if (!rig) {
      // Session bleibt aktiv (sie ueberlebt den Reload per Definition dieser Methode),
      // aber ohne Gizmo — kein stilles "pinned ohne Rig" (Fix #4, gleiche Form).
      this.deps.notice(editUnavailableLoading());
      this.deps.onChange();
      return;
    }
    this.rig = rig;
    for (const edit of session.changes()) {
      rig.applyTrs(edit.index, { translation: edit.translation, scale: edit.scale });
    }
    host.pin(true);
    this.deps.onChange();
  }

  /** Rig freigeben, ohne dass ein Fehler darin den Aufrufer mitreisst.
   *
   *  Gelernt an einem realen Fall (GUI-Test 2026-07-29): `TransformControls.dispose()`
   *  warf in three r169 immer, und weil der Fehler ungebremst nach oben lief, blieb
   *  `exitSilently()` auf halber Strecke stehen — `session` und `rig` blieben gesetzt,
   *  der Edit-Modus liess sich nicht mehr verlassen, und in `onunload()` wurde der
   *  WebGL-Kontext nie freigegeben. Die Ursache ist in `edit-controls.ts` behoben; der
   *  Catch hier ist die zweite Verteidigungslinie: Aufraeumen ist Pflicht, das Rig ist
   *  dabei die unwichtigste Partei — was auch immer darin schiefgeht, der Modus muss
   *  hinterher verlassen sein. */
  private disposeRig(): void {
    try {
      this.rig?.dispose();
    } catch (error) {
      console.error("[three-d-codeblocks] edit rig dispose failed", error);
    }
    this.rig = null;
  }

  /** Beim Unload — bewusst ohne Confirm (Edits sind fluechtig, Spec §4). */
  exitSilently(): void {
    this.epoch += 1;
    this.visit += 1;
    this.disposeRig();
    this.session = null;
    this.selected = null;
    this.deps.host()?.pin(false);
    this.deps.onChange();
  }

  private setMode(mode: "translate" | "scale"): void {
    this.mode = mode;
    this.rig?.setMode(mode);
    this.deps.onChange();
  }

  private resetSelected(): void {
    const session = this.session;
    if (!session || this.selected === null) return;
    session.resetNode(this.selected);
    const base = session.current(this.selected);
    if (base) this.rig?.applyTrs(this.selected, base);
    this.deps.onChange();
  }

  private applyFieldEdit(trs: NodeTrs): void {
    const session = this.session;
    if (!session || this.selected === null) return;
    session.set(this.selected, trs);
    this.rig?.applyTrs(this.selected, trs);
    this.deps.onChange();
  }

  private handleSelect(index: number | null): void {
    this.selected = index;
    this.rig?.select(index);
    this.deps.onChange();
  }

  private rigCallbacks(): EditRigCallbacks {
    return {
      isSelectable: (index) => this.session?.isSelectable(index) ?? false,
      onSelect: (index) => this.handleSelect(index),
      onTransformEnd: (index, trs) => {
        this.session?.set(index, trs);
        this.deps.onChange();
      },
      onInteract: () => {},
      onSelectBlocked: (reason) => {
        if (reason === "duplicate") this.deps.notice(editBlockedDuplicate());
      },
    };
  }

  private async readOriginalText(path: string): Promise<string> {
    if (editFormatFor(path) === "gltf-json") return this.deps.io.readText(path);
    const { json } = await readGlb(this.deps.io, path);
    if (json === null) throw new Error(t("edit.invalidGlb"));
    return json;
  }

  private async applyEditFileOverlay(editPath: string, session: EditSession): Promise<void> {
    try {
      let text: string;
      if (editFormatFor(editPath) === "gltf-json") {
        text = await this.deps.io.readText(editPath);
      } else {
        // Kein `?? "null"`-Fallback (Fix #2): ein defekter GLB-Container wuerde sonst
        // stillschweigend als "leeres Overlay" durchgehen (analyzeTopLevelNodes([]) bei
        // `null`-JSON) statt in den Catch zu fallen und die Notice auszuloesen.
        const binText = glbJsonText(await this.deps.io.readBinary(editPath));
        if (binText === null) throw new Error(t("edit.invalidGlb"));
        text = binText;
      }
      const overlay = extractTrsByName(JSON.parse(text));
      // Gesperrte, aber unveraenderte Nodes zaehlen nicht als "verloren" (Fix #3) —
      // sie stehen in JEDEM Edit-File, weil der Patch immer das ganze Dokument schreibt.
      const { applied, lost } = session.applyOverlay(dropUnchangedLockedEntries(overlay, session));
      // Verlorene Nodes benannt melden, nicht nur gezaehlt (Fix #6) — konsistent mit
      // reapplyAfterReload().
      const lostSuffix = lost.length > 0 ? t("edit.loadedLostSuffix", lost.length, lost.join(", ")) : "";
      if (applied > 0 || lost.length > 0) {
        this.deps.notice(t("edit.loaded", applied, lostSuffix));
      }
    } catch {
      this.deps.notice(t("edit.editFileUnreadable", editPath));
    }
  }
}
