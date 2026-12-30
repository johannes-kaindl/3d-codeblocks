// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/app.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
import {
  MarkdownView,
  Notice,
  TFile,
  type App,
  type Plugin,
  type MarkdownPostProcessorContext,
  type WorkspaceLeaf,
} from "obsidian";
import { PANEL_TEXTS } from "../ui-texts";
import { getLang, t } from "../strings";
import { DEFAULT_SETTINGS, FUNCTION_IMAGE, loadSettings, type PluginSettings } from "../core/settings-types";
import { ActiveViewport, type ViewportController } from "../core/active-viewport";
import { MODEL_FILE_EXTENSIONS } from "../core/format";
import { INITIAL_PANEL, type PanelState, type PanelTarget } from "../core/shapes/panel-state";
import { ModelBlock } from "./block-child";
import { confirmAction } from "../../../kit-obsidian/confirm";
import { initPluginLanguage } from "../../../kit-obsidian/plugin-language";
import { onEndpointManagerChanged } from "../../../kit-obsidian/endpoint-source";
import { onLevelFor, thinkingFor, withThinkingLevel, type ThinkingLevel } from "../../../kit/sampling-profiles";
import { withFunctionModel } from "../../../kit-obsidian/function-model-connection";
import { createLlmConnection, type LlmConnection } from "../../../kit-obsidian/llm-connection";
import { createPromptImages, type PromptImages } from "../../../kit-obsidian/prompt-images";
import { kitSketchHost } from "../../../kit-obsidian/sketch-host";
import { ControlPanelView, VIEW_TYPE_3D_CONTROLS } from "./control-panel";
import { createRenderGuard, type RenderGuard } from "../../../kit/render-guard";
import { createMarkStore, openMarkStore, type MarkStore } from "../../../kit/render-mark-store";
import { ShaderRunner } from "../../../kit/shader";
import { registerShaderEmbeds, ShaderBlock, ShaderFileView, SHADER_EXTENSIONS, SHADER_LANG, VIEW_TYPE_SHADER, type ShaderViewDeps } from "./shader-views";
import { createContextBudget } from "../../../kit/context-budget";
import { isWebGlAvailable } from "../../../kit/gpu-probe";
import { vaultEditIo } from "./edit-mode";
import { registerModelEmbeds } from "./embed";
import type { TrackedView } from "./tracked-view";
import { ModelFileView, VIEW_TYPE_3D } from "./file-view";
import { GltfBlock } from "./gltf-block";
import { SettingsTab } from "./settings";
import {
  canConvertBlockToFile,
  canConvertFileToBlock,
  convertBlockAt,
  convertBlockToFile,
  convertFileToBlock,
} from "./shapes-convert";
import { parseLockedPrefixes } from "../core/settings-types";
import { createShapesRun, promptPanelStrings, PromptPanelView, VIEW_TYPE_PROMPT, type ShapesPanelHost } from "./prompt-panel";
import { buildAcceptEnv, readShapesTarget } from "./accept";
import { createPromptPanelHost } from "../../../kit-obsidian/prompt-panel-host";
import { clearRounds } from "../../../kit/rounds";
import { exportShapesAsGltf } from "./shapes-export";
import { saveViewAsImage } from "./save-image";
import { ShapesFileView, VIEW_TYPE_SHAPES } from "./shapes-file-view";
import { followSnapshotRenames, snapshotFile } from "../../../kit-obsidian/file-snapshot";
import { createTypingStand } from "../../../kit/typing-stand";
import { withDiskBom } from "../../../kit-obsidian/guarded-text-file-view";
import { openSnapshotBrowser } from "../../../kit-obsidian/snapshot-browser";
import { editTargetPath } from "../core/edit-target";
import { modelBrowserOptions, modelSnapshotId, snapshotModel } from "./model-snapshots";
import { addSnapshotBrowserCommand } from "../../../kit-obsidian/snapshot-browser";
import { claimExtensions } from "../../../kit-obsidian/claim-extensions";
import { SourceEditor } from "./source-editor";
import { readSceneColors } from "./theme";
import { obsidianWritePorts } from "../../../kit-obsidian/write-ports";
import { openPluginSettings } from "../../../kit-obsidian/plugin-settings";
import { addOpenSidebarCommand, openSidebarView } from "../../../kit-obsidian/sidebar-view";
import { mainMarkdownView } from "../../../kit-obsidian/main-markdown-view";
import { loadModel } from "../viewer/loaders";
import { Viewport } from "../viewer/viewport";
import type { HostBaseDeps } from "./viewer-host";
import { cliState, shapesCliActions } from "./cli";
import { createShapesHistory } from "./history";
import { findFloorplanSource, floorplanFile, floorplanToModel } from "./floorplan";
import { registerCliActions } from "../../../kit-obsidian/cli-actions";
import { anchorTarget } from "../../../kit-obsidian/panel-accept";

/** Was die App am Plugin-Objekt sichtbar macht: der Einstellungs-Tab, die Tests und der GUI-Smoke des Plugins greifen darüber zu (Naht statt `extends Plugin`). */
export interface ThreeDCodeblocksSeam {
  settings: PluginSettings;
  readonly active: ActiveViewport;
  llm: LlmConnection;
  readonly llmVision: LlmConnection;
  promptHost: ShapesPanelHost;
  saveSettings(): Promise<void>;
  openPromptPanel(target?: PanelTarget): Promise<void>;
  syncAllToolbars(): void;
  /** Zeichnet in jedem offenen Prompt-Fenster die Wege und den Verlauf-Knopf neu. */
  refreshPromptAccept(): void;
}

