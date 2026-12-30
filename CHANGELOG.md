# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (without a `v` prefix).

## [Unreleased]

## [0.24.0] — 2026-12-30

### Added

- “Edit in prompt panel” in the toolbar of a `3d` code block with a glTF or GLB file, as in the file view.
- “Model for runs with an image” in the connection settings: a run with an image or a sketch can use a model that reads images while the panel keeps its text model.
- The prompt panel names the model that answered each round, and the request history shows it next to the date. For a run with an image and its own model, this is the image model.
- For changes to a glTF model by prompt, the panel says how well the chosen model did in the test.
- A button next to Fit, in the note and in the sidebar, turns a glTF or GLB model back to the saved view of its code block. Without a saved view it is greyed out and says so.

### Changed

- The request history is now on from the start and keeps 50 entries. The history files hold your requests and the results and are written into your vault. A value you have already saved stays as it is; 0 turns the history off.
- If `data.json` is there but cannot be read (damaged or half synced), the plugin does not start. Until now it started with default settings. The file stays as it is. A notice names it and offers “Start over with default settings”, which keeps the damaged file under another name. As soon as a readable version arrives, for example from Obsidian Sync, the plugin starts by itself.
- For a glTF model, “Versions of this file” lists the versions of the edited copy (`name.edit.gltf` or `.glb`). The second button above it is gone.
- “New” in the prompt panel no longer asks first when the request history can keep every round: the rounds are saved, then the panel is emptied. It still asks when the history is off, keeps fewer entries than the session has rounds, or saving fails.
- If the LLM Endpoint Manager has a profile for the model, its values are used for what you have not set in the plugin.

### Fixed

- Files saved in another encoding, such as Latin-1, no longer lose their umlauts and other special characters. For a `.gltf`, `.glb`, `.shapes` or shader file and for a code block in such a note, editing, exporting, converting and the command line actions stop before anything is written, name the file and say why.
- If a note contains the same block twice, saving a view, saving moved parts, accepting a change and “Move to a .shapes file” change the block you clicked, or nothing. Until now the change could go into the other block. The sidebar waits until you click a model again.
- Saving a view, inserting a block or accepting a change beside a numbered list no longer changes the numbers of your own lines. Until now `24. December` could become `6. December`.
- Turning a `.shapes` file into a code block no longer loses text when the note is open. The file goes to the trash only after Obsidian has saved the note.
- A stopped shader has a “Try again” button, and a shader that becomes expensive only while you drag with the mouse is stopped as well.
- If the version before your typing cannot be kept, a notice says so and the next keystrokes try again. Shader files get this version too.
- After a change of the endpoint in the settings, a run with an image no longer goes to the old endpoint until the next start.
- An answer you export from the request history as a note stays plain text there, and a request with an open code fence no longer runs into the answer.
- The 3D panel follows a changed history folder in the settings again.
- While the LLM Endpoint Manager is turned on but cannot read its settings, nothing is sent to an older address stored in this plugin.
- A model server that accepts the connection but never answers no longer holds up the first request for minutes.
- If a settings change cannot be saved, for example on a full disk, a notice says so. Until now it was lost without a message when Obsidian closed.
- Command line: a control character in an answer can no longer clear the terminal or cover earlier lines.
- A model file extension that another plugin has already claimed no longer stops the plugin from loading.
- A saved view is reported as saved only once the note is saved. When a model moves between a code block and a file, the file stays as long as the note is not saved or still points to it.
- A code block that you change through an embedded note is written at its place in that note. If the embedded part appears there more than once, nothing is written.
- An earlier result from the request history is applied to an existing model on the basis of the model as read at that moment. If the model has changed since, “Apply” writes nothing. A `shapes` result is not taken into a glTF or GLB file.

## [0.23.0] — 2026-12-25

### Added

- Ctrl/Cmd+F searches the text of a `.shapes` file. Before, nothing happened.

### Fixed

- When a `.shapes` file becomes a code block, the file goes to the trash only after the block has been read back from the note on disk. Before, the file could end up in the trash without the block if you switched notes at that moment. If the block is missing, the file now stays and a notice says so.
- Applying an answer from the panel as a new file or a new block writes only into the note that was open when you clicked. If you switch notes at that moment, a block stays in the panel and a new file is kept, and a notice says so. Before, the panel could report success without the block or link being in the note, or a note could lose its text.
- In dark mode, the text cursor, the line numbers and the search bar of the text editor now follow the theme. Before, the cursor was black on a dark background and the line numbers stood on a white strip.
- Several problems of one model stand on a line each instead of running together.
- On phones, the view of a shader or `.shapes` file no longer runs under the floating navigation bar, which covered its last lines.

## [0.22.1] — 2026-12-25

### Fixed

- Two type annotations that the store's automated review reported as warnings are replaced. The plugin itself is unchanged: `main.js` is identical to 0.22.0.

### Changed

- `SECURITY.md` names the address for security reports and describes how the plugin handles your data.

## [0.22.0] — 2026-12-24

### Added

- Play the animations of glTF/GLB models with a button; nothing plays by itself.
- GLSL shaders from a `shader` block or a `.glsl`/`.frag` file. They run only after a click, and a shader that is too expensive for the graphics card is shown as a still image with a notice.
- Prompt panel: ask for a change to a glTF/GLB model (written to `<name>.edit.*`, never to the original), add an image or a sketch, accept, reject or comment on each part of a change, and reopen earlier requests.
- Drag and scale the parts of a shapes model with handles.
- A command turns a floor plan (an SVG block or `.svg` file) into a shapes model.
- “Versions of this file” for `.shapes` files, and an embed can show the model, its text or both.
- Command “Open sidebar”.

### Changed

- Suggestions from the prompt panel are shown for review before they overwrite a file.

### Fixed

- The file view saves when it closes, never writes into the file opened next, and keeps a byte order mark.

### Security

- Requests to a model server no longer follow a redirect to another address. Before, your text and the API key could be sent on to that address. A server entered as `http://` that redirects to `https://` is now refused: enter the `https://` address.
- On phones and tablets, a server that needs an API key must now allow CORS. Without a key nothing changes there.

## [0.21.2] — 2026-12-23

### Fixed

- Docs: name all three code blocks.

## [0.21.1] — 2026-12-23

### Changed

- Requires Obsidian 1.16.2 or later.
- Internal: updated the vendored obsidian-kit and code-kit modules.

