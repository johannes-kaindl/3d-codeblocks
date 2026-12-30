// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/viewer-host.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Gemeinsamer Render-Kern aller vier Wege (Codeblock, gltf-Block, Embed, FileView).
//
// Aus einer Byte-Quelle + Format wird in `stage` ein Viewport — mit Fehlerbehandlung,
// Poster/Budget (managed) und Dispose. Die Datenquelle bleibt draussen: der Host
// bekommt einen `provideBytes`-Callback, damit er Datei, Blocktext und FileView gleich
// behandelt und fuer die on-click-Reaktivierung erneut lesen kann.
//
// `loadModel`/`readColors`/`factory` kommen als Dependency herein, damit der Kern ohne
// echtes three.js/WebGL testbar bleibt.
import { setIcon } from "obsidian";
import type { ActiveViewport, ViewportController } from "../core/active-viewport";
import type { EditRigLike } from "../core/edit-session";
import { detectFormat, type ModelFormat } from "../core/format";
import { inspectGlb, unsupportedRequired } from "../core/gltf-inspect";
import type { PluginSettings } from "../core/settings-types";
import { toViewModel, type ViewerState } from "../core/view-model";
import { isFileCameraRef, type ViewRef } from "../core/view-spec";
import type { ViewSpec } from "../core/view-spec";
import { fileCameraNotes, findFileCamera, type FileCameraInfo } from "../core/gltf-cameras";
import type { EditRigCallbacks } from "../viewer/edit-controls";
import type { SceneColors } from "../viewer/scene";
import { renderMessage } from "./render-box";

import { resourceProblemNotes } from "../core/gltf-uri";
import { convertShapesBytes } from "../core/shapes/convert";
import type { ResourceResolver } from "./gltf-resources";
import type { LightingMode, ModelLightsMode } from "../core/lighting";
import { t } from "../strings";
import { errorMessage } from "../../../kit/error-message";
import { makeActivatable } from "../../../kit-obsidian/activatable";

export interface ViewportLike {
  setModel(object: unknown, animations?: readonly unknown[]): void;
  /** Animationen (optional wie `createEditRig`): abgespielt wird nur auf Befehl. */
  animationNames?(): string[];
  isAnimationPlaying?(): boolean;
  setAnimationPlaying?(on: boolean): void;
  selectAnimation?(index: number): void;
  setView(spec: ViewSpec | null): void;
  /** Eine in der Datei definierte Kamera exakt anfahren. `unknown` wie `setModel`:
      diese Schicht kennt three nicht. */
  setFileCamera(camera: unknown): void;
  getView(): ViewSpec | null;
  setColors(colors: SceneColors): void;
  /** "Auto-rotate"-Setting auf den lebenden Viewport anwenden (Smoke-#5-Befund:
      der Wert wurde sonst nur einmal beim Mount gelesen). Optional wie
      `createEditRig` — Mocks ohne die Methode bleiben gueltig. */
  setAutoRotate?(on: boolean): void;
  /** Beleuchtungs-Einstellungen auf den lebenden Viewport anwenden. Optional wie
      `setAutoRotate` — Mocks ohne die Methode bleiben gueltig. */
  setLighting?(lighting: LightingMode, modelLights: ModelLightsMode): void;
  resize(): void;
  resetCamera(): void;
  capturePoster(): string | null;
  createEditRig?(cb: EditRigCallbacks): EditRigLike | null;
  dispose(): void;
}

export interface ViewportCreateOptions {
  container: HTMLElement;
  colors: SceneColors;
  autoRotate: boolean;
  showGrid: boolean;
  lighting: LightingMode;
  modelLights: ModelLightsMode;
  onContextLost: () => void;
  onInteract: () => void;
  onAnimating?: () => void;
}

export interface ViewportFactory {
  create(options: ViewportCreateOptions): ViewportLike;
  isWebGLAvailable(): boolean;
}

export interface ContextBudget {
  register(id: string, release: () => void): void;
  touch(id: string): void;
  unregister(id: string): void;
  /** Wie `touch`, ohne den Weg aktiv zu setzen (eine laufende Animation darf die Sidebar nicht an sich ziehen). */
  keepAlive?(id: string): void;
}

