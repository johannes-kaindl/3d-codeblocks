// vendored from obsidian-kit@0.171.1, src/pure/typing-stand.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Der Stand vor dem Tippen: vor dem ersten Tastendruck und danach höchstens alle zehn Minuten wird der Text einer Datei gesichert. Rein, ohne Obsidian.
 *
 *  Die Pause zählt erst ab einem gelungenen Sichern. Schlägt es fehl, bleibt der Text von vor dem ersten Tastendruck vorgemerkt, und ein späterer
 *  Tastendruck versucht es mit genau diesem Text noch einmal; sonst wäre der Stand, zu dem man zurückwill, für zehn Minuten nicht da.
 *  Herkunft: three-d-codeblocks `shapes-file-view.ts`, dort zählte die Pause ab dem Versuch. */
export const TYPING_STAND_MS = 10 * 60_000;
/** So lange nach einem Fehlschlag wird nicht neu versucht. */
export const TYPING_RETRY_MS = 5_000;

export interface TypingStandOptions<F> {
  /** Sichert `text` als Stand von `file`; `false` oder ein Fehler heißt: nicht gesichert. */
  save(file: F, text: string): Promise<boolean>;
  now?: () => number;
}

interface Entry { savedAt?: number; pending?: string; triedAt?: number; running: boolean }

/** Vor jeder Änderung mit dem Text rufen, der bis dahin galt. `file` ist die Datei selbst (Obsidians `TFile`), nicht ihr Pfad: sie bleibt beim Umbenennen dieselbe, und unter dem alten Namen kann bald eine andere liegen. */
export function createTypingStand<F>(o: TypingStandOptions<F>): (file: F, before: string) => void {
  const now = o.now ?? Date.now;
  const files = new Map<F, Entry>();
  return (file, before) => {
    const e = files.get(file) ?? { running: false };
    files.set(file, e);
    const at = now();
    // Ein Sichern, das nie zurückkommt, hält nur eine Pause lang auf.
    if (e.running && at - (e.triedAt ?? at) < TYPING_STAND_MS) return;
    if (e.pending === undefined) {
      if (e.savedAt !== undefined && at - e.savedAt < TYPING_STAND_MS) return;
      // Eine leere Datei braucht keinen Stand; ohne die Pause wäre der erste der erste Buchstabe.
      if (before === "") { e.savedAt = at; return; }
      e.pending = before;
    } else if (e.triedAt !== undefined && at - e.triedAt < TYPING_RETRY_MS) return;
    e.triedAt = at;
    e.running = true;
    const text = e.pending;
    void (async () => o.save(file, text))().catch(() => false).then((ok) => {
      e.running = false;
      if (!ok) return;
      e.savedAt = at;
      delete e.pending;
    });
  };
}
