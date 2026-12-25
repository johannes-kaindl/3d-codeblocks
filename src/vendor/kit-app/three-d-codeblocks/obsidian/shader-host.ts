// vendored from obsidian-kit@0.171.0, src/apps/three-d-codeblocks/obsidian/shader-host.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Eine Shader-Anzeige (Codeblock, Einbettung, Dateiansicht): fremdes GLSL läuft erst nach einem Klick (das Öffnen einer Notiz übersetzt und zeichnet nichts), dann Standbild, Bewegung nur per Knopf, Pause außerhalb des Sichtfelds,
// Fehler mit Zeile. Braucht ein Bild länger als `GPU_LIMIT_MS` auf der GPU (`gpu-fence`), bleibt es ein Standbild mit Hinweis. Ein schwerer Shader kann Obsidian einfrieren: Absturzmarke vor jedem Zeichnen (code-kit `render-guard`), danach startet
// derselbe Inhalt nicht von selbst. Die WebGL-Ansichten zählen mit den 3D-Modellen in dasselbe Budget.
import { setIcon } from "obsidian";
import type { RenderGuard } from "../../../kit/render-guard";
import { makeActivatable } from "../../../kit-obsidian/activatable";
import { GPU_LIMIT_MS, watchFrame, type FenceClock, type FrameVerdict } from "../../../kit/gpu-fence";
import type { ShaderRunner } from "../../../kit/shader";
import type { ContextBudget } from "./viewer-host";
import { t } from "../strings";

/** Größtes Bild: bei mehr Punkten wird die Auflösung heruntergerechnet (Kosten wachsen mit der Fläche). */
const MAX_PIXELS = 1280 * 720;
/** Erst das zweite zu teure Bild in Folge hält an (ein einzelner Ruckler reicht nicht). */
const SLOW_FRAMES = 2;

export interface ShaderHostDeps {
  budget: ContextBudget;
  guard: () => RenderGuard | null;
  createRunner: (canvas: HTMLCanvasElement) => ShaderRunner | null;
  /** Uhr und Timer der GPU-Messung; ohne Angabe die des Fensters. */
  clock?: FenceClock;
}

let nextId = 0;

export class ShaderHost {
  private readonly id = `tdcb-shader-${++nextId}`;
  private runner: ShaderRunner | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private observer: IntersectionObserver | null = null;
  private button: HTMLElement | null = null;
  private code = "";
  private playing = false;
  private visible = true;
  private frameHandle: number | null = null;
  private stillHandle: number | null = null;
  /** Ein Standbild wurde gewünscht, während eine Messung lief: es kommt danach, damit die letzte Mausstellung zu sehen ist. */
  private stillWanted = false;
  private lastFrame: number | null = null;
  private time = 0;
  private frames = 0;
  private lastAlive = 0;
  private mouse: [number, number, number, number] = [0, 0, 0, 0];
  private poster: string | null = null;
  private disposed = false;
  /** Der Mensch hat diese Anzeige gestartet; gilt nur für denselben Inhalt (Dateiansicht beim Tippen: `keepOnEdit`). */
  private activated = false;
  /** Abbruch der laufenden GPU-Messung; solange gesetzt, wird nichts Neues gezeichnet. */
  private unwatch: (() => void) | null = null;
  private slowFrames = 0;
  private win: Window = window;

  constructor(
    private readonly stage: HTMLElement,
    private readonly message: HTMLElement,
    private readonly deps: ShaderHostDeps,
    private readonly keepOnEdit = false,
  ) {}

  /** Anderer Gegenstand (andere Datei): der nächste Code wartet wieder auf den Klick. */
  reset(): void {
    this.release();
    this.code = "";
    this.activated = false;
  }

  /** Neuer Code: wartet auf den Klick (oder, schon gestartet und beim Tippen, Standbild bei t = 0). Gleicher Code zeichnet nicht neu. */
  render(code: string): void {
    if (this.disposed || code === this.code) return;
    this.release();
    if (!this.keepOnEdit) this.activated = false;
    this.code = code;
    this.time = 0;
    this.frames = 0;
    this.poster = null;
    this.message.empty();
    this.stage.empty();
    this.stage.removeClass("tdcb-hidden");
    if (code.trim() === "") return this.fail(t("shader.empty"));
    const guard = this.deps.guard();
    if (guard && guard.isMarked(code) && !guard.released(code)) return this.blocked(guard);
    if (this.activated) this.mount();
    else this.waiting();
  }

