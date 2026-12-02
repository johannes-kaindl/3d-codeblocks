import { describe, expect, it, vi } from "vitest";
import type { SettingDefinitionControl, SettingDefinitionItem } from "obsidian";
import { SettingsTab } from "../../src/obsidian/settings";
import { renderSettingDefinitions } from "../../src/vendor/kit-obsidian/settings_walker";
import { makeFakeEl } from "../__mocks__/obsidian";
import { setLang } from "../../src/i18n/t";
import {
  DEFAULT_SETTINGS,
  MAX_CONTEXTS_LIMIT,
  type PluginSettings,
} from "../../src/core/settings-types";

function makeTab(overrides: Partial<PluginSettings> = {}) {
  const plugin: any = {
    settings: { ...DEFAULT_SETTINGS, ...overrides },
    saveSettings: vi.fn(async () => {}),
    syncAllToolbars: vi.fn(),
    llm: { renderSettings: vi.fn(), hideSettings: vi.fn() },
    promptHost: { setStatusBarVisible: vi.fn() },
  };
  return { tab: new SettingsTab({} as any, plugin), plugin };
}

/** Zeichnet die Definitionen so, wie der Host sie zeichnet (Kit-Walker auf einem Fake-Element). Jeder Aufruf ist eine frische Seite. */
function draw(tab: SettingsTab): { rows: any[]; cleanup: () => void } {
  const el = makeFakeEl();
  const cleanup = renderSettingDefinitions(el, tab.getSettingDefinitions(), tab as never, tab.app);
  return { rows: (el as any).settings ?? [], cleanup };
}

/** Alle Control-Definitionen flach, Gruppen aufgeloest. */
function controls(items: SettingDefinitionItem[]): SettingDefinitionControl[] {
  const out: SettingDefinitionControl[] = [];
  for (const item of items) {
    if ((item as any).type === "group" || (item as any).type === "list") {
      out.push(...controls(((item as any).items ?? []) as SettingDefinitionItem[]));
    } else if ((item as any).control) {
      out.push(item as SettingDefinitionControl);
    }
  }
  return out;
}

describe("SettingsTab.getSettingDefinitions", () => {
  it("beschreibt jedes Setting genau einmal", () => {
    const { tab } = makeTab();
    const keys = controls(tab.getSettingDefinitions()).map((d) => d.control.key);

    expect(keys).toEqual([
      "viewMode",
      "defaultHeight",
      "autoRotate",
      "showGrid",
      "lighting",
      "modelLights",
      "allowExternalResources",
      "maxContexts",
      "panelPlacement",
      "lockedNodePrefixes",
      "acceptAs",
    ]);
  });

  // Der eigentliche Schutz: ein vertippter Key faellt in der deklarativen API nicht
  // auf (der Host liest ihn nur ueber getControlValue), das Setting waere dann
  // stumm kaputt. Hier bricht es sofort.
  it("nennt nur Keys, die es in den Settings wirklich gibt", () => {
    const { tab } = makeTab();
    for (const def of controls(tab.getSettingDefinitions())) {
      expect(Object.keys(DEFAULT_SETTINGS)).toContain(def.control.key);
    }
  });

  it("gibt jedem Setting einen Namen und eine Beschreibung", () => {
    const { tab } = makeTab();
    for (const def of controls(tab.getSettingDefinitions())) {
      expect(def.name.length).toBeGreaterThan(0);
      expect(String(def.desc ?? "").length).toBeGreaterThan(0);
    }
  });

  it("bindet den Slider an dieselbe Obergrenze, die validateSettings klemmt", () => {
    const { tab } = makeTab();
    const slider = controls(tab.getSettingDefinitions()).find(
      (d) => d.control.key === "maxContexts",
    );

    expect(slider?.control).toMatchObject({ type: "slider", min: 0, max: MAX_CONTEXTS_LIMIT });
  });
});

describe("SettingsTab.getControlValue / setControlValue", () => {
  it("liest den aktuellen Wert, nicht den Default", () => {
    const { tab } = makeTab({ viewMode: "on-click", maxContexts: 3 });

    expect(tab.getControlValue("viewMode")).toBe("on-click");
    expect(tab.getControlValue("maxContexts")).toBe(3);
  });

  it("speichert eine Aenderung ueber validateSettings", async () => {
    const { tab, plugin } = makeTab();
    await tab.setControlValue("autoRotate", true);

    expect(plugin.settings.autoRotate).toBe(true);
    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
  });

  // validateSettings ist die einzige Stelle, die Muellwerte abfaengt — der deklarative
  // Pfad darf sie nicht umgehen, sonst landet NaN in data.json.
  it("laesst validateSettings ungueltige Eingaben abfangen", async () => {
    const { tab, plugin } = makeTab();
    await tab.setControlValue("defaultHeight", Number.NaN);

    expect(plugin.settings.defaultHeight).toBe(DEFAULT_SETTINGS.defaultHeight);
  });

  it("zeichnet offene Bloecke neu, wenn die Platzierung wechselt", async () => {
    const { tab, plugin } = makeTab();
    await tab.setControlValue("panelPlacement", "toolbar");

    expect(plugin.settings.panelPlacement).toBe("toolbar");
    expect(plugin.syncAllToolbars).toHaveBeenCalledTimes(1);
  });

  it("zeichnet nicht neu, wenn ein anderes Setting wechselt", async () => {
    const { tab, plugin } = makeTab();
    await tab.setControlValue("showGrid", true);

    expect(plugin.syncAllToolbars).not.toHaveBeenCalled();
  });
});

