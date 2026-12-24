# 3D Codeblocks

View 3D artifacts (GLB, glTF, STL) inside Obsidian — orbit, zoom and pan without leaving your note. 3D files behave like PDFs: click to open, `![[…]]` to embed.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/3d-codeblocks?label=release)](https://github.com/johannes-kaindl/3d-codeblocks/releases) [![Obsidian](https://img.shields.io/badge/obsidian-1.16.2%2B-purple)](https://obsidian.md)

*Auch auf Deutsch verfügbar: [`README.de.md`](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/README.de.md).*

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/hero-clip.webp" width="800" alt="“A small round table” is typed into the prompt panel, a 3D table appears as a preview, goes into the note as a code block, and is turned by dragging."></p>

<p align="center">Assembled from single screenshots of Obsidian 1.16.2. The model is <code>qwen/qwen3.8-27b</code> running in LM Studio; the wait for its answer (24.4 s) is cut short, and the pointer is drawn in.</p>

## Features

- Open `.glb`, `.gltf`, `.stl`, `.3mf`, `.obj`, `.ply`, `.gcode`, `.xyz` and `.pcd` files in their own pane, or embed them with `![[…]]` the way you would embed a PDF.
- Three code blocks: `3d` for a file reference with an optional title and height, `gltf` for glTF JSON written straight into the note, `shapes` for a model described one part per line.
- Orbit, zoom and pan; **save a camera angle into the block**, so the view travels with the note and shows up in git diffs — or start from a camera the model file carries itself.
- **Edit mode:** move and scale the top-level nodes of a glTF/GLB model. Edits go to a separate `.edit.gltf` file — the original is never modified.
- **Model by prompt:** describe a model in words, or ask for a change to an existing shapes model, in a side panel; check the preview and apply it as a code block or a file. [How it works](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.md#modelling-with-a-prompt).
- Theme-aware default material for STL, which carries none of its own.
- No continuous render loop: a frame is drawn only when something changes.

<a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/orbit.gif"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/orbit.gif" width="380" alt="The model being orbited and zoomed inside the note"></a><br><sub>Click the preview for the full-size loop</sub>

## Requirements

- Obsidian **1.16.2** or newer.
- Optional, for *Model by prompt*: an OpenAI-compatible language model endpoint (see the [setup guide](https://jkaindl.de/uplink/llm-setup/)) or a Claude entry of the LLM Endpoint Manager. With a Claude entry your prompt (and, for a change, the current parts of the model) goes to Anthropic. The first reachable, enabled entry in the manager's list wins under "automatic (first reachable)", so a Claude entry above your local one is used first. Nothing else needs a model.
- WebGL support in the renderer — standard on desktop. Mobile works, but large models are slow and the browser's limit on simultaneous 3D views is reached sooner.
- **No Draco compression.** Meshopt-compressed files work; Draco-compressed ones cannot be read (see [Supported formats](#supported-formats)).

## Installation

**From Obsidian.** Settings → Community plugins → Browse → search for *3D Codeblocks* → Install, then Enable.

**From source**, for the current development state: `npm install && npm run build`, then copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/three-d-codeblocks/`.

## Usage

### Ways to show a model

**1. Open a file.** Click a model file (`.gltf`, `.glb`, `.stl`, `.3mf`, `.obj`, `.ply`, `.gcode`, `.xyz` or `.pcd`) in the file explorer — it opens in its own pane, full size, fully interactive.

**2. Embed a file** with the normal wiki-embed syntax. Add `|<height>` for a fixed height:

```markdown
![[weltmodell/3d/eg.gltf]]
![[weltmodell/3d/eg.gltf|300]]
```

**3. The `3d` code block** — a file reference with an optional title and height. Best when you want several models in one note (e.g. every floor of a building), each labelled:

````markdown
```3d
file: weltmodell/3d/eg.glb
height: 420
title: Ground floor
```
````

Only `file:` is required; a block with nothing but a path works too.

**4. The `gltf` code block** — glTF **JSON** written straight into the note, for small hand-written or sketch models. (Binary GLB does not fit in a text block; use a file for that.)

````markdown
```gltf
{ "asset": { "version": "2.0" }, "scenes": [], "nodes": [] }
```
````

**5. The `shapes` code block** — a model described as one part per line (`box`, `cylinder`, `sphere`, `cone`), no JSON and no file. A broken line only drops its own part and is reported with its line number. The same text in a `.shapes` file works like any model file and opens in its own view with **Model | Text | Split**: edit the text, the model redraws, and broken lines are marked. Two commands move a model between a block and a file.

````markdown
```shapes
title: Table
box Top size 1.2 0.05 0.7 at 0 0.725 0 color #8b5a2b
box Leg-1 size 0.05 0.7 0.05 at -0.55 0.35 -0.3
```
````

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/code-and-render.png" width="820" alt="A 3d code block in the editor on the left, the rendered model on the right">

### Guides

- [Modelling with shapes](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.md) — describe a model as one part per line and export it as glTF.
- [Writing a 3D model by hand](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/writing-gltf-by-hand.md) — build a model as text inside a note, and learn to read any `.gltf` file along the way. Every example is verified on every commit.

### Supported formats

| Extension | Notes |
|---|---|
| `.glb`, `.gltf` | Materials and colours come from the file |
| `.shapes` | Text, one part per line (box, cylinder, sphere, cone); see [Modelling with shapes](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.md) |
| `.stl` | No materials in the format; the plugin applies a theme-aware default, unless the file carries per-facet colours |
| `.3mf` | 3D printing; colours and materials come from the file. 3MF is Z-up, the plugin turns it to Y-up |
| `.obj` | Materials come from the `.mtl` named in the file (`mtllib`) if it lies in the same folder; without one the theme-aware default applies |
| `.ply` | Faces with the colours of the file; a file without faces is shown as a point cloud |
| `.gcode` | The printer path as lines (travel moves red, extrusion green); no solid, the camera fits the path |
| `.xyz`, `.pcd` | Point clouds; colours come from the file, otherwise the theme colour. The point size follows the extent of the cloud |

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/colored-stl.png" width="380" alt="An STL model with its own per-facet colours, each face a different colour instead of the theme default">

A `.gltf` often does not stand alone: the geometry lives in a `.bin` next to it, textures in a folder beside them. Those files are loaded from your vault, resolved relative to the model — so a Blender export works when you drop the whole folder in. Anything the file asks for that is *not* in your vault is skipped and named below the viewport, rather than silently missing. Addresses on the web are only fetched if you turn on **Allow external resources**.

**Meshopt compression works; Draco does not.** The Meshopt decoder can run in the main thread, so `EXT_meshopt_compression` files load like any other — useful, because meshopt often cuts a model to a fraction of its size. Draco's decoder runs in a web worker and is not built into the plugin; those files are detected and reported in plain language instead of failing with a parser error. `gltfpack -cc` produces meshopt files.

### Lighting

Metallic surfaces need an environment to reflect — without one there is nothing to see, and a material that only sets a base colour still defaults to fully metallic in glTF. The **Lighting** setting decides what the viewport provides: *Faithful colors* (the default; reflections on, your theme's colours stay intact), *High contrast* (punchier, shifts theme colours somewhat), or *Off* (no environment — the old behaviour).

<p align="center">
<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-off.png" width="400" alt="A metallic model with Lighting set to Off — rendered almost black, nothing to reflect"> <img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-faithful.png" width="400" alt="The same metallic model with Lighting set to Faithful colors — visible reflections instead of a black surface">
</p>
<p align="center"><sub>Lighting: Off (left) vs. Faithful colors, the default since 0.4.0 (right)</sub></p>

A second setting, **Model's own lights**, steps back when a file brings its own lighting — set it to *Ignore them* for files whose lights are exported at unusable brightness.

### Block keys

| Key | Required | Meaning |
|---|---|---|
| `file:` | yes | Path to the model. Resolved like a wikilink (relative, vault-absolute or short form) |
| `height:` | no | Viewport height in pixels; falls back to the setting |
| `title:` | no | Caption above the viewport |
| `view:` | no | Saved camera angle — a name (`front`, `back`, `left`, `right`, `top`, `bottom`, `iso`), three numbers `azimuth,elevation,distance`, or `camera:<name>` for a camera the file itself carries |

Unknown keys are reported below the viewport rather than silently ignored — a typo like `heigth:` should not look like a plugin bug.

### Aiming a camera from the file

A `.gltf` or `.glb` may bring its own cameras — the angle whoever built the model considered the right one. `view: camera:<name>` starts there:

```3d
file: house.gltf
view: camera:Section
```

Position, direction and field of view come straight from the file. From there you orbit, zoom and pan as usual, turning around the point that camera looks at rather than the middle of the model — so a camera that frames a detail keeps its detail.

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/camera-view.png" width="820" alt="A model shown from a camera the file itself carries, an elevated angle looking down into the roofless house — different from the auto-fitted default">

**The name is the one in the file**, matched without regard to case: first the names of the camera *nodes* (in Blender, the object name in the outliner), then the names of the camera *definitions*. Names with spaces work — `view: camera:Section A` — even though three.js rewrites them to `Section_A` while loading; the plugin reads the file, not the loaded scene. Orthographic cameras are found but not used, since the viewport is perspective.

A name that isn't there is reported below the viewport — together with the names the file does offer — and the model is fitted instead, so it stays visible.

### Saving a camera angle

Turn the model to the angle you want, then press **Save view** — in the sidebar (open it with the **Open 3D view controls** command) or the pin button that appears when you hover the model. The angle is stored in the code block as `view:`, so it travels with your note and shows up in git diffs. The model file itself is never modified.

**Save view** always writes numbers: press it on a block that used `camera:` and the reference is replaced by the angle you are looking from right now. **Clear view** removes the `view:` key again; **Fit** resets the camera without touching it. The same three actions are also available as commands (**Save current view to block**, **Clear saved view**, **Fit camera to model**) for whichever model you last interacted with. Embeds and opened files can be aimed and fitted the same way, but have no code block to save into.

The **Controls placement** setting decides where the buttons show up: the sidebar when it is open, the hover toolbar otherwise (default), or always just one of the two.

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/hover-toolbar.png" width="820" alt="The hover toolbar over a model: pin, unpin, fit and edit">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/sidebar-controls.png" width="820" alt="The 3D view sidebar next to a model: view presets, Save view, Clear view, Fit and Edit model">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/saved-view.png" width="820" alt="The view: key in the code block on the left, the model turned to that angle on the right">

### Edit mode

Move and scale the top-level nodes of a `.gltf` or `.glb` model — a floor, a wall, a prop — without leaving Obsidian. Not available for `gltf` code blocks (JSON-in-note) or STL, since both lack the node structure the editor works on.

Enter edit mode with the **pencil** button (**Edit model**) in the hover toolbar, or with the same button in the 3D-view sidebar. Click a node to select it — a gizmo appears — then use **Move**/**Scale** to switch what the gizmo does, or type exact numbers into the sidebar's translation/scale fields. **Reset node** reverts the selected node only; **Save edits**/**Discard edits** act on the whole session. While edit mode is active, auto-rotate is paused so the model holds still; it resumes when you leave.

**Originals are never modified — edits are saved to a `<name>.edit.gltf` (or `.edit.glb`) next to the file**, overwriting an existing edit file of the same name. Editing a `.edit.` file itself saves in place — it is already a user edit, not the generated original.

Because of that, **the viewer keeps showing the original once you leave edit mode** — your saved work is a change *request*, not the model itself. A small **Unapplied edits** badge appears in the top-left corner whenever an edit file sits next to the model, so the state is visible rather than surprising. It disappears once the edits are folded back into the original by whatever generates it (or once you delete the edit file).

Re-entering edit mode re-reads the fresh original and re-applies the existing edit file on top of it, matched by node **name** (a notice reports "Loaded existing edits for N node(s)"). This is what makes edits survive regeneration: rerun whatever produced the original, and the next time you enter edit mode your moves and scales come back — unless a node was renamed or removed, in which case a notice lists which edits no longer match.

Leaving with unsaved changes shows a confirm dialog ("Discard unsaved edits?" — **Discard** or **Keep editing**); there is no per-step undo, only **Reset node** for the current selection and **Discard edits** for the whole session.

**Locked node prefixes** (setting, default `env__`) protects nodes by name — a node whose name starts with one of the comma-separated prefixes cannot be selected or edited at all.

<table>
<tr>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/edit-mode.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/edit-mode.png" width="380" alt="Edit mode"></a><br><sub>Edit mode</sub></td>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/unapplied-edits.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/unapplied-edits.png" width="380" alt="Unapplied edits"></a><br><sub>Unapplied edits</sub></td>
</tr>
<tr>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/unknown-key.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/unknown-key.png" width="380" alt="A 3d block reporting an unknown key below the viewport instead of failing silently"></a><br><sub>Unknown key reported</sub></td>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/settings.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/settings.png" width="380" alt="The plugin settings: default height, ground grid, maximum live views, controls placement, locked node prefixes"></a><br><sub>Settings</sub></td>
</tr>
</table>

#### Limits

- Translation and scale only — no rotation, by design (the contract this editor follows doesn't need it, and it keeps the gizmo and the file diff simple).
- Top-level nodes only, no multi-select.
- No step-undo; use Discard/Reset instead.
- STL and `gltf` code blocks are not editable.

**Known limitation:** node identity relies on the glTF node indices three.js's `GLTFLoader` reports via `parser.associations`. In files where several top-level nodes share a single mesh, that association can become ambiguous — a three.js `GLTFLoader` quirk, not something this plugin controls. Mis-selection is now prevented: nodes whose index is ambiguous simply become unselectable, so a click never moves the wrong room. Editing files with shared meshes is still unsupported — those nodes cannot be edited at all. One mesh per node avoids it; most generators (CAD exports, floor-plan scripts) already produce models this way.

## Command line

The plugin adds commands to Obsidian's command line interface (it has to be switched on in Obsidian's general settings). The commands need Obsidian 1.12.2 or newer, and this plugin needs 1.16.2 anyway. They run as `obsidian <command>`, work against the running desktop app and answer in English. In a vault that is not the default vault, only `vault=<name>` as the **first** argument reaches them; without it the command line answers `Error: Command … not found`. The exit code of the command line is 0 even for an error, and stderr stays empty; `obsidian-shell run` turns such an answer into exit code 20. Add `format=json` for scripts, and read `ok` in that answer.

| Command | Parameters | What it does |
|---|---|---|
| `three-d-codeblocks:status` | | Lists the commands and the settings of the plugin |
| `three-d-codeblocks:check-shapes` | `path=` or `file=`; `line=` for a note; `limit=` (default 50) | Reads: parts, errors and warnings of a shapes model, line by line |
| `three-d-codeblocks:export-shapes-gltf` | `path=` or `file=`; `line=` for a note; `dry-run` | Writes a shapes model as `.gltf` into the attachment folder; never overwrites a file with other content |
| `three-d-codeblocks:shapes-block-to-file` | `path=` or `file=`; `line=`; `dry-run` | Moves a `shapes` block into a new `.shapes` file and leaves a `3d` block that refers to it |
| `three-d-codeblocks:shapes-file-to-block` | `path=` or `file=` of a `.shapes` file; `delete`; `dry-run` | Moves the model back into a `shapes` block, in place of the one reference to the file, and removes the file as the **Deleted files** setting of Obsidian says; refused when the file is used in several places or mentioned elsewhere |
| `three-d-codeblocks:clear-view` | `path=` or `file=`; `line=`; `delete`; `dry-run` | Removes the saved `view:` from a `3d` block |

`path=` is an exact path from the vault root, `file=` is resolved like a wikilink. A shapes model is either a `.shapes` file (no `line=`) or a `shapes` block of a note. `line=` is any line of the block, fences included, counted from 1; blocks inside a quote or callout are not reached. `dry-run` writes nothing and names the files the real call would write.

```text
$ obsidian vault=<vault> three-d-codeblocks:check-shapes path=parts/Lamp.shapes
Checked parts/Lamp.shapes: 1 part, 0 errors, 0 warnings.
```

A wrong line in a block, with its line in the block and in the note (answers shortened to the fields that carry the result):

```text
$ obsidian vault=<vault> three-d-codeblocks:check-shapes path=parts/Broken.md line=2 format=json
{"ok":true,"effect":"none","data":{"parts":1,"errors":1,"issues":[{"line":2,"note_line":3,"severity":"error","message":"Unknown shape `blob` — use box, cylinder, sphere or cone"}], …}, …}
```

A dry run and the move itself:

```text
$ obsidian vault=<vault> three-d-codeblocks:shapes-block-to-file path=room/Room.md line=3 dry-run format=json
{"ok":true,"effect":"none","dry_run":true,"planned":{"effect":"changed","paths":["files/Stool.shapes","room/Room.md"]}, …}

$ obsidian vault=<vault> three-d-codeblocks:shapes-block-to-file path=room/Room.md line=3 format=json
{"ok":true,"effect":"changed","paths":["files/Stool.shapes","room/Room.md"], …}
```

The app asks before it overwrites an export. The command line does not ask and does not overwrite: when the `.gltf` file exists with other content, it stays as it is and is named under `needs_review`.

```text
$ obsidian vault=<vault> three-d-codeblocks:export-shapes-gltf path=room/Room.md line=4 format=json
{"ok":true,"effect":"unchanged","paths":[],"needs_review":["files/Stool.gltf"], …}
```

Removing a saved view and `shapes-file-to-block` need the switch `delete`, in place of the question the app asks:

```text
$ obsidian vault=<vault> three-d-codeblocks:clear-view path=room/Views.md line=1 format=json
{"ok":false,"error":{"code":"refused", …},"data":{"planned":{"effect":"changed","paths":["room/Views.md"]}, …}}

$ obsidian vault=<vault> three-d-codeblocks:clear-view path=room/Views.md line=1 delete format=json
{"ok":true,"effect":"changed","paths":["room/Views.md"], …}
```

Besides the files in `paths`, a real export or move creates the attachment folder if it is missing. A dry run creates nothing; in the rare case that the path cannot be told without Obsidian creating the folder, it is refused and says so. Camera, view controls, edit mode and model by prompt need the running view and have no command.

## Configuration

| Setting | Default | Meaning |
|---|---|---|
| View mode | Interactive right away | Or: still image, activate on click |
| Default height | 400 px | For blocks without `height:` |
| Auto-rotate | off | Spin until you interact |
| Show ground grid | off | Reference grid under the model |
| Maximum live 3D views | 6 (slider 0–12) | Older inline views become still images beyond this; 0 turns the limit off |
| Controls placement | Sidebar when open, toolbar otherwise | Where the Save/Clear/Fit buttons appear |
| Locked node prefixes | `env__` | Comma-separated name prefixes protected from editing |
| Allow external resources | off | Let a model load files from http(s) addresses, not just from your vault |

**Maximum live 3D views** exists because browsers cap simultaneous WebGL contexts (around 8–16) and silently kill the oldest ones. Rather than let that happen at random, the plugin decides which inline viewport turns into a still image. Opened files (way 1) are always fully interactive and never counted against this limit.

## How it works

Generated 3D output — a floor plan, a scan, a CAD export — usually lives next to the note that discusses it, but you have to leave Obsidian to look at it. This plugin keeps it in place: regenerate the file, and the view updates without a restart.

There is no continuous render loop. A frame is drawn only when something changes — an open note with several 3D blocks costs no GPU time while you read it. Blocks build their viewport when they scroll into view and release it again when they leave.

The code lives in the shared library obsidian-kit (app `three-d-codeblocks`) and is vendored into `src/vendor/kit-app/`; `src/main.ts` only mounts it. The app is split so that each layer can be tested on its own: `core/` holds the pure logic (config parsing, format detection, camera fitting, context budget) and imports neither `obsidian` nor `three`, which the library's tests enforce. `viewer/` wraps three.js and knows nothing about Obsidian. `obsidian/` connects the two and owns the lifecycle.

## Documentation

- [Documentation index](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/README.md) — all guides in one place.
- [Getting started](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/getting-started.md) — from the install to your first model in a note.
- [Troubleshooting](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/troubleshooting.md) — the exact message, its cause and the fix.

## Development

```bash
npm install
npm run dev     # watch build
npm run gate    # lint + typecheck + tests + purity + bundle size
```

Early design notes and plans are in the git history (`docs/superpowers/`, removed after 0.9.1). Manual test checklist: `docs/SMOKE.md`.

## License

AGPL-3.0-or-later
