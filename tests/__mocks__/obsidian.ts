// Minimaler Obsidian-Mock (Skill `obsidian-plugin-test-pattern`). Bewusst klein:
// neue Stubs erst dann ergaenzen, wenn ein Test sie braucht (lazy-add-on-demand).
import { vi } from "vitest";

export function makeFakeEl(): any {
  const children: any[] = [];
  const attrs: Record<string, string> = {};
  const handlers: Record<string, ((event?: any) => void)[]> = {};
  const el: any = {
    children,
    className: "",
    textContent: "",
    style: {},
    dataset: {},
    disabled: false,
    title: "",
    getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
    setAttribute: (name: string, value: string) => {
      attrs[name] = value;
    },
    removeAttribute: (name: string) => {
      delete attrs[name];
    },
    // Die Handler stehen offen: ein Test loest "change" an einem Dropdown damit aus, ohne einen Browser.
    _listeners: handlers,
    getAttr: (name: string) => (name in attrs ? attrs[name] : null),
    createDiv: (opts?: any) => {
      const child = makeFakeEl();
      setParent(child, el);
      children.push(child);
      if (typeof opts === "string") child.className = opts;
      else if (opts) {
        if (opts.cls) child.className = opts.cls;
        if (opts.text) child.textContent = opts.text;
      }
      return child;
    },
    createEl: (tag: string, opts?: any) => {
      const child = makeFakeEl();
      setParent(child, el);
      children.push(child);
      child.tagName = tag.toUpperCase();
      if (opts?.text) child.textContent = opts.text;
      if (opts?.cls) child.className = opts.cls;
      // `attr` wie bei Obsidians createEl; `value` ist beim echten option/select eine Eigenschaft.
      if (opts?.attr) {
        for (const [k, v] of Object.entries(opts.attr as Record<string, string>)) {
          child.setAttribute(k, String(v));
          if (k === "value") child.value = String(v);
        }
      }
      return child;
    },
    createSpan: (opts?: any) => el.createEl("span", opts),
    empty: () => {
      for (const child of children) setParent(child, null);
      children.length = 0;
      // Aufgezeichnete Setting-Zeilen (s. class Setting) gehoeren zum Inhalt —
      // sonst zaehlt ein Test nach dem Neuzeichnen die alten Zeilen mit.
      if (Array.isArray(el.settings)) el.settings.length = 0;
    },
    setText: (text: string) => {
      el.textContent = text;
    },
    // Token-basiert wie das echte `DOMTokenList` (classList.add/remove) -- NICHT als
    // Substring-Ersetzung: `addClass` muss idempotent sein (zweimal dieselbe Klasse
    // haengen sonst ein Duplikat an, das ein einzelnes `removeClass` danach nur EINMAL
    // entfernt -- eine Toggle-Sequenz true→true→false liesse die Klasse dann faelschlich
    // stehen), und `removeClass` darf keine Klasse treffen, die eine andere nur als
    // Teilstring enthaelt (z. B. "tdcb-toolbar" in "tdcb-toolbar-button").
    addClass: (cls: string) => {
      const tokens = el.className.split(/\s+/).filter(Boolean);
      if (!tokens.includes(cls)) tokens.push(cls);
      el.className = tokens.join(" ");
    },
    removeClass: (cls: string) => {
      el.className = el.className
        .split(/\s+/)
        .filter((token: string) => token !== "" && token !== cls)
        .join(" ");
    },
    toggleClass: (cls: string, on: boolean) => (on ? el.addClass(cls) : el.removeClass(cls)),
    // Statusleisten-Eintrag des Kits (`createStatusBarItem`): Obsidians hide()/show().
    hidden: false,
    hide: () => { el.hidden = true; },
    show: () => { el.hidden = false; },
    // Registriert weiterhin ueber vi.fn (bestehende Tests lesen `.mock.calls`), fuehrt
    // den Handler aber auch wirklich aus — sonst bleibt `click()` unten wirkungslos.
    addEventListener: vi.fn((type: string, fn: (event?: any) => void) => {
      (handlers[type] ??= []).push(fn);
    }),
    removeEventListener: vi.fn(),
    // Nur das, was ein Baustein des Kits braucht: Selektorliste mit "," und Nachfahren-Kette aus ".klasse" und "tag" (kein Attribut, keine Pseudoklasse).
    querySelectorAll: (selector: string) => selectAll(el, selector),
    appendChild: (child: any) => {
      setParent(child, el);
      children.push(child);
    },
    detach: () => {
      for (const child of children) setParent(child, null);
      children.length = 0;
    },
    focus: vi.fn(),
    click: () => {
      for (const fn of handlers.click ?? []) fn({ stopPropagation: () => {} });
    },
    // Muss sich wirklich aus `parentEl.children` austragen — sonst kann kein Test
    // eine liegen gebliebene oder doppelte Toolbar erkennen (nur das `removed`-Flag
    // zu setzen liess eine "entfernte" Leiste im DOM-Baum der Eltern zurueck).
    remove: () => {
      el.removed = true;
      const parent = el.parentEl;
      if (parent) {
        const siblings = parent.children as any[];
        const idx = siblings.indexOf(el);
        if (idx !== -1) siblings.splice(idx, 1);
        setParent(el, null);
      }
    },
  };
  // Nicht-aufzaehlbar: `JSON.stringify(el.children)` (viele bestehende Tests) durchsucht
  // Text im Baum -- ein sichtbares `parentEl` machte den Baum zirkulaer und liess genau
  // diese Tests mit "Converting circular structure to JSON" abstuerzen.
  Object.defineProperty(el, "parentEl", { value: null, writable: true, enumerable: false });
  return el;
}