  private waiting(): void {
    this.stage.addClass("tdcb-hidden");
    const run = this.message.createEl("button", { text: t("shader.run") });
    run.addEventListener("click", (event) => {
      event.stopPropagation();
      this.start();
    });
  }

  private start(): void {
    this.activated = true;
    this.message.empty();
    this.stage.removeClass("tdcb-hidden");
    this.mount();
  }

  private blocked(guard: RenderGuard): void {
    this.stage.addClass("tdcb-hidden");
    this.message.createDiv({ cls: "tdcb-message tdcb-message-error", text: t("shader.blocked") });
    const show = this.message.createEl("button", { text: t("shader.showAnyway") });
    show.addEventListener("click", () => {
      guard.clear(this.code);
      this.start();
    });
  }

  private fail(text: string): void {
    this.release();
    this.stage.addClass("tdcb-hidden");
    this.message.empty();
    this.message.createEl("pre", { cls: "tdcb-message tdcb-message-error tdcb-shader-error", text });
  }

  private mount(): void {
    // Auch hier, nicht nur in `render`: ein verdrängtes Standbild oder ein zweiter Block mit demselben Code führt sonst an der Marke vorbei.
    const marks = this.deps.guard();
    if (marks && marks.isMarked(this.code) && !marks.released(this.code)) {
      this.stage.empty();
      this.message.empty();
      return this.blocked(marks);
    }
    this.stage.removeClass("tdcb-hidden");
    this.stage.empty();
    const canvas = this.stage.createEl("canvas", { cls: "tdcb-shader-canvas" });
    this.canvas = canvas;
    this.win = this.stage.ownerDocument?.defaultView ?? window;
    this.runner = this.deps.createRunner(canvas);
    if (!this.runner) return this.fail(t("shader.noWebgl"));
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      // `dispose()` verliert den Kontext selbst; das Ereignis kommt später und darf den Nachfolger nicht abräumen.
      if (this.canvas !== canvas) return;
      this.lost();
    });
    const ticket = this.deps.guard()?.begin(this.code, this.win);
    const result = this.runner.compile(this.code);
    if (!result.ok) {
      ticket?.abort();
      return this.fail(result.error);
    }
    this.drawFrame(0);
    ticket?.settle();
    this.buildControls();
    this.trackPointer(canvas);
    const Observer = (this.win as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
    if (Observer) {
      this.observer = new Observer((entries) => this.setVisible(entries.some((e) => e.isIntersecting)));
      this.observer.observe(this.stage);
    }
    this.deps.budget.register(this.id, () => this.degrade());
    this.checkFirstFrame();
  }

  /** Misst, wie lange die GPU für das eben gezeichnete Bild braucht; ohne Zaun gilt es sofort als in Ordnung. */
  private watch(done: (verdict: FrameVerdict) => void): void {
    const fence = this.runner?.fence?.() ?? null;
    if (!fence) return done("ok");
    const win = this.win;
    const clock = this.deps.clock ?? { now: () => win.performance.now(), setTimeout: (cb: () => void, ms: number) => win.setTimeout(cb, ms), clearTimeout: (h: number) => win.clearTimeout(h) };
    this.unwatch = watchFrame(fence, clock, (verdict) => {
      this.unwatch = null;
      done(verdict);
    });
  }

  /** Das erste Bild enthält den Aufbau der Pipeline: ist es zu teuer, entscheidet ein zweites. */
  private checkFirstFrame(): void {
    this.judge(() => {
      if (this.slowFrames > 0) {
        this.drawFrame(0);
        this.judge(() => this.settled());
      } else this.settled();
    });
  }

  /** Misst das eben gezeichnete Bild. `next` läuft nur, wenn es weitergehen darf: nicht nach dem zweiten zu teuren Bild in Folge und nicht nach einem Abbruch. */
  private judge(next: () => void): void {
    this.watch((verdict) => {
      this.slowFrames = verdict === "ok" ? 0 : this.slowFrames + 1;
      if (verdict === "lost") return this.lost();
      if (verdict === "stuck" || this.slowFrames >= SLOW_FRAMES) return this.tooSlow(verdict !== "stuck");
      next();
    });
  }

  /** Die GPU ist frei: nachholen, was während der Messung gewünscht wurde. */
  private settled(): void {
    this.schedule();
    if (this.stillWanted && !this.playing) this.drawStill();
  }

  /** Der Treiber hat abgebrochen. Während einer Messung war es dieses Bild, sonst ist die Ursache unbekannt. Auch beim Tippen (`keepOnEdit`) wartet der nächste Stand wieder auf den Klick;
   *  die Absturzmarke bleibt stehen. */
  private lost(): void {
    const measuring = this.unwatch !== null || this.slowFrames > 0;
    this.activated = false;
    if (measuring) return this.tooSlow(false);
    this.deps.budget.unregister(this.id);
    this.fail(t("shader.contextLost"));
    this.offerRetry();
  }

  /** Ein neuer Versuch, von vorn und ohne die Mausstellung (sie kann das Teure gewesen sein). */
  private offerRetry(): void {
    const again = this.message.createEl("button", { text: t("shader.retry") });
    again.addEventListener("click", (event) => {
      event.stopPropagation();
      this.time = 0;
      this.frames = 0;
      this.mouse = [0, 0, 0, 0];
      this.start();
    });
  }

  /** Zu teuer: Standbild mit Hinweis, kein Abspielen. `drawn` falsch: die GPU ist noch nicht fertig, das Auslesen hielte den Haupt-Thread an. */
  private tooSlow(drawn: boolean): void {
    const poster = drawn ? (this.canvas?.toDataURL("image/png") ?? null) : null;
    this.release();
    this.deps.budget.unregister(this.id);
    this.stage.empty();
    if (poster) this.stage.createEl("img", { cls: "tdcb-poster", attr: { src: poster, alt: t("shader.label") } });
    else this.stage.addClass("tdcb-hidden");
    this.message.empty();
    this.message.createDiv({ cls: "tdcb-hint", text: t("shader.tooSlow", GPU_LIMIT_MS) });
    this.offerRetry();
  }

  private buildControls(): void {
    const bar = this.stage.createDiv({ cls: "tdcb-anim" });
    const button = bar.createEl("button", { cls: "tdcb-toolbar-button" });
    this.button = button;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.setPlaying(!this.playing);
    });
    const restart = bar.createEl("button", { cls: "tdcb-toolbar-button" });
    setIcon(restart, "rotate-ccw");
    restart.setAttribute("aria-label", t("shader.restart"));
    restart.title = t("shader.restart");
    restart.addEventListener("click", (event) => {
      event.stopPropagation();
      this.time = 0;
      this.frames = 0;
      if (!this.playing) this.drawStill();
    });
    this.syncButton();
  }

  private syncButton(): void {
    const button = this.button;
    if (!button) return;
    const label = this.playing ? t("act.pauseAnimation") : t("act.playAnimation");
    button.empty();
    setIcon(button, this.playing ? "pause" : "play");
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  /** Nur auf Befehl. Beim Abspielen gilt die Ansicht als benutzt; die Marke wacht auch über die ersten Bilder der Wiedergabe. */
  setPlaying(on: boolean): void {
    if (this.disposed || !this.runner) return;
    this.playing = on;
    this.lastFrame = null;
    this.syncButton();
    if (on) {
      this.deps.budget.touch(this.id);
      this.deps.guard()?.begin(this.code, this.win).settle();
      this.schedule();
    }
  }

  private setVisible(visible: boolean): void {
    this.visible = visible;
    this.lastFrame = null;
    if (visible) this.schedule();
  }

  private schedule(): void {
    if (this.frameHandle !== null || this.unwatch || !this.playing || !this.visible || !this.runner) return;
    this.frameHandle = this.win.requestAnimationFrame(this.tick);
  }

  private readonly tick = (timestamp: number): void => {
    this.frameHandle = null;
    // Misst gerade ein Standbild, geht es nach dessen Ergebnis weiter (`settled`).
    if (!this.playing || !this.visible || !this.runner || this.unwatch) return;
    // Zeit nach der Uhr (nicht je Bild), nach einer Pause kein Sprung.
    const delta = this.lastFrame === null ? 0 : Math.min((timestamp - this.lastFrame) / 1000, 0.1);
    this.lastFrame = timestamp;
    this.time += delta;
    this.frames += 1;
    this.drawFrame(delta);
    if (timestamp - this.lastAlive >= 1000) {
      this.lastAlive = timestamp;
      this.deps.budget.keepAlive?.(this.id);
    }
    // Das nächste Bild erst, wenn die GPU dieses fertig hat: so staut sich nichts.
    this.judge(() => this.settled());
  };

  private drawFrame(delta: number): void {
    const canvas = this.canvas;
    if (!canvas || !this.runner) return;
    const ratio = Math.min(this.win.devicePixelRatio || 1, 2);
    let width = Math.max(1, Math.round((canvas.clientWidth || 640) * ratio));
    let height = Math.max(1, Math.round((canvas.clientHeight || 360) * ratio));
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
    width = Math.round(width * scale);
    height = Math.round(height * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    this.runner.draw({ time: this.time, delta, frame: this.frames, width, height, mouse: this.mouse });
  }

  /** Angehalten: höchstens ein Bild je Bildschirm-Takt, und das nächste erst, wenn die GPU dieses fertig hat; sonst stauen sich beim Ziehen mit der Maus die Bilder eines teuren Shaders. */
  private drawStill(): void {
    if (!this.runner) return;
    this.stillWanted = true;
    if (this.stillHandle !== null || this.unwatch) return;
    this.stillHandle = this.win.requestAnimationFrame(() => {
      this.stillHandle = null;
      if (this.unwatch) return;
      this.stillWanted = false;
      this.drawFrame(0);
      this.judge(() => this.settled());
    });
  }

  private trackPointer(canvas: HTMLCanvasElement): void {
    let down = false;
    const at = (event: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [((event.clientX - r.left) * canvas.width) / r.width, ((r.bottom - event.clientY) * canvas.height) / r.height];
    };
    canvas.addEventListener("pointerdown", (event) => {
      down = true;
      const [x, y] = at(event);
      this.mouse = [x, y, x, y];
      if (!this.playing) this.drawStill();
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!down) return;
      const [x, y] = at(event);
      this.mouse = [x, y, this.mouse[2], this.mouse[3]];
      if (!this.playing) this.drawStill();
    });
    canvas.addEventListener("pointerup", () => {
      down = false;
      this.mouse = [this.mouse[0], this.mouse[1], -Math.abs(this.mouse[2]), -Math.abs(this.mouse[3])];
    });
  }

  /** Vom Budget verdrängt: Standbild mit Abspielknopf; ein Klick zeichnet neu und beginnt von vorn. */
  private degrade(): void {
    if (!this.runner) return;
    this.poster = this.canvas?.toDataURL("image/png") ?? null;
    this.release();
    this.stage.empty();
    if (this.poster) this.stage.createEl("img", { cls: "tdcb-poster", attr: { src: this.poster, alt: t("shader.label") } });
    const overlay = this.stage.createDiv({ cls: "tdcb-play" });
    overlay.createSpan({ text: t("box.activate") });
    makeActivatable(overlay, () => {
      this.time = 0;
      this.frames = 0;
      this.mount();
    });
  }

  private release(): void {
    this.playing = false;
    this.unwatch?.();
    this.unwatch = null;
    this.slowFrames = 0;
    if (this.frameHandle !== null) this.win.cancelAnimationFrame(this.frameHandle);
    this.frameHandle = null;
    if (this.stillHandle !== null) this.win.cancelAnimationFrame(this.stillHandle);
    this.stillHandle = null;
    this.stillWanted = false;
    this.observer?.disconnect();
    this.observer = null;
    this.button = null;
    this.canvas = null;
    this.runner?.dispose();
    this.runner = null;
  }

  dispose(): void {
    this.disposed = true;
    this.release();
    this.deps.budget.unregister(this.id);
  }
}
