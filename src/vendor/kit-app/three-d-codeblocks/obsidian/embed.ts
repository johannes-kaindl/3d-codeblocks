// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/obsidian/embed.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// `![[datei.gltf]]`-Embeds. Die Registrierung an Obsidians (inoffizieller) Einbettungs-Registry
// trägt das Kit (`file-embed`); fehlt die API, fehlen nur die Embeds.
//
// Kein Codeblock dahinter → nur steuerbar (Fit/Presets), nie speicherbar; siehe
// `readOnlyController`, den sich diese Klasse mit `ModelFileView` teilt.
import { MarkdownRenderChild, Notice, type App, type TFile } from "obsidian";
import { registerFileEmbed } from "../../../kit-obsidian/file-embed";
import type { ActiveViewport } from "../core/active-viewport";
import { embedHeightFromAttrs } from "../core/embed-src";
import { MODEL_FILE_EXTENSIONS, detectFormat } from "../core/format";
import { parseLockedPrefixes } from "../core/settings-types";
import { EditCoordinator, type EditIo } from "./edit-mode";
import { buildBox, syncBadge, type BoxParts } from "./render-box";
import { editBadgeState } from "../core/edit-badge";
import { readModel } from "./file-source";
import { EmbedTextView } from "./embed-text";
import { t } from "../strings";
import { modelFileTarget, readOnlyController } from "./read-only-controller";
import type { TrackedView } from "./tracked-view";
import {
  ViewerHost,
  needsContainerInspection,
  wrapBudgetWithActive,
  type HostBaseDeps,
} from "./viewer-host";

import { createResourceResolver } from "./gltf-resources";

export type { TrackedView } from "./tracked-view";

export interface EmbedDeps extends HostBaseDeps {
  app: App;
  active: ActiveViewport;
  /** I/O fuer den Edit-Modus (Original lesen, Edit-Datei schreiben) — `vaultEditIo(app)`. */
  editIo: EditIo;
  /** Bestaetigungsdialog vorm Verwerfen ungespeicherter Edits. */
  confirmDiscard: () => Promise<boolean>;
  /** Sichert die `.edit.`-Datei vor dem Speichern im Bearbeitungsmodus. */
  snapshotModel?: (path: string, content: { text: string } | { data: ArrayBuffer }) => Promise<boolean>;
  /** `false` nach dem Entladen des Plugins. */
  alive?: () => boolean;
}

const MODEL_EXTENSIONS = [...MODEL_FILE_EXTENSIONS, "shapes"] as const;

export class ModelEmbed extends MarkdownRenderChild implements TrackedView {
  private parts: BoxParts | null = null;
  private host: ViewerHost | null = null;
  private loadedMtime: number | null = null;
  private badge: HTMLElement | null = null;
  private textView: EmbedTextView | null = null;
  private unloaded = false;
  /** Laufendes Render-Promise (für Tests abwartbar). */
  rendering: Promise<void> = Promise.resolve();

  /** Kein Toolbar bei Embeds — nur die Sidebar (Task 12) bedient den Edit-Modus, deshalb
      `onChange` hier nur `active.notify()` statt einer `syncToolbar()`-Variante. */
  private readonly edit: EditCoordinator;

  readonly controller = readOnlyController(
    () => this.host,
    () => this.file.path,
    () => this.edit.uiModel(),
    () => modelFileTarget(this.file),
  );

  constructor(
    private readonly hostEl: HTMLElement,
    private readonly file: TFile,
    private readonly deps: EmbedDeps,
  ) {
    super(hostEl);
    this.edit = new EditCoordinator({
      io: this.deps.editIo,
      filePath: () => this.file.path,
      host: () => this.host,
      lockedPrefixes: () => parseLockedPrefixes(this.deps.settings().lockedNodePrefixes),
      notice: (m) => new Notice(m),
      confirmDiscard: this.deps.confirmDiscard,
      snapshot: this.deps.snapshotModel,
      alive: this.deps.alive,
      onChange: () => {
        this.syncEditFrame();
        this.deps.active.notify();
      },
    });
  }

  /** Sichtbarer Rahmen um den Viewport, solange der Edit-Modus laeuft (Spec §2.1,
      styles.css). Embeds haben keine Toolbar, an der er wie beim Codeblock mit
      haengen wuerde — ohne dieses Toggle gaebe es hier gar keine optische
      Rueckmeldung, dass der Modus laeuft. `parts` fehlt vor dem ersten Render. */
  private syncEditFrame(): void {
    this.parts?.viewport.toggleClass("tdcb-editing", this.edit.active);
    this.syncBadge();
  }

