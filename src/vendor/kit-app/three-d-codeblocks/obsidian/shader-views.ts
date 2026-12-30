// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/shader-views.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die drei Wege eines Shaders: ```shader``` Block, `![[x.glsl]]` und die Dateiansicht (.glsl/.frag, Text und Bild). Der Block heißt bewusst nicht
// `glsl`: reine Code-Beispiele sollen Code bleiben.
import { MarkdownRenderChild, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import { SourcePreviewView, type SourcePreviewPane } from "../../../kit-obsidian/source-preview-view";
import { registerFileEmbed } from "../../../kit-obsidian/file-embed";
import { buildBox, type BoxParts } from "./render-box";
import { ShaderHost, type ShaderHostDeps } from "./shader-host";
import { t } from "../strings";

export const SHADER_LANG = "shader";
export const SHADER_EXTENSIONS = ["glsl", "frag"] as const;
export const VIEW_TYPE_SHADER = "tdcb-shader-file";

export interface ShaderViewDeps extends ShaderHostDeps {
  defaultHeight: () => number;
}

export interface ShaderFileViewDeps extends ShaderViewDeps {
  /** Vor jeder Eingabe mit dem Text, der bis dahin galt (`createTypingStand`). */
  beforeTyping?: (file: TFile, before: string) => void;
}

export class ShaderBlock extends MarkdownRenderChild {
  private host: ShaderHost | null = null;

  constructor(
    containerEl: HTMLElement,
    private readonly source: string,
    private readonly deps: ShaderViewDeps,
  ) {
    super(containerEl);
  }

  onload(): void {
    const parts = buildBox(this.containerEl, { height: this.deps.defaultHeight() });
    this.host = new ShaderHost(parts.stage, parts.message, this.deps);
    this.host.render(this.source);
  }

  onunload(): void {
    this.host?.dispose();
    this.host = null;
  }
}

export class ShaderEmbed extends MarkdownRenderChild {
  private parts: BoxParts | null = null;
  private host: ShaderHost | null = null;
  private unloaded = false;
  rendering: Promise<void> = Promise.resolve();

  constructor(
    private readonly hostEl: HTMLElement,
    private readonly file: TFile,
    private readonly app: App,
    private readonly deps: ShaderViewDeps,
  ) {
    super(hostEl);
  }

  onload(): void {
    this.registerEvent(this.app.vault.on("modify", (changed) => {
      if (changed.path === this.file.path) this.loadFile();
    }));
  }

  loadFile(): void {
    this.rendering = this.read();
  }

  private async read(): Promise<void> {
    const code = await this.app.vault.cachedRead(this.file);
    if (this.unloaded) return;
    if (!this.parts) {
      this.hostEl.empty();
      this.parts = buildBox(this.hostEl, { height: this.deps.defaultHeight() });
      this.host = new ShaderHost(this.parts.stage, this.parts.message, this.deps);
    }
    this.host?.render(code);
  }

  onunload(): void {
    this.unloaded = true;
    this.host?.dispose();
    this.host = null;
  }
}

export class ShaderFileView extends SourcePreviewView {
  constructor(
    leaf: WorkspaceLeaf,
    private readonly deps: ShaderFileViewDeps,
  ) {
    super(leaf, {
      labels: { group: t("sv.view"), source: t("sv.text"), preview: t("shader.preview"), split: t("sv.split") },
      saveFailed: t("sv.saveFailed"),
      rerenderMs: 600,
      ...(deps.beforeTyping === undefined ? {} : { beforeEdit: deps.beforeTyping }),
    });
  }

  getViewType(): string {
    return VIEW_TYPE_SHADER;
  }

  getIcon(): string {
    return "sparkles";
  }

  getDisplayText(): string {
    return this.file?.basename ?? t("shader.label");
  }

  protected createPreview(parent: HTMLElement): SourcePreviewPane {
    const parts = buildBox(parent, { fill: true });
    const host = new ShaderHost(parts.stage, parts.message, this.deps, true);
    let shown: string | null = null;
    return {
      show: (text, path) => {
        if (path !== shown) host.reset();
        shown = path;
        if (path !== null || text !== "") host.render(text);
      },
      clear: () => {},
      destroy: () => host.dispose(),
    };
  }
}

/** Registriert die Endungen im Einbettungs-Register (Kit `file-embed`); Rückgabe: Abmeldung, `null` ohne die API. */
export function registerShaderEmbeds(app: App, deps: ShaderViewDeps): (() => void) | null {
  const unregister: Array<() => void> = [];
  for (const ext of SHADER_EXTENSIONS) {
    const result = registerFileEmbed(app, ext, (context, file) => new ShaderEmbed(context.containerEl, file, app, deps));
    if (result.ok) unregister.push(result.unregister);
    else if (result.reason === "unavailable") return null;
  }
  return () => {
    for (const off of unregister) off();
  };
}
