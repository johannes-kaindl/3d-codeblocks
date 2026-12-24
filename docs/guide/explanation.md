---
plugin: three-d-codeblocks
bereich: explanation
summary: "Why edits go into a separate file, why there is no Draco and why the viewer does not draw all the time."
---

# Explanation

Why the plugin behaves the way it does. Auch auf [Deutsch](explanation.de.md).

## Why edits go into a `.edit.gltf`

A 3D file in a vault is often the output of something else: a floor plan script, a CAD export, a scan. If the viewer wrote into that file, the next run of the generator would silently overwrite your work, or your work would silently become the source. So a change is kept as a request next to the original, in `<name>.edit.gltf` or `.edit.glb`. The view shows the original and marks the state with **Unapplied edits**, so original and request are never mixed up. When you enter edit mode again, the changes are applied to the fresh original by node name, which is what lets them survive a regeneration. A file that already ends in `.edit.gltf` is your edit, so it is saved in place.

The same holds for a prompt on a glTF model: it writes only the edit file.

## Why there is no Draco

A Draco-compressed model needs Draco's decoder, which three.js runs in a web worker. The plugin does not include one; it has not been built and measured for it. Such files are detected before loading, and the message says why. Meshopt does the same job for most models and its decoder runs in the main thread, so it works.

## Why the viewer does not draw all the time

A note may hold several models and a model that is not moving does not change. A permanent render loop would cost GPU time and battery while you only read. So a frame is drawn only when something changes: you move the camera, a setting or the theme changes, a file is reloaded, or you play an animation or a shader. Blocks build their viewer when they come near the visible area. Auto-rotate is a change too, so it draws while it is on.

## Why a shader waits for a click

A shader is code, and a heavy one can freeze the app. Opening a note therefore compiles and draws nothing. The plugin also remembers a shader that blocked the app and does not start it by itself again.

## Why some models become still images

Browsers limit the number of simultaneous 3D (WebGL) contexts and drop the oldest without warning. The plugin decides instead which inline view turns into a still image (**Maximum live 3D views**).