/** Budget-Wrapper, den alle vier Wege (Block, gltf-Block, Embed, FileView) brauchen:
    `register`/`unregister` reichen unveraendert durch, `touch` markiert zusaetzlich
    den uebergebenen Controller als aktiv. `budget.touch` ist der einzige Ort, der
    echte Nutzerinteraktion meldet (siehe `onInteract` in `ViewportOptions`) — Autorotate
    zaehlt bewusst nicht. War vorher an vier Stellen wortgleich dupliziert; ein `gltf`-
    Block, der das ausliess, blieb dadurch komplett aus der Aktiv-Verdrahtung raus. */
export function wrapBudgetWithActive(
  budget: ContextBudget,
  active: ActiveViewport,
  controller: ViewportController,
  onTouch?: () => void,
): ContextBudget {
  return {
    register: (id, release) => budget.register(id, release),
    unregister: (id) => budget.unregister(id),
    keepAlive: (id) => budget.touch(id),
    touch: (id) => {
      onTouch?.();
      active.set(controller);
      budget.touch(id);
    },
  };
}

/** Alles, was jeder Weg zum Rendern braucht — ohne den weg-spezifischen `managed`-Schalter. */
export interface HostBaseDeps {
  settings: () => PluginSettings;
  factory: ViewportFactory;
  budget: ContextBudget;
  loadModel(
    buffer: ArrayBuffer,
    format: ModelFormat,
    materialColor: string,
    resolveUrl?: (uri: string) => string,
  ): Promise<{ object: unknown; cameras: readonly FileCameraInfo[]; animations?: readonly unknown[] }>;
  readColors(el: HTMLElement): SceneColors;
  /** Ein neuer Viewport ersetzt den bisherigen (neuer Stand, Neuladen nach Kontextverlust): Rigs am alten sind tot. */
  onRemount?: () => void;
}

export interface ViewerHostDeps extends HostBaseDeps {
  /** true = Poster/Budget nutzen (Inline, mehrere pro Notiz moeglich);
      false = immer voll interaktiv, kein Budget (FileView: ein Modell, ein Pane). */
  managed: boolean;
}

export interface RenderSource {
  provideBytes: () => Promise<ArrayBuffer>;
  format: ModelFormat;
  /** GLB-Container vor dem Loader pruefen (nur echte `.glb`-Dateien). */
  inspectContainer: boolean;
  /** alt-Text des Poster-Bilds. */
  label: string;
  /** Loest Nebendateien (`.bin`, Texturen) auf und haelt Netz-URIs bei ausgeschalteter Einstellung zurueck.
      Bei Inline-glTF ohne Vault-Pfade (`createResourceResolver(null, …)`): dort gibt es keine Datei, neben der etwas liegen koennte. */
  resources?: ResourceResolver;
  view?: ViewRef;
}

let nextHostId = 0;

export class ViewerHost {
  private readonly id = `tdcb-${++nextHostId}`;
  private viewport: ViewportLike | null = null;
  private posterUrl: string | null = null;
  private source: RenderSource | null = null;
  /** Was der letzte geladene Viewport mitbekam: Quelle (samt `view`) und Kameras der Datei. */
  private loaded: { source: RenderSource; cameras: readonly FileCameraInfo[] } | null = null;
  private disposed = false;
  /** Laufnummer je `render`: ein späteres Ende eines früheren Laufs ändert nichts mehr. */
  private run = 0;
  // Hat der Nutzer dieses Modell per Klick aufs Standbild angefordert? `mount` sieht
  // sonst nicht, WARUM es rendert, und schickt den Klick im `on-click`-Modus sofort
  // wieder ins Standbild zurueck — dadurch war der Modus seit v0.1.0 unbenutzbar.
  private activated = false;
  // Edit-Modus laeuft: Poster-Degradierung aussetzen (weder LRU-Eviction noch
  // on-click-Erststart duerfen das Modell unter dem Editor wegziehen).
  private pinned = false;
  private animationBar: HTMLElement | null = null;

  constructor(
    private readonly stage: HTMLElement,
    private readonly message: HTMLElement,
    private readonly deps: ViewerHostDeps,
  ) {}

  /** Fehler zeigen, die VOR dem Rendern entstehen (missing-file, unsupported-format,
      invalid-gltf-json, config-error). */
  showError(state: ViewerState): void {
    this.show(state);
  }

