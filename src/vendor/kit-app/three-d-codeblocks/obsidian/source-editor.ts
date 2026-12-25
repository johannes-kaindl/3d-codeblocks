// vendored from obsidian-kit@0.169.0, src/apps/three-d-codeblocks/obsidian/source-editor.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Der Texteditor der `.shapes`-Ansicht: der Editor des Kits, dazu die Zeilen mit Parser-Fehlern (Vorbild: neurovim-obsidian/src/diffHighlight.ts).
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { CodeEditor, type CodeEditorOptions } from "../../../kit-obsidian/code-editor";

export interface IssueLine {
  /** 1-basiert, wie die Meldungen des Parsers. */
  line: number;
  message: string;
  severity: "error" | "warning";
}

export const setIssues = StateEffect.define<IssueLine[]>();

export const issueField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    let next = decorations.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setIssues)) continue;
      const ranges: Range<Decoration>[] = [];
      for (const issue of effect.value) {
        if (issue.line < 1 || issue.line > tr.state.doc.lines) continue;
        const from = tr.state.doc.line(issue.line).from;
        ranges.push(
          Decoration.line({
            class: `tdcb-issue-line is-${issue.severity}`,
            attributes: { title: issue.message },
          }).range(from),
        );
      }
      next = Decoration.set(ranges, true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export type SourceEditorOptions = Pick<CodeEditorOptions, "ariaLabel" | "onChange" | "lang">;

/** Was die Ansicht vom Editor braucht; Tests setzen eine Attrappe ein. */
export type SourceEditorLike = Pick<SourceEditor, "setValue" | "applyExternalEdit" | "getValue" | "setIssues" | "openSearch" | "focus" | "hasFocus" | "destroy">;

export class SourceEditor extends CodeEditor {
  constructor(parent: HTMLElement, opts: SourceEditorOptions) {
    super(parent, { ...opts, extensions: issueField });
  }

  setIssues(issues: IssueLine[]): void {
    this.effect(setIssues.of(issues));
  }
}