export type ThreeDCodeblocksPlugin = Plugin & ThreeDCodeblocksSeam;

export class ThreeDCodeblocksApp {
  settings: PluginSettings = DEFAULT_SETTINGS;
  private history!: ReturnType<typeof createShapesHistory>;
  /** Die Verbindung für Läufe mit Bild; ihre Modelle zeigt die Zeile „Modell für Läufe mit Bild“. */
  llmVision!: LlmConnection;
  private images!: PromptImages;

  // Alle Views (Block, gltf-Block, Embed, FileView) — bekommen `modify` und Theme-Wechsel.
  private readonly views = new Set<TrackedView>();
  private readonly contexts = createContextBudget({
    limit: () => this.settings.maxContexts,
    now: () => Date.now(),
    onReleaseError: (e) => console.error("3d-codeblocks: releasing a viewport failed", e),
  });
  // Welcher Viewport zuletzt vom Nutzer bedient wurde — Sidebar/Toolbar (Task 10/11)
  // lesen und schreiben darueber, ohne den Block selbst zu kennen.
  readonly active = new ActiveViewport();
  /** Die LLM-Verbindung (Endpunkt-Quelle, Modelle, Anfragen, Einstellungs-Abschnitt). */
  llm!: LlmConnection;
  /** Der Halter des Prompt-Panels: Lauf, Sitzung und Entwurf, die das Schließen der Ansicht überstehen (K9). Entsteht in `onload`, endet in `onunload`. */
  promptHost!: ShapesPanelHost;

  private settingTab: SettingsTab | null = null;
  private unloaded = false;

  private markStore: MarkStore | null = null;
  private renderGuard: RenderGuard | null = null;

  constructor(readonly plugin: Plugin) {}

  private get app(): App {
    return this.plugin.app;
  }

  /** Die Verbindung für Bilder merkt sich ihren Endpunkt selbst. Neu auflösen meldet einer offenen Einstellungsseite den Wechsel. */
  private reconnectImages(): void {
    this.llmVision.invalidate();
    void this.llmVision.resolve().catch(() => undefined);
  }

