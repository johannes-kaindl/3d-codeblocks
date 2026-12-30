// vendored from obsidian-kit@0.173.0, src/apps/three-d-codeblocks/obsidian/viewport-toolbar.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Kleine Icon-Leiste oben rechts im Viewport — der Ersatz fuer die Sidebar,
// wenn sie geschlossen ist. Sichtbarkeit steuert CSS (hover/focus-within),
// die Entscheidung "gibt es sie ueberhaupt" trifft `resolvePanelTarget`.
import { setIcon } from "obsidian";
import {
  type ViewportController,
} from "../core/active-viewport";
import type { EditUiModel } from "../core/edit-session";
import type { PanelTarget } from "../core/shapes/panel-state";
import { resolvePanelTarget, type PanelPlacement } from "../core/panel-target";
import { t } from "../strings";

export function toolbarVisible(placement: PanelPlacement, panelVisible: boolean): boolean {
  return resolvePanelTarget(placement, panelVisible) === "toolbar";
}

interface ToolbarButton {
  icon: string;
  label: string;
  // `hasBlock`/`hasView` statt einem einzelnen Flag: Save braucht beides (wie die
  // Sidebar in control-panel.ts), Clear nur `hasBlock`, Fit gar nichts — ein Save-
  // Button, der aktiv ist aber ins Leere klickt, war genau der Bug, den die Sidebar
  // schon einmal fixen musste.
  disabledReason: (hasBlock: boolean, hasView: boolean) => string | null;
  run: (controller: ViewportController) => void;
}

const buttons = (): ToolbarButton[] => [
  {
    icon: "pin",
    label: t("act.saveView"),
    disabledReason: (hasBlock, hasView) =>
      !hasBlock ? t("reason.noBlock") : !hasView ? t("reason.modelLoading") : null,
    run: (controller) => {
      const spec = controller.getView();
      if (spec !== null) void controller.save(spec);
    },
  },
  {
    icon: "pin-off",
    label: t("act.clearView"),
    disabledReason: (hasBlock) => (hasBlock ? null : t("reason.noBlock")),
    run: (controller) => void controller.save(null),
  },
  {
    icon: "maximize",
    label: t("act.fit"),
    disabledReason: () => null,
    run: (controller) => controller.applyView(null),
  },
];

// Neben Fit, nur fuer Wege mit `view:`-Zeile (Block). Ohne gespeicherte Ansicht sichtbar, aber gesperrt: sonst sucht man den Knopf.
const restoreButton = (saved: NonNullable<ViewportController["savedView"]>): ToolbarButton => ({
  icon: "undo-2",
  label: t("act.restoreView"),
  disabledReason: (_hasBlock, hasView) =>
    !saved.exists() ? t("reason.noSavedView") : !hasView ? t("reason.modelLoading") : null,
  run: () => saved.restore(),
});

interface EditButtonSpec {
  icon: string;
  label: string;
  disabled: (edit: EditUiModel) => boolean;
  // `null` = kein eigener Tooltip, Label reicht als title.
  title: (edit: EditUiModel) => string | null;
  isActive?: (edit: EditUiModel) => boolean;
  run: (edit: EditUiModel) => void;
}

const editButtons = (): EditButtonSpec[] => [
  {
    icon: "move",
    label: t("act.move"),
    disabled: () => false,
    title: () => null,
    isActive: (edit) => edit.mode === "translate",
    run: (edit) => edit.setMode("translate"),
  },
  {
    icon: "scaling",
    label: t("act.scale"),
    disabled: () => false,
    title: () => null,
    isActive: (edit) => edit.mode === "scale",
    run: (edit) => edit.setMode("scale"),
  },
  {
    icon: "rotate-ccw",
    label: t("act.resetNode"),
    disabled: (edit) => edit.selection === null,
    title: () => null,
    run: (edit) => edit.reset(),
  },
  {
    icon: "save",
    label: t("act.saveEdits"),
    disabled: (edit) => !edit.dirty,
    title: (edit) => (edit.dirty ? null : t("act.noChanges")),
    run: (edit) => edit.save(),
  },
  {
    icon: "x",
    label: t("act.discardEdits"),
    disabled: () => false,
    title: () => null,
    run: (edit) => edit.discard(),
  },
];

