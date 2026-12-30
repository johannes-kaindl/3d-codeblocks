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
- **Model by prompt:** describe a model in words, or ask for a change to a shapes model or a glTF/GLB model (written to `<name>.edit.gltf`/`.glb`; the original view does not show it), in a side panel; check the preview and apply it as a code block or a file. [How it works](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.md#modelling-with-a-prompt).
- Theme-aware default material for STL, which carries none of its own.
- Play the animations of glTF/GLB models, and run GLSL shaders from a `shader` block or a `.glsl`/`.frag` file.
- No continuous render loop: it draws only when something changes or while you play an animation or shader.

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

- [How-to guides](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.md): camera views, editing without touching the original, many models in one note, compressed export, animations, shaders, prompts, handles.
- [Reference](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md): every code block and block key, formats and limits, settings, commands and the command line.
- [Explanation](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.md): why edits go into a separate file, why there is no Draco, why nothing is drawn all the time.
- [Modelling with shapes](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.md): describe a model as one part per line and export it as glTF.
- [Writing a 3D model by hand](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/writing-gltf-by-hand.md): build a model as text inside a note, and learn to read any `.gltf` file along the way. Every example is verified on every commit.

### Supported formats

`.glb`, `.gltf`, `.shapes`, `.stl`, `.3mf`, `.obj`, `.ply`, `.gcode`, `.xyz`, `.pcd`, and the shader files `.glsl` and `.frag`. What each one shows and where its limits are: [Reference, file formats](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#file-formats-and-their-limits).

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/colored-stl.png" width="380" alt="An STL model with its own per-facet colours, each face a different colour instead of the theme default">

A `.gltf` loads its `.bin` and textures from your vault, relative to the model; anything missing is named below the viewport. Addresses on the web are only fetched if you turn on **Allow external resources**. **Meshopt compression works; Draco does not** ([why](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.md#why-there-is-no-draco)).

### Lighting

Metallic surfaces need an environment to reflect — without one there is nothing to see, and a material that only sets a base colour still defaults to fully metallic in glTF. The **Lighting** setting decides what the viewport provides: *Faithful colors* (the default; reflections on, your theme's colours stay intact), *High contrast* (punchier, shifts theme colours somewhat), or *Off* (no environment — the old behaviour).

<p align="center">
<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-off.png" width="400" alt="A metallic model with Lighting set to Off — rendered almost black, nothing to reflect"> <img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-faithful.png" width="400" alt="The same metallic model with Lighting set to Faithful colors — visible reflections instead of a black surface">
</p>
<p align="center"><sub>Lighting: Off (left) vs. Faithful colors, the default since 0.4.0 (right)</sub></p>

A second setting, **Model's own lights**, steps back when a file brings its own lighting — set it to *Ignore them* for files whose lights are exported at unusable brightness.

### Block keys and camera angles

A `3d` block takes `file:` (required), `height:`, `title:` and `view:`. `view:` is a preset (`front` … `iso`), three numbers `azimuth,elevation,distance`, or `camera:<name>` for a camera the model file carries itself. All values: [Reference](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#block-keys-3d).

```3d
file: house.gltf
view: camera:Section
```

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/camera-view.png" width="820" alt="A model shown from a camera the file itself carries, an elevated angle looking down into the roofless house — different from the auto-fitted default">

Turn the model to the angle you want and press **Save view**, in the sidebar (command **Open 3D view**) or on the pin button that appears when you hover the model. The angle goes into the block as `view:`; after turning the model, **Back to saved view** next to **Fit** returns to it (greyed out while nothing is saved). The model file is never modified ([how to](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.md#save-a-camera-view)).

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/hover-toolbar.png" width="820" alt="The hover toolbar over a model: pin, unpin, fit and edit">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/sidebar-controls.png" width="820" alt="The 3D view sidebar next to a model: view presets, Save view, Clear view, Fit and Edit model">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/saved-view.png" width="820" alt="The view: key in the code block on the left, the model turned to that angle on the right">

### Edit mode

Move and scale the top-level nodes of a `.gltf` or `.glb` model with the pencil button **Edit model**. **Originals are never modified**: edits are saved to `<name>.edit.gltf` (or `.edit.glb`), and the view keeps showing the original with an **Unapplied edits** badge. Steps: [how to edit a model](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.md#edit-a-model-without-touching-the-original); limits: [Reference](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#camera-and-edit-mode-details). Parts of a `shapes` model have [handles](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.md#move-and-scale-parts-with-handles) that rewrite the text itself.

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

## Command line

The plugin adds commands such as `three-d-codeblocks:check-shapes` and `three-d-codeblocks:export-shapes-gltf` to Obsidian's command line interface. Parameters and examples: [Reference, command line](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#command-line).

## Configuration

Settings → 3D Codeblocks. Every setting with its default: [Reference, settings](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#settings). Every command: [Reference, commands](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.md#commands).

## How it works

Generated 3D output — a floor plan, a scan, a CAD export — usually lives next to the note that discusses it, but you have to leave Obsidian to look at it. This plugin keeps it in place: regenerate the file, and the view updates without a restart.

No continuous render loop: it draws only when something changes or while you play an animation or shader. Why: [Explanation](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.md#why-the-viewer-does-not-draw-all-the-time).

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
