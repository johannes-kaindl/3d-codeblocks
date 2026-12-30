// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/prompt-panel.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Prompt-Panel (Spec Modell per Prompt § 6). Seit K9 Etappe 3 (Welle 36) eine dünne Ansicht über dem Kit-Rahmen `buildPromptPanel`:
// der Rahmen zeichnet die acht Stationen (Ziel, Modellzeile, Auftrag, Lauf, Ergebnis, Runden, Übernehmen, Schließen), der Halter
// (`createPromptPanelHost`, in `main.ts` gebaut) hält Lauf, Sitzung und Entwurf über das Schließen hinaus. Hier steht nur, was `shapes` ist:
// der Lauf (Anfrage, Prüfung der Antwort, Runde), die 3D-Vorschau, die Änderungsliste, die Schreibwege und die Texte, die fachlich uns gehören.
// Der Ablauf des Laufs stammt aus `runBody` der früheren Ansicht (Herkunft lingotuner/src/obsidian/view.ts, 2026-10-03); Eigenzustand,
// Handvergleich (`controller !== ctrl`), Hub mit dem Tab „Versionen“ und das Zeichnen sind ins Kit gewandert.
import { ItemView, type App, type MarkdownView, type WorkspaceLeaf } from "obsidian";
import { letModEnterThrough } from "../../../kit-obsidian/mod-enter";
import { PANEL_TEXTS } from "../ui-texts";
import { getLang } from "../strings";
import { buildGltfMessages, gltfEntries, gltfInventory, isGltfTarget, readEditsAnswer } from "../core/gltf-prompt";
import { withGlbJson } from "../core/gltf-patch";
import { parseLockedPrefixes } from "../core/settings-types";
import { acceptGltfEdits, readGltfSource } from "./gltf-prompt-accept";
import { createResourceResolver } from "./gltf-resources";
import type { EditIo } from "./edit-mode";
import { changeFeedbackText, createChangeReviewHook } from "../../../kit-obsidian/change-review";
import { resolveAcceptStrings } from "../../../kit-obsidian/panel-accept-strings";
import { editTargetPath } from "../core/edit-target";
import type { SnapshotTarget } from "../../../kit-obsidian/snapshot-browser";
import { modelSnapshotTarget, snapshotModel } from "./model-snapshots";
import type { ChangeFeedback, ChangeReviewHook } from "../../../kit/change-review";
import { applyChanges } from "../core/shapes/changes";
import { convertShapesText } from "../core/shapes/convert";
import { formatShapes, partsFromLlm } from "../core/shapes/format";
import { baseTextForRefine, entriesOf, entryLabel, shapesEngine, problemLines, type PanelState, type PanelTarget, type ShapesArt, type ShapesEntry, type ShapesRound } from "../core/shapes/panel-state";
import { buildCreateMessages, buildRefineMessages, IMAGE_ONLY_PROMPT, readChangesAnswer, readPartsAnswer, type PromptMessage } from "../core/shapes/protocol";
import { imageMessage, type ImageMessage } from "../../../kit/image-message";
import { failureHint, qualityLine } from "../core/shapes/quality";
import type { HostRunCall, HostRunResult } from "../../../kit/panel-host";
import { taskKind } from "../../../kit/panel-session";
import { activeRound } from "../../../kit/rounds";
import { addRound, feedbackOf, type RoundBody } from "../../../kit/review-rounds";
import type { FunctionModelConnection } from "../../../kit-obsidian/function-model-connection";
import type { LlmConnection } from "../../../kit-obsidian/llm-connection";
import { sourceViewOf, type AcceptEnv } from "../../../kit-obsidian/panel-accept";
import { buildPromptPanel, type PromptPanel, type PromptPanelDeps as PromptPanelKitDeps, type PromptPanelAnyWay, type PromptPanelSlots, type PromptPanelWay } from "../../../kit-obsidian/prompt-panel";
import type { PromptPanelHost } from "../../../kit-obsidian/prompt-panel-host";
import { errorMessage } from "../../../kit/error-message";
import type { PromptPanelStrings } from "../../../kit-obsidian/prompt-panel-strings";
import { readLlmResult } from "../../../kit-obsidian/llm-ask";
import type { ThinkingControlOptions } from "../../../kit-obsidian/thinking-control";
import { acceptKind, acceptSpecFor, saveOpenShapesViews } from "./accept";
import { VIEW_TYPE_PROMPT } from "./prompt-panel-id";
import { buildBox } from "./render-box";
import { ViewerHost, type HostBaseDeps } from "./viewer-host";
import { commentDialog, renderChangeList } from "./review";
import { CHANGE_REVIEW_DEFAULT } from "../../../kit-obsidian/change-review";
import { changeReviewStep } from "../../../kit-obsidian/change-review";

