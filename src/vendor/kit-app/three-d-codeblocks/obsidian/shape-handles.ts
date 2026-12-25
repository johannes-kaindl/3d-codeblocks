// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/obsidian/shape-handles.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Edit-Modus für `shapes` (Spec Modell per Prompt § 6.5): dasselbe `EditUiModel` wie der glTF-Edit-Modus (Leiste und Seitenleiste
// bleiben gleich), aber geschrieben wird der shapes-Text. Woher der Text kommt und wie er geschrieben wird, sagt der Aufrufer
// (Codeblock oder Datei). Nie über eine Handänderung: weicht der Text vom Ausgangsstand ab, wird nichts geschrieben.
import type { EditUiModel } from "../core/edit-session";
import type { NodeTrs } from "../core/gltf-patch";
import { ShapeHandleSession, type ReleaseResult } from "../core/shapes/handles";
import { parseShapes } from "../core/shapes/parse";
import type { EditRigCallbacks } from "../viewer/edit-controls";
import type { EditHostLike } from "./edit-mode";
import type { EditRigLike } from "../core/edit-session";
import { errorMessage } from "../../../kit/error-message";
import { t } from "../strings";

/** „Es wurde nichts geschrieben“ mit fertiger Meldung: ohne den allgemeinen Vorsatz. */
export class NotSaved extends Error {}

export interface ShapeWrite {
  /** Datei bzw. Notiz beim Betreten des Modus. */
  path: string | null;
  /** `false`, sobald die Sitzung beendet ist: nach jedem Warten pruefen. */
  stillCurrent: () => boolean;
  /** Beendet den Modus. */
  leave: () => void;
}

export interface ShapeHandlesDeps {
  /** `null`, solange kein Viewport da ist. */
  host: () => EditHostLike | null;
  /** Der Quelltext, wie er jetzt ist (`null` ohne Quelle). */
  source: () => string | null;
  /** Datei bzw. Notiz, zu der der Quelltext gehoert. */
  path?: () => string | null;
  /** Vor dem Betreten: `null` = sofort bereit; sonst abwarten, `false` = nicht betreten (Meldung macht der Aufrufer). */
  prepare?: () => Promise<boolean> | null;
  /** Schreibt `next` anstelle von `base` und ruft `leave`, sobald der Modus enden darf. Wirft, wenn nichts geschrieben wurde. */
  write: (base: string, next: string, ctx: ShapeWrite) => Promise<void>;
  notice: (message: string) => void;
  confirmDiscard: () => Promise<boolean>;
  onChange: () => void;
}

export class ShapeHandles {
  private session: ShapeHandleSession | null = null;
  private rig: EditRigLike | null = null;
  private selected: number | null = null;
  private mode: "translate" | "scale" = "translate";
  private saving = false;
  private entering = false;
  private sessionPath: string | null = null;

  constructor(private readonly deps: ShapeHandlesDeps) {}

  get active(): boolean {
    return this.session !== null;
  }

  private unavailable(): string | null {
    const source = this.deps.source();
    if (source === null || parseShapes(source).parts.length === 0) return t("handles.noParts");
    return this.deps.host() === null ? t("reason.modelLoading") : null;
  }

  uiModel(): EditUiModel {
    const session = this.session;
    return {
      active: this.active,
      disabledReason: this.unavailable(),
      mode: this.mode,
      dirty: session?.dirty ?? false,
      selection: session && this.selected !== null ? { name: session.name(this.selected), trs: session.trs(this.selected) } : null,
      enter: () => this.enter(),
      save: () => void this.save(),
      discard: () => void this.discard(),
      setMode: (mode) => {
        this.mode = mode;
        this.rig?.setMode(mode);
        this.deps.onChange();
      },
      reset: () => {
        if (this.selected === null || !this.session) return;
        if (this.saving) this.restore(this.selected);
        else this.show(this.selected, this.session.reset(this.selected));
      },
      applyTrs: (trs) => {
        if (this.selected !== null) this.release(this.selected, trs);
      },
    };
  }

