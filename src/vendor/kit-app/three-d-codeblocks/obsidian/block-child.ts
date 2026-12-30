// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/block-child.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der ` ```3d file: `-Codeblock als MarkdownRenderChild — jetzt ein duenner Adapter
// um `ViewerHost`. Der Block kuemmert sich nur um: Config parsen, Datei aufloesen,
// `modify`-Abo, Sichtbarkeits-Observer. Alles Byte→Viewport→Poster→Fehler liegt im Host.
//
// Obsidian ruft `onunload()`, wenn es den Codeblock-DOM wegwirft (in Live Preview bei
// jedem Tastendruck) — dort disposen wir den Host und damit den WebGL-Kontext.
import { modelFileTarget } from "./read-only-controller";
import type { PanelTarget } from "../core/shapes/panel-state";
import { Notice, MarkdownRenderChild, type App, type TFile } from "obsidian";
import {
  type ActiveViewport,
  type ViewportController,
} from "../core/active-viewport";
import { applyViewKey } from "../core/block-edit";
import { parseBlockConfig, type BlockConfig } from "../core/block-config";
import { detectFormat, type ModelFormat } from "../core/format";
import { parseLockedPrefixes, type PluginSettings } from "../core/settings-types";
import type { EditUiModel } from "../core/edit-session";
import type { ViewSpec } from "../core/view-spec";
import { toViewModel } from "../core/view-model";
import type { SceneColors } from "../viewer/scene";
import { BlockAmbiguousError, BlockAnchor, BlockChangedError, writeBlockBody, type WritePorts, placeSection } from "../../../kit/block-writer";
import { CONFIRMED, NoteNotSavedError } from "../../../kit-obsidian/edit-note";
import { EditCoordinator, type EditIo } from "./edit-mode";
import { readModel, resolveModelPath } from "./file-source";
import { buildBox, renderHint, renderMessage, syncBadge, type BoxParts } from "./render-box";
import { editBadgeState } from "../core/edit-badge";
import {
  ViewerHost,
  needsContainerInspection,
  wrapBudgetWithActive,
  type ContextBudget,
  type ViewportFactory,
} from "./viewer-host";
import { buildToolbar, toolbarVisible } from "./viewport-toolbar";

// Re-Export, damit bestehende Importe (main.ts, Tests) stabil bleiben.
import { createResourceResolver } from "./gltf-resources";
import type { FileCameraInfo } from "../core/gltf-cameras";
import { t } from "../strings";
import { errorMessage } from "../../../kit/error-message";

export type { ViewportFactory, ContextBudget, ViewportLike, ViewportCreateOptions } from "./viewer-host";

export interface BlockDeps {
  app: App;
  settings: () => PluginSettings;
  factory: ViewportFactory;
  budget: ContextBudget;
  loadModel(
    buffer: ArrayBuffer,
    format: ModelFormat,
    materialColor: string,
    resolveUrl?: (uri: string) => string,
  ): Promise<{ object: unknown; cameras: readonly FileCameraInfo[] }>;
  readColors(el: HTMLElement): SceneColors;
  active: ActiveViewport;
  writePorts: WritePorts;
  /** Zeilen dieses Blocks — `null`, wenn Obsidian sie nicht kennt (Popover, Export). */
  sectionInfo: () => { lineStart: number; lineEnd: number; text?: string } | null;
  /** Ist die Sidebar (Task 10) gerade offen? Entscheidet mit, ob die Toolbar erscheint. */
  panelVisible: () => boolean;
  /** I/O fuer den Edit-Modus (Original lesen, Edit-Datei schreiben) — `vaultEditIo(app)`. */
  editIo: EditIo;
  /** Bestaetigungsdialog vorm Verwerfen ungespeicherter Edits. */
  confirmDiscard: () => Promise<boolean>;
  /** Sichert die `.edit.`-Datei vor dem Speichern im Bearbeitungsmodus. */
  snapshotModel?: (path: string, content: { text: string } | { data: ArrayBuffer }) => Promise<boolean>;
  /** `false` nach dem Entladen des Plugins. */
  alive?: () => boolean;
  /** Rueckfrage, bevor die gespeicherte Ansicht aus dem Block entfernt wird (UI-STANDARD: folgenreich, nicht rueckholbar ohne Undo). */
  confirmClearView: () => Promise<boolean>;
  /** Öffnet das Prompt-Fenster für das Modell dieses Blocks; fehlt es, zeigt die Leiste den Knopf nicht. */
  openInPanel?: (target: PanelTarget) => void;
}