export { VIEW_TYPE_PROMPT };

/** Der Halter dieses Plugins: Sitzung ist der `PanelState` (Ziel und Runden). */
export type ShapesPanelHost = PromptPanelHost<PanelState>;

const encode = (text: string): ArrayBuffer => {
  const bytes = new TextEncoder().encode(text);
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
};

// ---- Der Lauf (Halter-Option `run`) -----------------------------------------------------------

export interface ShapesRunDeps {
  llm: LlmConnection;
  /** Aktueller Text des Ziels; `null` = das Modell ist weg (oder Ziel `new`/`other`). Ein Wurf nennt den Grund, aus dem es sich nicht bearbeiten lässt. */
  readTargetText(t: PanelTarget): Promise<string | null>;
  /** Die Bildwahl des Fensters: liegt ein Bild an, geht die Anfrage mit ihm an die Verbindung für Bildmodelle. */
  image?: { llm: FunctionModelConnection; dataUrls(): string[] };
  /** Gesperrte Knoten-Präfixe aus den Einstellungen (nur glTF/GLB). */
  lockedPrefixes?: () => string[];
}

type Answer = { ok: true; body: RoundBody<ShapesEntry> } | { ok: false; reason: string };

function readCreate(content: string): Answer {
  const answer = readPartsAnswer(content);
  if (!answer.ok) return { ok: false, reason: `${answer.reason}.` };
  const { parts } = partsFromLlm(answer.parts);
  if (parts.length === 0) return { ok: false, reason: `${PANEL_TEXTS.noUsableParts}.` };
  const text = formatShapes({}, parts);
  const conv = convertShapesText(text);
  if (!conv.ok) return { ok: false, reason: conv.messages.join(" ") };
  return { ok: true, body: { form: "whole", text, decision: "accepted" } };
}

function readRefine(content: string, base: string): Answer {
  const answer = readChangesAnswer(content);
  if (!answer.ok) return { ok: false, reason: `${answer.reason}.` };
  const applied = applyChanges(base, answer.changes);
  if (!applied.ok) return { ok: false, reason: `${applied.problems.join("; ")}.` };
  const entries = entriesOf(answer.changes, applied.before, applied.after);
  if (applied.text === base || entries.length === 0) return { ok: false, reason: PANEL_TEXTS.answerChangesNothing };
  return { ok: true, body: { form: "list", entries, decisions: [] } };
}

function readEdits(content: string, base: string, locked: string[]): Answer {
  const answer = readEditsAnswer(content);
  if (!answer.ok) return { ok: false, reason: `${answer.reason}.` };
  const made = gltfEntries(base, answer.edits, locked);
  if (!made.ok) return { ok: false, reason: `${made.problems.join("; ")}.` };
  if (made.entries.length === 0) return { ok: false, reason: PANEL_TEXTS.answerChangesNothing };
  return { ok: true, body: { form: "list", entries: made.entries, decisions: [] } };
}

/** Die Bilder hängen an der letzten Nutzer-Nachricht. Ohne Auftrag bei „neu“ sagt ein fester Satz, was mit dem Bild geschehen soll. */
function withImages(messages: readonly PromptMessage[], urls: readonly string[]): (PromptMessage | ImageMessage)[] {
  return messages.map((m, i) => (i === messages.length - 1 ? imageMessage(m.content === "" ? IMAGE_ONLY_PROMPT : m.content, urls) : m));
}

/** Ein Lauf: Senden → Anfrage → Ergebnis. Der Halter besorgt den Handvergleich (ein spätes Ergebnis eines abgebrochenen Laufs ändert nichts),
 *  die Sperre gegen einen zweiten Lauf und den Puffer der Antwort; hier steht nur, was `shapes` ist. */
