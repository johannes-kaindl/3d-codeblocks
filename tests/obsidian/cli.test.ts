// Die Befehle des Plugins am Obsidian-CLI, am Kit-Mock gefahren (`runCli` steht fuer das CLI). Der Vault ist erfunden und lebt im Speicher;
// jeder Schreibweg steht in `writes`. Was nur das echte CLI zeigen kann, wird hier nicht behauptet.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async () => await import("../vendor/kit/obsidian-mock"));

import { Plugin, TFile, TFolder, makeFakeApp, runCli } from "../vendor/kit/obsidian-mock";
import ThreeDCodeblocksPlugin from "../../src/main";
import { cliState, shapesCliActions } from "../../src/obsidian/cli";
import { DEFAULT_SETTINGS } from "../../src/core/settings-types";
import { getLang, setLang } from "../../src/i18n/t";
import { registerCliActions } from "../../src/vendor/kit-obsidian/cli-actions";
import { validateCliEnvelope, validateCliStatus } from "../../src/vendor/kit/cli-contract";

const ID = "three-d-codeblocks";
const COMMANDS = [`${ID}:status`, `${ID}:check-shapes`, `${ID}:export-shapes-gltf`, `${ID}:shapes-block-to-file`, `${ID}:clear-view`];

const MODEL = "title: Stool\nbox seat size 4 1 4\ncylinder leg size 0.4 3 at 1 -2 1";
const NOTE = ["# Room", "", "```shapes", MODEL, "```", "", "after"].join("\n");
const VIEWS = ["```3d", "file: chair.glb", "view: iso", "```", "", "```3d", "file: chair.glb", "view: top", "```", "", "```3d", "file: chair.glb", "```"].join("\n");

const FILES: Record<string, string> = {
  "room/Room.md": NOTE,
  "room/Views.md": VIEWS,
  "room/Broken.md": "```shapes\nbox a size 1\nblob b size 2\nbox a size 1\n```",
  "room/Empty.md": "```shapes\n# nothing yet\n```",
  "room/Blank.md": "```shapes\n\n```",
  "room/Open.md": "```3d\nfile: chair.glb\nview: iso",
  "room/List.md": "- ```3d\n  file: chair.glb\n  view: iso\n  ```",
  "parts/Lamp.shapes": "box foot size 2 1 2\n",
  "room/chair.glb": "",
};

function vault(files: Record<string, string> = FILES) {
  const app = makeFakeApp();
  const store = new Map(Object.entries(files));
  const folders = new Set<string>();
  const entries = new Map<string, TFile>();
  const writes: string[] = [];
  const fileAt = (path: string): TFile => {
    let file = entries.get(path);
    if (!file) entries.set(path, (file = new TFile(path)));
    return file;
  };
  const find = (path: string): TFile | TFolder | null => (store.has(path) ? fileAt(path) : folders.has(path) ? new TFolder(path) : null);
  app.vault.getAbstractFileByPath.mockImplementation(find);
  app.vault.getFiles.mockImplementation(() => [...store.keys()].map(fileAt));
  app.vault.read.mockImplementation(async (f: TFile) => store.get(f.path) ?? "");
  app.vault.create.mockImplementation(async (path: string, text: string) => {
    writes.push(`create ${path}`);
    store.set(path, text);
    return fileAt(path);
  });
  app.vault.modify.mockImplementation(async (f: TFile, text: string) => {
    writes.push(`modify ${f.path}`);
    store.set(f.path, text);
  });
  app.vault.process = vi.fn(async (f: TFile, change: (text: string) => string) => {
    const before = store.get(f.path) ?? "";
    const next = change(before);
    if (next !== before) {
      writes.push(`process ${f.path}`);
      store.set(f.path, next);
    }
    return next;
  });
  app.vault.adapter.exists.mockImplementation(async (path: string) => store.has(path) || folders.has(path));
  app.vault.getConfig = vi.fn((key: string) => (key === "attachmentFolderPath" ? "files" : undefined));
  app.metadataCache.getFirstLinkpathDest.mockImplementation((name: string) => {
    const hit = [...store.keys()].find((p) => p === name || p.endsWith(`/${name}`) || p.endsWith(`/${name}.md`));
    return hit ? fileAt(hit) : null;
  });
  app.metadataCache.fileToLinktext = vi.fn((f: TFile) => f.name);
  app.fileManager.getAvailablePathForAttachment = vi.fn(async (name: string) => {
    if (!folders.has("files")) {
      writes.push("mkdir files");
      folders.add("files");
    }
    const dot = name.lastIndexOf(".");
    let path = `files/${name}`;
    for (let n = 1; store.has(path); n++) path = `files/${name.slice(0, dot)} ${n}${name.slice(dot)}`;
    return path;
  });
  app.fileManager.trashFile = vi.fn(async (f: TFile) => {
    writes.push(`trash ${f.path}`);
    store.delete(f.path);
  });
  return { app, store, folders, writes };
}