export class ModelBlock extends MarkdownRenderChild implements ViewportController {
  private readonly deps: BlockDeps;
  private readonly source: string;
  private readonly sourcePath: string;

  private config: BlockConfig | null = null;
  private parts: BoxParts | null = null;
  private host: ViewerHost | null = null;
  private file: TFile | null = null;
  private loadedMtime: number | null = null;
  private observer: IntersectionObserver | null = null;
  private unsubscribeActive: (() => void) | null = null;
  private toolbar: HTMLElement | null = null;
  private badge: HTMLElement | null = null;
  private unloaded = false;
  private edit: EditCoordinator | null = null;
  /** Obsidian kann dieses Element an einen gleichen Block weiterreichen; geschrieben wird nur in den, den die Person angefasst hat. */
  private readonly anchor: BlockAnchor;

  constructor(containerEl: HTMLElement, source: string, sourcePath: string, deps: BlockDeps) {
    super(containerEl);
    this.source = source;
    this.sourcePath = sourcePath;
    this.deps = deps;
    this.anchor = new BlockAnchor(() => this.deps.sectionInfo());
  }

  onload(): void {
    const parsed = parseBlockConfig(this.source);

    if (parsed.config === null) {
      renderMessage(this.containerEl, toViewModel({ kind: "config-error", messages: parsed.errors }));
      return;
    }

    this.config = parsed.config;
    this.parts = buildBox(this.containerEl, {
      title: parsed.config.title,
      height: parsed.config.height ?? this.deps.settings().defaultHeight,
    });
    renderHint(this.parts.hint, parsed.warnings);

    this.host = new ViewerHost(this.parts.stage, this.parts.message, {
      ...this.deps,
      managed: true,
      budget: wrapBudgetWithActive(this.deps.budget, this.deps.active, this, () => this.anchor.touch()),
    });
    // Die Knöpfe am Block meinen diesen Block. In der Fangphase, weil sie den Klick nicht weiterreichen.
    this.containerEl.addEventListener("click", () => this.anchor.touch(), true);

    this.edit = new EditCoordinator({
      io: this.deps.editIo,
      filePath: () => this.file?.path ?? null,
      host: () => this.host,
      lockedPrefixes: () => parseLockedPrefixes(this.deps.settings().lockedNodePrefixes),
      notice: (m) => new Notice(m),
      confirmDiscard: this.deps.confirmDiscard,
      snapshot: this.deps.snapshotModel,
      alive: this.deps.alive,
      onChange: () => {
        this.syncToolbar(true);
        // Sidebar-Panel (Task 11) haengt nicht an `syncToolbar()` -- es zeichnet ueber
        // `active.subscribe()`. `notify()` feuert diese Listener auch dann, wenn dieser
        // Block der aktive Controller BLEIBT (kein Wechsel, `set()` waere hier ein No-op),
        // damit Move/Scale/Reset/Save/Discard und die Zahlenfelder dort live nachziehen.
        this.deps.active.notify();
      },
    });

    // Klasse aus der Registry ableiten statt einweg zu setzen — sonst bleibt
    // `tdcb-active` an jedem je beruehrten Block haengen, sobald ein anderer aktiv
    // wird (nichts setzt sie je wieder zurueck). `subscribe` liefert nur AENDERUNGEN,
    // der Anfangszustand ("nicht aktiv") ist bereits der Default ohne Klasse.
    this.unsubscribeActive = this.deps.active.subscribe((controller) => {
      this.containerEl.toggleClass("tdcb-active", controller === this);
    });

    this.syncToolbar();
    this.observeVisibility();
  }