export function createShapesRun(d: ShapesRunDeps): (call: HostRunCall<PanelState>) => Promise<HostRunResult<PanelState>> {
  return async (call) => {
    const { session, instruction, signal, io } = call;
    const kind = taskKind(session);
    const target = session.target;
    // Vor dem Lauf gelesen: die Auswahl der Runde, auf der aufgebaut wird, gilt für die ganze Anfrage.
    const basedOn = session.rounds.active >= 0 ? session.rounds.active : null;

    let base: string | null = null;
    let messages;
    if (kind === "refine") {
      try {
        base = baseTextForRefine(session, await d.readTargetText(target));
      } catch (error) {
        return { ok: false, kind: "error", message: errorMessage(error) };
      }
      if (signal.aborted) return { ok: false, kind: "aborted" };
      if (base === null) return { ok: false, kind: "error", message: target.kind === "block" ? PANEL_TEXTS.blockGone : PANEL_TEXTS.modelGone };
      // Ablehnungen und Kommentare der aktiven Runde gehen mit; ohne sie bleibt die gemessene Vorlage unangetastet.
      const last = activeRound(session.rounds);
      const feedback = last === null ? [] : feedbackOf(last, entryLabel);
      if (isGltfTarget(target)) {
        let parts;
        try {
          parts = gltfInventory(base, d.lockedPrefixes?.() ?? []);
        } catch {
          return { ok: false, kind: "error", message: PANEL_TEXTS.gltfNoParts };
        }
        if (parts.length === 0) return { ok: false, kind: "error", message: PANEL_TEXTS.gltfNoParts };
        messages = buildGltfMessages(parts, instruction, feedback);
      } else messages = buildRefineMessages(base, instruction, feedback);
    } else {
      messages = buildCreateMessages(instruction);
    }
    const urls = d.image?.dataUrls() ?? [];
    const withPicture = urls.length > 0 && d.image !== undefined ? d.image.llm : null;
    const llm = withPicture ?? d.llm;
    // Am Auftrag selbst: Verlauf und Fehlerhinweis nennen dann das Modell, das antwortet, nicht das des Fensters.
    if (withPicture !== null) {
      call.model = (await withPicture.modelName()) || call.model;
      if (signal.aborted) return { ok: false, kind: "aborted" };
    }
    const sent = urls.length > 0 ? withImages(messages, urls) : messages;

    io.start();
    let raw = "";
    // Die Antwort ist JSON, kein Markdown: der Halter puffert den Rohtext, der Rahmen zeigt ihn als Text.
    const onToken = (t: string): void => { raw += t; io.onToken(t); };
    // Gemma 4 schreibt sein Denken ohne Öffner in den Inhalt; der Kit-Client erkennt es am Kanalende und meldet, dass der bisherige Inhalt Denken war.
    const onContentReset = (): void => { raw = ""; io.onContentReset(); };

    const r = await llm.complete({ messages: sent }, { onToken, onReasoning: (t) => { io.onReasoning(t); }, onContentReset, signal });
    // Abgebrochen heißt abgebrochen, auch wenn das Ergebnis noch „ok“ ankam; ein abgeschnittenes JSON ist nie eine Teilantwort.
    const read = readLlmResult(r, { signal, streamed: raw, truncated: "error" });
    const hint = (): string => failureHint(call.model, isGltfTarget(target) ? "arrange" : kind, undefined, { family: llm.source().family });

    if (!read.ok) {
      if (read.kind === "aborted") return { ok: false, kind: "aborted" };
      if (read.kind === "no-endpoint") return { ok: false, kind: "no-endpoint", detail: PANEL_TEXTS.noEndpointDetail(read.detail, read.sourceKind ?? undefined) };
      if (read.kind === "truncated") return { ok: false, kind: "error", message: `${PANEL_TEXTS.cutOff} ${hint()}` };
      return { ok: false, kind: "error", message: read.detail };
    }
    const content = read.content;
    const made = kind === "create" ? readCreate(content)
      : isGltfTarget(target) ? readEdits(content, base ?? "", d.lockedPrefixes?.() ?? [])
      : readRefine(content, base ?? "");
    // Der Rohtext bleibt im Antwortbereich stehen; keine Runde.
    if (!made.ok) return { ok: false, kind: "error", message: `${made.reason} ${hint()}` };

    const start = kind === "refine" && session.rounds.rounds.length === 0 ? { ...session, startText: base } : session;
    const art: ShapesArt = kind === "create" ? "create" : "prompt";
    const added = addRound(shapesEngine, start, { art, instruction, basedOn: kind === "create" ? null : basedOn, body: made.body });
    if ("problem" in added) return { ok: false, kind: "error", message: problemLines(added.problem).join("; ") };
    return { ok: true, session: added, message: kind === "create" ? PANEL_TEXTS.doneCreate : PANEL_TEXTS.done };
  };
}

