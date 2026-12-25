// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/obsidian/review.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Die Prüfliste des Prompt-Fensters auf dem Kit-Baustein `round-review` (wie SVG Studio): je Teil eine Karte mit Annehmen, Ablehnen und Kommentar, dazu „Alle annehmen / Alle ablehnen“.
// Vorgabe ist angenommen; jede Entscheidung läuft über `decide` und ersetzt die Sitzung, die Vorschau zeigt danach den Stand ohne den abgelehnten Eintrag. Ein neues Modell hat
// kein „Vorher“: dort zeichnet der Baustein nichts.
import type { App } from "obsidian";
import { formatDiff, type PartDiff } from "../core/shapes/diff";
import { shapesEngine, problemLines, type PanelState, type ShapesEntry, type ShapesRound } from "../core/shapes/panel-state";
import { t } from "../strings";
import { promptText } from "../../../kit-obsidian/prompt-text";
import type { ChangesCtx } from "../../../kit-obsidian/prompt-panel";
import type { RedlineSegment } from "../../../kit-obsidian/redline";
import { renderRoundReview, type RoundCard, type RoundReviewStrings } from "../../../kit-obsidian/round-review";
import type { RoundProblem } from "../../../kit/review-rounds";

function strings(): RoundReviewStrings<RoundProblem> {
  return {
    list: {
      accept: t("review.accept"),
      reject: t("review.reject"),
      comment: t("review.comment"),
      reply: t("review.reply"),
      resolve: t("review.resolve"),
      reopen: t("review.reopen"),
      acceptAll: t("review.acceptAll"),
      rejectAll: t("review.rejectAll"),
      openCount: (n) => t("panel.roundChanges", n),
      empty: t("review.empty"),
      stale: t("review.stale"),
      orphan: t("review.orphan"),
      kind: { insertion: t("review.kind.insertion"), deletion: t("review.kind.deletion"), substitution: t("review.kind.substitution") },
      decided: { accepted: t("review.decided.accepted"), rejected: t("review.decided.rejected") },
    },
    author: () => t("review.author.model"),
    round: (n) => t("core.rounds.label", n),
    failed: (detail) => t("review.failed", detail),
    problem: (p) => problemLines(p).join("; "),
    whole: () => t("panel.roundNew"),
    before: t("review.before"),
    after: t("review.after"),
    commentLabel: t("review.commentLabel"),
    ruleHead: t("review.commentLabel"),
  };
}

/** Die Zeilen eines geänderten Teils: je Feld alt → neu, durchgestrichen und unterstrichen (Form, nicht nur Farbe). */
function segmentsOf(d: PartDiff): RedlineSegment[] {
  if (d.change === "removed") return [{ kind: "del", text: formatDiff(d) }];
  if (d.change === "added") return [{ kind: "ins", text: formatDiff(d) }];
  return d.fields.flatMap((f, i): RedlineSegment[] => [
    { kind: "same", text: `${i === 0 ? `${d.name}: ` : "; "}${f.field} ` },
    { kind: "del", text: f.from },
    { kind: "same", text: " → " },
    { kind: "ins", text: f.to },
  ]);
}

export function entryCard(e: ShapesEntry): RoundCard {
  const kinds = new Set(e.diffs.map((d) => d.change));
  const changeKind = kinds.size === 1 && kinds.has("added") ? "insertion" : kinds.size === 1 && kinds.has("removed") ? "deletion" : "substitution";
  return { changeKind, segments: e.diffs.flatMap((d, i) => [...(i > 0 ? [{ kind: "same" as const, text: "\n" }] : []), ...segmentsOf(d)]) };
}

/** Der Kommentar-Dialog der Karte (`promptText` des Kits, eine leere Eingabe ist keine Antwort); `null` heißt Abbruch. */
export function commentDialog(app: App): (initial: string) => Promise<string | null> {
  return (initial) =>
    promptText(app, {
      title: t("review.commentTitle"),
      message: t("review.commentHint"),
      placeholder: t("review.commentPlaceholder"),
      initial,
      okLabel: t("review.commentOk"),
      cancelLabel: t("review.commentCancel"),
      multiline: true,
      allowEmpty: false,
    });
}

export function renderChangeList(
  host: HTMLElement, round: ShapesRound | null, session: PanelState, ctx: ChangesCtx<PanelState>, comment: (initial: string) => Promise<string | null>,
): void {
  if (round === null || round.body.form !== "list") return;
  host.createDiv({ cls: "tdcb-prompt-diff-heading", text: t("panel.diffHeading") });
  renderRoundReview(host, round, session, ctx, { engine: shapesEngine, cls: "tdcb", strings: strings(), card: entryCard, comment });
}
