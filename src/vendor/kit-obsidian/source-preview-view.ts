// vendored from obsidian-kit@0.173.1, src/obsidian/source-preview-view.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/**
 * Textdatei-Ansicht mit Quelle, Vorschau und geteilt. Speichern (BOM, Dateiwechsel): `guarded-text-file-view.ts`. `TextFileView`: Obsidian lädt, speichert verzögert (`requestSave`) und
 * meldet externe Änderungen (`setViewData(…, false)`). Herkunft: three-d-codeblocks `shapes-file-view.ts` (Modi nach
 * Breite) und html-composer `file-view.ts` (Textfeld, das Zeilenenden und BOM behält; `flush`).
 *
 * Gemessen 2026-10-03 (Obsidian 1.14.4): eine externe Änderung kommt als `setViewData(data, false)` an, `clear === true`
 * ist der Dateiwechsel; das eigene Speichern kommt nicht zurück.
 *
 * ## Benutzen
 *
 * Unterklasse mit `getViewType`, `getIcon`, `getDisplayText` und `createPreview`; wahlweise `createEditor` (eigener
 * Quelleneditor), `buildToolbar` (Knöpfe neben dem Schalter), `onText` (Prüfbefunde, auch bei verdeckter Vorschau).
 * Ein eigenes `onOpen`/`onClose` ruft `super` auf. Das Kit injiziert kein CSS: `SOURCE_PREVIEW_CSS` und
 * `SEGMENTED_CONTROL_CSS` gehören in die `styles.css` des Consumers.
 */
import type { TFile, WorkspaceLeaf } from "obsidian";
import { applyLfEdit, toLf } from "../kit/lf-edit";
import { debounced, type Debounced } from "../kit/debounce";
import { GuardedTextFileView, withoutBom } from "./guarded-text-file-view";
import { buildSegmentedControl, type SegmentedControl } from "./segmented-control";

export type SourcePreviewMode = "source" | "preview" | "split";

export interface SourcePreviewLabels {
  /** Name der Schaltergruppe (`aria-label`). */
  group: string;
  source: string;
  preview: string;
  split: string;
}

export interface SourcePreviewOptions {
  labels: SourcePreviewLabels;
  /** Fehlertext von `flush`, wenn die Datei danach nicht den Text der Ansicht hat. */
  saveFailed: string;
  /**
   * Startmodus, solange der Nutzer nichts gewählt hat. `width` ist 0, bis die Ansicht gemessen ist; `null` heißt „noch nicht
   * entscheiden“ (bis dahin Vorschau). Voreinstellung: ab `splitMinWidth` geteilt, darunter Vorschau.
   */
  startMode?: (width: number) => SourcePreviewMode | null;
  /** Ab dieser Breite der Ansicht gibt es „geteilt“ (Voreinstellung 700 px). */
  splitMinWidth?: number;
  /** Ruhe nach dem Tippen, bis die Vorschau neu gezeichnet wird (Voreinstellung 400 ms). */
  rerenderMs?: number;
  /** Vor jeder Eingabe mit dem Text, der bis dahin galt, meist ohne BOM (Obsidian liefert keine; `withDiskBom` holt sie zurück), etwa `createTypingStand` aus `pure/typing-stand`. */
  beforeEdit?: (file: TFile, before: string) => void;
}

export interface SourceEditor {
  /** Text der Datei übernehmen; `clear` = andere Datei. Gleicher Text lässt die Schreibmarke stehen und meldet nichts. */
  setText(text: string, clear: boolean): void;
  focus(): void;
  hasFocus(): boolean;
  destroy(): void;
}

export interface SourcePreviewPane {
  /** `path` ist die Datei, zu der `text` gehört (`null` ohne Datei). Wird nur bei sichtbarer Vorschau gerufen. */
  show(text: string, path: string | null): void | Promise<void>;
  /** Vorschau leeren: verdeckt oder keine Datei (nichts läuft unsichtbar weiter). */
  clear(): void;
  destroy(): void;
}

