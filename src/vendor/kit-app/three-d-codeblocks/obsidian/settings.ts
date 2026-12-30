// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/obsidian/settings.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Deklarative Einstellungen: der Host fragt `getSettingDefinitions()` ab (Floor 1.15.1) und ruft
// `display()` bei nichtleerer Liste nie. Nur so erscheinen die Zeilen in der Settings-Suche.
// Fast alle Zeilen sind reine Controls; die Hilfe-Zeile, die Statusleisten-Zeile und der
// LLM-Abschnitt sind `render`-Hatches. Die Seite baut die Kit-Übersicht (`settings-overview`) aus Bereichen:
// Fachbereich „3D-Ansicht“, dann fest Ablage · Darstellung · Verbindung · Erweitert (13 Zeilen: Abschnitte, keine Unterseiten).

import {
  PluginSettingTab,
  type App,
  type Setting,
  type SettingDefinitionItem,
} from "obsidian";
import { functionChoiceStore, functionModelSettingDefinition } from "../../../kit-obsidian/function-models-setting";
import { DEFAULT_SETTINGS, FUNCTION_IMAGE, MAX_CONTEXTS_LIMIT, validateSettings, type PluginSettings } from "../core/settings-types";
import type { ThreeDCodeblocksPlugin } from "./app";
import { helpTexts } from "../ui-texts";
import { getLang, t } from "../strings";
import { githubHelpUrls } from "../../../kit-obsidian/help-setting";
import { settingBodyHost } from "../../../kit-obsidian/settings_walker";
import { installSettingsOverviewRefresh, settingsOverviewDefinitions, type SettingsArea } from "../../../kit-obsidian/settings-overview";
import { statusBarSettingDefinition } from "../../../kit-obsidian/status-bar-item";
import { promptHistorySettingDefinitions } from "../../../kit-obsidian/prompt-history";
import { HISTORY_FOLDER } from "./history";

