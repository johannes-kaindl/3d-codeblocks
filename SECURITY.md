# Security Policy

## Supported Versions

Security updates are provided for the most recently released version of 3D Codeblocks. Older versions do not receive backported fixes; please update to the latest release.

## Reporting a Vulnerability

Please do **not** report security vulnerabilities through public issues. Report them privately by email to the contact named in [LICENSING.md](LICENSING.md) (PGP-encrypted mail is welcome). You will receive a prompt acknowledgement and updates as the fix progresses.

## Data Handling / Scope

3D Codeblocks opens model files and shader code that may come from other people, and it can send a model description to a language model.

- **Files from outside:** textures and geometry that a model refers to are loaded from your vault only. The setting **Allow external resources** is off by default; with it on, opening a note with a glTF model contacts the `http(s)` addresses named in the file, including addresses in your home network. OBJ and MTL files load nothing from the network in either case.
- **Shaders run on your graphics card.** A `shader` block or a `.glsl`/`.frag` file is program code. It cannot read your vault, but a bad one can slow down or crash the window. After a crash, the plugin holds the block back and asks before it draws it again; this protection starts with the first crash, not before it.
- **What is sent, and when:** only when you start a prompt: your instruction, the shapes text or, for a glTF model, the names, positions and sizes of its parts, and the pictures you attach. Mesh data and the note around the model are not sent. Opening the panel or the settings also asks the endpoints whether they are reachable and which models they offer; no content goes along.
- **Where it goes:** to the endpoint you choose, from [LLM Endpoint Manager](https://github.com/johannes-kaindl/llm-endpoint-manager) if it is installed, otherwise from the list in the plugin's settings. With the choice **Automatic**, another entry can step in when the first one does not answer, and this can be a Claude entry of LLM Endpoint Manager, so the request goes to Anthropic. Choose an endpoint by name if you do not want that.
- **API keys** entered in the plugin's own endpoint list are kept in Obsidian's secret storage, not in `data.json`. A key goes only over `https` or to your own computer, unless you allow plain `http` for that endpoint.
- **Known secrets are replaced before sending.** API keys, tokens and private keys in a known format are masked in the request. This works by patterns: a secret without a known format, a name or an address is sent as it stands.
- **What is written:** a model file or block is changed when you apply a change. Before a file is overwritten, its old state is kept in `snapshots/` in the plugin folder, up to 50 MB in total. These copies stay when you delete the model.
- **The prompt history is off by default.** If you turn it on, instructions and results are stored as files in a folder of your vault, with known secrets masked.
- **Command line:** the plugin's commands can check and export a shapes model, move a model between a note and a file and remove a saved view, without a question in the app.

If you have questions about the plugin's data handling beyond what is described here, the same private contact applies.