// Der Floor ist 1.15.1: der Host zeichnet aus den Definitionen, eine eigene `display()` gibt es nicht
// (`obsidianmd/settings-tab/no-deprecated-display`). Geprüft werden die gezeichneten Definitionen.
describe("SettingsTab: die gezeichneten Definitionen", () => {
  it("hat keine eigene display()-Methode", () => {
    expect(Object.getOwnPropertyNames(SettingsTab.prototype)).not.toContain("display");
  });

  it("zeichnet jede Definition als Setting-Zeile", () => {
    const { tab } = makeTab();
    const { rows } = draw(tab);

    // +1 Hilfe-Zeile (Render-Hatch), +1 Gruppen-Ueberschrift, +1 Statusleisten-Zeile (Render-Hatch), +1 LLM-Zeile (Render-Hatch).
    expect(rows).toHaveLength(controls(tab.getSettingDefinitions()).length + 4);
    expect(rows.map((r: any) => r.name)).toContain("View mode");
  });

  it("zeichnet die Hilfe-Zeile als ERSTE Zeile, vor allen anderen", () => {
    const { tab } = makeTab();
    const { rows } = draw(tab);

    expect(rows[0].name).toBe("Help");
    expect(rows[0].widgets.map((w: any) => w.type)).toEqual(["button", "extra-button"]);
    expect(rows[0].widgets[1].icon).toBe("bug");
  });

  it("waehlt pro Control-Typ das passende Widget", () => {
    const { tab } = makeTab();
    const byName = new Map(
      draw(tab).rows.map((r: any) => [r.name, r.widgets[0]]),
    );
    expect((byName.get("View mode") as any).type).toBe("dropdown");
    expect((byName.get("Auto-rotate") as any).type).toBe("toggle");
    expect((byName.get("Maximum live 3D views") as any).type).toBe("slider");
    expect((byName.get("Default height") as any).type).toBe("text");
    expect((byName.get("Locked node prefixes") as any).type).toBe("text");
  });

  it("setzt den gespeicherten Wert ins Widget", () => {
    const { tab } = makeTab({ viewMode: "on-click", maxContexts: 9 });
    const { rows } = draw(tab);

    const dropdown = rows.find((r: any) => r.name === "View mode").widgets[0];
    const slider = rows.find((r: any) => r.name === "Maximum live 3D views").widgets[0];

    expect(dropdown.value).toBe("on-click");
    expect(dropdown.options).toMatchObject({ immediate: expect.any(String) });
    expect(slider.value).toBe(9);
    expect(slider.max).toBe(MAX_CONTEXTS_LIMIT);
  });

  it("persistiert eine Aenderung aus dem Fallback-Widget", async () => {
    const { tab, plugin } = makeTab();
    const toggle = draw(tab).rows.find(
      (r: any) => r.name === "Show ground grid",
    ).widgets[0];
    await toggle.onChangeHandler(true);

    expect(plugin.settings.showGrid).toBe(true);
    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
  });

  // Der Zahlen-Fallback ist ein Textfeld: ohne Coercion landet der String "500"
  // in den Settings, validateSettings verwirft ihn stumm auf den Default.
  it("wandelt die Texteingabe eines Zahlen-Controls in eine Zahl", async () => {
    const { tab, plugin } = makeTab();
    const text = draw(tab).rows.find(
      (r: any) => r.name === "Default height",
    ).widgets[0];
    await text.onChangeHandler("500");

    expect(plugin.settings.defaultHeight).toBe(500);
  });

  it("zeichnet die Zeile fuer gesperrte Praefixe und speichert eine Aenderung", async () => {
    const { tab, plugin } = makeTab();
    const { rows } = draw(tab);

    const row = rows.find((r: any) => r.name === "Locked node prefixes");
    expect(row).toBeDefined();
    expect(String(row.desc ?? "")).toContain("env__");

    await row.widgets[0].onChangeHandler("sky__, env__");

    expect(plugin.settings.lockedNodePrefixes).toBe("sky__, env__");
    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
  });
});

describe("Beleuchtungs-Zeilen", () => {
  it("bietet beide Felder als Dropdown an", () => {
    const { tab } = makeTab();
    const byKey = new Map(
      controls(tab.getSettingDefinitions()).map((d) => [d.control.key, d]),
    );
    expect(byKey.get("lighting")?.control.type).toBe("dropdown");
    expect(byKey.get("modelLights")?.control.type).toBe("dropdown");
  });

  // Spec E2: die Kurvennamen sind interne Werte. Steht "ACES" oder "Neutral" in der UI,
  // ist die Entscheidung gegen den Fachbegriff unterlaufen.
  it("nennt keine Kurvennamen in der Oberflaeche", () => {
    const text = JSON.stringify(makeTab().tab.getSettingDefinitions());
    // Wortgrenzen sind hier load-bearing: ohne sie trifft /ACES/i das "surfaces" im
    // eigenen Beschreibungstext, und der Test waere aus einem Grund rot, der nichts
    // mit seinem Gegenstand zu tun hat.
    expect(text).not.toMatch(/\bACES\b/i);
    expect(text).not.toMatch(/\bneutral\b/i);
  });
});