export class SettingsTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: ThreeDCodeblocksPlugin,
  ) {
    super(app, plugin);
    installSettingsOverviewRefresh(this, () => this.areas());
  }

  /** Die Zeilen nach Bereichen: Fachbereich „Ansicht“, dann Ablage · Darstellung · Verbindung · Erweitert (feste Namen und Texte aus dem Kit). */
  private areas(): SettingsArea[] {
    return [
      {
        kind: "fach",
        name: t("settings.areaView"),
        desc: t("settings.areaView.desc"),
        items: [
          {
            name: t("settings.viewMode"),
            desc: t("settings.viewMode.desc"),
            control: {
              type: "dropdown",
              key: "viewMode",
              options: {
                immediate: t("settings.viewMode.immediate"),
                "on-click": t("settings.viewMode.on-click"),
              },
            },
          },
          {
            name: t("settings.defaultHeight"),
            desc: t("settings.defaultHeight.desc"),
            control: { type: "number", key: "defaultHeight", min: 1, step: 1, defaultValue: DEFAULT_SETTINGS.defaultHeight },
          },
          {
            name: t("settings.autoRotate"),
            desc: t("settings.autoRotate.desc"),
            control: { type: "toggle", key: "autoRotate" },
          },
          {
            name: t("settings.showGrid"),
            desc: t("settings.showGrid.desc"),
            control: { type: "toggle", key: "showGrid" },
          },
          {
            name: t("settings.lighting"),
            desc: t("settings.lighting.desc"),
            control: {
              type: "dropdown",
              key: "lighting",
              options: {
                off: t("settings.lighting.off"),
                faithful: t("settings.lighting.faithful"),
                contrast: t("settings.lighting.contrast"),
              },
            },
          },
          {
            name: t("settings.modelLights"),
            desc: t("settings.modelLights.desc"),
            control: {
              type: "dropdown",
              key: "modelLights",
              options: {
                prefer: t("settings.modelLights.prefer"),
                ignore: t("settings.modelLights.ignore"),
              },
            },
          },
          {
            name: t("settings.placement"),
            desc: t("settings.placement.desc"),
            control: {
              type: "dropdown",
              key: "panelPlacement",
              options: {
                auto: t("settings.placement.auto"),
                sidebar: t("settings.placement.sidebar"),
                toolbar: t("settings.placement.toolbar"),
              },
            },
          },
        ] satisfies SettingDefinitionItem<keyof PluginSettings>[],
      },
      {
        kind: "storage",
        items: [
          {
            name: t("settings.acceptAs"),
            desc: t("settings.acceptAs.desc"),
            control: {
              type: "dropdown",
              key: "acceptAs",
              options: { block: t("settings.acceptAs.block"), file: t("settings.acceptAs.file") },
            },
          },
          ...promptHistorySettingDefinitions({
            app: this.app,
            lang: getLang() === "de" ? "de" : "en",
            folder: () => this.plugin.settings.historyFolder,
            defaultFolder: HISTORY_FOLDER,
            keep: () => this.plugin.settings.historyKeep,
            configDir: this.app.vault.configDir,
            onChange: async (key, value) => {
              if (key === "folder") this.plugin.settings.historyFolder = String(value);
              else this.plugin.settings.historyKeep = Number(value);
              await this.plugin.saveSettings();
              this.plugin.refreshPromptAccept();
            },
          }),
        ] satisfies SettingDefinitionItem<keyof PluginSettings>[],
      },
      {
        kind: "appearance",
        // Eintrag des Prompt-Panels in der Statusleiste (UI-STANDARD §8): Standard an; der Halter legt ihn an oder hängt ihn ab.
        items: [
          statusBarSettingDefinition({
            value: this.plugin.settings.showStatusBar,
            strings: { lang: getLang() },
            onChange: async (value) => {
              this.plugin.settings.showStatusBar = value;
              this.plugin.promptHost.setStatusBarVisible(value);
              await this.plugin.saveSettings();
            },
          }),
        ] satisfies SettingDefinitionItem<keyof PluginSettings>[],
      },
      {
        kind: "connection",
        // Texte kommen aus dem Kit (englische Default-Texte) — kein eigenes Buendel.
        items: [
          { name: t("settings.llm"), desc: "", render: (setting: Setting) => this.plugin.llm.renderSettings(settingBodyHost(setting), { lang: getLang() }) },
          functionModelSettingDefinition({
            llm: () => this.plugin.llmVision,
            id: FUNCTION_IMAGE,
            choices: functionChoiceStore(() => this.plugin.settings, () => this.plugin.saveSettings()),
            name: t("settings.imageModel"),
            desc: t("settings.imageModel.desc"),
            emptyLabel: t("settings.imageModel.empty"),
            lang: getLang(),
          }),
        ] satisfies SettingDefinitionItem<keyof PluginSettings>[],
      },
      {
        kind: "advanced",
        items: [
          // Bewusst hier und nicht unter „Verbindung“: dort steht der eine Endpunkt, den der Mensch selbst wählt. Dieser Schalter lässt jede geöffnete Notiz beliebige Adressen ansprechen;
          // er ist aus, wird selten gebraucht, und die Fehlermeldung eines blockierten Modells nennt ihn beim Namen.
          {
            name: t("settings.external"),
            desc: t("settings.external.desc"),
            control: { type: "toggle", key: "allowExternalResources" },
          },
          {
            name: t("settings.maxContexts"),
            desc: t("settings.maxContexts.desc"),
            // Obergrenze aus derselben Konstante, gegen die `validateSettings` klemmt.
            control: { type: "slider", key: "maxContexts", min: 0, max: MAX_CONTEXTS_LIMIT, step: 1 },
          },
          {
            name: t("settings.locked"),
            desc: t("settings.locked.desc"),
            control: { type: "text", key: "lockedNodePrefixes" },
          },
        ] satisfies SettingDefinitionItem<keyof PluginSettings>[],
      },
    ];
  }

  // ── Die eine Wahrheit ────────────────────────────────────────────────────
  // Jeden `key` bindet das `satisfies` an den Zeilen in `areas()` an ein echtes
  // Settings-Feld: ein Tippfehler bricht den Build, statt zur Laufzeit stumm ins
  // Leere zu greifen (der Host liest den Wert nur ueber getControlValue).
  getSettingDefinitions(): SettingDefinitionItem<keyof PluginSettings>[] {
    // Hilfe-Zeile (UI-STANDARD §8) zuerst: die Übersicht setzt sie vor alles andere.
    return settingsOverviewDefinitions({ help: { ...githubHelpUrls("3d-codeblocks"), texts: helpTexts() }, areas: this.areas(), lang: getLang() }) as SettingDefinitionItem<keyof PluginSettings>[];
  }

  getControlValue(key: string): unknown {
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    // Immer durch validateSettings: das ist die einzige Stelle, die Muellwerte
    // abfaengt. Der deklarative Host validiert nur den Typ, nicht unsere Grenzen.
    this.plugin.settings = validateSettings({ ...this.plugin.settings, [key]: value });
    await this.plugin.saveSettings();

    if (key === "panelPlacement") {
      // Sonst wirkt die neue Wahl erst nach einem Reload -- bereits offene
      // Bloecke behalten sonst ihre alte Leiste (oder keine), bis irgendein
      // anderer Grund sie neu zeichnet.
      this.plugin.syncAllToolbars();
    }
  }

  override hide(): void {
    super.hide?.();
    this.plugin.llm.hideSettings();
  }
}