// ---- Texte, die fachlich uns gehören ---------------------------------------------------------

/** Was das Plugin im Rahmen selbst sagt (Name des Ziels, Platzhalter); der Rest kommt aus dem Kit. */
export function promptPanelStrings(): Partial<PromptPanelStrings> {
  return {
    targetNew: PANEL_TEXTS.targetNew,
    placeholderCreate: PANEL_TEXTS.placeholderCreate,
    placeholderRefine: PANEL_TEXTS.placeholderRefine,
    unsupported: (label) => PANEL_TEXTS.unsupported(label),
  };
}

// ---- Schreibwege ------------------------------------------------------------------------------

/** Die Schreibwege des Fensters. Neues Ziel: zwei Knöpfe (Block am Cursor, Datei), `primary` bestimmt den Hauptknopf; ein bestehender Block oder eine bestehende
 *  Datei hat einen Weg „Übernehmen“. Die offenen `.shapes`-Ansichten werden vor dem Schreiben gespeichert (`prepare`, nur beim Ziel `file`); wirft das, wird nichts geschrieben. */
export function shapesWays(
  session: PanelState,
  d: { primary: "block" | "file"; lastEditor: () => MarkdownView | null; app: App },
): PromptPanelWay<PanelState>[] {
  const spec = acceptSpecFor(session);
  const kind = acceptKind;
  const prepare = (s: PanelState): Promise<void> => saveOpenShapesViews(d.app, s);
  if (session.target.kind !== "new") return [{ id: "apply", label: PANEL_TEXTS.accept, spec, kind, prepare }];
  // Ohne offene Quellansicht gibt es keinen Cursor: der Grund steht neben dem Knopf (der Rahmen liest ihn über `aria-describedby`).
  const noteReason = (): string | null => {
    const v = sourceViewOf(d.lastEditor());
    if ("none" in v) return PANEL_TEXTS.noNoteOpen;
    if ("reading" in v) return PANEL_TEXTS.noteInReadingView;
    return null;
  };
  const block: PromptPanelWay<PanelState> = { id: "block", label: PANEL_TEXTS.acceptBlock, spec, kind, where: "block", blockedReason: noteReason, prepare };
  const file: PromptPanelWay<PanelState> = { id: "file", label: PANEL_TEXTS.acceptFile, spec, kind, where: "file", prepare };
  return d.primary === "file" ? [file, block] : [block, file];
}

/** glTF/GLB: ein eigener Weg, der nur `name.edit.*` schreibt (`gltf-prompt-accept.ts`), nie über den Textschreiber des Rahmens. */
export function gltfWays(apply: () => Promise<void>): PromptPanelAnyWay<PanelState>[] {
  return [{ id: "apply", label: PANEL_TEXTS.accept, apply }];
}

// ---- Die Ansicht ------------------------------------------------------------------------------

export interface PromptPanelDeps extends HostBaseDeps {
  host: ShapesPanelHost;
  llm: LlmConnection;
  /** Zustand und Schalter der Denk-Steuerung in der Modellzeile (ohne Texte). */
  thinking: Pick<ThinkingControlOptions, "family" | "backend" | "current" | "onLevel" | "setLevel" | "levelPicker">;
  /** Aktueller Text des Ziels; `null` = das Modell ist weg (oder Ziel `new`/`other`). */
  readTargetText(t: PanelTarget): Promise<string | null>;
  openSettings(): void;
  /** Der Auftrags-Verlauf (`createShapesHistory(…).step`). */
  history?: PromptPanelKitDeps["history"];
  /** Die Bildwahl (`createPromptImages(…).step`). */
  images?: PromptPanelKitDeps["images"];
  /** Der Kit-`AcceptEnv` ohne Einstellung und Wahl (der Rahmen fragt nicht, beide Wege sind Knöpfe). */
  accept: Omit<AcceptEnv, "settings" | "choose">;
  /** Welcher Weg beim neuen Ziel der Hauptknopf ist (Einstellung `acceptAs`; ein gespeichertes `"ask"` gilt als `"block"`). */
  primaryWay: () => "block" | "file";
  /** Kennung des Plugins für den Schnappschuss (`file-snapshot`). */
  pluginId: string;
  /** Lesen und Schreiben der glTF-Dateien (derselbe wie im Bearbeitungsmodus). */
  editIo?: EditIo;
  /** `false` nach dem Entladen des Plugins. */
  alive?: () => boolean;
}