  async render(source: RenderSource): Promise<void> {
    if (this.disposed) return;
    this.source = source;
    const run = ++this.run;

    if (!this.deps.factory.isWebGLAvailable()) {
      this.show({ kind: "no-webgl" });
      return;
    }

    this.show({ kind: "loading" });

    let bytes: ArrayBuffer;
    try {
      bytes = await source.provideBytes();
    } catch (error) {
      this.failBeforeMount({ kind: "load-failed", detail: errorMessage(error) });
      return;
    }
    if (this.disposed || run !== this.run) return;

    // shapes ist Text: hier, an EINER Stelle, in glTF wandeln — so gilt es fuer Block,
    // Datei-Verweis, Embed und Dateiansicht gleich. `this.source` bleibt die Original-
    // quelle, damit ein Reload (Poster-Klick, Datei geaendert) wieder vom Text ausgeht.
    let mountSource = source;
    let extraNotes: string[] = [];
    if (source.format === "shapes") {
      const converted = convertShapesBytes(bytes);
      if (!converted.ok) {
        this.failBeforeMount(
          converted.empty
            ? { kind: "empty-shapes", hint: converted.messages.join(" ") }
            : { kind: "invalid-shapes", messages: converted.messages },
        );
        return;
      }
      bytes = converted.bytes;
      extraNotes = converted.notes;
      mountSource = { ...source, format: "gltf", inspectContainer: false };
    }

    if (mountSource.inspectContainer) {
      const inspection = inspectGlb(bytes);
      if (!inspection.valid) {
        this.failBeforeMount({ kind: "invalid-file" });
        return;
      }
      const blocked = unsupportedRequired(inspection);
      if (blocked.length > 0) {
        this.failBeforeMount({ kind: "compressed-gltf", extensions: blocked });
        return;
      }
    }

    await this.mount(bytes, mountSource, extraNotes);
  }

  refreshColors(): void {
    if (this.disposed || !this.viewport) return;
    this.viewport.setColors(this.deps.readColors(this.stage));
  }

  /** Gegenstueck zu `refreshColors` fuer das "Auto-rotate"-Setting. */
  refreshAutoRotate(): void {
    if (this.disposed || !this.viewport) return;
    this.viewport.setAutoRotate?.(this.deps.settings().autoRotate);
  }

  /** Dasselbe fuer die Beleuchtungs-Einstellungen. */
  refreshLighting(): void {
    if (this.disposed || !this.viewport) return;
    const settings = this.deps.settings();
    this.viewport.setLighting?.(settings.lighting, settings.modelLights);
  }

  /** PNG-Data-URL des aktuellen Frames; ist der Viewport verdraengt, das Standbild. */
  snapshot(): string | null {
    return this.viewport?.capturePoster() ?? this.posterUrl;
  }

  currentView(): ViewSpec | null {
    return this.viewport?.getView() ?? null;
  }

  applyView(spec: ViewSpec | null): void {
    this.viewport?.setView(spec);
  }

  /** Stellt die Ansicht wieder ein, mit der die Quelle geladen wurde; ohne eine solche oder ohne lebenden Viewport passiert nichts. */
  restoreSavedView(): void {
    if (this.viewport && this.loaded?.source.view !== undefined) applyView(this.viewport, this.loaded.source, this.loaded.cameras);
  }

  /** Im Edit-Modus: Poster-Degradierung aussetzen (LRU-Eviction UND on-click-Erststart). */
  pin(on: boolean): void {
    this.pinned = on;
    // Im Edit-Modus keine Wiedergabe: Leiste weg, Animation aus.
    if (on) this.viewport?.setAnimationPlaying?.(false);
    this.animationBar?.toggleClass("tdcb-hidden", on);
    if (!on) this.syncAnimationButton();
  }

  createEditRig(cb: EditRigCallbacks): EditRigLike | null {
    return this.viewport?.createEditRig?.(cb) ?? null;
  }

  dispose(): void {
    this.disposed = true;
    this.releaseViewport();
    this.deps.budget.unregister(this.id);
    this.posterUrl = null;
    this.source = null;
  }

  // --- intern ---------------------------------------------------------------

