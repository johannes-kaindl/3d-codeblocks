// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/obsidian/shapes-file-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// `.shapes`-Datei als Text UND Modell (Spec Modell per Prompt § 5.1). Kit-`SourcePreviewView` (Unterklasse von `TextFileView`): Obsidian lädt, speichert verzögert und
// meldet externe Änderungen; die Basis hält Zeilenenden und BOM, speichert beim Schließen und lässt Eingaben nicht in die nächste Datei wandern.
// Die ModelFileView bleibt für glTF/GLB/STL zuständig; sie ist eine Lese-Ansicht mit Edit-Modus für Generator-Dateien, diese hier ist ein Editor für eine Quelle.
import { Notice, Scope, type TFile, type WorkspaceLeaf } from "obsidian";
import { SourcePreviewView, type SourceEditor as KitSourceEditor, type SourcePreviewPane } from "../../../kit-obsidian/source-preview-view";
import { applyLfEdit, toLf } from "../../../kit/lf-edit";
import type { ActiveViewport, ViewportController } from "../core/active-viewport";
import type { PanelTarget } from "../core/shapes/panel-state";
import { parseShapes } from "../core/shapes/parse";
import { buildBox } from "./render-box";
import { readOnlyController } from "./read-only-controller";
import { NotSaved, ShapeHandles } from "./shape-handles";
import type { IssueLine, SourceEditorLike, SourceEditorOptions } from "./source-editor";
import type { TrackedView } from "./tracked-view";
import { buildActionBar, buildToolbar } from "./viewport-toolbar";
import { ViewerHost, wrapBudgetWithActive, type HostBaseDeps } from "./viewer-host";
import { getLang, t } from "../strings";

export const VIEW_TYPE_SHAPES = "tdcb-shapes-file";
/** Tipp-Pause, nach der das Modell neu gerendert wird (Spec § 5.1). */
const RERENDER_DELAY_MS = 300;

export interface ShapesFileViewDeps extends HostBaseDeps {
  active: ActiveViewport;
  createEditor: (parent: HTMLElement, opts: SourceEditorOptions) => SourceEditorLike;
  openInPanel?: (target: PanelTarget) => void;
  /** Stand vor dem Tippen sichern (`file-snapshot`); ein Fehlschlag meldet sich selbst, das Tippen läuft weiter. */
  snapshotTyping?: (path: string, text: string) => Promise<void>;
  now?: () => number;
  /** Stand vor dem Speichern gezogener Teile; `false` = nicht gesichert, dann wird nicht geschrieben. */
  snapshotBeforeWrite?: (path: string, text: string) => Promise<boolean>;
  confirmDiscard?: () => Promise<boolean>;
}

/** Beim Tippen höchstens alle zehn Minuten ein Stand (Spec Modell per Prompt § 5.3). */
const TYPING_SNAPSHOT_MS = 10 * 60_000;

export class ShapesFileView extends SourcePreviewView implements TrackedView {
  private summaryEl: HTMLElement | null = null;
  private host: ViewerHost | null = null;
  private code: SourceEditorLike | null = null;
  private readonly snapshotAt = new Map<string, number>();
  private handles: ShapeHandles | null = null;
  private bar: HTMLElement | null = null;
  private viewportEl: HTMLElement | null = null;
  /** Datei und Text des fertig gezeichneten Modells (`null`, solange gezeichnet wird): nur darauf darf gezogen werden. */
  private rendered: string | null = null;
  private drawing: Promise<void> = Promise.resolve();
  /** Getipptes, das noch nicht auf der Platte ist (dann ist die Platte zu Recht aelter). */
  private unsaved = false;
  /** Ersetzt den Text wie eine Eingabe (Editor, `data`, `requestSave`). */
  private replaceText: ((text: string) => void) | null = null;

  readonly controller: ViewportController = {
    ...readOnlyController(
      () => this.host,
      () => this.file?.path ?? t("view.shapesModel"),
    ),
    shapesTarget: () => this.target(),
    editPanel: () => this.handles?.uiModel() ?? null,
  };

  constructor(
    leaf: WorkspaceLeaf,
    private readonly deps: ShapesFileViewDeps,
  ) {
    super(leaf, {
      labels: { group: t("sv.view"), source: t("sv.text"), preview: t("sv.model"), split: t("sv.split") },
      saveFailed: t("sv.saveFailed"),
      rerenderMs: RERENDER_DELAY_MS,
    });
    // Obsidian fängt Mod+F ab, bevor der Editor die Taste sieht; ohne eigene Belegung geschieht nichts.
    this.scope = new Scope(this.app.scope);
    this.scope.register(["Mod"], "f", () => {
      if (this.mode === "preview") return;
      this.code?.openSearch();
      return false;
    });
  }

