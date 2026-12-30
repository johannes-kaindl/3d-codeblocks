// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/index.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** App `three-d-codeblocks` (Plugin 3D Codeblocks): GLB, glTF, STL und weitere Formate in Notizen, die Shapes-Sprache und „Modell per Prompt“.
 *  Die CSS-Konstanten (`./styles`) laufen nicht über diesen Index, sonst landeten sie in `main.js`. */
import type { Plugin } from "obsidian";
import type { PanelTarget } from "./core/shapes/panel-state";
import { ThreeDCodeblocksApp } from "./obsidian/app";
import { watchExternalSettings } from "../../kit-obsidian/external-settings";

export { ThreeDCodeblocksApp, type ThreeDCodeblocksPlugin, type ThreeDCodeblocksSeam } from "./obsidian/app";
export { THREE_D_CODEBLOCKS_STRINGS_DE, THREE_D_CODEBLOCKS_STRINGS_EN } from "./strings";

/** Einstieg der App: hängt die Naht ans Plugin-Objekt, meldet den Abbau an und lädt. */
export async function mountThreeDCodeblocks(plugin: Plugin): Promise<ThreeDCodeblocksApp> {
  const app = new ThreeDCodeblocksApp(plugin);
  const forward = (key: "settings" | "llm" | "promptHost") => ({
    get: () => app[key],
    set: (value: never) => { app[key] = value; },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperties(plugin, {
    settings: forward("settings"),
    llm: forward("llm"),
    llmVision: { get: () => app.llmVision, enumerable: true, configurable: true },
    promptHost: forward("promptHost"),
    active: { value: app.active, enumerable: true, configurable: true },
    saveSettings: { value: () => app.saveSettings(), writable: true, configurable: true },
    openPromptPanel: { value: (target?: PanelTarget) => app.openPromptPanel(target), writable: true, configurable: true },
    syncAllToolbars: { value: () => app.syncAllToolbars(), writable: true, configurable: true },
    refreshPromptAccept: { value: () => app.refreshPromptAccept(), writable: true, configurable: true },
  });
  // Zuerst angemeldet, läuft deshalb beim Entladen nach allen späteren Registrierungen.
  // Vor dem ersten loadData: Sync vom anderen Gerät neu einlesen (Kit `external-settings`).
  const external = watchExternalSettings(plugin, () => app.settings, (data) => app.reloadSettings(data));
  external.onUnload(() => app.unload());
  await external.start(() => app.load());
  return app;
}