  onunload(): void {
    this.unloaded = true;
    // Reihenfolge wichtig: erst clearIf (loest ggf. noch die Abmeld-Benachrichtigung
    // aus und nimmt die Klasse mit), dann abbestellen.
    this.deps.active.clearIf(this);
    this.unsubscribeActive?.();
    this.unsubscribeActive = null;
    this.observer?.disconnect();
    this.observer = null;
    // VOR dem Host-Dispose: der Coordinator disposed sein Rig noch auf dem lebenden
    // Viewport (kein Confirm, Edits sind fluechtig — Spec §4).
    this.edit?.exitSilently();
    this.host?.dispose();
    this.host = null;
  }

  // --- ViewportController -----------------------------------------------------

  label(): string {
    return this.config?.title ?? this.config?.file ?? t("view.model3d");
  }

  /** `this.edit` ist `null` vor `onload()` und nach `onunload()` -- ohne Coordinator
   *  gibt es keinen Edit-Zustand, die Sidebar zeigt dann gar keine Edit-Sektion. */
  editPanel = (): EditUiModel | null => this.edit?.uiModel() ?? null;

  shapesTarget = (): PanelTarget | null => modelFileTarget(this.file);

  getView(): ViewSpec | null {
    return this.host?.currentView() ?? null;
  }

  applyView(spec: ViewSpec | null): void {
    this.host?.applyView(spec);
  }

  snapshot(): string | null {
    return this.host?.snapshot() ?? null;
  }

  savedView = {
    exists: (): boolean => this.config?.view !== undefined,
    restore: (): void => { this.host?.restoreSavedView(); },
  };

  canSave(): boolean {
    return this.deps.sectionInfo() !== null;
  }

  async save(spec: ViewSpec | null): Promise<void> {
    // Entfernen fragt nach, aber nur wenn es etwas zu entfernen gibt (sonst die Meldung „unveraendert“ unten).
    if (spec === null && this.deps.sectionInfo() !== null && applyViewKey(stripTrailingNewline(this.source), null) !== stripTrailingNewline(this.source)) {
      if (!(await this.deps.confirmClearView())) return;
    }

    // Die Zeilen erst nach der Rueckfrage lesen: die Notiz kann sich waehrend des Dialogs verschoben haben.
    const info = this.deps.sectionInfo();
    if (info === null) {
      new Notice(t("reason.noBlock"));
      return;
    }
    if (!this.anchor.held()) {
      new Notice(t("block.ambiguous"));
      return;
    }

    // Obsidian liefert `source` u. U. mit einem trailing "\n" (siehe `stripTrailingNewline`).
    // `bodyAt` in vendor/kit/block-writer.ts haengt nie einen Trenner an einen rekonstruierten Rumpf —
    // ungekuerzt wuerde der Abgleich JEDES Mal als "Note changed" scheitern und der
    // geschriebene Rumpf eine Leerzeile vor der schliessenden Fence bekommen.
    const body = stripTrailingNewline(this.source);
    const next = applyViewKey(body, spec);
    // Auch ein gleicher Block geht durch den Schreiber: Er ändert dann nichts, sichert aber nach, was beim letzten Klick nur im Editor ankam.
    try {
      // Aus einer Einbettung zählen die Zeilen im Ausschnitt.
      const place = await placeSection(this.deps.writePorts, this.sourcePath, info);
      if (place === null) throw new BlockAmbiguousError();
      await writeBlockBody(
        this.deps.writePorts,
        { path: this.sourcePath, ...place, fence: "3d" },
        body,
        next,
        CONFIRMED,
      );
      new Notice(t(next === body ? "block.upToDate" : spec === null ? "block.viewCleared" : "block.viewSaved"));
      // Das Element steht jetzt an einem gleichen Block: Die Seitenleiste wartet, bis jemand wieder ein Modell anfasst.
      if (!this.anchor.held()) this.deps.active.clearIf(this);
    } catch (error) {
      new Notice(
        error instanceof BlockAmbiguousError ? t("block.ambiguous")
          : error instanceof BlockChangedError ? t("handles.conflict")
            : error instanceof NoteNotSavedError ? error.message
              : t("block.saveFailed", errorMessage(error)),
      );
    }
  }

