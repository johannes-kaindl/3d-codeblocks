// vendored from code-kit@0.145.0, src/ts/web/gpu-fence.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** GPU time of one frame via `fenceSync`, without stalling the main thread (status polled by timer, timeout 0). Origin:
 *  obsidian-kit `apps/three-d-codeblocks/viewer/gpu-fence.ts`, moved in Welle 50. */

/** More GPU time per frame than this: the shader is not played. */
export const GPU_LIMIT_MS = 150;
/** The longest wait. */
const GIVE_UP_MS = 10_000;
const POLL_MS = 5;

export interface FrameFence {
  poll(): "pending" | "done" | "lost";
  drop(): void;
}

export interface FenceClock {
  now(): number;
  setTimeout(cb: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

/** `stuck`: still not done after `GIVE_UP_MS`, the canvas must not be read back. */
export type FrameVerdict = "ok" | "slow" | "stuck" | "lost";

/** A fence behind everything submitted so far; `null` without `fenceSync`. */
export function createFrameFence(gl: WebGL2RenderingContext): FrameFence | null {
  const sync = typeof gl.fenceSync === "function" ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!sync) return null;
  gl.flush();
  return {
    poll: () => {
      if (gl.isContextLost()) return "lost";
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return "done";
      return status === gl.WAIT_FAILED ? "lost" : "pending";
    },
    drop: () => gl.deleteSync(sync),
  };
}

/** Waits for the fence. `slow` only if it was seen still open AFTER the limit: a throttled timer does not turn a finished frame
 *  into an expensive one. Returns the abort function. */
export function watchFrame(fence: FrameFence, clock: FenceClock, done: (verdict: FrameVerdict) => void): () => void {
  const start = clock.now();
  let over = false;
  let timer = 0;
  const finish = (verdict: FrameVerdict): void => {
    fence.drop();
    done(verdict);
  };
  const check = (): void => {
    const state = fence.poll();
    if (state === "lost") return finish("lost");
    if (state === "done") return finish(over ? "slow" : "ok");
    const elapsed = clock.now() - start;
    if (elapsed > GPU_LIMIT_MS) over = true;
    if (elapsed > GIVE_UP_MS) return finish("stuck");
    timer = clock.setTimeout(check, POLL_MS);
  };
  timer = clock.setTimeout(check, POLL_MS);
  return () => {
    clock.clearTimeout(timer);
    fence.drop();
  };
}
