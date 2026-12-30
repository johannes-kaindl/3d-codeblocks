// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/gltf-block.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der ` ```gltf `-Codeblock: glTF-JSON steht direkt im Block (kein Datei-Verweis).
// Fuer kleine, handgeschriebene oder Skizzen-Modelle im Vault. GLB (binaer) passt
// nicht in einen Text-Block — dafuer bleibt `file:`/Embed der Weg.
//
// Kein Codeblock-Text, in den sich eine Kamera zurueckschreiben liesse (der Block
// IST schon der ganze Inhalt, keine `view:`-Zeile vorgesehen) → nur steuerbar
// (Fit/Presets), nie speicherbar; siehe `readOnlyController`, den sich diese Klasse
// mit `ModelEmbed`/`ModelFileView` teilt. Ohne diesen Controller blieb ein `gltf`-
// Block komplett ausserhalb der Aktiv-Verdrahtung: Interaktion hier liess Sidebar,
// Highlight-Rahmen und die drei Befehle weiter auf das zuletzt aktive ANDERE Modell
// zeigen.
//
// Zweiter Modus `shapes` (Spec Modell per Prompt § 3): derselbe Block, nur ist der Text
// shapes-DSL statt glTF-JSON. Die Umwandlung macht der ViewerHost (format "shapes");
// hier kommen nur Kopfzeilen (title, height, view) hinzu, die ein gltf-Block nicht hat.
import { MarkdownRenderChild, Notice } from "obsidian";
import { BlockAmbiguousError, BlockAnchor, BlockChangedError, checkBlockWrite, writeBlockBody, type BlockLocation, type WritePorts, placeInNote, placeSection } from "../../../kit/block-writer";
import type { BlockTarget } from "../../../kit-obsidian/panel-accept";
import { noteNotUtf8Text } from "../../../kit-obsidian/write-ports";
import type { ActiveViewport, ViewportController } from "../core/active-viewport";
import type { PanelTarget } from "../core/shapes/panel-state";
import { parseShapes } from "../core/shapes/parse";
import type { ShapesHeader } from "../core/shapes/types";
import type { ViewRef } from "../core/view-spec";
import { createResourceResolver } from "./gltf-resources";
import { buildBox, type BoxParts } from "./render-box";
import { readOnlyController } from "./read-only-controller";
import { NotSaved, ShapeHandles } from "./shape-handles";
import { CONFIRMED, NoteNotSavedError } from "../../../kit-obsidian/edit-note";
import { locateShapesFence } from "./shapes-convert";
import { buildActionBar, buildToolbar, type ActionButton } from "./viewport-toolbar";
import { ViewerHost, wrapBudgetWithActive, type HostBaseDeps } from "./viewer-host";
import { t } from "../strings";

export interface GltfBlockDeps extends HostBaseDeps {
  active: ActiveViewport;
  /** Pfad der Notiz, in der der Block steht (nur `shapes`: Ziel fuer das Prompt-Panel). */
  sourcePath?: string;
  /** Zeilen des Blocks (Zaunzeilen) — `null`, wenn Obsidian sie nicht kennt (Embed, Popover). */
  sectionInfo?: () => { lineStart: number; lineEnd: number; text?: string } | null;
  openInPanel?: (target: PanelTarget) => void;
  moveToFile?: () => void;
  /** Mit beidem (und Zeilen) gibt es die Anfasser (Spec § 6.5). */
  writePorts?: WritePorts;
  confirmDiscard?: () => Promise<boolean>;
  /** Stand der ganzen Notiz vor dem Speichern (im Lesemodus gibt es kein Rueckgaengig); `false` = nicht schreiben. */
  snapshotBeforeWrite?: (path: string, text: string) => Promise<boolean>;
}

export type InlineBlockKind = "gltf" | "shapes";

export class GltfBlock extends MarkdownRenderChild {
  private parts: BoxParts | null = null;
  private host: ViewerHost | null = null;
  private unloaded = false;
  /** Das laufende Render-Promise (fuer Tests abwartbar). */
  rendering: Promise<void> = Promise.resolve();

  private handles: ShapeHandles | null = null;
  private bar: HTMLElement | null = null;

  // Im Konstruktor gesetzt: Feld-Initialisierer laufen vor den Parameter-Properties, `kind` waere dort noch leer.
  readonly controller: ViewportController;
  /** Wie in `ModelBlock`: Obsidian kann dieses Element an einen gleichen Block weiterreichen. */
  private readonly anchor: BlockAnchor;

