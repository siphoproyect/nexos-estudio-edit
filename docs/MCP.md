# Nexos Estudio Edit para agentes de IA (MCP)

> **¿Usas la app Claude en tu computador?** No necesitas nada de esta página: instala el conector de un clic, explicado en [CONECTOR_CLAUDE.md](CONECTOR_CLAUDE.md). Lo que sigue, en inglés, es para quien configura otro programa o quiere los detalles.

Nexos Estudio Edit ships an [MCP](https://modelcontextprotocol.io) server inside the app. An agent - Claude Code, Claude Desktop, or any other MCP client - starts it as `nexosestudio --mcp` and can then create projects, import media, cut, add titles and captions, keyframe, apply effects, look at frames and export, with the same edit commands the window uses. Nothing extra to install.

## Set it up

Point your client at the Nexos Estudio Edit binary with the one argument `--mcp`.

| System | Command |
| --- | --- |
| macOS | `/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio` |
| Windows (installed for you) | `%LOCALAPPDATA%\Programs\Nexos Estudio Edit\nexosestudio.exe` |
| Windows (installed for everyone, or the .msi) | `C:\Program Files\Nexos Estudio Edit\nexosestudio.exe` |
| Windows (Microsoft Store) | `%LOCALAPPDATA%\Microsoft\WindowsApps\nexosestudio.exe`, or just `nexosestudio` |
| Linux (.deb, .rpm, Arch) | `/usr/bin/nexosestudio` |
| Linux (AppImage) | the `.AppImage` file itself |

**Claude Code:**

```sh
claude mcp add nexos-estudio-edit -- "/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio" --mcp
```

**Claude Desktop** without the [one-click connector](CONECTOR_CLAUDE.md) (Settings > Developer > Edit Config, `claude_desktop_config.json`), and most other clients, which take the same shape:

```json
{
  "mcpServers": {
    "nexos-estudio-edit": {
      "command": "/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio",
      "args": ["--mcp"]
    }
  }
}
```

On Windows, write the path with doubled backslashes in JSON: `"C:\\Program Files\\Nexos Estudio Edit\\nexosestudio.exe"`.

## How it reaches Nexos Estudio Edit

`nexosestudio --mcp` works one of two ways, and the `concat_version` tool says which (`mcp.mode`):

- **Through the window** (`window`). When Nexos Estudio Edit is open with **Settings > Automation > Scripts and apps** on, the window writes where its server is, and its token, to `automation.json` in the app's config folder (readable only by you). The MCP server finds it and goes through the window's server. This is the safer way while you are editing: the agent cannot open the project you have on screen and save over it, and exports take turns with yours.
- **On its own** (`headless`). Otherwise the MCP server runs the editor's engine itself, with no window. Nothing has to be open. Every Nexos Estudio Edit process locks the project folders it has open (`concat.lock`, let go on close or when the process dies), so the window refuses a project an agent has open, and the agent one that a window has open - unless that window lends it.

Choose explicitly with `--mcp window` (fail rather than run on its own) or `--mcp headless`; the default is `--mcp auto`. To reach a server elsewhere, set `CONCAT_API_ADDRESS` (e.g. `127.0.0.1:7420`) and `CONCAT_API_TOKEN` in the client's `env` for the server.

Either way the agent writes files - projects, exports, frames - only under your home folder. Set `CONCAT_MCP_ROOTS` (a path list, `:`-separated, `;` on Windows) to allow other folders in headless mode.

### The project on screen

In `headless` mode the agent works in a window, in front of the person. `project_create`, `project_open` and `template_instantiate` bring one up with the project - one of the app's that has nothing open, or a new one - and every edit after that is made there. Where there is no screen, or with `CONCAT_MCP_WINDOW=0` in the client's `env` for the server, the project stays unseen in the MCP server's own process, as an engine with no window.

A window that is open already is edited too, when it lends its project. The person allows it by pressing **Claude** at the top right; once the connector for the Claude app has been used, every window allows it from its start. Such a window serves on 127.0.0.1, on a port of its own, and lists its address and token in `windows/<process id>.json` in the app's config folder.

Each edit is acted out before it is made: a hand named Claude turns the library to its page, carries a card to the lanes, takes the playhead to the cut and presses the razor, types a title's words. The request is answered once the edit is in. A long batch goes by faster, and none takes more than a few seconds. A press anywhere on the window skips to the result. **Stop** on the bar at the top drops the edit under way, and for the next few seconds the agent is refused and told why.

- `concat_version` says which windows allow it and what each has open: `mcp.windows`, a list of `{"project": <folder or null>}`.
- The tools take the project's folder as `path`, as for any other. Each edit is one step of the window's own undo. `project_save` writes the file, which the window also does by itself; `project_close` leaves it open.
- An export begun on such a project runs in the window's process, on its Export sheet, and ends with it.
- `nexosestudio --project <folder>` shows the project in such a window that has nothing open, rather than in a new one.

## What the agent can do

Tools are named for what they do, and their argument schemas are generated from the engine API's own types, so they carry the same limits and descriptions the engine does.

| Area | Tools |
| --- | --- |
| Projects | `project_list`, `project_create`, `project_open`, `project_save`, `project_close`, `project_set_video` |
| Reading | `timeline_read` (compact: lanes, clips in time order, media, ids), `project_get` (everything), `concat_version` |
| Media | `media_probe`, `media_import` |
| Editing | `clip_add`, `clips_add_sequence`, `clip_trim`, `clips_split`, `clips_move`, `clips_move_to_new_lane`, `clips_remove`, `clip_update`, `clip_transform`, `clip_speed`, `clip_frame`, `track_add`, `timeline_linkage` |
| Picture | `clip_masks`, `mask_key_set`, `clip_stabilize`, `timeline_background` |
| Titles and captions | `title_add`, `shapes_list` (the Stickers cards and the style each places), `title_style_words` (some words in another colour, weight, size...), `title_clear_word_styles`, `captions_add` (on a caption lane of their own; restyle them all with `edit_apply` and `setCaptionLook`) |
| Keyframes and effects | `keyframe_set`, `keyframe_clear`, `effects_list`, `effect_layer_add`, `effect_key_set` |
| Anything else | `edit_apply` (any edit command, or a batch of them as one undo step), `edit_undo`, `edit_redo` |
| Templates | `template_list`, `template_instantiate` |
| Export | `export_start`, `export_status`, `export_wait` (with progress), `export_cancel` |
| Looking | `preview_frame` (the composited frame as an image), `project_cover` (the project's cover as a PNG), `clips_bounds` (where each title and shape is drawn) |

Edits stay in memory until `project_save`, as in the window. Times are seconds; a keyframe's position is a fraction of its clip (0 to 1); sizes and offsets are fractions of the frame.

## Protocol

MCP over stdio, newline-delimited JSON-RPC 2.0. Both protocol eras are served: the `initialize` handshake (2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05) and the per-request `_meta` of 2026-07-28 with `server/discover`. `ping`, `tools/list`, `tools/call`, progress notifications for `export_wait`, and `notifications/cancelled` are supported. Standard output carries only protocol; the server logs to standard error.

For scripts that do not speak MCP, the same API is served as JSON-RPC lines on a socket from Settings > Automation. `nexosestudio --schema` prints its whole contract.