### Fixed

- Docs: the real reason Draco-compressed files are not supported, the view limit setting named, and the package description no longer says "no cloud".

## [0.21.0] — 2026-12-13

### Added

- New CLI action `shapes-file-to-block` moves the model of a `.shapes` file back into its note and removes the file (`delete` switch, `dry-run`).

### Fixed

- Documents rewritten from a model answer keep their non-breaking hyphens and narrow no-break spaces instead of having them silently replaced.

## [0.20.0] — 2026-12-11

### Security

- API keys still stored as plain text in `data.json` are moved to secret storage when the plugin loads, also with the LLM Endpoint Manager.

### Added

- The help row in the settings has a **Request a feature** button.

### Changed

- The prompt panel shows the measurement line only for measured models; the example box is gone (the example is in the input placeholder).

## [0.19.2] — 2026-12-11

### Fixed

- Disabling the plugin no longer removes `![[…]]` embed registrations that another plugin holds for the same file types.

## [0.19.1] — 2026-12-09

### Fixed

- **A `gltf` code block no longer loads web addresses while "Allow external resources" is off.** The addresses in a block's `buffers` and `images` (and in a `shapes` block) went straight to the model loader and were fetched (measured in Obsidian 1.15.1: five requests to a local counting server with the setting off, including a spelling with a tab inside `http`). The block now follows the setting like a model file: `data:` addresses load, everything else becomes a 1×1 placeholder, and the info line names the setting. With the setting on, the addresses load as before.
- **The setting is read on every load.** Switching it off now also stops a model that already showed a still image; a click on the still no longer re-loads the addresses it had seen with the setting on, and the reverse switch no longer keeps the "not loaded" note.
- **Images inside a model's binary data load again** (a `.glb` with a texture, or a `gltf` block with a `data:` buffer); a `blob:` address written in the glTF JSON itself stays refused.
- The description of "Allow external resources" now says that every address counts as external, including localhost and devices on the home network.

## [0.19.0] — 2026-12-06

### Added

- The “Model from prompt” panel has a copy button below the model's answer (it copies the raw text of the shown round).
- The “Model from prompt” panel has a button for the earlier versions of the target file: it lists the states saved before the plugin overwrote it, compares them and restores one.

### Changed

- The settings page is now an overview with sections (3D view, Storage, Appearance, Connection, Advanced) and a help line on top. No keys change and nothing needs migrating.
- The whole plugin code now lives in obsidian-kit (app `three-d-codeblocks`, vendored to `src/vendor/kit-app/`); the plugin only mounts it. Settings, commands, command-line actions and behaviour are unchanged. Kit pins move to obsidian-kit 0.129.0 and code-kit 0.107.0.

## [0.18.0] — 2026-12-05

### Added

- **Commands for Obsidian's command line interface** (`obsidian three-d-codeblocks:<name>`): `status`, `check-shapes` (lines with errors or warnings in a shapes model), `export-shapes-gltf`, `shapes-block-to-file` and `clear-view` (needs the switch `delete`). Writing commands have `dry-run`; the export never overwrites an existing file with other content.

### Changed

- Kit pins move to obsidian-kit 0.126.0 and code-kit 0.105.0. The language-model block on the settings tab now keeps the same inner spacing and divider line as the rows next to it.

## [0.17.0] — 2026-12-02

### Changed

- **Obsidian 1.15.1 or newer is required now** (shared libraries code-kit 0.97.0 and obsidian-kit 0.116.0). Older Obsidian versions keep offering the last release that supports them.
- The settings tab is drawn by Obsidian from its declarative definitions only; the separate fallback drawing for Obsidian below 1.13 is gone.
- **"Clear view" asks before it removes the saved view from a code block** (toolbar, sidebar button and command), in the same confirm dialog as discarding edits.
- Stored LLM endpoint settings are read by the shared loader (obsidian-kit 0.116.0): an entry with a field that is not text is dropped as a whole and a notice names it, instead of being shortened silently.

## [0.16.0] — 2026-12-01

### Fixed

- **Two saves to the same new file no longer overwrite each other** (shared library obsidian-kit 0.115.0, path reservation since 0.114.0): Obsidian's `vault.create` does not refuse a second create of the same path while the first is still running. "Save current view as image", the glTF export, the edit file of the edit mode and the panel's "As file" now reserve the path while the file is written; a second image save gets the next free name, a second write to the edit file updates it instead of replacing it.
- **A model path in a code block resolves like a link in the note** (shared `resolveLinkTarget`): alias, heading, percent encoding and `./` are handled, and a quoted wikilink (`"[[model.glb]]"`) is found.
- **"Open controls" and the prompt panel open the sidebar the same way as other plugins** (shared `openSidebarView`): an existing panel stays where it is and is revealed; without a sidebar leaf the panel opens as a tab.

### Changed

- The prompt panel's buttons read "As block" and "As file", the empty panel says "Nothing created yet. Describe a model in words. Try one of these:", and the examples are left-aligned, as in SVG Studio; the settings name the ways "Code block at the cursor" and "File in the attachment folder".
- The quality line under the model uses the shared sentences (same wording as SVG Studio): an unmeasured model points to the small reference model with "bigger models usually do better"; a failed answer names the best measured model with its count.
- The model bar shows the reason for its warning as a line below the bar (shared library obsidian-kit 0.115.0); on phones the panel keeps clear of the floating navigation bar also without a home bar.

## [0.15.0] — 2026-11-25

### Fixed

- **Text you type into the prompt panel's instruction field while a run is going stays there after the result** (shared libraries code-kit 0.91.1 and obsidian-kit 0.111.0): the panel used to clear the whole field when a round came in, so a follow-up instruction typed during a long run was lost. Only the instruction that was sent is cleared now.
- **Converting a .shapes file into a code block reads an unclosed code fence in a list item the way Obsidian does** (code-kit 0.88.0): the fence ends with its list item, so an embed of the model below it counts as its own reference again instead of being read as part of the unclosed block.

### Changed

- **The messages after Apply use the shared wording of the other plugins** (obsidian-kit 0.111.0): for example "Block changed: its content differs from what the panel opened; nothing was written." instead of "The block changed — nothing was applied."; the sentences that are specific to 3D models stay.

## [0.14.3] — 2026-11-24

### Security

