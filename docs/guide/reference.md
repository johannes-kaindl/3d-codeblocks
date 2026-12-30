---
plugin: three-d-codeblocks
bereich: reference
summary: "Every code block, block key, file format, setting and command of the plugin."
---

# Reference

Every code block, block key, file format, setting and command, with their limits. For the steps of a task see the [how-to guides](how-to.md), for the reasons behind the design see [Explanation](explanation.md). Auch auf [Deutsch](reference.de.md).

## Ways to show a model

| Way | What you write or do | Saves a camera angle | Edit mode |
|---|---|---|---|
| Open a file | Click a model file in the file explorer | no | glTF/GLB, sidebar only; `.shapes` in its own view |
| Embed | `![[model.glb]]`, with `\|300` for a height | no | glTF/GLB, sidebar only |
| `3d` block | A file reference | yes | glTF/GLB, toolbar or sidebar |
| `gltf` block | glTF JSON in the note | no | no |
| `shapes` block | One part per line | with the `view:` header line | move and scale parts |
| `shader` block | A GLSL fragment shader | no | no |

An embed of a file that holds text (for example `.gltf`, `.obj` or `.shapes`) has a **Model | Text | Split** switch above it. The text is read-only, with **Copy text** and **Open file** (**Edit** for a `.shapes` file). Only the first 200,000 characters are shown; **Copy text** takes all of them. Binary files have no switch.

## Block keys (`3d`)

| Key | Required | Meaning |
|---|---|---|
| `file:` | yes | Path to the model, resolved like a wikilink. A line without a key counts as the path |
| `height:` | no | Viewer height in pixels, a number greater than 0 (default: the **Default height** setting) |
| `title:` | no | Caption above the viewer |
| `view:` | no | `front`, `back`, `left`, `right`, `top`, `bottom`, `iso`, three numbers `azimuth,elevation,distance`, or `camera:<name>` |

- `azimuth` is 0 to 359 degrees (0 looks from the front, +Z), `elevation` is -89 to 89 degrees, `distance` is a multiple of the fitting distance and must be greater than 0.
- `camera:<name>` uses a camera of a glTF or GLB file. Node names are searched first, then camera definition names, without regard to case. Orthographic cameras are not supported. A missing name is reported under the viewer and the model is fitted instead.
- Unknown keys are reported under the viewer. If `file:` appears twice, the last one counts.