  constructor(
    containerEl: HTMLElement,
    private readonly source: string,
    private readonly deps: GltfBlockDeps,
    private readonly kind: InlineBlockKind = "gltf",
  ) {
    super(containerEl);
    this.anchor = new BlockAnchor(() => this.deps.sectionInfo?.() ?? null);
    this.controller = {
      ...readOnlyController(() => this.host, () => this.label()),
      ...(kind === "shapes" ? { shapesTarget: () => this.target(), editPanel: () => this.handles?.uiModel() ?? null } : {}),
      // Nur ein shapes-Block mit `view:`-Zeile hat etwas zum Zurückdrehen; ein gltf-Block hat keine Kopfzeilen.
      ...(kind === "shapes" && parseShapes(source).header.view !== undefined
        ? { savedView: { exists: () => true, restore: () => this.host?.restoreSavedView() } }
        : {}),
    };
  }

  private label(): string {
    if (this.kind !== "shapes") return "glTF code block";
    return parseShapes(this.source).header.title ?? t("view.shapesBlock");
  }

  /** Beim Klick gelesen, nie gemerkt: Zeilen verschieben sich, sobald darueber getippt wird. Kein Ziel, wenn das Element inzwischen an einem gleichen Block steht. */
  private target(): PanelTarget | null {
    const info = this.deps.sectionInfo?.();
    if (!info || this.deps.sourcePath === undefined || !this.anchor.held()) return null;
    const block: BlockTarget = { kind: "block", path: this.deps.sourcePath, lineStart: info.lineStart, lineEnd: info.lineEnd, label: this.label(), body: this.source, seen: info.text };
    return block;
  }

  onload(): void {
    const header: ShapesHeader = this.kind === "shapes" ? parseShapes(this.source).header : {};
    this.parts = buildBox(this.containerEl, {
      height: header.height ?? this.deps.settings().defaultHeight,
      title: header.title,
    });
    this.host = new ViewerHost(this.parts.stage, this.parts.message, {
      ...this.deps,
      managed: true,
      onRemount: () => this.handles?.end(t("handles.discarded")),
      budget: wrapBudgetWithActive(this.deps.budget, this.deps.active, this.controller, () => this.anchor.touch()),
    });
    this.containerEl.addEventListener("click", () => this.anchor.touch(), true);
    // Nur mit Ort in der Notiz (nicht in Embed/Popover): ohne Zeilen gibt es nichts, was Panel oder Anfasser aendern koennten.
    if (this.kind === "shapes" && this.deps.sectionInfo?.()) {
      if (this.deps.writePorts && this.deps.sourcePath !== undefined) this.handles = this.createHandles(this.deps.writePorts, this.deps.sourcePath);
      this.syncBar();
    }
    // Kein IntersectionObserver: der Blocktext ist schon da, es gibt keine Datei-I/O
    // zu sparen. Direkt rendern.
    this.rendering = this.loadNow(header.view);
  }

  onunload(): void {
    this.unloaded = true;
    // Reihenfolge wie in ModelBlock/ModelEmbed: erst clearIf (raeumt nur auf, wenn
    // dieser Block auch der aktive war), dann erst den Host disposen.
    this.deps.active.clearIf(this.controller);
    // Vor dem Host: das Rig haengt am lebenden Viewport. Ungespeicherte Verschiebungen sind fluechtig (wie im glTF-Edit-Modus).
    this.handles?.end(t("handles.discarded"));
    this.host?.dispose();
    this.host = null;
  }

  /** Steht an den gemerkten Zeilen (noch) ein shapes-Zaun mit diesem Rumpf? Nicht in Zitat, Callout oder Liste. */
  private async fenceInPlace(ports: WritePorts, path: string): Promise<boolean> {
    const info = this.deps.sectionInfo?.();
    if (!info) return false;
    const text = ports.editorFor(path)?.getValue() ?? (await ports.vault.read(path));
    const at = placeInNote(text, info.text, info.lineStart, info.lineEnd);
    const fence = at === null ? null : locateShapesFence(text, at.from, at.to);
    const norm = (body: string): string => body.replace(/\r\n/g, "\n").replace(/\n$/, "");
    return fence !== null && norm(fence.body) === norm(this.source);
  }