  enter(): void {
    if (this.active || this.entering) return;
    const pending = this.deps.prepare?.() ?? null;
    if (!pending) {
      this.attach();
      return;
    }
    this.entering = true;
    void pending.then(
      (ready) => {
        this.entering = false;
        if (ready) this.attach();
      },
      (error: unknown) => {
        this.entering = false;
        this.deps.notice(errorMessage(error));
      },
    );
  }

  private attach(): void {
    if (this.active) return;
    const reason = this.unavailable();
    const source = this.deps.source();
    const host = this.deps.host();
    if (reason !== null || source === null || host === null) {
      this.deps.notice(reason ?? t("reason.modelLoading"));
      return;
    }
    const rig = host.createEditRig(this.rigCallbacks());
    if (!rig) {
      this.deps.notice(t("reason.modelLoading"));
      return;
    }
    this.session = new ShapeHandleSession(source);
    this.sessionPath = this.deps.path?.() ?? null;
    this.rig = rig;
    rig.setMode(this.mode);
    host.pin(true);
    this.deps.onChange();
  }

  async save(): Promise<void> {
    const session = this.session;
    if (!session || !session.dirty || this.saving) return;
    const path = this.sessionPath;
    if (this.deps.source() !== session.base || (this.deps.path?.() ?? null) !== path) {
      this.deps.notice(t("handles.conflict"));
      return;
    }
    this.saving = true;
    try {
      await this.deps.write(session.base, session.text, {
        path,
        stillCurrent: () => this.session === session,
        leave: () => {
          if (this.session === session) this.exitSilently();
        },
      });
    } catch (error) {
      this.deps.notice(error instanceof NotSaved ? error.message : t("edit.saveFailed", errorMessage(error)));
      this.deps.onChange();
    } finally {
      this.saving = false;
    }
  }

  async discard(): Promise<void> {
    const session = this.session;
    if (!session || this.saving) return;
    if (session.dirty && !(await this.deps.confirmDiscard())) return;
    // Waehrend der Rueckfrage kann gespeichert worden sein.
    if (this.session !== session || this.isSaving()) return;
    // Das Modell zeigt noch die gezogenen Teile: zurück auf den gezeigten Stand.
    for (let i = 0; i < parseShapes(session.base).parts.length; i++) {
      if (session.locked(i)) continue;
      const r = session.reset(i);
      this.rig?.applyTrs(i, r.trs);
    }
    this.exitSilently();
  }

  private isSaving(): boolean {
    return this.saving;
  }

  /** Das Modell wird neu gezeichnet oder die Datei entladen: Sitzung und Rig passen nicht mehr. Ungespeichertes wird gemeldet. */
  end(message: string): void {
    if (!this.session) return;
    if (this.session.dirty && !this.saving) this.deps.notice(message);
    this.exitSilently();
  }

  exitSilently(): void {
    if (!this.session) return;
    try {
      this.rig?.dispose();
    } catch (error) {
      console.error("[three-d-codeblocks] edit rig dispose failed", error);
    }
    this.rig = null;
    this.session = null;
    this.selected = null;
    this.deps.host()?.pin(false);
    this.deps.onChange();
  }

  /** Waehrend des Schreibens steht der Text fest: ein spaeter Zug fiele weg, also springt das Teil zurueck. */
  private restore(index: number): void {
    if (!this.session) return;
    this.rig?.applyTrs(index, this.session.trs(index));
    this.deps.onChange();
  }

  private release(index: number, trs: NodeTrs): void {
    if (!this.session) return;
    if (this.saving) this.restore(index);
    else this.show(index, this.session.release(index, trs));
  }

  /** Das Modell auf den Stand der Sitzung bringen (gekoppelte Achsen, abgelehnte Werte springen zurück). */
  private show(index: number, result: ReleaseResult): void {
    if (!result.ok && result.problems.length > 0) this.deps.notice(result.problems.join("; "));
    this.rig?.applyTrs(index, result.trs);
    this.deps.onChange();
  }

  private rigCallbacks(): EditRigCallbacks {
    return {
      isSelectable: (index) => this.session !== null && !this.session.locked(index),
      onSelect: (index) => {
        this.selected = index;
        this.rig?.select(index);
        this.deps.onChange();
      },
      onTransformEnd: (index, trs) => this.release(index, trs),
      onInteract: () => {},
      onSelectBlocked: () => this.deps.notice(t("handles.locked")),
    };
  }
}