function bound(v = vault()) {
  const plugin = new Plugin(v.app, { id: ID, name: "3D Codeblocks", version: "9.9.9" });
  const registered = registerCliActions(plugin as never, shapesCliActions(), { state: () => cliState(v.app as never, DEFAULT_SETTINGS) });
  const call = async (action: string, params: Record<string, string> = {}) => {
    const answer = JSON.parse(await runCli(plugin, `${ID}:${action}`, { ...params, format: "json" }));
    expect(validateCliEnvelope(answer)).toEqual([]);
    return answer;
  };
  return { ...v, plugin, registered, call };
}

beforeEach(() => setLang("en"));

describe("registration", () => {
  it("binds every action without defects, and the status keeps the contract", async () => {
    const { registered, call } = bound();
    expect(registered.defects).toEqual([]);
    expect(registered.commands).toEqual(COMMANDS);
    const status = await call("status");
    expect(validateCliStatus(status)).toEqual([]);
    expect(status.data.state).toMatchObject({ view_mode: "immediate", max_live_views: 6, attachment_folder: "files" });
    expect(Object.keys(status.data.state)).not.toContain("endpoints");
  });

  it("registers through the real onload, and the plugin loads on an app without the API", async () => {
    const withApi = new (ThreeDCodeblocksPlugin as never as new (app: unknown, manifest: unknown) => ThreeDCodeblocksPlugin)(vault().app, { id: ID, version: "9.9.9" });
    await withApi.onload();
    expect(Object.keys((withApi as never as { cliHandlers: object }).cliHandlers)).toEqual(COMMANDS);

    const without = new (ThreeDCodeblocksPlugin as never as new (app: unknown, manifest: unknown) => ThreeDCodeblocksPlugin)(vault().app, { id: ID, version: "9.9.9" });
    (without as never as { registerCliHandler: undefined }).registerCliHandler = undefined;
    await expect(without.onload()).resolves.toBeUndefined();
  });
});

describe("every action", () => {
  for (const action of ["check-shapes", "export-shapes-gltf", "shapes-block-to-file", "clear-view"]) {
    it(`${action}: unknown parameter and vault= behind the command are usage, a missing target is not-found`, async () => {
      const { call, writes } = bound();
      expect((await call(action, { path: "room/Room.md", line: "3", bogus: "1" })).error.code).toBe("usage");
      expect((await call(action, { path: "room/Room.md", line: "3", vault: "x" })).error.code).toBe("usage");
      expect((await call(action, { path: "room/Nope.md", line: "3" })).error.code).toBe("not-found");
      expect((await call(action, {})).error.code).toBe("usage");
      expect((await call(action, { path: "room/Room.md" })).error.code).toBe("usage");
      expect((await call(action, { path: "room/Room.md", line: "0" })).error.code).toBe("usage");
      expect(writes).toEqual([]);
    });
  }
});

describe("check-shapes", () => {
  it("lists the lines with errors in English, with the line in the note", async () => {
    const { call, writes } = bound();
    setLang("de");
    const answer = await call("check-shapes", { path: "room/Broken.md", line: "2" });
    expect(answer).toMatchObject({ ok: true, effect: "none", data: { source: "block", parts: 1, errors: 2, warnings: 0, issues_total: 2 } });
    expect(answer.data.issues[0]).toMatchObject({ line: 2, note_line: 3, severity: "error" });
    expect(answer.data.issues[0].message).toContain("blob");
    expect(answer.data.issues[0].message).toMatch(/unknown/i);
    expect(getLang()).toBe("de");
    expect(writes).toEqual([]);
  });

  it("reads a .shapes file, caps the list and speaks text", async () => {
    const { call, plugin } = bound();
    expect(await call("check-shapes", { path: "parts/Lamp.shapes" })).toMatchObject({ data: { source: "file", parts: 1, errors: 0 } });
    expect((await call("check-shapes", { path: "room/Broken.md", line: "1", limit: "1" })).data.issues).toHaveLength(1);
    expect(await runCli(plugin, `${ID}:check-shapes`, { path: "parts/Lamp.shapes" })).toContain("Checked parts/Lamp.shapes: 1 part, 0 errors");
  });

  it("names its errors", async () => {
    const { call } = bound();
    expect((await call("check-shapes", { path: "room/Room.md", line: "9" })).error.code).toBe("not-found");
    expect((await call("check-shapes", { path: "room/Views.md", line: "2" })).error.code).toBe("not-found");
    expect((await call("check-shapes", { path: "parts/Lamp.shapes", line: "1" })).error.code).toBe("usage");
    expect((await call("check-shapes", { path: "room/chair.glb" })).error.code).toBe("usage");
    expect((await call("check-shapes", { path: "parts/Lamp.shapes", limit: "0" })).error.code).toBe("usage");
  });
});