- **A secret glued to a word is now redacted before it is sent** (shared library code-kit 0.87.0): `key_sk-proj-…`, `my_AKIA…` and `x_Bearer …` stayed in clear text before, and an IBAN behind `_` (`iban_DE89…`) was not read as an IBAN. Ordinary words that end in `sk` (`task-…`) stay untouched.

### Changed

- **Finding the models a note uses reads fenced blocks with the library's fence reader** (code-kit 0.87.0 `listAllFences`) instead of a private copy. Three rare forms now read as Obsidian renders them: a tab-indented ```` ```3d ```` outside a list is an indented code block, not a block; a `> ```` line does not close a flat fence; an unclosed fence inside a list item runs to the end of the note (its last lines count as part of the block).

## [0.14.2] — 2026-11-19

### Fixed

- **In a short window the footer of the order panel no longer covers the order field and the send button.** In a window of about 300 × 420 pixels, in German, the sticky footer with the write buttons took most of the height; the buttons now sit in two rows below a one-line hint, and the field stays visible (shared prompt panel frame, obsidian-kit 0.105.0).

## [0.14.1] — 2026-11-19

### Fixed

- **Finding model references stays fast on odd notes.** Moving or deleting a `.shapes` file scans your notes for references to it. A line with many unclosed `[[` or `![` openers, or a note with thousands of indented code fences, made that scan take seconds (it grew with the square of the size); it now grows in step with the note. Which references are found is unchanged.

## [0.14.0] — 2026-11-19

### Added

- **German translation.** Every text of the plugin — settings, commands, the prompt panel, the side panel and toolbar, notices, errors and the quality line — now exists in English and German and follows the language of Obsidian's interface. The language model settings (endpoint list, request section) and the model row come from the shared parts and are German as well; the settings showed their English texts in a German interface before this was measured in a picture.

### Changed

- **The prompt panel is built on the shared window frame of `obsidian-kit` 0.99.1 (and `code-kit` 0.78.0).** What you notice: the rounds now stand in the window under the result (the separate "Versions" tab is gone, and with it the tab bar — it had only that one tab); closing the window while rounds are open asks whether to discard them or keep them (Esc or a click outside keeps them, and they are there when the window opens again); a request keeps running when you close the window (the status bar shows "Model by prompt: running", and "result waiting" when it is done; a notice says so, too); the instruction field is empty after a round was made, and stays filled after an error or a stop; after you apply a new model, the window goes on working on the block or file it just created instead of starting over; "Apply" for a new model is two buttons, "Insert at cursor" and "Save as file", and the setting now only picks which one is the main button (a stored "Ask each time" counts as "Insert at cursor"); a button that cannot be used says why next to it (for example "Open a note to insert a code block."); the target follows the model you last used even when the window is closed.
- **Before a model is written over something that exists, the whole file is backed up first** — also when only a code block in a note is replaced (before, only the file route did; inserting at the cursor and saving a new file need no backup). If the backup fails, nothing is written.
- New setting **Status bar** (on by default) for the prompt panel's entry in the status bar.
- The status line and the quality line of the prompt panel use the font size of the shared frame (a little larger than before).
- The setting "Level picker in chat" no longer appears in the settings: the prompt panel's model line has shown the thinking levels as a dropdown since `obsidian-kit` 0.73.0, so the switch had no effect. The stored value stays in the data file, harmless.
- **"Apply" in the prompt panel now uses the shared apply step of `obsidian-kit` 0.80.1 (and `code-kit` 0.54.0) instead of the plugin's own copy.** Wording and where the result goes stay the same; the three flaws below are the visible difference.
- The quality line ("measured: 9 of 10 …") and the hint after a failed answer are now computed by the shared `measured-quality` of `code-kit` 0.55.0 instead of the plugin's own copy. Wording and numbers are unchanged; nothing to notice.
- **The model row of the prompt panel is the new one of `obsidian-kit` 0.88.0:** with several endpoints the dropdown lists the models grouped by endpoint (choosing a model also chooses its endpoint), "Reload" reloads every endpoint, and the row redraws itself when the endpoint or the model changes elsewhere. The thinking level in the row is always a dropdown with the levels of the model (before: a toggle button for models without levels); on narrow panels it shrinks to its symbol. Needs `sampling-profiles` of `code-kit` 0.65.0 (more thinking levels, among them `minimal`, `xhigh` and `max`). Not measured on iPhone yet.
- **The model row and the model choice now name and bind the endpoint the manager really uses** (before: the first one that is switched on, even if it was not reachable). A model choice for an endpoint that is switched off or deleted now applies to the automatically chosen endpoint. From `obsidian-kit` 0.89.0.
- **Fences in a note are found with the shared scanner of `obsidian-kit` 0.80.1 instead of the plugin's own copy.** It follows CommonMark more closely: a fence indented with a tab is code, not a model block, a closing fence may be followed by spaces and tabs only, and a byte-order mark in front of the first line no longer hides a fence on line 1. Spaces-indented fences behave as before.
- **"Apply" in a note that is open in editing view now writes in the editor (Ctrl+Z works) and refuses when you kept typing after the snapshot.** The shared apply step of `obsidian-kit` 0.93.0 reads the text you see (also unsaved), and "Move into a .shapes file" swaps the note only if it is unchanged since then. Obsidian saves a note that is open in editing view with LF line endings, whether you type or a plugin writes; a note that is not open keeps its line endings.
- **"Apply as code block" writes one block at the main cursor** when you have several cursors, and it is refused (nothing written) when the cursor is in a code block inside a quote, a callout or a list; the message says so in English and German. Before, the block could land in the middle of that quote or callout.
- The copy button of the thinking block comes from the shared `copy-button` of `obsidian-kit` 0.93.0 (a larger touch area on the phone); the look is the same.
- The chain of rounds that "Apply" walks, and its error texts, now come from the shared `panel-session` of `code-kit` 0.73.0 instead of the plugin's own copy. Texts and results are unchanged; nothing to notice.
- Colour values in a model (`#rgb`, `#rrggbb`) are now read by the shared `css-color` of `code-kit` 0.56.0 instead of the plugin's own copy. Behaviour is unchanged; nothing to notice.

- **A model block that sits behind a list marker** (`- ` or `1. ` in front of the opening fence) is handled openly now: "Apply" refuses it and says so (nothing is written), and "Move into a .shapes file" gives the real reason (the block has to start at the beginning of a line) instead of claiming the closing fence is missing. *(New since the texts were approved — the new message `accept.blockInList` in English and German is for Johannes to confirm.)*

