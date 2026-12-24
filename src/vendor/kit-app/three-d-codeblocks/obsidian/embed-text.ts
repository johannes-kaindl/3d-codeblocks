// vendored from obsidian-kit@0.167.0, src/apps/three-d-codeblocks/obsidian/embed-text.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Umschalter „Modell | Text | Geteilt“ im Embed einer 3D-Datei. Der Text ist NUR LESEND (mit Kopieren und „Datei öffnen“/„Bearbeiten“): im Embed wird nie geschrieben.
// Binärdateien (GLB, binäres STL/PLY) haben keinen Text, dort bleibt das Embed, wie es war.
import type { BoxParts } from "./render-box";
import { copyToClipboard } from "../../../kit-obsidian/clipboard";
import { buildSegmentedControl, type SegmentedControl } from "../../../kit-obsidian/segmented-control";
import { t } from "../strings";

export type EmbedMode = "model" | "text" | "split";

/** Mehr zeigt das Embed nicht an (eine große Punktwolke ließe den Aufbau hängen); „Kopieren“ nimmt alles. */
const SHOWN_CHARS = 200_000;

export class EmbedTextView {
  private control: SegmentedControl<EmbedMode> | null = null;
  private bar: HTMLElement | null = null;
  private pane: HTMLElement | null = null;
  private full = "";

  constructor(
    private readonly parts: BoxParts,
    private readonly actions: { openLabel: string; open: () => void; height: number },
  ) {}

  /** `null` = kein Text (Binärdatei oder nicht gelesen): Leiste weg, Modell sichtbar. */
  show(bytes: ArrayBuffer | null): void {
    const text = bytes === null || new Uint8Array(bytes).includes(0) ? null : new TextDecoder().decode(bytes);
    if (text === null) {
      this.bar?.remove();
      this.pane?.remove();
      this.bar = this.pane = this.control = null;
      this.apply("model");
      return;
    }
    this.full = text;
    if (!this.bar) this.build();
    this.fill();
    this.apply(this.control?.value() ?? "model");
  }

  private build(): void {
    const root = this.parts.root;
    this.bar = root.createDiv({ cls: "tdcb-embed-bar" });
    // Vor die Bühne, damit der Schalter über Modell und Text steht.
    root.insertBefore(this.bar, this.parts.viewport);
    this.bar.addEventListener("click", (event) => event.stopPropagation());
    this.control = buildSegmentedControl<EmbedMode>(this.bar, {
      ariaLabel: t("sv.view"),
      value: "model",
      options: [
        { value: "model", label: t("sv.model") },
        { value: "text", label: t("sv.text") },
        { value: "split", label: t("sv.split") },
      ],
      onChange: (mode) => this.apply(mode),
    });
    const copy = this.bar.createEl("button", { text: t("act.copyText") });
    copy.addEventListener("click", () => void copyToClipboard(this.full, { copiedMessage: t("notice.textCopied"), failedMessage: t("notice.textCopyFailed") }));
    const open = this.bar.createEl("button", { text: this.actions.openLabel });
    open.addEventListener("click", () => this.actions.open());
    this.pane = root.createDiv({ cls: "tdcb-embed-text" });
    root.insertBefore(this.pane, this.parts.message);
    this.pane.style.maxHeight = `${this.actions.height}px`;
  }

  private fill(): void {
    const pane = this.pane;
    if (!pane) return;
    pane.empty();
    pane.createEl("pre").createEl("code", { text: this.full.slice(0, SHOWN_CHARS) });
    if (this.full.length > SHOWN_CHARS) pane.createDiv({ cls: "tdcb-hint", text: t("view.textCut", SHOWN_CHARS, this.full.length) });
  }

  private apply(mode: EmbedMode): void {
    this.parts.root.toggleClass("tdcb-split", mode === "split");
    this.parts.viewport.toggleClass("tdcb-hidden", mode === "text");
    this.pane?.toggleClass("tdcb-hidden", mode === "model");
  }
}