  private target(): PanelTarget | null {
    return this.file ? { kind: "file", path: this.file.path, label: this.file.basename } : null;
  }

  getViewType(): string {
    return VIEW_TYPE_SHAPES;
  }

  getIcon(): string {
    return "box";
  }

  getDisplayText(): string {
    return this.file?.basename ?? t("view.shapesModel");
  }

  override async onOpen(): Promise<void> {
    await super.onOpen();
    this.contentEl.addClass("tdcb-shapes-view");
  }

  override async onClose(): Promise<void> {
    this.deps.active.clearIf(this.controller);
    await super.onClose();
  }

  protected override buildToolbar(bar: HTMLElement): void {
    // Text statt nur Farbe/Tooltip: nennt die erste fehlerhafte Zeile, auch für Tastatur und Touch.
    this.summaryEl = bar.createDiv({ cls: "tdcb-shapes-summary", attr: { "aria-live": "polite" } });
  }

  /** CodeMirror kennt nur LF; Zeilenenden der Datei bleiben über `applyLfEdit` erhalten (wie das Kit-Textfeld). */
  protected override createEditor(parent: HTMLElement, onChange: (text: string) => void): KitSourceEditor {
    parent.addClass("tdcb-shapes-text");
    let loaded = "";
    let current = "";
    const code = this.deps.createEditor(parent, {
      ariaLabel: t("sv.text"),
      lang: getLang(),
      onChange: (lf) => {
        this.unsaved = true;
        this.keepStand(current);
        current = lf === toLf(loaded) ? loaded : applyLfEdit(current, lf);
        onChange(current);
      },
    });
    this.code = code;
    this.replaceText = (text) => {
      this.unsaved = true;
      current = text;
      code.applyExternalEdit(toLf(text));
      onChange(text);
    };
    return {
      setText: (text, clear) => {
        if (clear || text !== current) loaded = text;
        current = text;
        const next = toLf(text);
        if (clear) code.setValue(next);
        else if (code.getValue() !== next) code.applyExternalEdit(next);
      },
      focus: () => { code.focus(); },
      hasFocus: () => code.hasFocus(),
      destroy: () => {
        code.destroy();
        this.code = null;
        this.replaceText = null;
      },
    };
  }

  /** `before` ist der Text vor diesem Tastendruck; er ist der Stand, zu dem man zurückwill. */
  private keepStand(before: string): void {
    const path = this.file?.path;
    if (!path || !this.deps.snapshotTyping || before === "") return;
    const now = (this.deps.now ?? Date.now)();
    const last = this.snapshotAt.get(path);
    if (last !== undefined && now - last < TYPING_SNAPSHOT_MS) return;
    this.snapshotAt.set(path, now);
    void this.deps.snapshotTyping(path, before);
  }

  protected createPreview(parent: HTMLElement): SourcePreviewPane {
    parent.addClass("tdcb-shapes-model");
    const parts = buildBox(parent, { fill: true });
    this.viewportEl = parts.viewport;
    const host = new ViewerHost(parts.stage, parts.message, {
      ...this.deps,
      managed: false,
      onRemount: () => this.handles?.end(t("handles.discarded")),
      budget: wrapBudgetWithActive(this.deps.budget, this.deps.active, this.controller),
    });
    this.host = host;
    this.handles = this.createHandles();
    this.syncBar();
    // Die Basis ruft `show` auch beim Umschalten der Ansicht: derselbe Stand wird nicht neu gerendert (Kamera bliebe sonst nicht stehen).
    let shown: string | null = null;
    return {
      show: (text, path) => {
        if (path === null && text === "") return;
        const key = `${path ?? ""}\n${text}`;
        if (key === shown) return this.drawing;
        shown = key;
        // Vor dem Neuzeichnen: das Rig haengt am alten Modell.
        this.rendered = null;
        this.handles?.end(t("handles.sourceChanged"));
        this.drawing = host
          .render({
            provideBytes: () => Promise.resolve(new TextEncoder().encode(text).buffer),
            format: "shapes",
            inspectContainer: false,
            label: this.file?.basename ?? t("view.shapesModel"),
          })
          .then(() => {
            if (shown === key) this.rendered = key;
            this.deps.active.notify();
          });
        return this.drawing;
      },
      clear: () => {},
      destroy: () => {
        this.handles?.exitSilently();
        this.handles = null;
        host.dispose();
        this.host = null;
      },
    };
  }

  /** Aus `data`, nicht aus dem zuletzt Gezeichneten: bei verdeckter Vorschau wird nicht gezeichnet, getippt aber schon. */
  private currentText(): string | null {
    return this.file ? this.getViewData().replace(/^\uFEFF/, "") : null;
  }