  private createHandles(ports: WritePorts, path: string): ShapeHandles {
    return new ShapeHandles({
      host: () => this.host,
      source: () => this.source,
      path: () => path,
      prepare: () =>
        this.fenceInPlace(ports, path).then((ok) => {
          if (!ok) new Notice(t("conv.blockMoved"));
          return ok;
        }),
      write: async (base, next, ctx) => {
        // Zeilen beim Speichern lesen: sie wandern, wenn darueber getippt wird.
        const place = async (): Promise<BlockLocation> => {
          const info = this.deps.sectionInfo?.();
          if (!info) throw new NotSaved(t("reason.noBlock"));
          if (!this.anchor.held()) throw new NotSaved(t("handles.ambiguous"));
          // Aus einer Einbettung zählen die Zeilen im Ausschnitt.
          const at = await placeSection(ports, path, info);
          if (at === null) throw new NotSaved(t("handles.ambiguous"));
          return { path, ...at, fence: "shapes" };
        };
        // Obsidians `source` traegt u. U. ein Zeilenende, das der Rumpf in der Notiz nicht hat (wie ModelBlock.save).
        const trim = (text: string): string => text.replace(/\r?\n$/, "");
        if (this.deps.snapshotBeforeWrite) {
          const note = ports.editorFor(path)?.getValue() ?? (await ports.vault.read(path));
          // Erst fragen, ob geschrieben wuerde: jede Ablehnung danach liesse einen Schnappschuss ohne Schreiben liegen.
          const verdict = checkBlockWrite(note, await place(), trim(base), trim(next));
          if (verdict !== "ok") throw new NotSaved(t(verdict === "ambiguous" ? "handles.ambiguous" : "handles.conflict"));
          // Eine Notiz, die nicht UTF-8 ist, lehnt der Schreiber ab; hier schon, sonst bliebe ein Stand mit Ersatzzeichen liegen.
          if (note.includes("\uFFFD") && (await ports.isUtf8?.(path)) === false) throw new NotSaved(noteNotUtf8Text(path));
          if (!(await this.deps.snapshotBeforeWrite(path, note))) throw new NotSaved(t("handles.noSnapshot"));
          if (!ctx.stillCurrent()) throw new NotSaved(t("handles.conflict"));
        }
        try {
          await writeBlockBody(ports, await place(), trim(base), trim(next), CONFIRMED);
        } catch (error) {
          if (error instanceof BlockAmbiguousError) throw new NotSaved(t("handles.ambiguous"));
          if (error instanceof BlockChangedError) throw new NotSaved(t("handles.conflict"));
          if (error instanceof NoteNotSavedError) throw new NotSaved(error.message);
          throw error;
        }
        // Vor `leave`, das die Seitenleiste und das Auftrags-Fenster neu zeichnet: Steht das Element jetzt an einem gleichen Block, gilt es nicht mehr als das aktive Modell.
        if (!this.anchor.held()) this.deps.active.clearIf(this.controller);
        ctx.leave();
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

  /** Leiste neu bauen: im Edit-Modus die Edit-Knoepfe, sonst die Aktionen des Blocks. */
  private syncBar(): void {
    if (!this.parts || this.unloaded) return;
    this.bar?.remove();
    this.bar = null;
    const edit = this.handles?.uiModel();
    this.parts.viewport.toggleClass("tdcb-editing", edit?.active ?? false);
    if (edit?.active) {
      this.bar = buildToolbar(this.parts.viewport, this.controller, edit);
      return;
    }
    const buttons: ActionButton[] = [];
    const saved = this.controller.savedView;
    if (saved) buttons.push({ icon: "undo-2", label: t("act.restoreView"), run: () => saved.restore() });
    if (this.deps.openInPanel) {
      buttons.push({
        icon: "sparkles",
        label: t("act.editInPrompt"),
        run: () => {
          const target = this.target();
          if (target) this.deps.openInPanel?.(target);
        },
      });
      if (this.deps.moveToFile) buttons.push({ icon: "file-output", label: t("act.moveToFile"), run: () => this.deps.moveToFile?.() });
    }
    if (this.handles) buttons.push({ icon: "pencil", label: t("act.editModel"), run: () => this.handles?.enter() });
    if (buttons.length > 0) this.bar = buildActionBar(this.parts.viewport, buttons);
  }

  refreshColors(): void {
    this.host?.refreshColors();
  }

  refreshLighting(): void {
    this.host?.refreshLighting();
  }

  /** Ein gltf-Block hat keinen Datei-Bezug — Regenerierung betrifft ihn nicht. */
  onFileModified(): void {}

  /** Oeffentlich fuer Tests. */
  async loadNow(view?: ViewRef): Promise<void> {
    if (this.unloaded || !this.host) return;

    if (this.kind === "gltf") {
      // JSON vor dem Loader pruefen, damit der Nutzer den echten Grund sieht statt eines
      // three.js-internen Parserfehlers.
      try {
        JSON.parse(this.source);
      } catch {
        this.host.showError({ kind: "invalid-gltf-json" });
        return;
      }
    }

    await this.host.render({
      provideBytes: () => Promise.resolve(new TextEncoder().encode(this.source).buffer),
      format: this.kind === "shapes" ? "shapes" : "gltf",
      inspectContainer: false,
      // Auch ohne Datei neben dem Block: sonst bekaeme three die Netz-URIs aus `buffers`/`images` unveraendert und lueden sie trotz „Allow external resources: aus“.
      resources: createResourceResolver(null, "", () => this.deps.settings().allowExternalResources),
      label: this.kind === "shapes" ? t("view.shapesBlock") : t("view.gltfBlock"),
      ...(view ? { view } : {}),
    });
    // Die Seitenleiste zeichnete vor dem Laden: „Modell bearbeiten“ waere dort sonst grau geblieben.
    if (this.handles) this.deps.active.notify();
  }
}
