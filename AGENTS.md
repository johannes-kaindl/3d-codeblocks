# AGENTS.md

Orientierung für KI-Agenten (Claude Code, Codex, …) und Mitwirkende an diesem Repository.

> **Workspace-Standards (maintainer-lokal):** Die verbindliche Leitkonvention steht in `_docs/CONVENTIONS.md` im Multi-Projekt-Workspace des Maintainers, `../../../workspace/_docs` relativ zu diesem Repo — nicht Teil dieses Repos, ignorieren falls im Klon nicht vorhanden. Modell comply-or-explain.

**Profil:** `ts-node` · `obsidian-plugin`.

## Project character

Obsidian-Plugin `three-d-codeblocks` („3D Codeblocks", aktuelle Version in `manifest.json`) von Johannes Kaindl. Rendert 3D-Artefakte (GLB, glTF, STL) direkt in Obsidian — als eigene Ansicht, als Wiki-Embed oder in `3d`-/`gltf`-Codeblöcken; Orbit/Zoom/Pan ohne die Notiz zu verlassen. three.js gebündelt; Meshopt-komprimierte Dateien laufen (der Decoder arbeitet im Hauptthread), Draco bewusst nicht (worker-basiert, Obsidians Renderer verbietet Worker).

## Commands

```bash
npm run dev        # esbuild im Watch-/Dev-Modus
npm run build      # Typecheck + Production-Bundle
npm test           # Pfad-Guard + vitest run
npm run lint       # eslint src (0 Warnungen erlaubt)
npm run gate       # lint + typecheck(+test) + test + check:bundle
npm run styles     # styles.css aus den vendorten CSS-Konstanten erzeugen (nach jedem Neu-Vendoring)
npm run deploy     # build + Kopie nach $OBSIDIAN_PLUGIN_DIR
npm run smoke:gui  # GUI-Smoke gegen ein laufendes Obsidian (CDP; s. scripts/gui-smoke.ts)
npm run release    # Release via ../../tools/release/ (braucht das Dach-Verzeichnis)
```

## Conventions

- Conventional Commits, deutsche Beschreibung erlaubt. Nur berührte Dateien stagen.
- **Der Code liegt in obsidian-kit** (App `src/apps/three-d-codeblocks/`, Tests `tests/apps/three-d-codeblocks/`, seit Welle 42): Fachänderungen dort, hier danach neu vendoren. Im Plugin bleiben `src/main.ts` (Hülle, ruft `mountThreeDCodeblocks`), `styles.css` (erzeugt, `npm run styles`), die Treiber unter `scripts/` und die Tests der Verdrahtung, des Layout-Vertrags und der Fixture-Dateien; Tests mit vitest. Die Pure-Core-Trennung prüft das Kit (`tests/apps/three-d-codeblocks/core-pure.test.ts`).
- **`src/vendor/` ist ein Verbatim-Snapshot aus `obsidian-kit` und `code-kit`** — nie von Hand editieren, sondern `sh tools/sync-kit.sh` fahren (dünner Wrapper auf das zentrale `../../tools/kit-sync/kit-sync.mjs`; Quellen, Pins und Zielordner stehen in `tools/kit-sync.json`, `VENDOR.json` wird gemergt, `sh tools/sync-kit.sh --check` misst Drift ohne zu schreiben). Der Zielordner ist Vertrag, nicht Geschmack: `src/vendor/kit/` ← reine Module, `src/vendor/kit-obsidian/` ← Kit-`src/obsidian/`, `src/vendor/kit-app/three-d-codeblocks/` ← die App. Bricht ein Kit-Modul hier, gehört der Fix ins Kit und danach ein erneutes Vendoring — nicht eine Änderung an der Kopie.

## Memory

- **SDD-Artefakte (seit 2026-07-16): Cockpit, nicht Repo** — Specs/Plans/Task-Reports leben im Coding-Cockpit des Maintainers (`$VAULT/25_Coding/obsidian-plugins/3d-codeblocks/_SDD/`, CORE-META-14, maintainer-lokal). Sie tragen Arbeitskontext (Vault-Pfade, Schwester-Repo-Interna), der in einem public Repo niemandem nützt. Das Repo behält die Design-Essenz in dieser Datei + `CHANGELOG.md`.
- **Alt-Bestand:** `docs/superpowers/` wurde nach 0.9.1 ins Cockpit (`_SDD/`) umgezogen und liegt nur noch in der Git-History — nichts Neues dort ablegen.
- **Nie im Repo:** absolute Pfade außerhalb des Repos (`/Users/…`, Vault-Pfade) — Platzhalter nutzen (`$VAULT/…`, `~/…`, repo-relativ). Herkunftsnachweise als Repo-Name + `Datei:Zeile` sind dagegen erwünscht. Gate: `scripts/check-no-abs-paths.mjs` (Teil von `npm test`).

## Dach-Kontext (obsidian-plugins)

Dieses Repo liegt unter einem Koordinations-Dach. Vor dem Lösen eines Problems: `../../AGENTS.md` (Kit-first-Regel), `../../REGISTRY.md` (Lösungs-Registry) und `../../generiert/KIT-MATRIX.md` prüfen; vor UI-Arbeit ist `../../UI-STANDARD.md` verbindlich.
