// vendored from code-kit@0.131.0, src/ts/pure/context-budget.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// New in code-kit (Welle 48, E27), from three-d-codeblocks `core/context-budget.ts` and `obsidian/context-manager.ts`
// (obsidian-kit `src/apps/`). Browsers cap live WebGL contexts (about 8 to 16) and silently drop the oldest; the budget decides
// itself which holder is released (there: which viewport becomes a still picture). Nothing here knows about WebGL.

/** A holder of one of the limited things. */
export interface BudgetEntry {
  id: string;
  lastUsedAt: number;
}

/** The ids to release, least recently used first (ties by id). `limit` of 0 or less switches the limit off. */
export function pickEvictions(active: readonly BudgetEntry[], limit: number): string[] {
  if (limit <= 0) return [];
  const excess = active.length - limit;
  if (excess <= 0) return [];
  return [...active]
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt || a.id.localeCompare(b.id))
    .slice(0, excess)
    .map((entry) => entry.id);
}

export interface ContextBudgetOptions {
  /** Read at every check, so that a settings change takes effect. */
  limit: () => number;
  now: () => number;
  /** A `release` that throws must not keep the others from being released. Default: ignored. */
  onReleaseError?: (error: unknown, id: string) => void;
}

export interface ContextBudget {
  register(id: string, release: () => void): void;
  /** Mark as used now. An unknown id is ignored. */
  touch(id: string): void;
  unregister(id: string): void;
}

export function createContextBudget(opts: ContextBudgetOptions): ContextBudget {
  const entries = new Map<string, { lastUsedAt: number; release: () => void }>();
  const enforce = (): void => {
    const active = [...entries].map(([id, e]) => ({ id, lastUsedAt: e.lastUsedAt }));
    for (const id of pickEvictions(active, opts.limit())) {
      const entry = entries.get(id);
      if (!entry) continue;
      // Remove before releasing, or the next round would pick the same one again.
      entries.delete(id);
      try {
        entry.release();
      } catch (e) {
        opts.onReleaseError?.(e, id);
      }
    }
  };
  return {
    register(id, release) {
      entries.set(id, { lastUsedAt: opts.now(), release });
      enforce();
    },
    touch(id) {
      const entry = entries.get(id);
      if (!entry) return;
      entry.lastUsedAt = opts.now();
      enforce();
    },
    unregister(id) {
      entries.delete(id);
    },
  };
}
