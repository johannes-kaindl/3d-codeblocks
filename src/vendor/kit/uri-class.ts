// vendored from code-kit@0.131.0, src/ts/pure/uri-class.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** Sorts a reference that stands in somebody else's file (a `buffers[].uri` of a model, an image source in an imported
 *  document) before anything is loaded: embedded in the file, a path inside the vault, a network address, or refused.
 *
 *  The reference is normalised as a browser does BEFORE it reads the scheme: tab and line breaks vanish everywhere
 *  (`ht<TAB>tps://x` is `https://x`), control characters and spaces at both ends too. A verdict on the raw string would see a
 *  relative path there that a loader then fetches from the network. A relative reference is percent-decoded once and resolved
 *  against `baseDir` with `rel-path`: `..` climbs no higher than the vault root, `\` separates, NUL is refused, a leading `/`
 *  reads as below `baseDir`.
 *
 *  **What it does not do:** it loads nothing, `"external"` is no permission (the caller's setting decides), it does not look at
 *  what a `data:` URI holds, and the returned path may name a file that does not exist or is a symlink out of the vault. A vault `path` may still
 *  carry `%2e%2e` literally (`%252e%252e` is decoded once only): look it up as a file, never put it raw into a URL.
 *
 *  Not `link-guard` (may a person click this) and not `web/remote-resources` (removes what a DOM would load): this one resolves
 *  a reference to where it would be read from.
 *
 *  Origin: obsidian-kit `apps/three-d-codeblocks/core/gltf-uri.ts` `classifyUri` (Welle 48), unchanged. Pure, no I/O, linear. */
import { resolveRelPath } from "./rel-path";

export type UriClass =
  /** `data:` — the normalised form, to hand to the loader. */
  | { kind: "embedded"; uri: string }
  /** Vault-relative path, normalised and inside the vault. */
  | { kind: "vault"; path: string }
  /** `http(s):` or scheme-relative (`//host`, read as `https:`). */
  | { kind: "external"; url: string }
  /** `scheme` also stands for a reference that cannot be read as a path (a NUL byte). */
  | { kind: "rejected"; reason: "empty" | "scheme" | "outside-vault" };

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** Like the WHATWG URL parser before it reads the scheme. A loop for the ends, so long blank runs cost no backtracking. */
function normalizeLikeBrowser(uri: string): string {
  const s = uri.replace(/[\t\n\r]/g, "");
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) <= 0x20) start += 1;
  while (end > start && s.charCodeAt(end - 1) <= 0x20) end -= 1;
  return s.slice(start, end);
}

/** `baseDir`: the folder of the file the reference stands in, vault-relative, `""` for the root. */
export function classifyUri(uri: string, baseDir: string): UriClass {
  const trimmed = normalizeLikeBrowser(uri);
  if (trimmed === "") return { kind: "rejected", reason: "empty" };

  // Scheme-relative (`//host/x`; with http(s) a browser reads `\\host` the same way): a network address.
  if (/^[\\/]{2}/.test(trimmed)) return { kind: "external", url: `https:${trimmed.replace(/\\/g, "/")}` };

  const scheme = SCHEME.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === "data") return { kind: "embedded", uri: trimmed };
  if (scheme === "http" || scheme === "https") return { kind: "external", url: trimmed };
  if (scheme !== undefined) return { kind: "rejected", reason: "scheme" };

  // Decode first, then normalise: an encoded slash (`%2F`) becomes a separator and goes through the same escape check.
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }

  const resolved = resolveRelPath(baseDir, decoded, { absolute: "strip" });
  if (resolved.ok) return { kind: "vault", path: resolved.path };
  if (resolved.problem === "traversal") return { kind: "rejected", reason: "outside-vault" };
  if (resolved.problem === "empty") return { kind: "rejected", reason: "empty" };
  return { kind: "rejected", reason: "scheme" };
}