### Fixed

- **A line typed above the model's code block while the model was answering no longer loses your rounds.** The block is found again by its content (when exactly one block matches) and the panel keeps working on it; before, "Apply" said "The block moved" and the rounds were gone.
- **A new model saved as a file no longer writes its reference into the wrong note.** If you switched to another note or to reading view while the file was being created, the reference could land in the note you had left; now the file is saved, nothing is inserted, and the message says why.
- **A new model inserted at the cursor in a note that starts with front matter (`---`) no longer breaks the front matter.** With the cursor at the very top or inside the front matter, the code block is placed after the closing `---`.

## [0.13.2] — 2026-11-11

### Changed

- The block writer and its Obsidian write ports now come from `obsidian-kit` 0.75.0 instead of the plugin's own copy. Behaviour is unchanged; nothing to notice.
- **The prompt panel's status line and its quality line now use the shared status indicator of `obsidian-kit` 0.76.0, and the "Apply the new model as …" question uses the shared choice dialog.** Wording, symbols, colours, buttons and the way to cancel (Esc or a click outside means neither) stay as they were. What you notice: both lines now carry their text as an accessible name for screen readers (they had none), and the symbol shown while a request runs now turns (it stays still when the system asks to reduce motion).

### Fixed

- **The plugin no longer carries a regular expression that Safari before 16.4 cannot parse.** The e-mail redaction rule (`redact`, code-kit 0.60.0) matches the same addresses without a lookbehind, so the plugin loads on older iPhones and iPads.

## [0.13.1] — 2026-10-26

### Changed

- **Vendored `obsidian-kit` 0.72.0 (was 0.70.0) and `code-kit` 0.38.0 (was 0.37.5).** What you notice: a link the guard cut (`javascript:…`, an Obsidian link when those are off) in the prompt panel's answer now looks like text, without colour, underline, pointer and arrow, instead of looking like a link that does nothing (links with a target stay as they are); the thinking button is readable when it is locked because the model always thinks (contrast 1.8:1 light and 2.3:1 dark before, 4.4:1 and 5.5:1 now); with a Claude model and thinking off the button's tooltip names the reason once instead of adding a second sentence. The other changes of these kit releases (the Live-Indexer and `detectEol` in code-kit, a quieter linear-time test probe, the Anthropic wire moving into code-kit) touch modules this plugin does not use or have no visible effect here.
- **Reloading the model list no longer clears an earlier "no endpoint" when the endpoint still does not answer.** The prompt panel reset that message before every reload; now it is reset when the reloaded list comes back reachable, so a reload against a dead endpoint leaves the empty state standing. (The row's new `onRefreshed` callback replaces the plugin's own wrapper around the connection; the quality line is redrawn at the same moment.)

### Fixed

- **With a Claude model the quality line no longer points to a small local model; it only says that nothing is measured for this model.** The line used to quote the one small local model that was tested, which says nothing about a Claude model; for local models it reads as before.

## [0.13.0] — 2026-10-25

### Added

- **The prompt panel has a thinking control.** The **Thinking** button sits in the model row (with "Level picker in chat" on under Settings → Request it becomes a dropdown with the four levels). It sets how much the model may think before it answers, for the shapes prompt only; the choice is kept like the other request settings. Measured against a test endpoint: with thinking on, the request carries the matching thinking field (`reasoning_effort`) and the sampling values of that level; off is the default.

### Changed

- **The prompt panel's model row is the shared model row.** One row above the quality line: the model dropdown (labelled "Prompt"), a "Reload models" button that says how many models it found, and the thinking button. **Automatic** is now selectable (the old dropdown ignored it); a model you chose that is no longer listed stays chosen and is marked "(saved)"; a warning sign says when the endpoint does not answer; with the LLM Endpoint Manager installed the last entry "Other endpoint …" opens the manager's settings. The row is locked while a request or **Apply** is running, and a failed model switch or list is shown in the status line.

- **Vendored `obsidian-kit` 0.70.0 (was 0.69.1) and `code-kit` 0.37.5 (was 0.36.0).** You will notice one repair: a value the plugin masked before sending (a key or token) comes back byte-exact when it sits in the model's JSON answer; before, a PEM key whose line breaks were written as backslash and `n` returned with a doubled backslash (kit 0.70.0, `restoreContent: "json"`). The other changes of these kit releases (chat window, link guard, the Anthropic context limit) are not used here.

### Fixed

- **When an answer could not be turned into a model, the hint no longer sends a Claude user to a "larger model".** With a Claude model the prompt panel now says only that the answer could not be used; the pointer to the best measured local model stays for local models.

## [0.12.0] — 2026-10-24

### Added

- **A Claude entry of the LLM Endpoint Manager can now serve the prompt panel.** The plugin opts in to the Anthropic transport; without it a Claude entry stayed invisible here. Streaming, the thinking block and the shapes answer work as with a local model. **What changes for you:** under "automatic (first reachable)" the first reachable, enabled chat entry in the manager's list is used, so a Claude entry above your local one wins, and then your prompt (and, for a change, the current parts of the model) goes to Anthropic. Put the local entry first, or pick it in the **Endpoint** setting, to keep it on your machine. For Claude the request sends no `temperature`/`top_p`, and "thinking off" is sent as low effort.

### Changed

- **The version list in a narrow sidebar keeps the label.** The meta column ("3 days ago · 14 changes") used to be rigid and pushed the label out ("Run…"); it is now capped at 45 % of the row and cut with an ellipsis, the label shrinks below its content, and both carry their full text as a tooltip. In a wide sidebar nothing changes. (Kit: obsidian-kit 0.65.0; `styles.css` carries the new rules.)
- **Claude models are recognised by name.** A model whose id starts with `claude-` counts as one that reads images, and the Claude models of the sampling profile `claude` count as models that always think (the thinking toggle cannot switch them off). A local model that only carries the word in its name (`qwen3.6-claude-opus-distill`) does not count. (Kit: code-kit 0.33.0.)
- **The thinking block is built by a shared routine.** Same look, same copy button; no visible difference. (Kit: obsidian-kit 0.65.0.)
- **Kit pins raised to obsidian-kit 0.69.1 and code-kit 0.36.0.** The other changes in between touch modules this plugin does not vendor or have no visible effect here (the role "used for search — does not write" in the endpoint list, 0.67.0, is only shown when a plugin sets it).

## [0.11.0] — 2026-10-18

