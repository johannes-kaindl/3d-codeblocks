// vendored from obsidian-kit@0.173.1, src/apps/three-d-codeblocks/core/settings-types.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Settings-Typ, Defaults und der validierende Merge. Pure.
//
// `validateSettings` prueft jedes Feld einzeln statt `{...DEFAULTS, ...loaded}` —
// ein Spread wuerde Muellwerte aus einer alten oder handgeschriebenen data.json
// unbesehen durchreichen. Die Mechanik dafuer kommt seit Kit 0.27.0 aus
// `../vendor/kit/settings_schema` (dorthin extrahiert aus fuenf Fassungen, eine
// davon war die hiesige); hier bleiben nur noch Typen, Defaults und das
// plugin-eigene Feld-Schema.
//
// Namenswechsel gegenueber frueher: die Funktion hiess `mergeSettings`, meint aber
// die GESCHLOSSENE Welt (unbekannte Keys fliegen raus). Im Kit heisst genau das
// `validateSettings`; `mergeSettings` ist dort die offene Welt.

import type { PanelPlacement } from "./panel-target";
import type { LightingMode, ModelLightsMode } from "./lighting";
import type { EndpointConfig } from "../../../kit/endpoint_config";
import { splitList } from "../../../kit/split-list";
import type { EndpointChoice } from "../../../kit/endpoint-source";
import { DEFAULT_REQUEST_SETTINGS, type RequestSettings } from "../../../kit/sampling-profiles";
import { loadLlmSettings, type FunctionChoices } from "../../../kit/llm-settings";
import {
  check,
  oneOf,
  validateSettings as validateAgainstSchema,
  type FieldCheck,
  type SettingsSchema,
} from "../../../kit/settings_schema";

export type ViewMode = "immediate" | "on-click";

/** Welcher Schreibweg beim neuen Ziel der Hauptknopf des Prompt-Panels ist. Beide Wege stehen als Knöpfe da; ein früher gespeichertes "ask" (Dialog) gilt als "block". */
export type AcceptAs = "block" | "file";

export interface PluginSettings {
  viewMode: ViewMode;
  defaultHeight: number;
  autoRotate: boolean;
  showGrid: boolean;
  maxContexts: number;
  panelPlacement: PanelPlacement;
  lockedNodePrefixes: string;
  /** `.gltf`-Nebendateien duerfen von http(s) kommen. Aus: nur der eigene Vault. */
  allowExternalResources: boolean;
  /** Wie stark das Plugin die Szene aufbereitet (Umgebung + Tone Mapping). */
  lighting: LightingMode;
  /** Was mit den Lichtern aus der Datei geschieht. */
  modelLights: ModelLightsMode;
  /** Lokale Endpunkt-Liste der LLM-Anbindung (Schluessel liegen im Schluesselbund, `secretId`). */
  endpoints: EndpointConfig[];
  /** Wahl in der Endpunkt-Quelle (gilt nur mit Endpoint-Manager). */
  endpointChoice?: EndpointChoice | undefined;
  /** Eigene Modelle je Funktion ({@link FUNCTION_IMAGE}); fehlt das Feld, gilt überall das Modell des Plugins. */
  functions?: FunctionChoices;
  /** Sampling-Einstellungen der LLM-Anbindung. */
  request: RequestSettings;
  acceptAs: AcceptAs;
  /** Auftrags-Verlauf: Ordner im Vault (leer = Vorgabe) und wie viele Einträge bleiben (0 = aus). */
  historyFolder: string;
  historyKeep: number;
  /** Eintrag des Prompt-Panels in der Statusleiste (Lauf ohne Fenster, Ergebnis wartet). */
  showStatusBar: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  viewMode: "immediate",
  defaultHeight: 400,
  autoRotate: false,
  showGrid: false,
  maxContexts: 6,
  panelPlacement: "auto",
  lockedNodePrefixes: "env__",
  allowExternalResources: false,
  // "faithful" statt "off": `metallicFactor` hat in glTF den Default 1.0, der haeufigste
  // Materialfall ist also poliertes Metall — und das ist ohne Umgebung schwarz. Der alte
  // Auslieferungszustand war damit der fehlerhafte.
  lighting: "faithful",
  modelLights: "prefer",
  endpoints: [],
  // Schluessel muss existieren (geschlossene Welt in validateSettings), `{}` ist "keine Wahl" (wie das Kit).
  endpointChoice: {},
  request: DEFAULT_REQUEST_SETTINGS,
  // Codeblock, nicht Datei (svg-studio: umgekehrt, bewusst; Einstellungs-Spec E9): ein 3D-Modell zeigt Obsidian ohne dieses Plugin nicht an, erst der Codeblock rendert es, also ist er der Hauptweg.
  acceptAs: "block",
  showStatusBar: true,
  historyFolder: "",
  historyKeep: 50,
};

