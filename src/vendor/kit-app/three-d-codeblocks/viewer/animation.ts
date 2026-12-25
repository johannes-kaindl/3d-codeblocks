// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/viewer/animation.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Animationen eines geladenen Modells: eine Spur zur Zeit, nur auf Befehl. Kennt Obsidian nicht und braucht kein WebGL.
import { AnimationMixer, type AnimationAction, type AnimationClip, type Object3D } from "three";

export class AnimationPlayer {
  private readonly mixer: AnimationMixer;
  private action: AnimationAction | null = null;
  private index = 0;
  private running = false;

  constructor(
    private readonly root: Object3D,
    private readonly clips: readonly AnimationClip[],
  ) {
    this.mixer = new AnimationMixer(root);
  }

  names(): string[] {
    return this.clips.map((clip, i) => clip.name || `#${i + 1}`);
  }

  get playing(): boolean {
    return this.running;
  }

  get selected(): number {
    return this.index;
  }

  play(): void {
    const clip = this.clips[this.index];
    if (!clip) return;
    if (!this.action) this.action = this.mixer.clipAction(clip).reset().play();
    this.action.paused = false;
    this.running = true;
  }

  pause(): void {
    if (this.action) this.action.paused = true;
    this.running = false;
  }

  /** Spur wechseln: die alte stellt die Ausgangshaltung wieder her, die neue läuft nur weiter, wenn gerade gespielt wird. */
  select(index: number): void {
    if (index === this.index || !this.clips[index]) return;
    const wasPlaying = this.running;
    this.stop();
    this.index = index;
    if (wasPlaying) this.play();
  }

  /** Zurück auf die Ausgangshaltung (`stopAllAction` stellt die gebundenen Werte wieder her) — vor dem Bearbeiten, das die Knoten-Transforms liest. */
  stop(): void {
    this.mixer.stopAllAction();
    this.action = null;
    this.running = false;
  }

  advance(seconds: number): void {
    if (this.running) this.mixer.update(seconds);
  }

  dispose(): void {
    this.stop();
    this.mixer.uncacheRoot(this.root);
  }
}