describe("Hilfe-Zeile", () => {
  /** Minimales Setting, das die Kit-Zeile befuellen kann. */
  function fakeSetting() {
    const log: { name?: string; desc?: string; docsText?: string; icon?: string; tooltip?: string } = {};
    const clicks: Array<() => void> = [];
    const setting: any = {
      setName: (n: string) => ((log.name = n), setting),
      setDesc: (d: string) => ((log.desc = d), setting),
      addButton: (cb: (b: any) => void) => {
        const b: any = {
          setButtonText: (t: string) => ((log.docsText = t), b),
          onClick: (fn: () => void) => (clicks.push(fn), b),
        };
        cb(b);
        return setting;
      },
      addExtraButton: (cb: (b: any) => void) => {
        const b: any = {
          setIcon: (i: string) => ((log.icon = i), b),
          setTooltip: (t: string) => ((log.tooltip = t), b),
          onClick: (fn: () => void) => (clicks.push(fn), b),
        };
        cb(b);
        return setting;
      },
    };
    return { setting, log, clicks };
  }

  it("ist das ERSTE Element der Definitionen", () => {
    const { tab } = makeTab();
    const first: any = tab.getSettingDefinitions()[0];
    expect(typeof first.render).toBe("function");
    expect(first.name).toBe("Help");
  });

  it("oeffnet Doku-Index und Issues dieses Repos", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    try {
      const { tab } = makeTab();
      const first: any = tab.getSettingDefinitions()[0];
      const { setting, log, clicks } = fakeSetting();
      first.render(setting);

      expect(log.docsText).toBe("Open documentation");
      expect(log.icon).toBe("bug");
      clicks[0]?.();
      clicks[1]?.();
      expect(open).toHaveBeenNthCalledWith(
        1,
        "https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/README.md",
        "_blank",
        "noopener,noreferrer",
      );
      expect(open).toHaveBeenNthCalledWith(
        2,
        "https://github.com/johannes-kaindl/3d-codeblocks/issues",
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("SettingsTab: Model by prompt", () => {
  it("places the help row first", () => {
    const { tab } = makeTab();
    const first = tab.getSettingDefinitions()[0] as any;
    expect(first.name).toBe("Help");
    expect(typeof first.render).toBe("function");
  });

  it("has a Model-by-prompt group with the acceptAs dropdown and a render row", () => {
    const { tab } = makeTab();
    const group = tab.getSettingDefinitions().find((i: any) => i.type === "group" && i.heading === "Model by prompt") as any;
    expect(group).toBeDefined();
    const dropdown = group.items.find((i: any) => i.control?.key === "acceptAs");
    expect(dropdown.control.type).toBe("dropdown");
    // Beide Wege sind Knöpfe im Fenster; die Einstellung wählt nur den Hauptknopf. „Jedes Mal fragen“ gibt es nicht mehr.
    expect(Object.keys(dropdown.control.options)).toEqual(["block", "file"]);
    expect(group.items.some((i: any) => typeof i.render === "function")).toBe(true);
  });

  it("has the status-bar row (UI-STANDARD §8, default on): the switch tells the host, stores the value and saves", async () => {
    const { tab, plugin } = makeTab();
    const row = draw(tab).rows.find((r: any) => r.name === "Status bar");
    expect(row, "Zeile „Status bar“").toBeDefined();
    const toggle = row.widgets.find((w: any) => w.type === "toggle");
    expect(toggle.value).toBe(true);
    toggle.onChangeHandler(false);
    await vi.waitFor(() => expect(plugin.saveSettings).toHaveBeenCalled());
    expect(plugin.settings.showStatusBar).toBe(false);
    expect(plugin.promptHost.setStatusBarVisible).toHaveBeenCalledWith(false);
  });

  it("hands the LLM row body to llm.renderSettings with the language of the interface (the connection shows English without it)", () => {
    const { tab, plugin } = makeTab();
    draw(tab);
    expect(plugin.llm.renderSettings).toHaveBeenCalledTimes(1);
    expect(plugin.llm.renderSettings.mock.calls[0]?.[1]).toEqual({ lang: "en" });
    setLang("de");
    try {
      draw(tab);
      expect(plugin.llm.renderSettings.mock.calls[1]?.[1]).toEqual({ lang: "de" });
    } finally {
      setLang("en");
    }
  });

  it("hide() releases the model lists of the LLM section", () => {
    const { tab, plugin } = makeTab();
    tab.hide();
    expect(plugin.llm.hideSettings).toHaveBeenCalledTimes(1);
  });

  it("still opens for an install without any endpoint", () => {
    const { tab } = makeTab({ endpoints: [] });
    expect(() => draw(tab)).not.toThrow();
  });
});