  /** Oeffentlich, damit Tests den Ladeweg ohne IntersectionObserver anstossen koennen. */
  async loadNow(): Promise<void> {
    if (this.unloaded || this.config === null || this.host === null) return;

    const file = resolveModelPath(this.deps.app, this.config.file, this.sourcePath);
    if (!file) {
      this.host.showError({ kind: "missing-file", path: this.config.file });
      return;
    }

    const format = detectFormat(file.path);
    if (format === null) {
      this.host.showError({ kind: "unsupported-format", path: this.config.file });
      return;
    }

    this.file = file;
    await this.host.render({
      provideBytes: async () => {
        const model = await readModel(this.deps.app, file);
        this.loadedMtime = model.mtime;
        return model.data;
      },
      format,
      inspectContainer: needsContainerInspection(file.path),
      resources: createResourceResolver(
        this.deps.app,
        file.path,
        () => this.deps.settings().allowExternalResources,
      ),
      label: this.config.title ?? file.path,
      view: this.config.view,
    });

    // `buildToolbar()` friert `getView()` beim Bau ein — das Modell laedt aber erst
    // HIER (asynchron ueber `render`) fertig. Ohne dieses Nachziehen bliebe der
    // Save-Button in der Default-Konfiguration (Toolbar statt Sidebar) fuer immer
    // deaktiviert, weil `syncToolbar()` in `onload()` noch vor jedem Modell laeuft.
    // `force`, weil sich nur der Button-Zustand geaendert hat, nicht die Sichtbarkeit —
    // der idempotente Pfad wuerde hier sonst genau das Noetige ueberspringen.
    this.syncToolbar(true);

    // Ueberlebt ein aktiver Edit-Modus die Regenerierung (gleicher Pfad, neuer Host)?
    // `reapplyAfterReload()` legt die Session per Name auf den frisch geladenen Stand.
    if (this.edit?.active) await this.edit.reapplyAfterReload();
  }

  /** Reagiert auf Regenerierung durch den Erzeuger-Loop (gleicher Pfad, neuer Inhalt). */
  async onFileModified(file: TFile): Promise<void> {
    if (this.unloaded || !this.file || !this.host) return;
    if (file.path !== this.file.path || file.stat.mtime === this.loadedMtime) return;
    await this.loadNow();
  }

  refreshColors(): void {
    this.host?.refreshColors();
  }

  refreshLighting(): void {
    this.host?.refreshLighting();
  }

  refreshAutoRotate(): void {
    this.host?.refreshAutoRotate();
  }