  private drawnIsCurrent(): boolean {
    return this.file !== null && this.rendered === `${this.file.path}\n${this.currentText() ?? ""}`;
  }

  override async save(clear?: boolean): Promise<void> {
    const data = this.data;
    await super.save(clear);
    if (this.data === data) this.unsaved = false;
  }

  override setViewData(data: string, clear: boolean): void {
    this.unsaved = false;
    super.setViewData(data, clear);
  }

  override async onUnloadFile(file: TFile): Promise<void> {
    this.handles?.end(t("handles.discarded"));
    this.rendered = null;
    await super.onUnloadFile(file);
  }

  private createHandles(): ShapeHandles {
    return new ShapeHandles({
      host: () => this.host,
      source: () => this.currentText(),
      path: () => this.file?.path ?? null,
      prepare: () => {
        if (this.drawnIsCurrent()) return null;
        this.renderNow();
        return this.drawing.then(() => {
          const ok = this.drawnIsCurrent();
          if (!ok) new Notice(t("reason.modelLoading"));
          return ok;
        });
      },
      write: async (base, next, ctx) => {
        const file = this.file;
        if (!file || file.path !== ctx.path) throw new NotSaved(t("handles.conflict"));
        if (this.deps.snapshotBeforeWrite && !(await this.deps.snapshotBeforeWrite(file.path, base))) throw new NotSaved(t("handles.noSnapshot"));
        // Ohne offenes Tippen muss auch die Platte den Ausgangstext haben: eine fremde Aenderung kann noch unterwegs sein.
        if (!this.unsaved && (await this.app.vault.read(file)).replace(/^\uFEFF/, "") !== base) throw new NotSaved(t("handles.conflict"));
        // Waehrend des Wartens kann getippt, die Datei gewechselt oder die Sitzung beendet worden sein.
        const replace = this.replaceText;
        if (!replace || !ctx.stillCurrent() || this.file?.path !== ctx.path || this.currentText() !== base) throw new NotSaved(t("handles.conflict"));
        ctx.leave();
        replace(next);
        await this.flush();
        new Notice(t("handles.saved"));
      },
      notice: (m) => new Notice(m),
      confirmDiscard: () => this.deps.confirmDiscard?.() ?? Promise.resolve(true),
      onChange: () => {
        this.syncBar();
        this.deps.active.notify();
      },
    });
  }

  /** Auf dem Viewport-Element (Kind der Modell-Spalte), nicht neben dem Schalter: im Split-Modus und in schmaler Breite
   *  bleibt die Leiste damit ueber dem Modell und ueberlagert weder Schalter noch Editor. */
  private syncBar(): void {
    const parent = this.viewportEl;
    if (!parent) return;
    this.bar?.remove();
    const edit = this.handles?.uiModel();
    parent.toggleClass("tdcb-editing", edit?.active ?? false);
    if (edit?.active) {
      this.bar = buildToolbar(parent, this.controller, edit);
      return;
    }
    const prompt = this.deps.openInPanel
      ? [{ icon: "sparkles", label: t("act.editInPrompt"), run: () => {
          const target = this.target();
          if (target) this.deps.openInPanel?.(target);
        } }]
      : [];
    this.bar = buildActionBar(parent, [...prompt, { icon: "pencil", label: t("act.editModel"), run: () => this.handles?.enter() }]);
  }

  protected override onText(text: string): void {
    const parsed = parseShapes(text);
    const issues: IssueLine[] = [
      ...parsed.errors.map((i) => ({ ...i, severity: "error" as const })),
      ...parsed.warnings.map((i) => ({ ...i, severity: "warning" as const })),
    ].sort((a, b) => a.line - b.line);
    this.code?.setIssues(issues);
    this.summaryEl?.setText(summarize(issues));
  }

  // TrackedView — Datei-Änderungen meldet Obsidian einer TextFileView selbst über
  // setViewData; das zentrale `modify`-Abo braucht hier nichts zu tun.
  onFileModified(): void {}

  refreshColors(): void {
    this.host?.refreshColors();
  }

  refreshLighting(): void {
    this.host?.refreshLighting();
  }

  refreshAutoRotate(): void {
    this.host?.refreshAutoRotate();
  }
}

function summarize(issues: IssueLine[]): string {
  const first = issues.find((i) => i.severity === "error") ?? issues[0];
  if (!first) return "";
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  const counts = [
    errors > 0 ? t(errors === 1 ? "sv.error.one" : "sv.error.many", errors) : "",
    warnings > 0 ? t(warnings === 1 ? "sv.warning.one" : "sv.warning.many", warnings) : "",
  ].filter(Boolean);
  return t("sv.summary", counts.join(", "), first.line, first.message);
}