export const MAX_CONTEXTS_LIMIT = 12;

/** "env__, sky__" → ["env__", "sky__"] — leere Eintraege und Raender verworfen. */
export function parseLockedPrefixes(value: string): string[] {
  return splitList(value);
}

// Bewusst NICHT `clampIntField(0, MAX_CONTEXTS_LIMIT)`: das Kit-Feld klemmt einen
// negativen Wert auf `min`, also auf 0 — und 0 heisst hier "Limit aus". Eine kaputte
// data.json wuerde damit still das Kontext-Limit abschalten statt auf den Default
// zurueckzufallen. Ausserdem rundet die hiesige Fassung (6.7 → 7), waehrend
// `clampInt` trunct, und sie verwirft Zahl-Strings, statt sie zu parsen.
const clampContexts: FieldCheck<number> = (raw, fallback) => {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  const rounded = Math.round(raw);
  // 0 = off (unbegrenzt); negativ ist unsinnig → Default. Sonst auf 0..12 klemmen.
  if (rounded < 0) return fallback;
  return Math.min(MAX_CONTEXTS_LIMIT, rounded);
};

// Felder ohne Eintrag (`autoRotate`, `showGrid`, `lockedNodePrefixes`) bekommen die
// generische Bauform-Pruefung des Kit gegen ihren Default. Fuer `lockedNodePrefixes`
// ist das Absicht und keine Luecke: "" ist hier ein gueltiger Wert ("nichts sperren"),
// `nonEmptyString` wuerde ihn auf `env__` zurueckwerfen.
// Die drei LLM-Felder (`endpoints`, `endpointChoice`, `request`) liest der Kit-Baustein
// `loadLlmSettings`, nicht dieses Schema.
const SETTINGS_SCHEMA: SettingsSchema<PluginSettings> = {
  viewMode: oneOf(["immediate", "on-click"] as const),
  panelPlacement: oneOf(["auto", "sidebar", "toolbar"] as const),
  lighting: oneOf(["off", "faithful", "contrast"] as const),
  modelLights: oneOf(["prefer", "ignore"] as const),
  // Die generische Zahl-Pruefung nimmt jede endliche Zahl, also auch 0 und -1 —
  // eine Hoehe von 0 ist aber kein Wunsch, sondern ein kaputter Wert.
  defaultHeight: check((v) => typeof v === "number" && Number.isFinite(v) && v > 0),
  // Anders als `defaultHeight`: eine vorhandene Zahl wird geklemmt, nicht verworfen —
  // wer 0 oder 999 eintraegt, meint "so wenig/viel wie moeglich".
  maxContexts: clampContexts,
  // Ein gespeichertes "ask" (früher: Dialog bei jedem Übernehmen) gilt als Standard dieses Plugins; es wird ohne Meldung angenommen.
  // Wie `clampPromptHistoryKeep` des Kits (dort mit `obsidian` verbunden, `core/` bleibt frei davon): 0 bis 500, alles andere ist aus.
  historyKeep: (raw, fallback) => (raw === undefined ? fallback : typeof raw === "number" && Number.isFinite(raw) ? Math.min(500, Math.max(0, Math.floor(raw))) : 0),
  acceptAs: (raw, fallback) => (raw === "file" ? "file" : raw === "block" || raw === "ask" ? "block" : fallback),
};

/** Kennung der Läufe mit Bild in `functions` („Modell je Funktion“). */
export const FUNCTION_IMAGE = "image";

export interface LoadedSettings {
  settings: PluginSettings;
  /** Feldnamen, deren gespeicherte Werte nicht lesbar waren und verworfen wurden (einer je Eintrag). */
  dropped: string[];
}

/** Liest die gespeicherten Einstellungen. Der LLM-Teil kommt aus dem Kit (`loadLlmSettings`): Zeilen mit
 *  einem Nicht-Text-Feld fallen weg und stehen in `dropped`, ein früheres globales Modell (`llmModel`)
 *  geht einmal in die Zeilen ohne Modell. */
export function loadSettings(loaded: unknown): LoadedSettings {
  const base = validateAgainstSchema(DEFAULT_SETTINGS, loaded, SETTINGS_SCHEMA);
  const { llm, dropped } = loadLlmSettings(loaded, { choice: "endpointChoice", legacyModel: "llmModel" }, { defaultEndpoints: [] });
  return {
    settings: { ...base, endpoints: llm.endpoints, endpointChoice: llm.choice, request: llm.request, ...(llm.functions ? { functions: llm.functions } : {}) },
    dropped,
  };
}

export function validateSettings(loaded: unknown): PluginSettings {
  return loadSettings(loaded).settings;
}
