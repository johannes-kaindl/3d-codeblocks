// Plugin-Hülle: der ganze Code liegt in der App `three-d-codeblocks` von obsidian-kit (vendort nach `src/vendor/kit-app/three-d-codeblocks/`, `tools/kit-sync`).
import { Plugin } from "obsidian";
import { mountThreeDCodeblocks } from "./vendor/kit-app/three-d-codeblocks";

export default class ThreeDCodeblocksPlugin extends Plugin {
  async onload(): Promise<void> {
    await mountThreeDCodeblocks(this);
  }
}