### Changed

- **The thinking block in the prompt panel has a copy button.** It copies the model's thinking as plain text; it appears once the block has text, stays usable after the answer ends, and clicking it does not fold the block. (Kit: obsidian-kit 0.63.0; the long-line fix below comes with it.)
- **With LM Studio, whether a model thinks or reads images now comes from the model's own metadata instead of only its name.** The thinking toggle can therefore appear for more models, and a model whose name gave no hint is no longer treated as text-only.
- **The request section of the settings warns before a request would load another model in LM Studio.** If the model you send is not loaded but others are, a line names the loaded ones: the request loads it on demand and can unload a running one ("Model unloaded.").
- **At the note "Model family recognized", a button "Set family in the manager" opens the LLM Endpoint Manager settings.** The family itself is still set there, never learned from the answer.
- **A connection type the plugin does not support (for example the manager's Claude API endpoint) is now reported as such**, instead of as a general configuration error.
- **References inside a glTF file are checked with the shared path rules.** A back slash in a reference (`tex\\a.png`) now counts as a separator, as in the browser, so it can no longer hide a `..\\`; a reference with a NUL byte is refused (listed as "this kind of reference cannot be read"), and a `..` padded with white space (`".. "`) counts as `..`. Nothing changes for ordinary references.

### Fixed

- **A long unbroken line in the prompt panel's answer no longer runs off to the right.** The model's JSON answer is one line without spaces; the answer area now wraps it instead of cutting it off at the panel edge.

## [0.10.3] — 2026-10-16

### Fixed

- **The status line in the prompt panel no longer overlaps "Preview of round N".** With a model that thinks at length (Gemma 4: several thousand characters) the open thinking block filled the answer area, and the two-line "Done — check the preview, …" line stuck out below the box and was drawn over the preview caption. The height limit now sits on the answer text and the thinking block instead of the whole box. Present since 0.10.0 (checked on 0.10.1).

## [0.10.2] — 2026-10-16

### Changed

- **Gemma 4 no longer shows its thinking as the answer.** With Gemma 4 in LM Studio the thinking used to appear in the prompt panel's answer area (and, with "Thinking" off, was part of the reply); it now goes into the collapsible thinking block and the answer area shows only the model's answer.
- **Gemma 4 on LM Studio cannot be switched off completely.** "Thinking: off" sends the lowest level there, because LM Studio ignores "none" for this model; the model still thinks a little (a few tokens, a little time).
- **A model backend or family this version does not know yet** no longer breaks the request; it is sent as unknown.

### Fixed

- **After resetting the view (double-click or the fit button), a later size change refits the view again.** Previously the reset view counted as "moved by you" again a moment later, so showing or hiding the sidebar left the picture at its old size.

## [0.10.1] — 2026-10-14

### Security

- **OBJ/MTL: a library or texture is only read when it is a file in your vault.** Since 0.10.0 the check relied on the loader's address being "changed" by the vault lookup; a blocked or missing reference now also comes back changed (as a placeholder), and with "Allow external resources" on a disguised web address (`ht<TAB>tps://…`) came back as a cleaned `https://…` address. Neither could reach the network for the texture path (placeholder or cleaned web address), but a cleaned web address would have been fetched with the setting on, and a placeholder would have been read as a material library. Both are closed; OBJ/MTL never loads from the web, whatever the setting says.

## [0.10.0] — 2026-10-14

### Security

- **With "Allow external resources" off, a model no longer loads anything from the web.** Until now a `.gltf` that named a texture or buffer at an `https://…` address was reported as "not loaded" under the viewport, but the address was still handed to the loader and requested (measured: a counting server received both requests). The setting did what the README said only for the notice, not for the request. Now every reference that is not a file in your vault or an embedded `data:` URI is replaced by a transparent placeholder, so the model appears without that texture and the notice under the viewport says what was left out. The same holds for references the loader would otherwise try relative to the app, and for references that could not be found.
- **Web addresses are recognised the way the browser reads them.** An address with a tab or line break inside the scheme (`ht<TAB>tps://…`), leading control characters or spaces, upper case, or a scheme-relative form (`//host/x`, `\\host\x`) was treated as a file name in the vault and so slipped past the check; all of these count as web addresses now (blocked with the setting off, loaded once on, in a cleaned form).

### Added

- **Seven more file formats** (open in their own pane, embed with `![[…]]` or `file:` in a block): **`.3mf`** (3D printing; colours and materials from the file, turned from Z-up to Y-up), **`.obj`** (materials from the `.mtl` named in the file when it lies in the same folder, otherwise the theme-aware default; a missing or broken `.mtl` does not stop the model; textures and libraries are only read from your vault, a `.mtl` that asks for a web address or a `file:` path gets nothing loaded, whatever the setting "Allow external resources" says), **`.ply`** (faces with the colours of the file, a file without faces as a point cloud), **`.gcode`** (the printer path as lines, travel red and extrusion green), **`.xyz`** and **`.pcd`** (point clouds, colours from the file or the theme colour, point size follows the extent). A file without any geometry now says so ("the file holds no geometry") instead of showing an empty view. The bundle grows from 851 to 904 KB. README and getting-started list the formats; `.fbx`, `.dae` and the like stay unsupported.
- **New command "Save current view as image":** saves the current frame of the active 3D model as a PNG in the attachment folder of the open note. An existing file is never overwritten (the file name is numbered instead). It works for code blocks, embeds and the file view; while the model is still loading it says so instead of saving an empty picture.

### Fixed

- **Prompt panel, "Apply" as a new block:** a selection that ends inside another code block, or a cursor inside it, now puts the new block after that code block instead of inside it. If the code block is never closed there is no "after it": the panel refuses with a message and writes nothing. In a note with Windows line endings the inserted block keeps them.

### Changed

- **Prompt panel, no language model:** when the LLM Endpoint Manager is the source, the hint now says what is missing and where to fix it (no usable endpoint, endpoint removed, endpoint switched off, API key not stored yet, manager not answering) instead of the raw reason. A local endpoint list keeps the plain "Reason: …" line.
- Behaviour of the shared kit pins taken with the update: obsidian-kit 0.60.1 and code-kit 0.27.1 (from 0.59.1 and 0.24.0). The other changes in 0.60.0, 0.60.1, 0.25.0, 0.26.0, 0.27.0 and 0.27.1 (tool-provider contract, share export, plugin-id check, local time stamps, slugs, sizes, secret value, `version-list` mode, byte tokens, Lua-port exports) do not change what this plugin shows; the list of request settings that were dropped (`sanitizeRequestSettings`) is now sorted, which only changes the order of that hint.

## [0.9.1] — 2026-10-12

### Fixed

- **Prompt panel, answer area:** the streamed answer now follows to the end also when a large block arrives in one piece (several lines at once), as long as you are at the bottom; before, the area stopped following after the first big piece. If you scroll up while an answer streams, it still does not pull you back down. (Measured in the smoke run with pieces of 300 characters: distance to the end 2,480 px before, 1 px now.)

### Changed

- **Settings, endpoint list:** the "move up" and "remove endpoint" buttons stay together, the address and the model ID stay fully visible at normal widths; in a narrow window the block of model and buttons moves as a whole to a second row instead of a button standing alone (obsidian-kit 0.59.0 and 0.59.1).
- **Settings, section "Request":** for an endpoint whose model family is not known yet, it now says "not detected yet" with a note that this is normal for a freshly entered endpoint (and that the LLM Endpoint Manager keeps family and backend), and the fields read "not sent yet — waiting for the model family" instead of "unknown".
- Behaviour of the shared kit pins taken with the update: obsidian-kit 0.59.1 and code-kit 0.24.0 (from 0.56.0 and 0.23.0). The other changes in 0.56.1–0.58.0 (kit mock additions, `sanitizeChoice`, `pruefeLinearFuzz`, `fetchEndpointContext`, embedding rows without "server picks") touch modules this plugin does not use or tests only.

## [0.9.0] — 2026-10-12

### Fixed

- Reading the JSON out of a model answer is no longer quadratic for two more kinds of degenerate answer (measured on a prompt-panel answer, 2,000 / 10,000 / 20,000 / 50,000 repetitions): `\"[` repeated took 10 / 157 / 657 / 3,593 ms and `[` repeated, then `x`, then `]` repeated took 28 / 566 / 2,048 / 11,391 ms; both now take a few milliseconds (1 / 1 / 1 / 4 ms and 1 / 3 / 5 / 10 ms). The scan is the shared kit module `llm-json` now; an answer that is so degenerate that it reaches the work budget is reported as incomplete, as an unclosed bracket is.
- The check of a model answer for a hidden `<think>` block is linear now: an answer with tens of thousands of unclosed `<think>` tags took seconds to check and takes under a millisecond.

### Changed

- **Settings, endpoint list:** under a reachable endpoint row that has a model, the row now shows the model's context length ("Context: loaded N · max M tokens", or only "max M" when the model is not loaded; nothing when the server does not report a number). The model drop-down of a row offers "— (server picks)" again: choosing it clears the row's model, and the server answers with the model it has loaded.
- The status and warning texts of the endpoint row (the tooltips of the status icons and of the input hints) come from the kit's wording now, in English and German.
- Long streamed answers in the prompt panel are rendered faster: the kit's guard against remote resources in a model answer works on the changed parts only instead of the whole answer on every update (100 KB: 3.2 s down to 1.3 s in the kit's measurement).
- Behaviour of the shared kit pins taken with the update: obsidian-kit 0.56.0 and code-kit 0.23.0 (from 0.53.0 and 0.21.1).

