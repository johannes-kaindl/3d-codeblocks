// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/obsidian/gltf-resources.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Nebendateien einer glTF-Datei (`.bin`, Texturen) aus dem Vault aufloesen.
//
// Das Urteil ueber eine URI faellt code-kit `pure/uri-class` — hier wird es nur ausgefuehrt und
// protokolliert. Bewusst KEIN eigener Ablehnungsgrund in dieser Datei: sonst stuende die
// Sicherheitsregel an zwei Orten und koennte auseinanderlaufen.
//
// Was nicht geladen werden darf (abgelehnt, nicht gefunden, extern bei ausgeschalteter Einstellung), bekommt ein 1x1-GIF als Ersatz — NIE die
// Original-URI zurueck: three haette sie sonst geladen, und eine externe URL waere trotz „Allow external resources: aus“ ins Netz gegangen
// (und `//host/x` oder `ht<TAB>tps://…`, die ein Muster als relativ liest). `problems` nennt dem Nutzer, was fehlt; das Modell sieht ohne die
// Textur falsch aus, aber nie still: die Hinweiszeile unter dem Viewport steht je Datei.
import { vaultDirname } from "../../../kit/vault-path";
import type { App } from "obsidian";
import { classifyUri } from "../../../kit/uri-class";
import type { ResourceProblem } from "../core/gltf-uri";

export type { ResourceProblem };

export interface ResourceResolver {
  /** Fuer `LoadingManager.setURLModifier` — liefert immer einen String.
      Bewusst eine Property statt einer Methode: sie wird als Referenz weitergereicht
      und traegt ihren Zustand in der Closure, nicht in `this`. */
  resolve: (uri: string) => string;
  /** Je URI hoechstens einmal; der Loader fragt dieselbe Textur mehrfach. */
  problems: ResourceProblem[];
  /** Vergisst `problems` (und was als gemeldet gilt): der Host ruft es vor jedem Laden, weil dieselbe Quelle bei Standbild-Klick und „Retry“
      erneut rendert, die Einstellung dazwischen aber gewechselt haben kann; ein alter Hinweis stuende sonst weiter da. */
  reset: () => void;
}

/** 1x1 transparentes GIF. */
const BLOCKED_PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** `app` ist `null` im Inline-Block (` ```gltf `): ohne Modelldatei gibt es nichts, wogegen ein relativer Pfad aufzuloesen waere; `data:` geht durch,
 *  jeder Vault-Pfad ist `missing` (Platzhalter, Hinweiszeile), eine Netz-URI folgt der Einstellung wie bei einer Datei.
 *  `allowExternal` als Funktion wird bei JEDER Referenz gelesen: der Host haelt die Quelle samt Resolver und rendert sie bei Standbild-Klick und
 *  „Retry“ erneut, ein beim Anlegen eingefrorener Wert liesse die Einstellung bis zum Neuladen der Notiz ins Leere laufen (Fable-Review a1, Befund 1). */
export function createResourceResolver(
  app: App | null,
  modelPath: string,
  allowExternal: boolean | (() => boolean),
): ResourceResolver {
  const baseDir = vaultDirname(modelPath);
  const problems: ResourceProblem[] = [];
  const seen = new Set<string>();

  const allowed = (): boolean => (typeof allowExternal === "function" ? allowExternal() : allowExternal);

  function note(uri: string, reason: ResourceProblem["reason"]): void {
    if (seen.has(uri)) return;
    seen.add(uri);
    problems.push({ uri, reason });
  }

  return {
    problems,
    reset: () => {
      problems.length = 0;
      seen.clear();
    },
    resolve: (uri: string): string => {
      const verdict = classifyUri(uri, baseDir);

      if (verdict.kind === "embedded") return verdict.uri;

      if (verdict.kind === "external") {
        if (!allowed()) {
          note(uri, "external-blocked");
          return BLOCKED_PIXEL;
        }
        return verdict.url;
      }

      if (verdict.kind === "rejected") {
        note(uri, verdict.reason);
        return BLOCKED_PIXEL;
      }

      const file = app === null ? null : app.vault.getFileByPath(verdict.path);
      if (app === null || file === null) {
        note(uri, "missing");
        return BLOCKED_PIXEL;
      }
      return app.vault.getResourcePath(file);
    },
  };
}