/** Textfeld als Quelleneditor: das Feld kennt nur LF, Zeilenenden und BOM kommen aus der Datei. Ein zurückgenommener
 *  Schritt gibt genau die geladenen Bytes wieder. */
export function createTextareaEditor(parent: HTMLElement, onChange: (text: string) => void, ariaLabel: string): SourceEditor {
  const area = parent.createEl("textarea", { cls: "okit-sp-textarea", attr: { spellcheck: "false", "aria-label": ariaLabel } });
  let loaded = "";
  let current = "";
  area.addEventListener("input", () => {
    current = area.value === toLf(loaded) ? loaded : applyLfEdit(current, area.value);
    onChange(current);
  });
  return {
    setText(text, clear): void {
      if (clear || text !== current) loaded = text;
      current = text;
      const next = toLf(text);
      if (clear) area.value = next;
      else if (area.value !== next) replaceKeepingSelection(area, next);
    },
    focus: () => { area.focus(); },
    hasFocus: () => area.ownerDocument?.activeElement === area,
    destroy: () => { area.remove(); },
  };
}

/** Neuer Feldinhalt, Auswahl am gemeinsamen Anfang und Ende gehalten; eine Stelle im geänderten Bereich bleibt darin. */
function replaceKeepingSelection(area: HTMLTextAreaElement, next: string): void {
  const old = area.value;
  const { selectionStart, selectionEnd } = area;
  area.value = next;
  if (typeof area.setSelectionRange !== "function") return;
  const max = Math.min(old.length, next.length);
  let head = 0;
  while (head < max && old[head] === next[head]) head++;
  let tail = 0;
  while (tail < max - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const map = (at: number): number => {
    if (at <= head) return at;
    if (at >= old.length - tail) return at + next.length - old.length;
    return Math.min(at, next.length - tail);
  };
  area.setSelectionRange(map(selectionStart), map(selectionEnd));
}

export abstract class SourcePreviewView extends GuardedTextFileView {
  /** Nur der Nutzer (`setMode`) oder `startMode` schreibt ihn; die schmale Ansicht zeigt „geteilt“ als Vorschau, ohne ihn zu ändern. */
  private stored: SourcePreviewMode | null = null;
  private width = 0;
  private switcher: SegmentedControl<SourcePreviewMode> | null = null;
  private switcherWide = false;
  private switcherHost: HTMLElement | null = null;
  private sourceEl: HTMLElement | null = null;
  private previewEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private editor: SourceEditor | null = null;
  private pane: SourcePreviewPane | null = null;
  private observer: ResizeObserver | null = null;
  /** Ein `flush` fand einen abweichenden Dateiinhalt: das nächste prüft erneut, schreibt aber nichts als getippt. */
  private unconfirmed = false;
  /** Laufendes Zeichnen (für Tests abwartbar). */
  rendering: Promise<void> = Promise.resolve();
  private readonly rerender: Debounced<[], void>;

  constructor(leaf: WorkspaceLeaf, private readonly sourcePreview: SourcePreviewOptions) {
    super(leaf);
    this.rerender = debounced(() => { this.renderNow(); }, sourcePreview.rerenderMs ?? 400, {
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => { window.clearTimeout(id); },
    });
  }

  protected abstract createPreview(parent: HTMLElement): SourcePreviewPane;

  protected createEditor(parent: HTMLElement, onChange: (text: string) => void): SourceEditor {
    return createTextareaEditor(parent, onChange, this.sourcePreview.labels.source);
  }

  /** Zusätzliche Bedienelemente rechts vom Schalter. */
  protected buildToolbar(_bar: HTMLElement): void {}

  /** Bei jedem Zeichnen, auch wenn die Vorschau verdeckt ist. */
  protected onText(_text: string): void {}

  onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("okit-sp");
    const bar = root.createDiv({ cls: "okit-sp-bar" });
    this.switcherHost = bar.createDiv({ cls: "okit-sp-switch" });
    this.buildToolbar(bar);
    this.bodyEl = root.createDiv({ cls: "okit-sp-body" });
    this.sourceEl = this.bodyEl.createDiv({ cls: "okit-sp-source" });
    this.previewEl = this.bodyEl.createDiv({ cls: "okit-sp-preview" });
    this.editor = this.createEditor(this.sourceEl, (text) => { this.onEdit(text); });
    // Vor dem ersten Laden ist `data` in Obsidian `null`.
    if ((this.data as string | null) === null) this.data = "";
    this.editor.setText(this.text, true);
    this.pane = this.createPreview(this.previewEl);
    this.stored ??= this.startMode(this.width);
    this.buildSwitch();
    if (typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver((entries) => { this.setWidth(entries[0]?.contentRect.width ?? 0); });
      this.observer.observe(root);
    }
    this.apply();
    return Promise.resolve();
  }

  override async onClose(): Promise<void> {
    this.rerender.cancel();
    this.observer?.disconnect();
    this.observer = null;
    this.editor?.destroy();
    this.editor = null;
    this.pane?.destroy();
    this.pane = null;
    this.switcher = null;
    // Entlädt die Datei und speichert dabei Getipptes.
    await super.onClose();
  }

  getViewData(): string {
    return this.data;
  }

  setViewData(data: string, clear: boolean): void {
    this.unconfirmed = false;
    // Editor und Vorschau sehen die BOM nie.
    this.adoptData(data, clear);
    this.editor?.setText(this.text, clear);
    this.renderNow();
  }

  clear(): void {
    this.rerender.cancel();
    this.forgetData();
    this.editor?.setText("", true);
    this.pane?.clear();
  }

  /** Getipptes sofort speichern, nicht erst nach Obsidians Wartezeit. Wirft, wenn die Datei danach nicht diesen Text hat;
   *  wechselt währenddessen die Datei, hat Obsidian die alte beim Entladen gespeichert. */
  async flush(): Promise<void> {
    const file = this.file;
    if (!(this.typed || this.unconfirmed) || !file || file !== this.dataFile) return;
    this.unconfirmed = false;
    let text: string;
    do {
      text = this.data;
      await this.save();
      if (this.file !== file) return;
    } while (this.data !== text);
    if (withoutBom(await this.app.vault.read(file)) !== withoutBom(text)) {
      this.unconfirmed = true;
      throw new Error(this.sourcePreview.saveFailed);
    }
  }

  /** Der gezeigte Modus (in der schmalen Ansicht nie „split“). */
  get mode(): SourcePreviewMode {
    const mode = this.stored ?? "preview";
    return mode === "split" && !this.isWide() ? "preview" : mode;
  }

  setMode(mode: SourcePreviewMode): void {
    // Vor dem Umschalten messen: ein ausgeblendetes Element verliert den Fokus sofort.
    const hadFocus = this.editor?.hasFocus() ?? false;
    this.stored = mode;
    this.apply();
    if (this.mode !== "preview") this.editor?.focus();
    else if (hadFocus) this.switcher?.rootEl.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }

  /** Die Breite der Ansicht; ruft der ResizeObserver (0 = noch nicht gelayoutet, entscheidet nichts). */
  setWidth(width: number): void {
    if (width === this.width) return;
    this.width = width;
    if (width > 0) this.stored ??= this.startMode(width);
    if (!this.bodyEl) return;
    const before = this.bodyEl.dataset.mode;
    if (this.isWide() !== this.switcherWide) this.buildSwitch();
    // Reine Größenänderung zeichnet nicht neu.
    if (this.mode !== before) this.apply();
  }

  renderNow(): void {
    this.rerender.cancel();
    const text = this.text;
    this.onText(text);
    if (!this.pane) return;
    if (this.mode === "source") { this.pane.clear(); return; }
    this.rendering = Promise.resolve(this.pane.show(text, this.dataFile?.path ?? null));
  }

  private startMode(width: number): SourcePreviewMode | null {
    if (this.sourcePreview.startMode) return this.sourcePreview.startMode(width);
    if (width <= 0) return null;
    return width >= (this.sourcePreview.splitMinWidth ?? 700) ? "split" : "preview";
  }

  private isWide(): boolean {
    return this.width >= (this.sourcePreview.splitMinWidth ?? 700);
  }

  /** Der Schalter hat in der schmalen Ansicht zwei Stellungen; so wählt auch die Pfeiltaste nie eine verdeckte. */
  private buildSwitch(): void {
    const host = this.switcherHost;
    if (!host) return;
    const hadFocus = !!this.switcher && !!host.ownerDocument && host.contains(host.ownerDocument.activeElement);
    host.empty();
    const { labels } = this.sourcePreview;
    this.switcherWide = this.isWide();
    const modes: SourcePreviewMode[] = this.switcherWide ? ["source", "preview", "split"] : ["source", "preview"];
    this.switcher = buildSegmentedControl<SourcePreviewMode>(host, {
      options: modes.map((value) => ({ value, label: labels[value] })),
      value: this.mode,
      ariaLabel: labels.group,
      onChange: (mode) => { this.setMode(mode); },
    });
    if (hadFocus) this.switcher.rootEl.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }

  private apply(): void {
    const mode = this.mode;
    this.switcher?.setValue(mode);
    if (this.bodyEl) this.bodyEl.dataset.mode = mode;
    this.sourceEl?.toggleClass("is-hidden", mode === "preview");
    this.previewEl?.toggleClass("is-hidden", mode === "source");
    this.renderNow();
  }

  private onEdit(text: string): void {
    // Das Feld zeigt noch die vorige Datei: die Eingabe darf nicht in die neue.
    if (!this.isDataCurrent()) return;
    if (this.refusesEdits()) { this.editor?.setText(this.text, false); return; }
    if (this.dataFile !== null) this.sourcePreview.beforeEdit?.(this.dataFile, this.data);
    this.setText(text);
    this.markTyped();
    this.rerender.schedule();
  }
}