  private async mount(bytes: ArrayBuffer, source: RenderSource, extraNotes: string[] = []): Promise<void> {
    // Vorgaenger IMMER freigeben, bevor ein neuer Viewport entsteht. Ohne das leckt
    // jeder Reload (`onFileModified` → `render()` → hier) einen kompletten Satz
    // WebGL-Ressourcen: Renderer, Canvas, ResizeObserver, OrbitControls. Der
    // Poster-Pfad (`degradeToPoster`) raeumte frueher zufaellig mit auf — er ist aber
    // im Edit-Modus per `pin(true)` genau ausgeschaltet, also ausgerechnet im
    // Regenerierungs-Loop, der am haeufigsten neu mountet. Fuer alle Aufrufer sicher:
    // `releaseViewport()` ist ein No-op ohne lebenden Viewport.
    this.deps.onRemount?.();
    this.releaseViewport();
    const run = this.run;

    const colors = this.deps.readColors(this.stage);
    const settings = this.deps.settings();

    const viewport = this.deps.factory.create({
      container: this.stage,
      colors,
      autoRotate: settings.autoRotate,
      showGrid: settings.showGrid,
      lighting: settings.lighting,
      modelLights: settings.modelLights,
      onContextLost: () => this.show({ kind: "context-lost" }),
      onInteract: () => this.deps.budget.touch(this.id),
      onAnimating: () => this.deps.budget.keepAlive?.(this.id),
    });
    this.viewport = viewport;
    let cameraNotes: string[] = [];

    source.resources?.reset();
    try {
      const model = await this.deps.loadModel(
        bytes,
        source.format,
        colors.material,
        source.resources?.resolve,
      );
      // Überholt: der neuere Lauf hat diesen Viewport schon freigegeben oder zeigt seinen Fehler.
      if (this.disposed || run !== this.run) {
        if (this.viewport === viewport) this.releaseViewport();
        return;
      }
      viewport.setModel(model.object, model.animations);
      cameraNotes = applyView(viewport, source, model.cameras);
      this.loaded = { source, cameras: model.cameras };
    } catch (error) {
      if (run !== this.run) return;
      this.releaseViewport();
      this.show({ kind: "load-failed", detail: errorMessage(error) });
      return;
    }

    const notes = [...extraNotes, ...resourceProblemNotes(source.resources?.problems ?? []), ...cameraNotes];

    // FileView (unmanaged): ein Modell im Pane, immer voll interaktiv.
    if (!this.deps.managed) {
      this.show({ kind: "ready", notes });
      this.buildAnimationBar();
      return;
    }

    // Nach dem Klick gilt der Modus als erfuellt: das Modell bleibt live und laeuft
    // ab jetzt ueber das Budget wie jedes andere — es kann also spaeter wieder zum
    // Standbild werden, und ein erneuter Klick holt es zurueck.
    if (settings.viewMode === "on-click" && !this.activated && !this.pinned) {
      this.degradeToPoster();
      return;
    }

    this.deps.budget.register(this.id, () => this.degradeToPoster());
    this.show({ kind: "ready", notes });
    this.buildAnimationBar();
  }

  private playButton: HTMLElement | null = null;