  /** Leiste an- oder abhaengen, je nach Einstellung und Sichtbarkeit der Sidebar.
   *
   *  `force` erzwingt den Neubau, auch wenn die Leiste schon im richtigen Zustand
   *  ist: `buildToolbar()` friert den Aktiv/Inaktiv-Zustand der Buttons beim Bauen
   *  ein, nach dem Laden eines Modells muss sie also neu gezeichnet werden, obwohl
   *  sich ihre Sichtbarkeit nicht geaendert hat.
   *
   *  Ohne `force` ist der Aufruf idempotent — noetig, weil `resize` beim Ziehen
   *  einer Pane-Grenze im Sekundentakt feuert. Ein bedingungsloser Neubau wuerde
   *  dabei jedes Mal DOM wegwerfen und neu aufbauen, und ein Klick auf einen
   *  Toolbar-Button ginge verloren, wenn er den Neubau ausloest, bevor sein
   *  Handler laeuft (dieselbe Fehlerklasse wie der Re-Render-Gotcha aus
   *  epub-exporter in REGISTRY.md). */
  syncToolbar(force = false): void {
    if (!this.parts || this.unloaded) return;

    // Sichtbarer Rahmen um den Viewport, solange der Edit-Modus aktiv ist (styles.css) —
    // UNBEDINGT, vor beiden Returns unten (Spec §2.1: der Rahmen haengt nicht an der
    // Toolbar-Sichtbarkeit). Zwei Fehlerrichtungen, wenn das hier haengen bliebe: (a)
    // bei `panelPlacement: "sidebar"` erscheint der Rahmen nie (die Toolbar wird dort
    // nie gebaut); (b) Klassen-Leiche — Edit betreten waehrend die Toolbar sichtbar ist
    // (Klasse gesetzt), Placement wechselt auf "sidebar", der naechste `syncToolbar()`
    // entfernt die Toolbar und kehrt VOR dem Toggle zurueck → Edit-Modus verlassen liesse
    // den Akzent-Rahmen dauerhaft stehen.
    this.parts.viewport.toggleClass("tdcb-editing", this.edit?.active ?? false);
    // Ebenfalls unbedingt und VOR den Returns unten, aus demselben Grund wie der
    // Rahmen: der Badge haengt nicht an der Toolbar-Sichtbarkeit. Bei
    // `panelPlacement: "sidebar"` wird die Leiste nie gebaut — der Zustandshinweis
    // muss trotzdem erscheinen.
    this.syncBadge();

    const { panelPlacement } = this.deps.settings();
    const wanted = toolbarVisible(panelPlacement, this.deps.panelVisible());
    if (!force && wanted === (this.toolbar !== null)) return;

    this.toolbar?.remove();
    this.toolbar = null;

    if (!wanted) return;

    // In den Viewport-Wrapper haengen (nicht `root`, das auch den `title:`-Caption
    // traegt, und NICHT `stage` selbst): `root` wuerde die Leiste ueber den Titel statt
    // ueber den Viewport setzen; `stage` wird von `ViewerHost` in Poster-Modus,
    // Reaktivierung und Fehler-Reload komplett geleert (`stage.empty()`) — eine dort
    // haengende Leiste wuerde bei jedem dieser Wege verschwinden und nie zurueckkommen,
    // weil `syncToolbar()` nur den initialen Ladeweg abdeckt. `viewport` ist Geschwister
    // der Buehne, nicht Kind, und ueberlebt deshalb alle drei.
    this.toolbar = buildToolbar(this.parts.viewport, this, this.edit?.uiModel() ?? null, this.deps.openInPanel);
  }

  /** Zeigt dieser Block das Original, obwohl daneben eine `.edit.`-Datei liegt?
   *  Aufgerufen aus `syncToolbar()` (deckt Laden und jeden Edit-Zustandswechsel ab)
   *  und aus `main.ts`, wenn im Vault eine Datei entsteht/verschwindet/umbenannt wird. */
  syncBadge(): void {
    if (!this.parts || this.unloaded) return;
    this.badge = syncBadge(
      this.parts.viewport,
      this.badge,
      editBadgeState({
        modelPath: this.file?.path ?? null,
        editing: this.edit?.active ?? false,
        exists: (path) => this.deps.editIo.exists(path),
      }),
    );
  }

  private observeVisibility(): void {
    const parts = this.parts;
    if (!parts || typeof IntersectionObserver === "undefined") return;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this.observer?.disconnect();
          this.observer = null;
          void this.loadNow();
        }
      },
      { rootMargin: "200% 0px" },
    );
    this.observer.observe(parts.root);
  }
}

/** Genau EIN trailing Zeilenende ("\n" oder "\r\n") entfernen — nicht mehr, nicht
    ueber Regex mit Rueckwaertssuche, die bei sehr langen Quellen teuer waere. Ohne
    trailing Zeilenende bleibt der Text unveraendert. */
function stripTrailingNewline(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}
