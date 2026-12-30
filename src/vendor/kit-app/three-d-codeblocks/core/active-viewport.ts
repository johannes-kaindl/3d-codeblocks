// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/core/active-viewport.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Welcher Viewport wird gerade bedient? Pure — kein obsidian, kein three.
//
// Eine Notiz kann mehrere Modelle zeigen (fuenf Etagen). Aktiv ist der zuletzt
// benutzte; gespeist wird das aus `onInteract`, das schon heute jede echte
// Nutzerinteraktion meldet (Autorotate zaehlt bewusst nicht).
import { createSignal } from "../../../kit/typed-emitter";
import type { EditUiModel } from "./edit-session";
import type { PanelTarget } from "./shapes/panel-state";
import type { ViewSpec } from "./view-spec";

/** Was Sidebar und Toolbar von einem Viewport brauchen — three.js sehen sie nie. */
export interface ViewportController {
  /** Aktuelle Kamera als Spec, oder `null`, wenn (noch) kein Modell geladen ist. */
  getView(): ViewSpec | null;
  /** Kamera setzen; `null` = automatisch einpassen. */
  applyView(spec: ViewSpec | null): void;
  /** Nur Wege mit `view:`-Zeile: die dort gespeicherte Ansicht (auch eine Datei-Kamera) wieder einstellen. Fehlt es, zeigt keine Leiste den Knopf. */
  savedView?: { exists(): boolean; restore(): void };
  /** Gibt es einen Codeblock, in den geschrieben werden kann? */
  canSave(): boolean;
  /** In den Block schreiben; `null` entfernt den Key. */
  save(spec: ViewSpec | null): Promise<void>;
  /** Aktueller Frame als PNG-Data-URL (Standbild bei verdraengtem Viewport); `null`, solange nichts zu sehen ist.
   *  Fehlt bei Wegen ohne eigenen Viewport. */
  snapshot?: () => string | null;
  /** Anzeigename fuer die Sidebar (Titel oder Dateipfad). */
  label(): string;
  /** Edit-Zustand fuers Sidebar-Panel; `undefined`/`null`, wenn der Weg (noch) keinen
   *  Editor kennt (Embed/FileView-Altpfad) oder kein Modell geladen ist. */
  editPanel?: () => EditUiModel | null;
  /** Nur `shapes`-Quellen (Block, Datei): was das Prompt-Panel bearbeiten wuerde. Fehlt bei allen
   *  anderen Wegen — das Panel zeigt dann „kann nicht per Prompt geaendert werden“. */
  shapesTarget?: () => PanelTarget | null;
}

type Listener = (controller: ViewportController | null) => void;

export class ActiveViewport {
  private current: ViewportController | null = null;
  private readonly changes = createSignal<ViewportController | null>({
    onListenerError: (error) => { console.error("[three-d-codeblocks] active-viewport listener threw", error); },
  });

  get(): ViewportController | null {
    return this.current;
  }

  set(controller: ViewportController | null): void {
    if (this.current === controller) return;
    this.current = controller;
    this.emit(controller);
  }

  /** Feuert alle Listener erneut mit dem AKTUELLEN Controller — fuer Aenderungen, die
   *  keinen Wechsel des aktiven Controllers sind (z. B. Edit-Zustand), aber trotzdem
   *  Sidebar/Toolbar zum Nachzeichnen bewegen sollen. `set()` selbst ist idempotent
   *  gegen denselben Controller, `notify()` ist explizit der Weg drumherum. */
  notify(): void {
    this.emit(this.current);
  }

  /** Jeden Listener isoliert aufrufen — Sidebar und jeder Block/Embed/gltf-Block
   *  haengen am selben Set. Ohne den try/catch stoppt ein werfender Listener JEDE
   *  nachfolgende Benachrichtigung in dieser Runde (z. B. bekaeme die Sidebar nie
   *  mit, dass ein Block aktiv wurde, nur weil ein anderer Listener vorher warf). */
  private emit(controller: ViewportController | null): void {
    this.changes.emit(controller);
  }

  /** Beim Entladen eines Blocks — raeumt nur auf, wenn er auch der aktive war. */
  clearIf(controller: ViewportController): void {
    if (this.current === controller) this.set(null);
  }

  subscribe(listener: Listener): () => void {
    return this.changes.on(listener);
  }
}