  /** Die gemerkte Auflösung verwerfen und neu auflösen: erst danach nennt die Modellzeile eines offenen Panels das richtige Modell. */
  private reconnectModel(): void {
    this.llm.invalidate();
    this.reconnectImages();
    void this.llm.resolve().catch(() => undefined).then(() => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PROMPT)) {
        if (leaf.view instanceof PromptPanelView) leaf.view.reloadModels();
      }
    });
  }

  /** data.json kam von außen (Sync): derselbe Prüfweg wie beim Start; abhängige Zustände und der Einstellungs-Tab ziehen nach. */
  reloadSettings(data: Record<string, unknown>): void {
    const loaded = loadSettings(data);
    if (loaded.dropped.length > 0) console.warn("[three-d-codeblocks] unreadable settings ignored:", loaded.dropped);
    Object.assign(this.settings, loaded.settings);
    // Ohne Wahl fehlt das Feld: eine am anderen Gerät zurückgenommene bliebe sonst stehen.
    if (loaded.settings.functions === undefined) delete this.settings.functions;
    this.reconnectModel();
    this.refreshPromptPanels();
    this.settingTab?.update();
  }

  async load(): Promise<void> {
    // Die Sprache vor allem, was Texte zeichnet (Befehle, Ansichten, Einstellungen); sie folgt der Obsidian-Oberfläche.
    initPluginLanguage();
    const stored: unknown = await this.plugin.loadData();
    const loaded = loadSettings(stored);
    this.settings = loaded.settings;
    if (loaded.dropped.length > 0) {
      console.warn("[three-d-codeblocks] unreadable settings ignored:", loaded.dropped);
      new Notice(t("notice.settingsDropped", loaded.dropped.join(", ")));
    }
    // Das globale Modell-Feld ist weg, jede Zeile traegt ihr Modell: `loadSettings` fuellt es einmal in die Zeilen ohne
    // Modell und verwirft den Altschluessel. Gespeichert wird nur, wenn er noch da war; eine geleerte Zeile bleibt leer.
    if (typeof stored === "object" && stored !== null && "llmModel" in stored) await this.saveSettings();
    // Absturzmarken der Shader vor dem ersten Block lesen; je Vault eine Datenbank, ohne `appId` nur im Speicher.
    const appId = (this.app as unknown as { appId?: string }).appId;
    this.markStore = await (appId ? openMarkStore(`three-d-codeblocks-render-marks-${appId}`) : createMarkStore(null));
    this.renderGuard = createRenderGuard(this.markStore);
    const connect = (capability: "chat" | "vision"): LlmConnection => createLlmConnection({
      app: this.app,
      pluginId: this.plugin.manifest.id,
      caller: "3d-codeblocks",
      capability,
      mode: "structured",
      lang: () => getLang(),
      // Opt-in fuer den Anthropic-Transport: ohne ihn bleibt ein Claude-Eintrag des Managers fuer dieses Plugin unsichtbar. Mit ihm
      // geht der Prompt des Panels an Anthropic, sobald der Manager einen Claude-Eintrag zuerst liefert (Auswahl "Automatisch").
      transports: { anthropic: true },
      // Die Antwort traegt JSON in `content` (partsFromLlm): ein geschwaerzter, mehrzeiliger Wert muss
      // JSON-escapt zurueckkommen, sonst bricht der Parser (MIGRATION 0.51.2).
      restoreContent: "json",
      getSettings: () => ({
        endpoints: this.settings.endpoints,
        choice: this.settings.endpointChoice,
        request: this.settings.request,
      }),
      // Patch ZUERST uebernehmen, dann speichern — die Verbindung prueft das (MIGRATION 0.49.0).
      persist: (patch) => {
        if (patch.endpoints !== undefined) this.settings.endpoints = patch.endpoints;
        if (patch.choice !== undefined) this.settings.endpointChoice = patch.choice;
        if (patch.request !== undefined) this.settings.request = patch.request;
        // Ohne das ginge ein Bild nach dem Wechsel noch an den alten Endpunkt.
        if (capability === "chat" && (patch.endpoints !== undefined || patch.choice !== undefined)) this.reconnectImages();
        // Modell, Endpunkt oder Denkstufe haben sich geaendert (auch im Einstellungen-Tab): die Modellzeile des Panels zieht nach.
        this.refreshPromptPanels();
        // Unverpackt zurueckgeben: das Kit macht aus einem abgelehnten Speichern eine Notice
        // (MIGRATION 0.49.0 Schritt 2); ein Catch hier liesse einen Schreibfehler wie Erfolg aussehen.
        return this.saveSettings();
      },
    });
    this.llm = connect("chat");
    // Mit Bild braucht die Anfrage ein Modell, das Bilder liest; der reine Textweg (und seine Messung) bleibt, wie er ist.
    this.llmVision = connect("vision");
    this.images = createPromptImages({ caller: "3d-codeblocks", sketchHost: kitSketchHost() });

    this.history = createShapesHistory({ app: this.app, pluginId: this.plugin.manifest.id, folder: () => this.settings.historyFolder, keep: () => this.settings.historyKeep, readTarget: (target) => readShapesTarget(this.acceptEnv(), target) });
    this.promptHost = createPromptPanelHost<PanelState>({
      plugin: this.plugin,
      name: PANEL_TEXTS.title,
      open: () => { void this.openPromptPanel(); },
      statusBar: () => this.settings.showStatusBar,
      lang: getLang(),
      fresh: (target) => ({ target, rounds: clearRounds(), startText: null }),
      run: this.history.wrapRun(createShapesRun({
        llm: this.llm,
        readTargetText: (target) => readShapesTarget(this.acceptEnv(), target),
        image: { llm: withFunctionModel(this.llmVision, FUNCTION_IMAGE, () => this.settings.functions), dataUrls: () => this.images.dataUrls() },
        lockedPrefixes: () => parseLockedPrefixes(this.settings.lockedNodePrefixes),
      })),
      model: () => {
        const source = this.llm.source();
        return source.sentModel || source.model;
      },
      strings: promptPanelStrings(),
    }, INITIAL_PANEL);
    this.settingTab = new SettingsTab(this.app, this.plugin as ThreeDCodeblocksPlugin);
    this.plugin.addSettingTab(this.settingTab);
    // Der Manager kommt, geht oder wechselt den Endpunkt: frisch aufloesen, die Modellzeile eines offenen Panels laedt ihre Liste neu.
    this.plugin.register(onEndpointManagerChanged(this.app, () => { this.reconnectModel(); }));

    // `active` gehoert seit Task 12 mit dazu — Embed und FileView brauchen es, um sich
    // bei Interaktion als aktiven Viewport zu melden; ModelBlock/GltfBlock nehmen
    // einfach nur weniger von diesem Objekt.
    // `editIo`/`confirmDiscard` ebenfalls seit Task 12 hier drin, statt nur beim
    // Codeblock: Embed und FileView bekommen (ueber die Sidebar) denselben
    // EditCoordinator wie der Codeblock — dieselben Instanzen, kein Doppelbau.
    const editIo = vaultEditIo(this.app);
    // Kit-Dialog statt eigener Fassung: die lokale hatte den destruktiven Knopf LINKS
    // (UI-STANDARD §2 verlangt Abbrechen links, Bestaetigen rechts). `warning` ist Default
    // true und markiert "Discard" als destruktiv.
    const confirmDiscard = () =>
      confirmAction(this.app, {
        message: t("confirm.discardEdits"),
        confirmLabel: t("confirm.discard"),
        cancelLabel: t("confirm.keepEditing"),
      });
    const hostDeps: HostBaseDeps & {
      active: ActiveViewport;
      editIo: ReturnType<typeof vaultEditIo>;
      confirmDiscard: () => Promise<boolean>;
      snapshotBeforeWrite: (path: string, text: string) => Promise<boolean>;
      snapshotModel: (path: string, content: { text: string } | { data: ArrayBuffer }) => Promise<boolean>;
      alive: () => boolean;
    } = {
      settings: () => this.settings,
      factory: {
        create: (options) => new Viewport(options),
        isWebGLAvailable: () => isWebGlAvailable(() => createEl("canvas")),
      },
      budget: this.contexts,
      loadModel,
      readColors: readSceneColors,
      active: this.active,
      editIo,
      confirmDiscard,
      snapshotModel: (path, content) => snapshotModel(this.app, this.plugin.manifest.id, path, content),
      alive: () => !this.unloaded,
      snapshotBeforeWrite: async (path, text) => {
        const r = await snapshotFile(this.app, { pluginId: this.plugin.manifest.id, path, content: await withDiskBom(this.app, path, text) });
        if (!r.ok) console.warn("[three-d-codeblocks] version before saving moves not saved:", path, r.message);
        return r.ok;
      },
    };

    // ```3d file: — Datei-Verweis mit Titel/Höhe (mehrere pro Notiz).
    this.plugin.registerMarkdownCodeBlockProcessor(
      "3d",
      (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        const block = new ModelBlock(el, source, ctx.sourcePath, {
          ...hostDeps,
          app: this.app,
          openInPanel: (target) => void this.openPromptPanel(target),
          writePorts: obsidianWritePorts(this.app),
          confirmClearView: () =>
            confirmAction(this.app, {
              message: t("confirm.clearView"),
              confirmLabel: t("act.clearView"),
              cancelLabel: t("confirm.cancel"),
            }),
          sectionInfo: () => {
            const info = ctx.getSectionInfo(el);
            return info ? { lineStart: info.lineStart, lineEnd: info.lineEnd, text: info.text } : null;
          },
          panelVisible: () => this.panelVisible(),
        });
        this.track(block);
        ctx.addChild(block);
      },
    );

    // ```gltf — glTF-JSON direkt im Block.
    this.plugin.registerMarkdownCodeBlockProcessor(
      "gltf",
      (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        const block = new GltfBlock(el, source, hostDeps);
        this.track(block);
        ctx.addChild(block);
      },
    );

    // ```shapes — die DSL direkt im Block (Spec Modell per Prompt § 3). Eigenes try:
    // belegt ein fremdes Plugin die Sprache, faellt nur dieser Weg aus, nicht das Plugin.
    try {
      this.plugin.registerMarkdownCodeBlockProcessor(
        "shapes",
        (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
          // Beim Klick gelesen (nicht beim Rendern): ein Block, der durch Tippen darueber wandert, meldet neue Zeilen.
          const sectionInfo = () => {
            const info = ctx.getSectionInfo(el);
            return info ? { lineStart: info.lineStart, lineEnd: info.lineEnd, text: info.text } : null;
          };
          const block = new GltfBlock(
            el,
            source,
            {
              ...hostDeps,
              writePorts: obsidianWritePorts(this.app),
              sourcePath: ctx.sourcePath,
              sectionInfo,
              openInPanel: (target) => void this.openPromptPanel(target),
              moveToFile: () => {
                const info = sectionInfo();
                if (!info) return;
                void convertBlockAt(this.convertEnv(), ctx.sourcePath, info.lineStart, info.lineEnd, source, info.text);
              },
            },
            "shapes",
          );
          this.track(block);
          ctx.addChild(block);
        },
      );
    } catch (error) {
      console.warn("[three-d-codeblocks] ```shapes code blocks unavailable:", error);
      new Notice(t("notice.shapesUnavailable"));
    }

    // ```shader``` und `.glsl`/`.frag` (Einbettung, Dateiansicht): Standbild zuerst, Bewegung nur per Knopf.
    const shaderDeps: ShaderViewDeps = {
      budget: hostDeps.budget,
      guard: () => this.renderGuard,
      createRunner: (canvas) => ShaderRunner.create(canvas),
      defaultHeight: () => this.settings.defaultHeight,
    };
    try {
      this.plugin.registerMarkdownCodeBlockProcessor(SHADER_LANG, (source, el, ctx) => {
        ctx.addChild(new ShaderBlock(el, source, shaderDeps));
      });
    } catch (error) {
      console.warn("[three-d-codeblocks] ```shader code blocks unavailable:", error);
    }
    const unregisterShaderEmbeds = registerShaderEmbeds(this.app, shaderDeps);
    if (unregisterShaderEmbeds) this.plugin.register(unregisterShaderEmbeds);
    // Ein Stand vor dem Tippen, für `.shapes` und Shader-Dateien derselbe Weg; ein Fehlschlag wird gesagt und beim Weitertippen neu versucht.
    const beforeTyping = createTypingStand<TFile>({
      save: async ({ path }, text) => {
        const r = await snapshotFile(this.app, { pluginId: this.plugin.manifest.id, path, content: await withDiskBom(this.app, path, text) });
        if (!r.ok) new Notice(t("notice.typingStandFailed", path, r.message), 10000);
        return r.ok;
      },
    });
    this.plugin.registerView(VIEW_TYPE_SHADER, (leaf: WorkspaceLeaf) => new ShaderFileView(leaf, { ...shaderDeps, beforeTyping }));
    claimExtensions(this.plugin, [...SHADER_EXTENSIONS], VIEW_TYPE_SHADER, (_extension, error) => {
      console.warn("[three-d-codeblocks] .glsl files unavailable:", error);
    });

    // ![[datei.gltf]] — Embed in einer Notiz über die (inoffizielle) embedRegistry.
    // Fehlt die API in einer künftigen Obsidian-Version, laufen die anderen drei Wege
    // weiter; nur Embeds entfallen dann.
    const unregisterEmbeds = registerModelEmbeds(this.app, { ...hostDeps, app: this.app }, (view) =>
      this.track(view),
    );
    if (unregisterEmbeds) {
      this.plugin.register(unregisterEmbeds);
    } else {
      // Sichtbar machen (statt still): dann ist im Smoke sofort klar, ob Embeds fehlen,
      // weil die API weg ist — oder aus einem anderen Grund.
      console.warn("[three-d-codeblocks] embedRegistry unavailable — ![[…]] embeds disabled.");
      new Notice(t("notice.embedsUnavailable"));
    }

    // Datei anklicken → 3D-View im ganzen Pane. `track` wie bei Block/Embed: die
    // FileView ist ein vollwertiger Edit-Ort und braucht dasselbe `modify`-Abo, sonst
    // wird eine dort laufende Edit-Session bei der ersten Regenerierung stale
    // (Whole-Branch-Review, Finding 2). `track()` meldet sie ueber `view.register()`
    // beim Entladen des Leafs auch wieder ab.
    this.plugin.registerView(VIEW_TYPE_3D, (leaf: WorkspaceLeaf) => {
      const view = new ModelFileView(leaf, hostDeps);
      this.track(view);
      return view;
    });
    claimExtensions(this.plugin, [...MODEL_FILE_EXTENSIONS], VIEW_TYPE_3D, (extension, error) => {
      console.warn(`[three-d-codeblocks] .${extension} files unavailable:`, error);
    });
    // `.shapes` bekommt die eigene Dateiansicht (Text + Modell), nicht die ModelFileView.
    this.plugin.registerView(VIEW_TYPE_SHAPES, (leaf: WorkspaceLeaf) => {
      const view = new ShapesFileView(leaf, {
        ...hostDeps,
        createEditor: (parent, opts) => new SourceEditor(parent, opts),
        beforeTyping,
      });
      this.track(view);
      return view;
    });
    // Versionen (Spec § 5.3): jedes Übernehmen sichert den Stand selbst (Kit-Rahmen); dazu der Befehl und der Umzug beim Umbenennen.
    addSnapshotBrowserCommand(this.plugin, { pluginId: this.plugin.manifest.id, strings: { lang: getLang() } });
    // Stände der `name.edit.*`-Dateien liegen in einem eigenen Baum (`model-snapshots.ts`), den der Kit-Befehl nicht zeigt.
    this.plugin.addCommand({
      id: "model-versions",
      name: t("cmd.modelVersions"),
      checkCallback: (checking) => {
        const path = this.app.workspace.getActiveFile()?.path;
        const target = path === undefined ? null : editTargetPath(path);
        if (!target) return false;
        if (!checking) openSnapshotBrowser(this.app, modelBrowserOptions(this.plugin.manifest.id, target.path));
        return true;
      },
    });
    // Den Baum der Plugin-Kennung hängt `addSnapshotBrowserCommand` schon an das Umbenennen; hier der zweite Baum mit den `name.edit.*`-Dateien.
    followSnapshotRenames(this.plugin, modelSnapshotId(this.plugin.manifest.id));
    // `.shapes` getrennt: haelt ein anderes Plugin die Endung, wirft Obsidian — dann
    // sollen wenigstens glTF/GLB/STL weiter in der 3D-Ansicht aufgehen.
    claimExtensions(this.plugin, ["shapes"], VIEW_TYPE_SHAPES, (_extension, error) => {
      console.warn("[three-d-codeblocks] .shapes files unavailable:", error);
      new Notice(t("notice.shapesFilesUnavailable"));
    });

    // Rechte Leiste: Presets/Save/Clear/Fit fuer den zuletzt bedienten Viewport.
    this.plugin.registerView(
      VIEW_TYPE_3D_CONTROLS,
      (leaf: WorkspaceLeaf) => new ControlPanelView(leaf, this.active),
    );

    // Prompt-Panel (Spec Modell per Prompt § 6): ein Frontend fuer Erzeugen und Aendern.
    this.plugin.registerView(
      VIEW_TYPE_PROMPT,
      (leaf: WorkspaceLeaf) =>
        new PromptPanelView(leaf, {
          ...hostDeps,
          host: this.promptHost,
          llm: this.llm,
          thinking: {
            family: () => this.llm.source().family,
            backend: () => this.llm.source().backend,
            current: () => thinkingFor(this.settings.request, "structured", this.llm.thinkingContext()),
            onLevel: () => onLevelFor(this.settings.request, "structured"),
            // Das Panel baut die Modellzeile des Kit (`inModelBar`), die eine Stufenwahl selbst zeigt; der Schalter `levelPickerInChat` wirkt hier nie und steht auch nicht in den Einstellungen.
            levelPicker: () => false,
            // Dieselbe Schreibregel wie die Einstellungen (Kit `withThinkingLevel`): die Stufe wird auch als Ein-Stufe gemerkt.
            setLevel: async (level: ThinkingLevel) => {
              this.settings.request = withThinkingLevel(this.settings.request, "structured", level, this.llm.thinkingContext());
              await this.saveSettings();
              this.refreshPromptPanels();
            },
          },
          readTargetText: (target) => readShapesTarget(this.acceptEnv(), target),
          // Kit `openPluginSettings` (interne API, Formprüfung, wirft nie); klappt es nicht, sagt eine Notice, wo die Einstellungen stehen.
          openSettings: () => {
            if (!openPluginSettings(this.app, this.plugin.manifest.id)) new Notice(PANEL_TEXTS.settingsFallback);
          },
          accept: this.acceptEnv(),
          history: this.history.step,
          images: this.images.step,
          // Ein gespeichertes "ask" (frueher: Dialog) gilt als Standard dieses Plugins, "block".
          primaryWay: () => (this.settings.acceptAs === "file" ? "file" : "block"),
          pluginId: this.plugin.manifest.id,
        }),
    );
    addOpenSidebarCommand(this.plugin, { id: "open-prompt-panel", lang: getLang(), open: () => void this.openPromptPanel({ kind: "new" }) });
    this.plugin.addCommand({
      id: "open-prompt-history",
      name: t("cmd.openHistory"),
      checkCallback: (checking) => {
        // Aufbewahrung 0 heißt aus: dann gibt es den Befehl nicht.
        if (this.settings.historyKeep <= 0) return false;
        if (!checking) void this.openHistory();
        return true;
      },
    });
    this.plugin.addCommand({
      id: "edit-in-prompt-panel",
      name: t("cmd.editInPrompt"),
      checkCallback: (checking) => {
        const target = this.active.get()?.shapesTarget?.() ?? null;
        if (!target) return false;
        if (!checking) void this.openPromptPanel(target);
        return true;
      },
    });
    // Das Panel folgt dem zuletzt bedienten Modell (Spec § 2 Nr. 5).
    this.plugin.register(
      this.active.subscribe((controller) => {
        // Ohne Controller (nichts bedient) bleibt das Ziel, wie es ist: ein frisches Panel hat ohnehin „neu“.
        if (!controller) return;
        const other: PanelTarget = { kind: "other", label: controller.label() };
        const target: PanelTarget = controller.shapesTarget?.() ?? other;
        // Direkt an den Halter, auch wenn die Ansicht zu ist (K9 Review Focus 4): beim Öffnen steht das Ziel, oder „festgehalten“, wenn Runden offen sind.
        if (target.kind !== "block") this.promptHost.offer(target);
        else void anchorTarget(obsidianWritePorts(this.app), target).then((placed) => { if (this.active.get() === controller) this.promptHost.offer(placed ?? other); });
      }),
    );

    this.plugin.addCommand({
      id: "open-controls",
      name: t("cmd.openControls"),
      // Kit `openSidebarView`: vorhandenes Blatt bleibt, sonst rechte Leiste (Rückfall Tab), danach `revealLeaf` (klappt die Leiste auf).
      callback: async () => {
        await openSidebarView(this.app.workspace, VIEW_TYPE_3D_CONTROLS);
      },
    });

    // Dieselben drei Aktionen wie Sidebar/Toolbar, aber per Befehlspalette — ohne
    // aktives Modell gibt es nichts zu tun, dann nur die Meldung statt eines Fehlers.
    const withActive = (run: (controller: ViewportController) => void) => () => {
      const controller = this.active.get();
      if (!controller) {
        new Notice(t("notice.noActive"));
        return;
      }
      run(controller);
    };

    this.plugin.addCommand({
      id: "save-view",
      name: t("cmd.saveView"),
      callback: withActive((controller) => {
        const spec = controller.getView();
        if (spec !== null) void controller.save(spec);
      }),
    });

    this.plugin.addCommand({
      id: "clear-view",
      name: t("cmd.clearView"),
      callback: withActive((controller) => void controller.save(null)),
    });

    this.plugin.addCommand({
      id: "save-view-as-image",
      name: t("cmd.saveImage"),
      callback: withActive((controller) => void saveViewAsImage(this.app, controller)),
    });

    this.plugin.addCommand({
      id: "fit-view",
      name: t("cmd.fit"),
      callback: withActive((controller) => controller.applyView(null)),
    });

    this.plugin.addCommand({
      id: "export-shapes-gltf",
      name: t("cmd.exportGltf"),
      callback: () =>
        void exportShapesAsGltf(this.app, (message) =>
          confirmAction(this.app, { message, confirmLabel: t("confirm.overwrite"), cancelLabel: t("confirm.cancel") }),
        ),
    });

    // Umwandeln ```shapes-Block <-> .shapes-Datei. checkCallback/Menue fragen nur billig und ohne
    // Nebenwirkung; die Ablehnungsgruende meldet der Befehl selbst als Notice.
    this.plugin.addCommand({
      id: "floorplan-to-model",
      name: t("cmd.floorplan"),
      checkCallback: (checking) => {
        const source = findFloorplanSource(this.app);
        if (source === null) return false;
        if (!checking) void floorplanToModel(this.app, source);
        return true;
      },
    });
    this.plugin.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "svg") return;
        menu.addItem((item) => item.setTitle(t("cmd.floorplan")).setIcon("box").onClick(() => { void floorplanToModel(this.app, floorplanFile(this.app, file)); }));
      }),
    );

    const convertEnv = () => this.convertEnv();
    this.plugin.addCommand({
      id: "convert-shapes-block-to-file",
      name: t("cmd.blockToFile"),
      checkCallback: (checking) => {
        if (!canConvertBlockToFile(this.app)) return false;
        if (!checking) void convertBlockToFile(convertEnv());
        return true;
      },
    });
    this.plugin.addCommand({
      id: "convert-shapes-file-to-block",
      name: t("cmd.fileToBlock"),
      checkCallback: (checking) => {
        if (!canConvertFileToBlock(this.app)) return false;
        if (!checking) void convertFileToBlock(convertEnv());
        return true;
      },
    });
    this.plugin.registerEvent(
      this.app.workspace.on("editor-menu", (menu) => {
        if (canConvertBlockToFile(this.app)) {
          menu.addItem((item) => item.setTitle(t("menu.blockToFile")).setIcon("file-output").onClick(() => void convertBlockToFile(convertEnv())));
        }
        if (canConvertFileToBlock(this.app)) {
          menu.addItem((item) => item.setTitle(t("menu.fileToBlock")).setIcon("file-input").onClick(() => void convertFileToBlock(convertEnv())));
        }
      }),
    );

    // Die Befehle am Obsidian-CLI (`three-d-codeblocks:status` und die Aktionen aus `obsidian/cli.ts`); in einer App ohne die API nichts.
    registerCliActions(this.plugin, shapesCliActions(), { state: () => cliState(this.app, this.settings) });

    // Regenerierte Dateien (gleicher Pfad, neuer Inhalt) sollen ohne Neustart neu laden.
    this.plugin.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile)) return;
        for (const view of this.views) void view.onFileModified(file);
      }),
    );

    // Entsteht/verschwindet eine `.edit.`-Datei, muss der "Unapplied edits"-Badge
    // sofort nachziehen — `modify` allein reicht nicht: der erste Save ERZEUGT die
    // Datei (`create`), Verwerfen im Datei-Explorer LOESCHT sie (`delete`). Ohne
    // diese drei Abos erschiene der Hinweis erst, wenn der Block aus einem anderen
    // Grund neu zeichnet. Bewusst ohne Pfadfilter: der Badge-Zustand ist pro View
    // billig (ein `getAbstractFileByPath`), und ein `rename` kann jede der beiden
    // Seiten (Original wie Edit-Datei) betreffen.
    //
    // Drei einzelne Abos statt einer Schleife ueber die Event-Namen: `vault.on` ist
    // pro Event getypt (`rename` hat einen zweiten Parameter), eine Union als
    // Event-Name trifft keine der Ueberladungen.
    const syncBadges = () => {
      for (const view of this.views) view.syncBadge?.();
    };
    this.plugin.registerEvent(this.app.vault.on("create", syncBadges));
    this.plugin.registerEvent(this.app.vault.on("delete", syncBadges));
    this.plugin.registerEvent(this.app.vault.on("rename", syncBadges));

    // Theme-Wechsel: Hintergrund und STL-Material folgen sofort.
    this.plugin.registerEvent(
      this.app.workspace.on("css-change", () => {
        for (const view of this.views) view.refreshColors();
      }),
    );

    // Sidebar auf/zu (oder sonst ein Layout-Wechsel) aendert `panelVisible()` — ohne
    // dieses Nachziehen bliebe die Hover-Leiste stehen, nachdem die Sidebar geoeffnet
    // wurde, bis der Block aus einem anderen Grund neu zeichnet.
    this.plugin.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.refreshPromptAccept();
      }),
    );
    this.plugin.registerEvent(this.app.workspace.on("layout-change", () => { this.syncAllToolbars(); this.refreshPromptAccept(); }));

    // `layout-change` allein reicht NICHT: es feuert, wenn Blaetter entstehen oder
    // verschwinden — nicht, wenn der Nutzer eine Seitenleiste bloss ein- oder
    // ausklappt. Genau das ist aber der Auslöser, auf den die Ausweich-Leiste
    // reagieren muss. `resize` deckt es ab ("a WorkspaceItem is resized OR the
    // workspace layout has changed", seit 0.9.7). Im GUI-Smoke war die Leiste
    // deshalb nach dem ersten Aufklappen dauerhaft verschwunden.
    //
    // `resize` feuert beim Ziehen einer Pane-Grenze sehr haeufig — deshalb ist
    // `syncToolbar()` ohne `force` idempotent und macht hier nichts, solange sich
    // die Sichtbarkeit nicht wirklich aendert.
    this.plugin.registerEvent(this.app.workspace.on("resize", () => this.syncAllToolbars()));
  }

  unload(): void {
    this.unloaded = true;
    this.renderGuard?.dispose();
    this.markStore?.close();
    // Bricht einen laufenden Lauf des Prompt-Panels ab, verwirft die Sitzung und hängt den Statusleisten-Eintrag ab (ein spätes Ergebnis ändert danach nichts).
    this.promptHost?.destroy();
    // Verwirft die Modell-Listen eines evtl. noch offenen Settings-Tabs.
    this.llm?.hideSettings();
    // three setzt beim Laden einen globalen Marker (window.__THREE__). Obsidian räumt
    // Globals beim Plugin-Reload (disable/enable) nicht auf → beim Wiedereinschalten
    // warnt three „Multiple instances of Three.js". Marker hier entfernen, damit ein
    // Reload sauber ist. (Bei normalem Laden beim Start tritt die Warnung nicht auf.)
    const w = window as unknown as { __THREE__?: unknown };
    if (w.__THREE__ !== undefined) delete w.__THREE__;
  }

  async saveSettings(): Promise<void> {
    await this.plugin.saveData(this.settings);
    // "Auto-rotate" wirkt sofort auf offene Viewports — im Smoke #5 schien das
    // Toggle wirkungslos, weil nur NEUE Viewports den Wert lasen.
    for (const view of this.views) {
      view.refreshAutoRotate?.();
      view.refreshLighting?.();
    }
  }

  /** Die zuletzt bediente Notiz (das Panel in der Seitenleiste hat beim Übernehmen den Fokus): Kit `mainMarkdownView`, `getMostRecentLeaf()` ohne Argument
   *  sieht auch Popouts; der gemerkte Rückfall entfällt (obsidian-kit MIGRATION § 0.112.0 Punkt 6). */
  private lastEditor(): MarkdownView | null {
    return mainMarkdownView(this.app)?.view ?? null;
  }

  private acceptEnv(): ReturnType<typeof buildAcceptEnv> {
    return buildAcceptEnv({ app: this.app, ports: obsidianWritePorts(this.app), lastEditor: () => this.lastEditor() });
  }

  private convertEnv() {
    return { app: this.app, ports: obsidianWritePorts(this.app), notice: (m: string) => { new Notice(m); } };
  }

  /** Die Sperrgründe der Schreibwege des Prompt-Panels („Open a note first“, Lesemodus) folgen der zuletzt bedienten Notiz. */
  refreshPromptAccept(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PROMPT)) {
      if (leaf.view instanceof PromptPanelView) leaf.view.refreshAccept();
    }
  }

  /** Zeichnet die Modellzeile jedes offenen Prompt-Panels aus dem Zustand neu (ohne Abruf). */
  private refreshPromptPanels(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_PROMPT)) {
      if (leaf.view instanceof PromptPanelView) leaf.view.refreshModelBar();
    }
  }

  /** Das Fenster öffnen (Ziel bleibt) und darin die vergangenen Aufträge zeigen. */
  private async openHistory(): Promise<void> {
    await this.openPromptPanel();
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE_PROMPT)[0]?.view;
    if (view instanceof PromptPanelView) view.openHistory();
  }

  /** Das Prompt-Panel in der rechten Leiste öffnen (oder zeigen) und ihm das Ziel geben. Ist die View nicht registriert, meldet eine Notice das, statt ein leeres Blatt anzulegen.
   *  `target` fehlt, wenn nur das Fenster geöffnet wird (Klick auf den Eintrag der Statusleiste): dann bleibt das Ziel des Halters, wie es ist. */
  async openPromptPanel(target?: PanelTarget): Promise<void> {
    if (target?.kind === "block") {
      const placed = await anchorTarget(obsidianWritePorts(this.app), target);
      if (placed === null) {
        new Notice(t("block.ambiguous"));
        return;
      }
      target = placed;
    }
    const workspace = this.app.workspace;
    const unavailable = () => new Notice(PANEL_TEXTS.unavailable);
    // Intern, aber lesbar: ohne registrierten Typ legt setViewState ein leeres Blatt an, statt zu werfen.
    const registry = (this.app as unknown as { viewRegistry?: { viewByType?: Record<string, unknown> } }).viewRegistry?.viewByType;
    // registerView laeuft unbedingt in onload; nur verweigern, wenn die Registry lesbar ist und den Typ NICHT kennt
    // (setViewState legte sonst ein leeres Blatt an). Eine fehlende interne Registry ist kein Grund zu verweigern.
    if (registry && !(VIEW_TYPE_PROMPT in registry)) {
      unavailable();
      return;
    }
    try {
      // Kit `openSidebarView` (vorhandenes Blatt bleibt, sonst rechte Leiste, Rückfall Tab, dann `revealLeaf`).
      const leaf = await openSidebarView(workspace, VIEW_TYPE_PROMPT);
      if (!leaf) {
        unavailable();
        return;
      }
      if (target !== undefined) this.promptHost.offer(target);
    } catch (error) {
      console.warn("[three-d-codeblocks] could not open the prompt panel:", error);
      unavailable();
    }
  }

  /** View für `modify`/Theme registrieren und beim Entladen wieder abmelden. */
  private track(view: TrackedView): void {
    this.views.add(view);
    view.register(() => this.views.delete(view));
  }

  /** Alle Hover-Toolbars neu aufbauen — bei Layout-Wechseln (s. o.) UND wenn sich
      "Controls placement" in den Einstellungen aendert, damit die neue Wahl sofort
      auf bereits offene Bloecke wirkt statt erst nach einem Reload. */
  syncAllToolbars(): void {
    for (const view of this.views) view.syncToolbar?.();
  }

  /** Ob die Sidebar (Task 10) gerade offen ist — entscheidet mit, ob ein Block
      seine Hover-Toolbar zeigt. Das Nachziehen bei Layout-Wechseln kommt in Task 13. */
  private panelVisible(): boolean {
    return isPanelVisible(this.app.workspace);
  }
}

/** Adapter-Praedikat, herausgeloest fuer einen direkten Test: ein Leaf allein reicht
    nicht. Sidebar-Leaves ueberleben in Obsidians Layout auch ueber Neustarts hinweg —
    auch wenn die rechte Leiste eingeklappt ist. Ohne die Collapsed-Pruefung galt die
    Sidebar nach dem ERSTEN Oeffnen fuer immer als "offen": `resolvePanelTarget("auto", true)`
    liefert dann dauerhaft `"panel"`, die Toolbar (die Ausweichloesung bei geschlossener
    Sidebar) erscheint nie wieder — waehrend das Panel selbst unsichtbar bleibt. Ergebnis:
    keine Bedienung mehr, in keiner der beiden Flaechen. */
export function isPanelVisible(workspace: {
  getLeavesOfType(viewType: string): unknown[];
  rightSplit: { collapsed: boolean };
}): boolean {
  return (
    workspace.getLeavesOfType(VIEW_TYPE_3D_CONTROLS).length > 0 && !workspace.rightSplit.collapsed
  );
}