export class PromptPanelView extends ItemView {
  private panel: PromptPanel | null = null;
  private previewHost: ViewerHost | null = null;
  private gltfReview: ChangeReviewHook | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly deps: PromptPanelDeps,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_PROMPT;
  }
  getDisplayText(): string {
    return PANEL_TEXTS.title;
  }
  getIcon(): string {
    return "sparkles";
  }

  /** Testnaht: die Sitzung des Halters (Ziel und Runden). */
  state(): PanelState {
    return this.deps.host.session();
  }
  running(): boolean {
    return this.deps.host.running();
  }
  /** Testnaht: wartet auf Lauf, Schreiben und eine laufende Vorschau. */
  settled(): Promise<void> {
    return this.panel?.settled() ?? this.deps.host.settled();
  }

  /** Zeichnet die Modellzeile samt Denk-Steuerung aus dem Zustand neu (ohne Abruf). */
  refreshModelBar(): void {
    this.panel?.refreshModelBar();
  }
  /** Lädt die Modell-Liste der Zeile neu (der Endpunkt oder der Manager haben gewechselt). */
  reloadModels(): void {
    this.panel?.reloadModels();
  }
  /** Wertet die Schreibwege und ihre Sperrgründe neu aus (die zuletzt aktive Notiz hat gewechselt). */
  refreshAccept(): void {
    this.panel?.refreshAccept();
  }

  /** Öffnet die vergangenen Aufträge (`false`: der Verlauf ist aus oder das Fenster steht noch nicht). */
  openHistory(): boolean {
    return this.panel?.openHistory() ?? false;
  }

  async onOpen(): Promise<void> {
    letModEnterThrough(this);
    this.panel?.destroy();
    this.panel = buildPromptPanel<ShapesRound, PanelState>(
      this.contentEl,
      this.deps.host,
      {
        app: this.app,
        lang: getLang(),
        llm: this.deps.llm,
        thinking: this.deps.thinking,
        readTargetText: (t) => this.deps.readTargetText(t),
        openSettings: () => { this.deps.openSettings(); },
        pluginId: this.deps.pluginId,
        accept: this.deps.accept,
        snapshots: { target: (target) => this.versionsOf(target) },
        ...(this.deps.history === undefined ? {} : { history: this.deps.history }),
        ...(this.deps.images === undefined ? {} : { images: this.deps.images }),
        // Jeder Vorschlag wird geprüft, bevor er etwas überschreibt. Keine Wahl „in der Notiz“: überschrieben werden nur Codeblöcke und Dateien.
        changeReview: changeReviewStep({ mode: () => CHANGE_REVIEW_DEFAULT }),
        strings: promptPanelStrings(),
      },
      this.slots(),
    );
  }

  async onClose(): Promise<void> {
    // Obsidian wartet in onClose nicht auf einen Dialog: die Rückfrage läuft nach destroy() weiter und erreicht den Halter (Verwerfen verwirft, jeder andere Ausgang behält).
    const panel = this.panel;
    this.panel = null;
    if (panel) {
      void panel.requestClose();
      panel.destroy();
    }
    this.disposePreview();
  }

  /** Die Datei hinter „Stände dieser Datei“: bei glTF/GLB die geschriebene `name.edit.*` in ihrem eigenen Baum, sonst die Datei des Ziels. */
  private versionsOf(target: PanelTarget): SnapshotTarget | null {
    if (isGltfTarget(target) && target.kind === "file") {
      const edit = editTargetPath(target.path);
      return edit === null ? null : modelSnapshotTarget(this.deps.pluginId, edit.path);
    }
    return target.kind === "file" || target.kind === "block" || target.kind === "selection" ? { path: target.path } : null;
  }

  /** Übernehmen für glTF/GLB über den Halter: sperrt wie jeder Weg und leert die Runden nur nach Erfolg. */
  private async applyGltf(): Promise<void> {
    const io = this.deps.editIo;
    if (io === undefined) return;
    const kit = resolveAcceptStrings({ lang: getLang() === "de" ? "de" : "en" });
    // Ein Haken je Fenster: er merkt sich die Entscheidungen, wenn derselbe Vorschlag erneut geprüft wird.
    this.gltfReview ??= createChangeReviewHook(this.app, { mode: () => CHANGE_REVIEW_DEFAULT, strings: { lang: getLang() } });
    const review = this.gltfReview;
    await this.deps.host.accept((s) => acceptGltfEdits({
      io,
      lockedPrefixes: () => parseLockedPrefixes(this.deps.settings().lockedNodePrefixes),
      snapshot: (path, content) => snapshotModel(this.app, this.deps.pluginId, path, content),
      alive: this.deps.alive,
      review,
      strings: { reviewCancelled: kit.reviewCancelled ?? "", reviewRevise: kit.reviewRevise ?? "" },
      onFeedback: (feedback, action) => { this.keepFeedback(feedback, action); },
    }, s));
  }

  /** Kommentare aus dem Prüf-Dialog gehen ins Auftragsfeld (die nächste Runde), wie bei den Wegen des Kit-Rahmens. */
  private keepFeedback(feedback: ChangeFeedback[], action: "cancel" | "revise"): void {
    if (feedback.length === 0 || (action === "cancel" && !feedback.some((f) => f.comment !== undefined))) return;
    const block = changeFeedbackText(feedback, { lang: getLang() });
    const draft = this.deps.host.live().draft.trimEnd();
    if (draft.endsWith(block)) return;
    const next = draft === "" ? block : `${draft}\n\n${block}`;
    this.deps.host.setDraft(next);
    const input = this.contentEl.querySelector?.<HTMLTextAreaElement>("textarea.okit-prompt-panel-input");
    if (input) input.value = next;
  }

  private disposePreview(): void {
    this.previewHost?.dispose();
    this.previewHost = null;
  }

  // ---- Slots ----------------------------------------------------------------------------------

  private slots(): PromptPanelSlots<ShapesRound, PanelState> {
    const family = () => this.deps.llm.source().family;
    return {
      renderPreview: async (host, round, text, ctx) => {
        // Jedes Zeichnen hat ein eigenes Wurzelelement (der Rahmen hängt das alte ab); die alte Vorschau wird hier abgebaut, bevor die neue beginnt.
        this.disposePreview();
        if (round === null || text === null) return;
        const parts = buildBox(host, { height: 260 });
        const viewer = new ViewerHost(parts.stage, parts.message, { ...this.deps, managed: false });
        this.previewHost = viewer;
        const target = this.deps.host.session().target;
        if (target.kind === "file" && isGltfTarget(target)) {
          await viewer.render({
            // Bei GLB steckt die Geometrie neben dem JSON: die Vorschau nimmt den Container der Grundlage mit dem JSON der Runde.
            provideBytes: async () => {
              const source = this.deps.editIo === undefined ? null : await readGltfSource(this.deps.editIo, target.path);
              return source?.bytes ? withGlbJson(source.bytes, text) : encode(text);
            },
            format: "gltf", inspectContainer: false, label: "preview",
            resources: createResourceResolver(this.app, target.path, () => this.deps.settings().allowExternalResources),
          });
        } else await viewer.render({ provideBytes: async () => encode(text), format: "shapes", inspectContainer: false, label: "preview" });
        // Eine neuere Vorschau hat inzwischen übernommen und diese schon abgebaut; ist das Fenster zu, gibt dieses Zeichnen den Viewport zurück.
        if (!ctx.current() && this.previewHost === viewer) this.disposePreview();
      },
      renderChanges: (host, round, session, ctx) => { renderChangeList(host, round, session, ctx, commentDialog(this.app)); },
      roundLabel: (round) => round.instruction,
      roundMeta: (round) => (round.body.form === "list" ? PANEL_TEXTS.roundChanges(round.body.entries.length) : PANEL_TEXTS.roundNew),
      roundText: (round) => round.result,
      // Der glTF-Prompt ist eigens gemessen, die Zahlen des `shapes`-Verfeinerns gelten für ihn nicht.
      quality: (model, task) => qualityLine(model, isGltfTarget(this.deps.host.session().target) ? "arrange" : task, undefined, { family: family() }),
      acceptWays: (session) => isGltfTarget(session.target)
        ? gltfWays(() => this.applyGltf())
        : shapesWays(session, { primary: this.deps.primaryWay(), lastEditor: this.deps.accept.lastEditor, app: this.app }),
      dispose: () => { this.disposePreview(); },
    };
  }
}