describe("export-shapes-gltf", () => {
  it("dry run names the path and writes nothing, not even the attachment folder; the real run writes that path", async () => {
    const { call, writes, store } = bound();
    const dry = await call("export-shapes-gltf", { path: "room/Room.md", line: "4", "dry-run": "true" });
    expect(dry).toMatchObject({ ok: true, dry_run: true, planned: { effect: "created", paths: ["files/Stool.gltf"] } });
    expect(writes).toEqual([]);
    const real = await call("export-shapes-gltf", { path: "room/Room.md", line: "4" });
    expect(real).toMatchObject({ ok: true, effect: "created", paths: ["files/Stool.gltf"], data: { source: "block" } });
    expect(store.get("files/Stool.gltf")).toContain("room/Room.md (shapes code block)");
  });

  it("never overwrites: the same content is unchanged, other content is left for the app", async () => {
    const { call, writes, store } = bound();
    await call("export-shapes-gltf", { path: "parts/Lamp.shapes" });
    writes.length = 0;
    expect(await call("export-shapes-gltf", { path: "parts/Lamp.shapes" })).toMatchObject({ ok: true, effect: "unchanged", paths: [] });
    store.set("files/Lamp.gltf", "{}");
    for (const extra of [{}, { "dry-run": "true" }] as Record<string, string>[]) {
      const answer = await call("export-shapes-gltf", { path: "parts/Lamp.shapes", ...extra });
      expect(answer).toMatchObject({ ok: true, needs_review: ["files/Lamp.gltf"] });
    }
    expect(store.get("files/Lamp.gltf")).toBe("{}");
    expect(writes).toEqual([]);
  });

  it("refuses a model with nothing to export, and a folder in the way", async () => {
    const { call, writes, folders } = bound();
    expect((await call("export-shapes-gltf", { path: "room/Empty.md", line: "1" })).error.code).toBe("refused");
    folders.add("files");
    folders.add("files/Lamp.gltf");
    expect((await call("export-shapes-gltf", { path: "parts/Lamp.shapes" })).error.code).toBe("refused");
    expect(writes).toEqual([]);
  });
});