/** Gehört in die `styles.css` des Consumers, zusammen mit `SEGMENTED_CONTROL_CSS`. */
export const SOURCE_PREVIEW_CSS = `
.okit-sp { display: flex; flex-direction: column; height: 100%; gap: var(--size-4-2); }
.okit-sp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--size-4-2); }
.okit-sp-body { display: flex; flex: 1; min-height: 0; gap: var(--size-4-2); }
.okit-sp-source, .okit-sp-preview { flex: 1 1 0; min-width: 0; min-height: 0; overflow: auto; }
.okit-sp-source { display: flex; flex-direction: column; }
.okit-sp-source > * { flex: 1; min-height: 0; }
.okit-sp-textarea { width: 100%; resize: none; font-family: var(--font-monospace); }
.okit-sp-source.is-hidden, .okit-sp-preview.is-hidden { display: none; }
/* Die Ansicht füllt den view-content bis zum Rand. Am Handy schwebt Obsidians Navigationsleiste darüber: gemessen endete der Rahmen bei 824 px, die Leiste begann bei 790 px (1.16.2, 402 x 874).
   Dieselbe Reserve wie unter dem Chat, Herleitung und Fallen (env() statt der Variable, die Zehn für die offene Tastatur) stehen in chat-host.ts; ein Test hält beide Rechnungen gleich. */
.is-mobile.is-floating-nav .mod-root .view-content.okit-sp { box-sizing: border-box; padding-bottom: max(0px, calc(var(--navbar-height) + max(env(safe-area-inset-bottom), var(--size-4-3)) - 10 * var(--keyboard-height, 0px))); }
`;