  /** "Unapplied edits"-Badge (Smoke-#5-Befund) — aufgerufen bei jedem Edit-Zustands-
      wechsel, nach dem Render und aus `main.ts` bei Vault-Dateiereignissen. */
  syncBadge(): void {
    if (!this.parts || this.unloaded) return;
    this.badge = syncBadge(
      this.parts.viewport,
      this.badge,
      editBadgeState({
        modelPath: this.file.path,
        editing: this.edit.active,
        exists: (path) => this.deps.editIo.exists(path),
      }),
    );
  }

  /** Obsidian ruft dies OHNE Argument nach dem Erstellen — die Datei kam über den
      Konstruktor (den Creator-Callback). */
  loadFile(): void {
    this.rendering = this.render();
  }

  onunload(): void {
    this.unloaded = true;
    // Reihenfolge wie in ModelBlock: erst clearIf (raeumt nur auf, wenn dieser Embed
    // auch der aktive war), dann Edit still beenden (VOR dem Host-Dispose — der
    // Coordinator disposed sein Rig noch auf dem lebenden Viewport), dann erst den
    // Host disposen.
    this.deps.active.clearIf(this.controller);
    this.edit.exitSilently();
    this.host?.dispose();
    this.host = null;
  }

  onFileModified(file: TFile): void {
    if (this.unloaded) return;
    if (file.path !== this.file.path || file.stat.mtime === this.loadedMtime) return;
    this.rendering = this.reloadAndReapply();
  }

  /** Regenerierung ueberlebt einen aktiven Edit — Session per Name auf den frisch
      geladenen Stand legen (wie ModelBlock.loadNow(), Task 10). */
  private async reloadAndReapply(): Promise<void> {
    await this.render();
    if (this.edit.active) await this.edit.reapplyAfterReload();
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

  private async render(): Promise<void> {
    if (this.unloaded) return;

    if (!this.parts) {
      this.hostEl.empty();
      this.parts = buildBox(this.hostEl, { height: this.embedHeight() });
      this.textView = new EmbedTextView(this.parts, {
        openLabel: detectFormat(this.file.path) === "shapes" ? t("act.editFile") : t("act.openFile"),
        open: () => void this.deps.app.workspace.getLeaf("tab").openFile(this.file),
        height: this.embedHeight(),
      });
      this.host = new ViewerHost(this.parts.stage, this.parts.message, {
        ...this.deps,
        managed: true,
        budget: wrapBudgetWithActive(this.deps.budget, this.deps.active, this.controller),
      });
    }
    if (!this.host) return;

    const file = this.file;
    const format = detectFormat(file.path);
    if (format === null) {
      this.host.showError({ kind: "unsupported-format", path: file.path });
      return;
    }

    let bytes: ArrayBuffer | null = null;
    await this.host.render({
      provideBytes: async () => {
        const model = await readModel(this.deps.app, file);
        bytes = model.data;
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
      label: file.basename,
    });

    if (bytes !== null && !this.unloaded) this.textView?.show(bytes);

    // Erst hier existiert `parts` — der erste Badge-Zustand kann nicht frueher
    // gezeichnet werden (anders als beim Codeblock, wo `syncToolbar()` das im
    // `onload()` schon erledigt).
    this.syncBadge();
  }

  private embedHeight(): number {
    return (
      embedHeightFromAttrs(
        this.hostEl.getAttribute("width"),
        this.hostEl.getAttribute("height"),
      ) ?? this.deps.settings().defaultHeight
    );
  }
}

/** Registriert die 3d-Endungen über das Kit. `track` meldet jeden Embed für modify/Theme-Wechsel an.
    Eine schon belegte Endung bleibt beim fremden Creator. Rückgabe: die Abmeldung der selbst
    registrierten Endungen (gehört an `plugin.register`), `null`, wenn die API fehlt. */
export function registerModelEmbeds(
  app: App,
  deps: EmbedDeps,
  track: (view: TrackedView) => void,
): (() => void) | null {
  const unregister: Array<() => void> = [];
  for (const ext of MODEL_EXTENSIONS) {
    const result = registerFileEmbed(app, ext, (context, file) => {
      const embed = new ModelEmbed(context.containerEl, file, deps);
      track(embed);
      return embed;
    });
    if (result.ok) unregister.push(result.unregister);
    else if (result.reason === "unavailable") return null;
  }
  return () => {
    for (const off of unregister) off();
  };
}