/** Ein Icon-Button, wie ihn beide Leisten (View-Buttons, Edit-Buttons) brauchen —
 *  Icon, zugaengliches `aria-label` (UI-STANDARD §2), disabled+title, stopPropagation
 *  gegen den Klick-durch-zum-Viewport-Bug. */
function appendButton(
  bar: HTMLElement,
  icon: string,
  label: string,
  disabled: boolean,
  title: string,
  isActive: boolean,
  onClick: () => void,
): void {
  const button = bar.createEl("button", { cls: "tdcb-toolbar-button" });
  setIcon(button, icon);
  button.setAttribute("aria-label", label);
  button.disabled = disabled;
  button.title = title;
  button.toggleClass("is-active", isActive);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
}

export interface ActionButton {
  icon: string;
  label: string;
  run: () => void;
}

/** Kleine Leiste fuer Wege ohne die View-Knoepfe (shapes-Block, shapes-Datei): dieselben Knoepfe,
 *  dieselbe Sichtbarkeit (CSS `.tdcb-toolbar`: Hover, `:focus-within`, bei Touch immer), andere Aktionen. */
export function buildActionBar(parent: HTMLElement, buttons: readonly ActionButton[]): HTMLElement {
  const bar = parent.createDiv({ cls: "tdcb-toolbar" });
  for (const b of buttons) appendButton(bar, b.icon, b.label, false, b.label, false, b.run);
  return bar;
}

/** `edit` optional: ohne ihn (Embed/FileView-Altpfad) exakt das bisherige Verhalten —
 *  nur die drei View-Buttons. Mit `edit` kommt je nach `edit.active` entweder ein
 *  vierter View-Button ("Edit model") dazu, oder die View-Buttons weichen komplett
 *  den fuenf Edit-Buttons (Move/Scale/Reset/Save/Discard). `openInPanel` zeigt den Knopf zum
 *  Prompt-Fenster, sobald der Controller ein Ziel nennt (glTF/GLB, nicht STL). */
export function buildToolbar(
  parent: HTMLElement,
  controller: ViewportController,
  edit?: EditUiModel | null,
  openInPanel?: (target: PanelTarget) => void,
): HTMLElement {
  const bar = parent.createDiv({ cls: "tdcb-toolbar" });

  if (edit?.active) {
    for (const spec of editButtons()) {
      appendButton(
        bar,
        spec.icon,
        spec.label,
        spec.disabled(edit),
        spec.title(edit) ?? spec.label,
        spec.isActive?.(edit) ?? false,
        () => spec.run(edit),
      );
    }
    return bar;
  }

  const hasBlock = controller.canSave();
  const hasView = controller.getView() !== null;

  for (const spec of controller.savedView ? [...buttons(), restoreButton(controller.savedView)] : buttons()) {
    const reason = spec.disabledReason(hasBlock, hasView);
    appendButton(bar, spec.icon, spec.label, reason !== null, reason ?? spec.label, false, () =>
      spec.run(controller),
    );
  }

  if (openInPanel && controller.shapesTarget?.()) {
    appendButton(bar, "sparkles", t("act.editInPrompt"), false, t("act.editInPrompt"), false, () => {
      const target = controller.shapesTarget?.();
      if (target) openInPanel(target);
    });
  }

  if (edit) {
    appendButton(
      bar,
      "pencil",
      t("act.editModel"),
      edit.disabledReason !== null,
      edit.disabledReason ?? t("act.editModel"),
      false,
      () => edit.enter(),
    );
  }

  return bar;
}