## [0.8.0] — 2026-10-11

### Fixed

- Reading the JSON out of a model answer no longer slows down quadratically on an answer with very many unclosed brackets or unclosed `<think>` tags (50,000 opening brackets took about 12 seconds, now a few milliseconds).

### Changed

- **The global model setting is gone; each endpoint row carries its own model.** A model you had set globally moves once, when the plugin loads, into every row that had none; rows with their own model stay as they are, and a row you clear afterwards stays empty. The model drop-down in the prompt panel now sets the model of the endpoint row in use (or the Manager's endpoint choice). The endpoint choice no longer offers a "global model" option.
- The source editor's cursor-preserving external edit (`diffReplaceSpan`) now comes from the shared kit instead of a local copy. Behaviour is unchanged.
- The redaction of secrets before a request now masks `Bearer` tokens more broadly (from 8 characters on, in any letter case, `=` allowed inside the token).

## [0.7.1] — 2026-10-10

### Changed

- The settings screenshot in the README now shows the whole Settings page, including the Help row and the "Model by prompt" section.

## [0.7.0] — 2026-10-09

### Changed

- **Secrets are masked before a prompt leaves the plugin (kit 0.51.2).** Private-key blocks, bearer tokens and similar secrets in the text you send from the prompt panel go to the model as placeholders; the answer comes back with the originals restored (the model's JSON stays valid, also for multi-line values). Nothing to configure.
- **A deviation notice now appears by default** when the model server answers differently from what the plugin asked for (once per kind and session, English text).
- **Request section:** a failed save of the request settings is now shown in the section (red status line).
- Updated the vendored kit modules to obsidian-kit 0.51.2 / code-kit 0.15.0 (one version for all modules).

## [0.6.2] — 2026-10-04

### Fixed

- **Store CSS lint (review of 0.6.1: Satisfactory, two medium findings):** the error and warning markers of the `.shapes` text editor no longer use the multi-valued `text-decoration: underline wavy|dotted` (flagged as only partially supported by Obsidian 1.11.4); the line under a marked line is now a `border-bottom` (solid 2 px for errors, dotted 1 px for warnings), so the shape still tells the two apart without colour. A duplicate `min-height` declaration in the editor's minimum-height rule is removed.

## [0.6.1] — 2026-10-04

### Fixed

- **Release build on GitHub failed for 0.6.0** (`npm ci` stopped with a peer-dependency conflict: the `obsidian` typings pin `@codemirror/state` 6.5.0, the text editor needs 6.7.6; `npm install` resolves this leniently, `npm ci` does not). Added `.npmrc` with `legacy-peer-deps=true`, the same setting json-editor uses for the same editor. No change to the plugin itself; 0.6.0 and 0.6.1 carry identical code.

## [0.6.0] — 2026-10-04

### Added

- **shapes models** (hand-written, no LLM): describe a model as one part per line (`box`, `cylinder`, `sphere`, `cone` with `size`, `at`, `rot`, `color`) in a ``shapes`` code block or a `.shapes` file. A broken line only drops that part and is reported with its line number. Files work in the 3D view, as `![[…]]` embeds and via the ``3d`` block's `file:` key.
- `.shapes` files open in their own view with **Model | Text | Split**: edit the text and the model re-renders after a short pause; broken lines are marked in the text.
- Commands **Move shapes block into a .shapes file** and **Move .shapes file into a code block** (also in the editor's right-click menu). Moving a file back into a block only happens when exactly one place uses it (one embed or one ```3d block with nothing but the `file:` line); the file then goes to the trash or is removed, as your *Deleted files* setting says. Embeds with display options and blocks with comment lines are refused, because they would lose them.
- Command **Export shapes model as glTF**: writes a self-contained `.gltf` to the attachment folder; an existing file is only overwritten after you confirm.
- A ```` ```shapes ```` fence whose info line contains a backtick (for example a prose line like ```` ```shapes``` text ````) is no longer treated as the start of a code block, following the CommonMark rule. This only matters for Export and Move shapes block into a file with such an unusual line.
- The GitHub release now also carries a ready-to-unpack `three-d-codeblocks.zip` (the plugin folder with `main.js`, `manifest.json` and `styles.css`) and a `checksums.sha256` file. For a manual install, download the zip and unpack it into `.obsidian/plugins/` instead of creating the folder and saving three files by hand.
- **Model by prompt:** a prompt panel (command **Open prompt panel**, or the sparkles button **Edit in prompt panel** on a shapes model) creates a shapes model from a description or changes an existing one (move, resize, rotate, recolour, switch shape, add, remove). It streams the answer, shows a preview and the list of changes, keeps every request as a round you can select back, and applies the selected round to a code block, a `.shapes` file or a new model. A quality line says whether the chosen model was measured. Stop works at any moment.
- Setting **Apply new models as** (code block at the cursor, file in the attachment folder, or ask each time).
- Section **Language model** in the settings: your endpoints (OpenAI-compatible, keys in Obsidian's secret storage) and the request parameters; the optional LLM Endpoint Manager plugin can supply them instead.
- After a first Create round the status says `… or press New to start another model.`; a Change round keeps the old text.
- Arrow keys pan the view after you click the model (a focus ring shows it has the focus; Escape gives it back). Right-drag and Shift-drag pan as before.
- Shift, Ctrl or Cmd with an arrow key rotates the view instead of panning (OrbitControls default).

### Changed

- **The minimum Obsidian version is now 1.11.4** (was 1.6.6). The prompt panel stores API keys in Obsidian's secret storage, which Obsidian introduced in 1.11.4.

### Fixed

- **`.shapes` file view: the model sat too low and was cut off at the bottom.** The drawing surface could grow beyond the visible pane, so the model was centred in an area that extended below the window. The surface is now bounded by the pane, and the camera frames the model (middle of the box in the middle of the pane) when the file opens and again on every size change as long as you have not moved the view yourself, for example when a sidebar opens or you switch between Split and Model. This applies to code blocks as well. With auto-rotate switched on, the view is not framed again on every size change.
- **Prompt panel: nothing is cut off or overlapped any more.** With two rounds and a list of changes the answer area collapsed to a thin strip, the status line overlapped the preview caption and Apply/Discard were half cut off at the bottom. The panel now scrolls, the answer area keeps a minimum height of six lines, and the Apply/Discard row stays at the bottom edge.
- **`.shapes` file view: the editor frame stays a solid line when focused.** CodeMirror drew a dotted outline on a focused editor; the frame now turns accent-coloured instead.
- **`.shapes` file view: the editor is as tall as its text.** At least about three lines, at most the height of the pane (then it scrolls inside); in Split the text column follows the same rule and the model stays as tall as the pane.
- **`.shapes` file view: the text and split views had no visible end.** The editor is now a framed field, the area ends in a line, and Split has a divider line between text and model; neither half grows past the area.

## [0.5.0] — 2026-09-26

### Added

- Help row at the top of the settings with links to the documentation and the issue tracker.

## [0.4.1] — 2026-09-26

### Changed

- **The minimum Obsidian version is now 1.6.6** (was 1.5.0). The folder picker uses `Vault.getAllFolders`, which Obsidian introduced in 1.6.6; the declared minimum was too low, so the community store flagged the plugin. Nothing changes for anyone who could run the plugin before without error.

### Fixed

- **The initial camera fit could land ~18% too close when a note's layout narrowed after the block first rendered** (typical in a sidebar-narrow column) — the camera never moved to match, only its aspect ratio did. The fit now binds to the first layout that actually holds still, without disturbing a camera the reader has since orbited themselves.
- **Clicking a node that shares its mesh with another (a common case — any model with repeated objects, e.g. four walls built from one instanced mesh) silently selected nothing in edit mode**, indistinguishable from a click that missed or a broken plugin. It now shows a notice explaining that the node can't be edited individually.

## [0.4.0] — 2026-09-02

### Added

- **A model can now be shown from a camera its own author placed.** Many `.gltf` and `.glb` files carry cameras — the section, the entrance, the angle whoever built the model considered the right one — and until now the plugin ignored them. `view: camera:<name>` in the block starts there: position, direction and field of view come straight out of the file, and from that point you orbit, zoom and pan as usual, turning around the point that camera looks at rather than the middle of the model, so a camera that frames a detail keeps its detail. **The name is looked up in the file, not in the loaded scene** — worth knowing, because the two are not the same: three.js rewrites names while loading and turns `Schnitt A` into `Schnitt_A`, so a name with a space would otherwise be unreachable. The raw glTF is searched instead, node names first and camera names second, without regard to case. A name that is not there, a file with no cameras at all, an orthographic camera (the viewport is perspective) or a `view: camera:…` on an STL is reported below the viewport, and the model is fitted as usual so that it stays visible. **Save view** is unchanged and still writes numbers, so pressing it replaces the reference with the angle you are looking from at that moment.
- **Metallic models are no longer black.** A metallic surface needs an environment to reflect; without one there is nothing to see. glTF gives `metallicFactor` a default of `1.0`, so a material that only sets a base colour — the most common case in hand-written and tool-written files alike — was rendered as polished metal with nothing around it. The viewport now provides that environment.
- **New setting "Lighting"** with three states: *Faithful colors* (the default; reflections on, and your theme's colours stay intact), *High contrast* (punchier and more filmic, shifts theme colours somewhat), and *Off* (the previous behaviour). The default changes how existing notes look — that is deliberate, the old behaviour was the incorrect one.
- **New setting "Model's own lights".** Some 3D files bring their own lighting; the plugin now steps back and stops adding its own when they do. Set it to *Ignore them* for files whose lights are exported at unusable brightness.

- **Models that come in several files now work.** A `.gltf` usually keeps its geometry in a `.bin` beside it and its textures in a folder — the way every Blender export looks. Those files are now loaded from your vault, resolved relative to the model file. What the model asks for and your vault does not have is named below the viewport instead of quietly missing.
- **New setting "Allow external resources"** (off by default). A model may point at http(s) addresses; with the setting off, those are not fetched and are reported instead. Off by default because opening a note should not contact a server you did not choose.
- **STL files that carry their own colours now show them.** The theme colour still applies to STL files without colours of their own.
- **Meshopt-compressed models now load** (`EXT_meshopt_compression`, what `gltfpack -cc` produces). The README said this was impossible because the decoder needs a web worker — that is true of Draco, not of Meshopt: its decoder falls back to running in the main thread, and the WebAssembly it needs is embedded in the plugin, so nothing is fetched. Draco is still refused, and its message now names the way out instead of only the wall.
- **A guide: [writing a 3D model by hand](docs/guide/writing-gltf-by-hand.md).** Builds a model as text inside a note, step by step, and teaches you to read any `.gltf` file along the way. Every example in it is loaded through the plugin's own loader on every commit, so it cannot quietly stop working.

### Fixed

- **The "discard unsaved edits" dialog had its buttons the wrong way round** — the destructive choice sat on the left. Cancel is now on the left and the destructive action on the right, as everywhere else in Obsidian.

## [0.3.1] — 2026-08-04

### Changed

- The **active model** is easier to spot: its frame is stronger and its title now carries the accent colour too. The sidebar controls whichever model you used last, which was hard to tell apart when several models sit in one note — the title is exactly the name the sidebar shows, so the two now point at each other.

### Fixed

- **Clicking a still image did not fill the sidebar.** With the view mode set to *activate on click* — and whenever the context budget had turned a model into a still image — the click brought the model back to life but left the **3D view** sidebar showing "Click a 3D model to control it here.", so the controls seemed broken. A still image has no orbit controls, and those were the only source of the "this model is being used" signal; the reactivating click now reports itself as the interaction it is.

## [0.3.0] — 2026-08-01

### Added

- **Unapplied edits** badge: when a `<name>.edit.gltf`/`.edit.glb` sits next to the displayed model, a small hint appears in the top-left corner of the viewport. Outside edit mode the viewer deliberately shows the original — the edit file is a change request, not the model — which previously looked as if saved work had been lost. The badge appears in all viewing paths (code block, embed, file view) and updates without a reload when the edit file is created, deleted or renamed.

### Fixed

- **Leaving edit mode failed silently.** `TransformControls.dispose()` throws in three r169 (`this.traverse is not a function` — the class moved from `Object3D` to `Controls`, but its `dispose()` still calls `traverse`). The error aborted everything that followed it: edit mode could not be left, the viewport stayed pinned so auto-rotate and orbit never resumed, and unloading a block never disposed its WebGL context. Also hardened: a failing rig teardown can no longer block the exit.

## [0.2.0] — 2026-07-27

### Added

- **Edit mode**: move and scale top-level nodes of glTF/GLB models via a gizmo (**Edit model** in the hover toolbar or the 3D-view sidebar) or precise number fields in the sidebar. Rotation is deliberately not offered.
- Edits are saved to a `<name>.edit.gltf`/`.edit.glb` **next to** the file — the original is never modified. Re-entering edit mode re-applies saved edits by node name onto the fresh original, so edits survive file regeneration.
- New setting **Locked node prefixes** (default `env__`): nodes whose names match a prefix cannot be selected or edited.
- Edit mode works in all three viewing paths (code block, embed, file view — the latter two are operated via the sidebar) and pauses auto-rotate while active.
- The file view now reloads when its file changes on disk and follows theme changes.

### Fixed

- The **Auto-rotate** setting now applies to already-open viewports immediately instead of only after a reload.
- Reloading a model (file regeneration) no longer leaks a WebGL context per reload.
- Discarding edits while the model reloads in the background now shows a notice instead of silently doing nothing.

## [0.1.3] — 2026-07-26

### Added

- Saved camera angles: turn a model, press **Save view**, and the angle is written into the code block as `view:` (`iso`, `top`, or `azimuth,elevation,distance`).
- Sidebar view with view presets and Save/Clear/Fit, plus a hover toolbar on the model when the sidebar is closed. New setting: **Controls placement**.

### Fixed

- **View mode "Still image, activate on click" now works.** Clicking the still image rebuilt the viewport and immediately degraded it back to a still image, so the model never became interactive. Present since 0.1.0.
- **Saving a view in Reading mode no longer fails silently.** The editor write path is a no-op there, yet still reported "View saved"; Reading mode now writes through the vault instead.
- The hover toolbar reappears after collapsing and expanding a sidebar. Obsidian does not emit `layout-change` for that, so the plugin listens for `resize` as well.
- Named views are written within 5° of a preset instead of 2°. Turning a model by hand never hit the old tolerance, which made names like `top` practically unreachable.
- Settings are declared through `getSettingDefinitions()` so they appear in Obsidian 1.13+ settings search, with the existing `display()` rendering kept as a fallback for older versions.

## [0.1.2] — 2026-07-24

### Fixed

- `authorUrl` set to the GitHub profile so the community-store validator can reach it (the portal reaches URLs from a restricted IP range and flags some personal domains as unreachable even when they respond fine in a browser).

## [0.1.1] — 2026-07-24

### Fixed

- Plugin id changed to `three-d-codeblocks` to satisfy the community-store rule that ids contain only lowercase letters and hyphens (no digits). The display name "3D Codeblocks" is unchanged.

## [0.1.0] — 2026-07-24

### Added

- Inline 3D viewer for GLB, glTF and STL artifacts with orbit, zoom and pan.
- Four rendering paths over a shared `ViewerHost` core: a `3d` code block with a `file:` reference, a `gltf` code block holding source inline, a `![[model.gltf|H]]` file embed, and a full-tab file view when opening a 3D file directly.
- Per-block options (`height:`, `title:`) plus global settings for a consistent look across views, and a "render on click" poster mode as an alternative to instant interactivity.
- Setting to cap the number of simultaneously live viewers (0 = off … 12) to keep notes with many embeds responsive.