The `shapes` block takes the header lines `title`, `height` and `view`, see [Modelling with shapes](modelling-with-shapes.md#header). The `gltf` block takes no keys: everything between the fences is the model.

## File formats and their limits

| Extension | What you get | Limits |
|---|---|---|
| `.glb`, `.gltf` | Materials, cameras and animations of the file | No Draco compression; Meshopt works |
| `.shapes` | Boxes, cylinders, spheres and cones from text | See [Modelling with shapes](modelling-with-shapes.md) |
| `.stl` | Per-facet colours if the file has them, otherwise a theme colour | No materials in the format |
| `.3mf` | Colours and materials of the file | Z-up, turned to Y-up |
| `.obj` | Materials of the `.mtl` file named in it (`mtllib`), resolved next to the model; otherwise a theme colour | Only vault files are loaded for `.mtl` and its textures, never web addresses |
| `.ply` | Faces with the colours of the file | Without faces it is shown as a point cloud |
| `.gcode` | The printer path as lines (travel moves red, extrusion green) | No solid; the camera fits the path |
| `.xyz`, `.pcd` | Point clouds with the colours of the file or the theme colour | Point size follows the extent of the cloud |
| `.glsl`, `.frag` | Shader image and text, see [Shaders](#shaders) | No textures or buffers |

- A file without geometry is reported as not loadable.
- A `.gltf` loads its `.bin` and textures from the vault, relative to the file. Missing or refused files are named under the viewer.
- Web addresses in a `.gltf` file or a `gltf` block are only loaded with **Allow external resources**.
- A `gltf` block cannot hold a binary `.glb`.

## Camera and edit mode details

- A camera from the file gives position, direction and field of view; orbiting then turns around the point that camera looks at. Names with spaces work (`view: camera:Section A`). A missing name is reported together with the names the file offers.
- **Back to saved view** (toolbar and sidebar, next to **Fit**; the sidebar button reads **Saved view**) turns the model of a `3d` block, or of a `shapes` block with a `view:` header, back to that view. A `3d` block without `view:` shows it greyed out.
- Edit mode moves and scales only: no rotation, no multi-selection, no step-by-step undo. **Reset node** reverts the selected node, **Save edits** and **Discard edits** act on the whole session, and leaving with unsaved changes asks first.
- STL files and `gltf` blocks cannot be edited. Nodes that share one mesh are blocked.
- Re-entering edit mode re-applies the edit file to the current original, matched by node name; edits that no longer match are listed in a notice.

## Animations

A glTF or GLB model with animations gets a **Play animation** button at the bottom left of the viewer. Nothing plays by itself. With several tracks a drop-down chooses one. **Pause animation** holds the pose. Entering edit mode stops the animation and restores the original pose.

## Shaders

A `shader` block, or a `.glsl`/`.frag` file opened or embedded, runs a GLSL ES 3.0 fragment shader in the Shadertoy style: write `void mainImage(out vec4 fragColor, in vec2 fragCoord)`. The values `iResolution`, `iTime`, `iTimeDelta`, `iFrame`, `iMouse` and `iDate` are set.

- Nothing is compiled until you click **Run shader**. Then a still image at time 0 appears; **Play animation** starts it, **Restart from time 0** resets it. Dragging on the image sets `iMouse`.
- A compile error is shown with its line number.
- Playback pauses while the shader is out of view. The image is drawn with at most about 1280 × 720 pixels.
- A shader view counts towards **Maximum live 3D views**. A displaced one becomes a still image; click it to start again.
- If a shader blocked the app, it does not start by itself the next time; **Show anyway** runs it once more.
- A block and an embed use the **Default height**. WebGL 2 is required.

## Settings

Settings → 3D Codeblocks. The help row at the top links to the documentation and the issue tracker.

| Group | Setting | Default | Meaning |
|---|---|---|---|
| 3D view | View mode | Interactive right away | Or **Still image, activate on click** |
| 3D view | Default height | 400 | Height in pixels for blocks without `height:` |
| 3D view | Auto-rotate | off | Turns the model continuously |
| 3D view | Show ground grid | off | Reference grid under the model |
| 3D view | Lighting | Faithful colors | **Off** (metallic surfaces appear black), **Faithful colors** or **High contrast** |
| 3D view | Model's own lights | Use them | Or **Ignore them** and always use the plugin's lighting |
| 3D view | Controls placement | Sidebar when open, toolbar otherwise | Or **Sidebar only**, **Toolbar only** |
| Storage | Main button for new models | Code block at the cursor | Or **File in the attachment folder**; both stay available in the prompt panel |
| Storage | History folder | empty (`3D Codeblocks/History`) | Where requests and results of the prompt panel are saved |
| Storage | Entries to keep | 50 | 0 to 500 past requests; 0 turns the history off |
| Appearance | Status bar | on | Entry of the prompt panel in the status bar |
| Connection | Language model | none | Endpoints for *Model by prompt*, see [Setting up a language model](modelling-with-shapes.md#setting-up-a-language-model) |
| Advanced | Allow external resources | off | Also load files from http(s) addresses, including localhost and your home network |
| Advanced | Maximum live 3D views | 6 (0 to 12) | Older inline views become still images; 0 turns the limit off. Opened files are not counted |
| Advanced | Locked node prefixes | `env__` | Comma-separated name prefixes that cannot be edited |

## Commands

Commands in the command palette. Some only appear where they apply.

| Command | What it does | When |
|---|---|---|
| Open 3D view | Opens the 3D view in the sidebar | always |
| Open sidebar | Opens the prompt panel with a new model as target | always |
| Edit shapes model in prompt panel | Opens the prompt panel for the model you used last: a `shapes` block, or a glTF/GLB or `.shapes` model | only with such a model |
| Show past requests | Opens the history in the prompt panel | when **Entries to keep** is above 0 |
| Save current view to block | Writes `view:` into the `3d` block of the model used last | needs an active model |
| Clear saved view | Removes that `view:` line, after a question | needs an active model |
| Fit camera to model | Resets the camera | needs an active model |
| Save current view as image | Saves a PNG into the attachment folder; never overwrites | needs an active model |
| Floor plan as 3D model | Builds a new `.shapes` file from an SVG floor plan | on an `.svg` file or an `svg`/`svg-studio` block; also in the file menu of `.svg` files |
| Export shapes model as glTF | Writes a `.gltf` from a `shapes` block or `.shapes` file | cursor in a block, or a `.shapes` file open |
| Move shapes block into a .shapes file | Block becomes a file and a `3d` block | cursor in a `shapes` block |
| Move .shapes file into a code block | The reverse | on the reference to the file, or the file itself |
| Versions of this file | Saved versions of the active file | with an active file |
| Versions of the edited model file | Saved versions of `<name>.edit.gltf`/`.glb` | on a glTF/GLB file |

## Command line

The plugin adds commands to Obsidian's command line interface, which has to be switched on in Obsidian's general settings. They run as `obsidian <command>`, work against the running desktop app and answer in English. In a vault that is not the default vault, only `vault=<name>` as the **first** argument reaches them; without it the command line answers `Error: Command … not found`. The exit code is 0 even for an error and stderr stays empty; `obsidian-shell run` turns such an answer into exit code 20. Add `format=json` for scripts and read `ok` in the answer.

| Command | Parameters | What it does |
|---|---|---|
| `three-d-codeblocks:status` | | Lists the commands and the settings of the plugin |
| `three-d-codeblocks:check-shapes` | `path=` or `file=`; `line=` for a note; `limit=` (default 50, at most 500) | Reads: parts, errors and warnings, line by line |
| `three-d-codeblocks:export-shapes-gltf` | `path=` or `file=`; `line=` for a note; `dry-run` | Writes a shapes model as `.gltf` into the attachment folder; never overwrites a file with other content |
| `three-d-codeblocks:shapes-block-to-file` | `path=` or `file=`; `line=`; `dry-run` | Moves a `shapes` block into a new `.shapes` file and leaves a `3d` block |
| `three-d-codeblocks:shapes-file-to-block` | `path=` or `file=` of a `.shapes` file; `delete`; `dry-run` | Moves the model back into a block and removes the file as Obsidian's **Deleted files** setting says; refused if the file is used in several places or mentioned elsewhere |
| `three-d-codeblocks:clear-view` | `path=` or `file=`; `line=`; `delete`; `dry-run` | Removes the saved `view:` from a `3d` block |

`path=` is an exact path from the vault root, `file=` is resolved like a wikilink. A shapes model is a `.shapes` file (no `line=`) or a `shapes` block of a note. `line=` is any line of the block, fences included, counted from 1; blocks inside a quote or callout are not reached. `dry-run` writes nothing and names the files the real call would write.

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