function matchesSimple(node: any, simple: string): boolean {
  const parts = simple.match(/\.[^.#\s]+|^[a-zA-Z][a-zA-Z0-9-]*/g) ?? [];
  if (parts.length === 0) return false;
  const classes = String(node.className ?? "").split(/\s+/).filter(Boolean);
  return parts.every((p) => (p.startsWith(".") ? classes.includes(p.slice(1)) : String(node.tagName ?? "").toLowerCase() === p.toLowerCase()));
}

function selectAll(root: any, selector: string): any[] {
  const out: any[] = [];
  const chains = selector.split(",").map((c) => c.trim().split(/\s+/).filter(Boolean)).filter((c) => c.length > 0);
  const walk = (node: any, ancestors: any[]): void => {
    for (const child of node.children ?? []) {
      const path = [...ancestors, child];
      if (chains.some((chain) => {
        if (!matchesSimple(child, chain[chain.length - 1]!)) return false;
        let idx = chain.length - 2;
        for (let i = path.length - 2; i >= 0 && idx >= 0; i--) if (matchesSimple(path[i], chain[idx]!)) idx--;
        return idx < 0;
      })) out.push(child);
      walk(child, path);
    }
  };
  walk(root, []);
  return out;
}

function setParent(el: any, parent: any): void {
  el.parentEl = parent;
}

export class TFolder {
  path = "";
  name = "";
  vault: any = {};
  parent: any = null;
  children: any[] = [];
}

export class TFile {
  path = "";
  name = "";
  basename = "";
  extension = "";
  stat = { mtime: 0, ctime: 0, size: 0 };
  // `vault`/`parent` gehoeren zu TAbstractFile. Sie werden nie benutzt, muessen aber
  // da sein: `typecheck:test` prueft gegen die ECHTEN obsidian-Typen (der Mock-Alias
  // gilt nur zur Laufzeit, nie in der tsconfig — PROF-OBS-08).
  vault: any = {};
  parent: any = null;
}

/** Dropdown wie Obsidians `DropdownComponent` (Kit `thinking-control` baut die Denkstufe der Modellzeile damit). */
export class DropdownComponent {
  readonly selectEl: any;
  private changed: ((v: string) => unknown) | null = null;
  constructor(containerEl: any) {
    this.selectEl = containerEl.createEl("select", { cls: "dropdown" });
    this.selectEl.addEventListener("change", () => { void this.changed?.(this.selectEl.value); });
  }
  addOption(value: string, display: string): this { this.selectEl.createEl("option", { text: display, attr: { value } }); return this; }
  getValue(): string { return this.selectEl.value; }
  setValue(v: string): this { this.selectEl.value = v; return this; }
  setDisabled(d: boolean): this { this.selectEl.disabled = d; return this; }
  onChange(cb: (v: string) => unknown): this { this.changed = cb; return this; }
}

/** Desktop; ein Test, der den Handy-Weg braucht, setzt `Platform.isMobile`. */
export const Platform = { isMobile: false, isDesktop: true };

export class Notice {
  constructor(
    public message: string,
    public timeout?: number,
  ) {}
}

export class Plugin {
  app: any;
  manifest: any;
  constructor(app: any, manifest: any) {
    this.app = app;
    this.manifest = manifest;
  }
  loadData(): Promise<any> {
    return Promise.resolve({});
  }
  saveData(_data: any): Promise<void> {
    return Promise.resolve();
  }
  addSettingTab(_tab: any) {}
  /** Statusleisten-Eintrag (Prompt-Panel-Halter, K9): jede Anfrage legt ein Element an; `statusBarItems` zeigt, was die Leiste trägt. */
  statusBarItems: any[] = [];
  addStatusBarItem(): any {
    const item = makeFakeEl();
    this.statusBarItems.push(item);
    const remove = item.remove;
    item.remove = () => { this.statusBarItems = this.statusBarItems.filter((e) => e !== item); remove(); };
    return item;
  }
  registerMarkdownCodeBlockProcessor(_lang: string, _handler: any) {}
  registerEvent(_ref: any) {}
  register(_cb: any) {}
  // Lazy-add-on-demand: erst noetig, seit `main.ts`s onload() als Ganzes getestet wird
  // (FileView-Verdrahtung im modify-Watcher).
  registerView(_type: string, _creator: any) {}
  registerExtensions(_extensions: string[], _type: string) {}
  addCommand(_command: any) {}
}

export class PluginSettingTab {
  containerEl = makeFakeEl();
  constructor(
    public app: any,
    public plugin: any,
  ) {}
  /** Wie Obsidian 1.15.1: `update()` liest `getSettingDefinitions()` neu nach `settingItems`; bei nichtleerer Liste ruft der Host `display()` nie. */
  settingItems: any[] = [];
  update(): void {
    const defs = (this as any).getSettingDefinitions?.();
    this.settingItems = Array.isArray(defs) ? defs : [];
  }
}

// Zeichnet auf, was gezeichnet wurde: Name/Desc und pro Widget Typ, gesetzter Wert,
// Optionen/Limits und der onChange-Handler. Dadurch sind gezeichnete Definitionen
// testbar, ohne echtes DOM — inklusive "was passiert beim Aendern".
// Jede Instanz haengt sich in `containerEl.settings`, damit ein Test die gezeichnete
// Liste in Reihenfolge lesen kann.
export class Setting {
  name = "";
  desc = "";
  heading = false;
  widgets: any[] = [];
  settingEl = makeFakeEl();

  constructor(public containerEl: any) {
    (containerEl.settings ??= []).push(this);
  }

  setName(n: string) {
    this.name = n;
    return this;
  }
  setDesc(d: string) {
    this.desc = d;
    return this;
  }
  setHeading() {
    this.heading = true;
    return this;
  }

  private widget(type: string, extra: Record<string, any> = {}) {
    const w: any = {
      type,
      // TextComponent/SliderComponent haben ein Eingabeelement; der Walker des Kits setzt `type` und Grenzen daran.
      inputEl: makeFakeEl(),
      value: undefined as unknown,
      onChangeHandler: undefined as ((v: any) => void) | undefined,
      ...extra,
      setValue(v: unknown) {
        w.value = v;
        return w;
      },
      setPlaceholder(p: string) {
        w.placeholder = p;
        return w;
      },
      setLimits(min: number, max: number, step: number) {
        Object.assign(w, { min, max, step });
        return w;
      },
      addOption(key: string, label: string) {
        w.options[key] = label;
        return w;
      },
      onChange(fn: (v: any) => void) {
        w.onChangeHandler = fn;
        return w;
      },
      onClick(fn: () => void) {
        w.onClickHandler = fn;
        return w;
      },
    };
    this.widgets.push(w);
    return w;
  }

  addToggle(cb: any) {
    cb(this.widget("toggle"));
    return this;
  }
  addText(cb: any) {
    cb(this.widget("text"));
    return this;
  }
  addDropdown(cb: any) {
    cb(this.widget("dropdown", { options: {} as Record<string, string> }));
    return this;
  }
  addSlider(cb: any) {
    cb(this.widget("slider"));
    return this;
  }
  addButton(cb: any) {
    cb(this.widget("button", { setButtonText: (t: string) => ((this.widgets.at(-1).text = t), this.widgets.at(-1)) }));
    return this;
  }
  addExtraButton(cb: any) {
    cb(this.widget("extra-button", { setIcon: (i: string) => ((this.widgets.at(-1).icon = i), this.widgets.at(-1)), setTooltip: (t: string) => ((this.widgets.at(-1).tooltip = t), this.widgets.at(-1)) }));
    return this;
  }
}

export class MarkdownView {
  file: TFile | null = null;
  editor: any = {};
  leaf: any;
  // Im Lesemodus existiert `editor` zwar, ist aber nicht der angezeigte und
  // gespeicherte Puffer — Schreibzugriffe darauf verpuffen lautlos. Wer den
  // Editor benutzt, MUSS den Modus pruefen, deshalb kann der Mock ihn setzen.
  mode: "source" | "preview" = "source";
  constructor(leaf?: any) {
    this.leaf = leaf;
  }
  getMode() {
    return this.mode;
  }
}

export class MarkdownRenderChild {
  containerEl: any;
  constructor(containerEl: any) {
    this.containerEl = containerEl;
  }
  onload() {}
  onunload() {}
  register(_cb: any) {}
  registerEvent(_ref: any) {}
}

export class FileView {
  app: any;
  contentEl: any = makeFakeEl();
  file: any = null;
  constructor(public leaf: any) {
    this.app = leaf?.app ?? makeFakeApp();
  }
  getViewType(): string {
    return "unknown";
  }
  getDisplayText(): string {
    return "";
  }
  onLoadFile(_file: any): Promise<void> {
    return Promise.resolve();
  }
  onUnloadFile(_file: any): Promise<void> {
    return Promise.resolve();
  }
  // Als vi.fn pro Instanz: der Watcher-Test in main.test.ts liest die registrierte
  // Abmeldung aus `register.mock.calls` und ruft sie von Hand, um Obsidians
  // Component-Unload nachzustellen.
  register = vi.fn();
}

export class TextFileView extends FileView {
  data = "";
  // Als vi.fn je Instanz, damit Tests das verzoegerte Speichern beobachten koennen.
  requestSave = vi.fn();
  onOpen(): Promise<void> {
    return Promise.resolve();
  }
  onClose(): Promise<void> {
    return Promise.resolve();
  }
}

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export class Modal {
  contentEl = makeFakeEl();
  titleEl = makeFakeEl();
  constructor(public app: any) {}
  open() {
    (this as any).onOpen?.();
  }
  close() {
    (this as any).onClose?.();
  }
}

export class ItemView {
  containerEl: any = makeFakeEl();
  contentEl: any = makeFakeEl();
  app: any;
  constructor(public leaf: any) { this.app = leaf?.app; }
  register(): void {}
  registerEvent(): void {}
  onload(): void {}
  onunload(): void {}
}

export function setIcon(el: any, name: string): void {
  el.dataset = el.dataset ?? {};
  el.dataset.icon = name;
}

export class AbstractInputSuggest<T> {
  containerEl: any;
  inputEl: HTMLInputElement;

  constructor(
    public app: any,
    public inputEl_: HTMLInputElement,
  ) {
    this.inputEl = inputEl_;
    this.containerEl = makeFakeEl();
  }

  onInputChanged(): void {}
  getSuggestions(_input: string): T[] {
    return [];
  }
  renderSuggestion(_value: T, _el: HTMLElement): void {}
  selectSuggestion(_value: T, _evt: MouseEvent | KeyboardEvent): void {}
}

export function makeFakeApp(): any {
  return {
    vault: {
      readBinary: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
      getAbstractFileByPath: vi.fn().mockReturnValue(null),
      getFileByPath: vi.fn().mockReturnValue(null),
      getResourcePath: vi.fn((f: any) => `app://vault/${f?.path ?? ""}`),
      read: vi.fn().mockResolvedValue(""),
      process: vi.fn().mockResolvedValue(""),
      on: vi.fn().mockReturnValue({}),
      offref: vi.fn(),
      getAllFolders: vi.fn().mockReturnValue([]),
    },
    workspace: {
      on: vi.fn().mockReturnValue({}),
      offref: vi.fn(),
      getLeavesOfType: vi.fn().mockReturnValue([]),
      rootSplit: {},
      getMostRecentLeaf: vi.fn().mockReturnValue(null),
      onLayoutReady: vi.fn((fn: () => void) => { fn(); }),
      getActiveViewOfType: vi.fn().mockReturnValue(null),
    },
    metadataCache: {
      getFirstLinkpathDest: vi.fn().mockReturnValue(null),
    },
  };
}

const FRONTMATTER_RE = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/;

/** `getFrontMatterInfo` (gebraucht vom Kit-`panel-accept`): Nachbildung nach obsidian-kit `src/testing/obsidian-mock.ts` (0.80.1), erkennt nur den
 *  einfachen `---\n…\n---`-Block am Dateianfang; `exists` und `contentStart` stimmen mit der echten Funktion überein. */
export function getFrontMatterInfo(content: string): { exists: boolean; frontmatter: string; from: number; to: number; contentStart: number } {
  const m = FRONTMATTER_RE.exec(content);
  if (!m) return { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
  const block = m[1] ?? "";
  const from = content.indexOf("\n") + 1;
  return { exists: true, frontmatter: block, from, to: from + block.length, contentStart: m[0].length };
}

/** `getLanguage()` (Obsidian 1.8): Sprache der Oberfläche; Tests laufen englisch, ein Test stellt sie per `setMockLanguage` um. */
let mockLanguage = "en";
export const getLanguage = (): string => mockLanguage;
export function setMockLanguage(language: string): void {
  mockLanguage = language;
}
