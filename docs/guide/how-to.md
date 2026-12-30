---
plugin: three-d-codeblocks
bereich: how-to
summary: "Short recipes for saving camera angles, editing without touching the original, many models per note, compressed export, animations, shaders, prompts and handles."
---

# How-to guides

Short recipes for one task each. Every setting and command is listed in the [Reference](reference.md). Auch auf [Deutsch](how-to.de.md).

## Save a camera view

1. Put the model in a `3d` code block. Only a `3d` block can store an angle.
2. Turn the model to the angle you want.
3. Press **Save view** in the 3D view (command **Open 3D view**), or the pin button that appears when you hover over the model.

The block gets a `view:` line, which travels with the note and shows up in git diffs. The model file stays as it is. **Clear view** removes the line after a question, **Fit** resets the camera without touching it. After turning the model, **Back to saved view** (next to **Fit**; in the sidebar it reads **Saved view**) returns to the saved angle; it is greyed out while the block has no saved view. A block with `view: camera:<name>` is replaced by the numbers of the angle you are looking from when you save.

## Edit a model without touching the original

1. Open a `.gltf` or `.glb` model in a `3d` block, or open the file itself.
2. Press the pencil **Edit model** in the hover toolbar, or **Edit model** in the 3D view. Embeds and opened files offer it in the 3D view only.
3. Click a node, then drag with **Move** or **Scale**, or type the numbers into the fields of the 3D view.
4. Press **Save edits**.

Your values go into `<name>.edit.gltf` (or `.edit.glb`) next to the file; the original is never written. If that file already exists, the values are applied to it by node name and a version of it is saved first (command **Versions of the edited model file**). Outside edit mode the view shows the original with the badge **Unapplied edits**. Only top-level nodes can be moved, and nodes without a unique name, with a matrix, or with a [locked prefix](reference.md#settings) cannot.

## Show many models in one note without running out of 3D views

Browsers limit the number of live 3D views and drop the oldest ones. Two settings help:

1. Keep **Maximum live 3D views** (default 6) low enough; older views become still images, and a click brings one back.
2. Set **View mode** to **Still image, activate on click** if a note holds many models.

Blocks are only built when they scroll near the view. Put a title on each `3d` block so you can tell the still images apart.

## Export a compressed model the plugin can read

Use Meshopt compression, not Draco. For example `gltfpack -i model.glb -o model-small.glb -cc`, then put the result in the vault. A Draco-compressed file is reported with the reason instead of being shown.

## Play an animation

1. Put a glTF or GLB model with animations into a note or open it.
2. Press **Play animation** at the bottom left of the viewer. With several tracks, choose one in the drop-down.

## Run a shader

1. Write a `shader` block with a `mainImage` function:

````markdown
```shader
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  fragColor = vec4(uv, 0.5 + 0.5 * sin(iTime), 1.0);
}
```
````

2. Click **Run shader**, then **Play animation**.

A `.glsl` or `.frag` file works the same way and opens with **Image | Text | Split**.

## Make a model by prompt and check it part by part

1. Set up a [language model](modelling-with-shapes.md#setting-up-a-language-model), then run the command **Open sidebar**.
2. Describe the model and press **Create**.
3. Describe a change and press **Change**. Under the preview, **Changes in this round** shows one card per part.
4. Press **Accept** or **Reject** on a card, or **Accept all** / **Reject all**. All cards start as accepted. **Comment** sends your note with the next request.
5. Apply the result. Where something existing is overwritten, a review appears before anything is written.

To change a glTF or GLB model by prompt, use it once, then run **Edit shapes model in prompt panel**, or click **Edit in prompt panel** in the toolbar of its `3d` block. The language model may only move and scale the objects the edit mode could move. The result is written to `<name>.edit.gltf` (or `.edit.glb`), so **the original view does not show the change**; open edit mode to see it.

## Move and scale parts with handles

1. Press the pencil **Edit model** on a `shapes` block or a `.shapes` file.
2. Click a part. **Move** changes its `at`, **Scale** changes its `size`. A box scales per axis, a sphere evenly; a cylinder or cone has one radius and a height.
3. Press **Save edits**. The text is rewritten for the parts you touched; the other lines stay as they were.

The version before is saved first (command **Versions of this file**). A line with unknown words is not editable. If the text changed in the meantime, nothing is written. Handles are not offered for embedded `.shapes` files.

## Turn an SVG floor plan into a 3D model

1. Give the walls in the SVG (lines or rectangles) an `id` that starts with `wand-`, or the attribute `data-role="wall"`. Elements whose `id` starts with `tuer`, `tür` or `fenster` and lie on a wall cut it open.
2. Open the `.svg` file, or put the cursor in an `svg` or `svg-studio` block.
3. Run **Floor plan as 3D model**.

You get a new `.shapes` file in the attachment folder. Lengths are centimetres unless the `svg` element has `data-unit="m"` or `"mm"`; walls are 250 cm high unless `data-height` says otherwise, and at least 10 cm thick. Curves, polygons, door leaves, lintels and sills are not translated.
