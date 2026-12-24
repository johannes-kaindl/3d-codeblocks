// Verdrahtung der Plugin-Hülle: die Klasse ruft die App, und die styles.css ist die erzeugte Fassung der vendorten CSS-Konstanten. Die Fachtests laufen in obsidian-kit (`tests/apps/three-d-codeblocks/`).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { findVendoredCss, missingKitCss } from "./vendor/kit/kit-css";
import ThreeDCodeblocksPlugin from "../src/main";
import * as app from "../src/vendor/kit-app/three-d-codeblocks";
import { buildStyles } from "../scripts/build-styles.mjs";

vi.mock("../src/vendor/kit-app/three-d-codeblocks", async (original) => ({ ...(await original<typeof app>()), mountThreeDCodeblocks: vi.fn() }));

describe("Plugin-Hülle", () => {
  it("onload ruft mountThreeDCodeblocks mit dem Plugin", async () => {
    const plugin = Object.create(ThreeDCodeblocksPlugin.prototype) as ThreeDCodeblocksPlugin;
    await plugin.onload();
    expect(app.mountThreeDCodeblocks).toHaveBeenCalledWith(plugin);
  });
});

describe("styles.css", () => {
  const css = readFileSync("styles.css", "utf8");
  it("ist die erzeugte Fassung (nach jedem Neu-Vendoring: npm run styles)", () => {
    expect(css).toBe(buildStyles());
  });
  it("trägt jede *_CSS-Konstante der vendorten Bausteine wortgleich, ohne Einsetzungs-Rest", () => {
    // Ein Aufruf über ganz src/vendor: die App verkettet Konstanten der Kit-Bausteine, die Namen liegen im Nachbarordner.
    expect(findVendoredCss("src/vendor").length).toBeGreaterThan(0);
    expect(missingKitCss("src/vendor", css)).toEqual([]);
    expect(css).not.toContain("${");
  });
  it("die Knopfzeile der Seitenleiste bricht um (deutsche Beschriftungen laufen sonst rechts aus der Leiste)", () => {
    const block = /\.tdcb-panel-actions\s*\{([^}]*)\}/.exec(css);
    expect(block?.[1]).toMatch(/flex-wrap:\s*wrap/);
  });
});
