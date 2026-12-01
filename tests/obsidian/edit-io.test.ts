import { describe, expect, it } from "vitest";
import { vaultEditIo } from "../../src/obsidian/edit-mode";

// Welle 39: Anlegen der Edit-Datei über die Kit-Reservierung (obsidian-kit 0.114.0). Obsidians `vault.create` wirft bei zwei gleichzeitigen
// Aufrufen mit demselben Pfad nicht, der zweite überschreibt den ersten still; hier wird der zweite Schreiber zum `modify` auf die angelegte Datei.
function fakeApp() {
  const files = new Map<string, { path: string }>();
  const calls: string[] = [];
  const app = {
    vault: {
      getFileByPath: (p: string) => files.get(p) ?? null,
      create: async (p: string, text: string) => {
        calls.push(`create:${text}`);
        await new Promise((r) => setTimeout(r, 5));
        const f = { path: p };
        files.set(p, f);
        return f;
      },
      modify: async (_f: unknown, text: string) => { calls.push(`modify:${text}`); },
    },
  };
  return { app, calls };
}

describe("vaultEditIo.writeText", () => {
  it("zwei gleichzeitige Schreibvorgänge auf eine neue Edit-Datei: ein create, danach modify (kein zweites create)", async () => {
    const { app, calls } = fakeApp();
    const io = vaultEditIo(app as never);
    await Promise.all([io.writeText("m.edit.gltf", "a"), io.writeText("m.edit.gltf", "b")]);
    expect(calls).toEqual(["create:a", "modify:b"]);
  });
});