describe("shapes-block-to-file", () => {
  it("dry run plans file and note without writing; the real run does exactly that", async () => {
    const { call, writes, store } = bound();
    const paths = ["files/Stool.shapes", "room/Room.md"];
    expect(await call("shapes-block-to-file", { path: "room/Room.md", line: "3", "dry-run": "true" })).toMatchObject({ planned: { effect: "changed", paths } });
    expect(writes).toEqual([]);
    expect(await call("shapes-block-to-file", { path: "room/Room.md", line: "3" })).toMatchObject({ ok: true, effect: "changed", paths, data: { created: paths[0] } });
    expect(store.get("files/Stool.shapes")).toBe(`${MODEL}\n`);
    expect(store.get("room/Room.md")).toContain("```3d\nfile: Stool.shapes\n```");
    expect(store.get("room/Room.md")).not.toContain("```shapes");
  });

  it("names its errors", async () => {
    const { call, writes } = bound();
    expect((await call("shapes-block-to-file", { path: "room/Room.md", line: "1" })).error.code).toBe("not-found");
    const empty = await call("shapes-block-to-file", { path: "room/Blank.md", line: "1" });
    expect(empty.error).toMatchObject({ code: "refused", message: expect.stringContaining("room/Blank.md, line 1: ") });
    expect((await call("shapes-block-to-file", { path: "parts/Lamp.shapes", line: "1" })).error.code).toBe("usage");
    expect(writes).toEqual([]);
  });

  it("refuses a dry run that cannot tell the path, and a path the app hands out although a file is there", async () => {
    const unread = bound();
    unread.app.vault.getConfig = vi.fn(() => undefined);
    for (const action of ["shapes-block-to-file", "export-shapes-gltf"]) {
      expect((await unread.call(action, { path: "room/Room.md", line: "3", "dry-run": "true" })).error.code).toBe("refused");
    }
    expect(unread.writes).toEqual([]);
    const taken = bound();
    taken.app.fileManager.getAvailablePathForAttachment = vi.fn(async (name: string) => `files/${name}`);
    taken.folders.add("files");
    taken.store.set("files/Stool.shapes", "box a size 1");
    expect((await taken.call("shapes-block-to-file", { path: "room/Room.md", line: "3", "dry-run": "true" })).error.code).toBe("refused");
    expect((await taken.call("shapes-block-to-file", { path: "room/Room.md", line: "3" })).error.code).toBe("refused");
    expect(taken.writes).toEqual([]);
  });

  it("says which file stayed when the new one cannot be removed either", async () => {
    const { call, app } = bound();
    app.vault.process = vi.fn(async () => { throw new Error("disk full"); });
    app.fileManager.trashFile = vi.fn(async () => { throw new Error("locked"); });
    expect(await call("shapes-block-to-file", { path: "room/Room.md", line: "3" })).toMatchObject({ ok: false, effect: "created", paths: ["files/Stool.shapes"], error: { code: "failed" } });
  });

  it("a note that cannot be written leaves no new file behind and says that the run failed", async () => {
    const { call, app, store } = bound();
    app.vault.process = vi.fn(async () => { throw new Error("disk full"); });
    const answer = await call("shapes-block-to-file", { path: "room/Room.md", line: "3" });
    expect(answer).toMatchObject({ ok: false, effect: "unknown", error: { code: "failed" } });
    expect(answer.error.message).toContain("disk full");
    expect(store.has("files/Stool.shapes")).toBe(false);
  });
});

describe("clear-view", () => {
  it("dry run and the missing switch write nothing; with delete only the named block loses its view", async () => {
    const { call, writes, store } = bound();
    expect(await call("clear-view", { path: "room/Views.md", line: "1", "dry-run": "true" })).toMatchObject({ planned: { effect: "changed", paths: ["room/Views.md"] } });
    const refused = await call("clear-view", { path: "room/Views.md", line: "1" });
    expect(refused).toMatchObject({ ok: false, error: { code: "refused" }, data: { planned: { effect: "changed", paths: ["room/Views.md"] } } });
    expect(writes).toEqual([]);
    expect(await call("clear-view", { path: "room/Views.md", line: "3", delete: "true" })).toMatchObject({ ok: true, effect: "changed", paths: ["room/Views.md"] });
    expect(store.get("room/Views.md")).toBe(VIEWS.replace("view: iso\n", ""));
  });

  it("a block without a saved view is unchanged, with or without the switch", async () => {
    const { call, writes } = bound();
    for (const extra of [{}, { delete: "true" }, { "dry-run": "true" }] as Record<string, string>[]) {
      const answer = await call("clear-view", { path: "room/Views.md", line: "11", ...extra });
      expect(answer.ok).toBe(true);
      expect(answer.planned?.effect ?? answer.effect).toBe("unchanged");
    }
    expect(writes).toEqual([]);
  });

  it("refuses when the note changes between reading and writing", async () => {
    const { call, app, store, writes } = bound();
    const write = app.vault.process;
    app.vault.process = vi.fn(async (f: TFile, change: (text: string) => string) => {
      store.set(f.path, `new line\n${store.get(f.path)}`);
      return write(f, change);
    });
    expect((await call("clear-view", { path: "room/Views.md", line: "1", delete: "true" })).error.code).toBe("refused");
    expect(writes).toEqual([]);
  });

  it("names its errors", async () => {
    const { call, writes } = bound();
    expect((await call("clear-view", { path: "room/Room.md", line: "3", delete: "true" })).error.code).toBe("not-found");
    expect((await call("clear-view", { path: "room/Open.md", line: "1", delete: "true" })).error.code).toBe("refused");
    expect((await call("clear-view", { path: "room/List.md", line: "2", delete: "true" })).error.code).toBe("refused");
    expect(writes).toEqual([]);
  });
});
