// vendored from obsidian-kit@0.167.0, src/apps/three-d-codeblocks/obsidian/read-only-controller.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Controller fuer die Wege ohne Codeblock (Embed, FileView): steuerbar, aber
// nicht speicherbar. Bewusst eine geteilte Fabrik statt zweier gleicher
// Methodensaetze — der Unterschied zwischen den beiden Wegen ist nur, woher
// Host und Label kommen.
import { Notice } from "obsidian";
import type { ViewportController } from "../core/active-viewport";
import { t } from "../strings";
import type { EditUiModel } from "../core/edit-session";
import type { ViewSpec } from "../core/view-spec";
import { editFormatFor } from "../core/edit-target";
import type { PanelTarget } from "../core/shapes/panel-state";

interface HostLike {
  currentView(): ViewSpec | null;
  snapshot?(): string | null;
  applyView(spec: ViewSpec | null): void;
}

// `editPanel` optional (Task 12): Embed/FileView haben seit Task 12 einen eigenen
// EditCoordinator, aber die Fabrik bleibt fuer beide Wege (mit und ohne Edit) nutzbar.
// Nur ins Rueckgabeobjekt aufnehmen, wenn er mitgegeben wurde -- sonst zeigt die
// Sidebar faelschlich eine (leere) Edit-Sektion fuer Controller ohne Coordinator.
/** Das Prompt-Fenster ändert glTF/GLB (nur `name.edit.*`); alles andere, auch STL, ist dort „nicht änderbar“. */
export function modelFileTarget(file: { path: string; basename: string } | null | undefined): PanelTarget | null {
  return file && editFormatFor(file.path) !== null ? { kind: "file", path: file.path, label: file.basename } : null;
}

export function readOnlyController(
  host: () => HostLike | null,
  label: () => string,
  editPanel?: () => EditUiModel | null,
  shapesTarget?: () => PanelTarget | null,
): ViewportController {
  return {
    label,
    getView: () => host()?.currentView() ?? null,
    snapshot: () => host()?.snapshot?.() ?? null,
    applyView: (spec) => host()?.applyView(spec),
    canSave: () => false,
    async save() {
      new Notice(t("reason.noBlock"));
    },
    ...(editPanel ? { editPanel } : {}),
    ...(shapesTarget ? { shapesTarget } : {}),
  };
}