  /** Abspielen/Pause (und bei mehreren Spuren die Auswahl), unten links in der Bühne — alle vier Wege teilen den Host, die Toolbar
   *  gibt es nicht überall. `stage.empty()` (Standbild, Neuladen) nimmt die Leiste mit, der nächste Mount baut sie neu. */
  private buildAnimationBar(): void {
    this.animationBar = null;
    this.playButton = null;
    const names = this.viewport?.animationNames?.() ?? [];
    if (names.length === 0) return;
    const bar = this.stage.createDiv({ cls: "tdcb-anim" });
    this.animationBar = bar;
    bar.toggleClass("tdcb-hidden", this.pinned);
    const button = bar.createEl("button", { cls: "tdcb-toolbar-button" });
    this.playButton = button;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const viewport = this.viewport;
      if (!viewport) return;
      viewport.setAnimationPlaying?.(!(viewport.isAnimationPlaying?.() ?? false));
      this.syncAnimationButton();
      this.deps.budget.touch(this.id);
    });
    if (names.length > 1) {
      const select = bar.createEl("select", { cls: "dropdown tdcb-anim-select" });
      select.setAttribute("aria-label", t("act.animation"));
      names.forEach((name, i) => select.createEl("option", { text: name, attr: { value: String(i) } }));
      select.addEventListener("click", (event) => event.stopPropagation());
      select.addEventListener("change", () => {
        this.viewport?.selectAnimation?.(Number(select.value));
        this.syncAnimationButton();
      });
    }
    this.syncAnimationButton();
  }

  private syncAnimationButton(): void {
    const button = this.playButton;
    if (!button) return;
    const playing = this.viewport?.isAnimationPlaying?.() ?? false;
    const label = playing ? t("act.pauseAnimation") : t("act.playAnimation");
    button.empty();
    setIcon(button, playing ? "pause" : "play");
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  private degradeToPoster(): void {
    if (this.pinned) return;
    if (!this.viewport) return;

    this.posterUrl = this.viewport.capturePoster() ?? this.posterUrl;
    this.releaseViewport();
    this.show({ kind: "poster" });
    this.renderPoster();
  }

  private renderPoster(): void {
    this.stage.empty();

    if (this.posterUrl !== null) {
      const image = this.stage.createEl("img", { cls: "tdcb-poster" });
      image.src = this.posterUrl;
      image.alt = this.source?.label ?? "3D model still image";
    }

    const overlay = this.stage.createDiv({ cls: "tdcb-play" });
    overlay.createSpan({ text: t("box.activate") });
    makeActivatable(overlay, () => void this.reactivate());
  }

  private async reactivate(): Promise<void> {
    if (this.disposed || !this.source) return;
    this.activated = true;
    this.stage.empty();
    await this.render(this.source);
    // Der Klick aufs Standbild IST eine Nutzerinteraktion — nur meldete er sich nie als
    // eine (Smoke-#4-Befund "Sidebar-Knoepfe erscheinen nicht beim Klick"). Ein Standbild
    // hat keine OrbitControls, und `start`/Doppelklick sind die einzigen Quellen von
    // `onInteract` — also blieb `active.set` aus und die Sidebar zeigte weiter
    // "Click a 3D model to control it here.", obwohl der Nutzer genau das getan hatte.
    // Erst NACH `render`, weil `touch` auf einer noch nicht registrierten id ein No-op
    // ist; ohne lebenden Viewport (Ladefehler) wird nichts gemeldet.
    if (!this.disposed && this.viewport) this.deps.budget.touch(this.id);
  }

  /** Fehler VOR dem Mounten: ein noch lebender Viewport des Vorgaengers gehoert nicht
      mehr zur Anzeige. Ohne Freigabe haelt er versteckt seinen WebGL-Kontext, bleibt im
      Budget registriert, und eine spaetere Eviction ersetzt die Fehlermeldung durch ein
      Standbild des ALTEN Modells. */
  private failBeforeMount(state: ViewerState): void {
    this.releaseViewport();
    this.deps.budget.unregister(this.id);
    this.show(state);
  }

  private releaseViewport(): void {
    this.animationBar?.remove();
    this.animationBar = null;
    this.playButton = null;
    this.viewport?.dispose();
    this.viewport = null;
  }

  private show(state: ViewerState): void {
    // Nur diese drei Zustaende brauchen die Viewport-Flaeche. Bei jedem Fehler waere
    // ein leerer Kasten in voller Hoehe nur Ballast ueber der Meldung — einklappen.
    const stageNeeded =
      state.kind === "loading" || state.kind === "ready" || state.kind === "poster";
    this.stage.toggleClass("tdcb-hidden", !stageNeeded);

    renderMessage(this.message, toViewModel(state), () => void this.retry());
  }

  private retry(): void {
    if (!this.source) return;
    this.stage.empty();
    void this.render(this.source);
  }
}

/** GLB-Container nur bei echten `.glb`-Dateien pruefen (nicht `.gltf`-JSON, nicht STL). */
export function needsContainerInspection(path: string): boolean {
  return detectFormat(path) === "gltf" && path.toLowerCase().endsWith(".glb");
}



/** Die gewuenschte Ansicht auf den Viewport anwenden und melden, was daran nicht ging.
    Drei Faelle: keine oder eine gerechnete Ansicht (wie bisher), eine Datei-Kamera in
    einer glTF-Datei (aufloesen), eine Datei-Kamera anderswo (Format nennen).

    Ein Fehlschlag passt automatisch ein statt gar nichts zu tun — das Modell soll
    sichtbar sein, auch wenn die gewuenschte Ansicht es nicht ist. Was fehlt, sagt die
    Hinweiszeile; ein stiller Fallback wuerde einen Tippfehler wie einen Plugin-Bug
    aussehen lassen. */
function applyView(
  viewport: ViewportLike,
  source: RenderSource,
  cameras: readonly FileCameraInfo[],
): string[] {
  const view = source.view;

  if (view === undefined || !isFileCameraRef(view)) {
    viewport.setView(view ?? null);
    return [];
  }

  if (source.format !== "gltf") {
    viewport.setView(null);
    return ["`view: camera:…` needs a glTF file"];
  }

  const lookup = findFileCamera(cameras, view.camera);
  const notes = fileCameraNotes(lookup, view.camera, cameras);

  if (lookup.kind === "found") {
    viewport.setFileCamera(cameras[lookup.index]);
  } else {
    viewport.setView(null);
  }

  return notes;
}
