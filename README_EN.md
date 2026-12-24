# Bookmarker for Obsidian

[简体中文](README.md) | **English**

Save any web page into your Obsidian vault as a clean Markdown note, with a preview image, AI-proposed tags, and an AI-proposed destination folder. It works on desktop and mobile, keeps everything inside the vault, and runs no backend of its own.

The goal is a Raindrop-style bookmarking experience that lives entirely in plain Markdown files you own.

![Board view: a card grid with covers, tags, and filters](docs/screenshots/board-view.png)

## About this fork

This repository is a fork of [istefox/obsidian-bookmarker](https://github.com/istefox/obsidian-bookmarker) by [Stefano Ferri (@istefox)](https://github.com/istefox), based on the upstream `main` branch. Many thanks to the original author and all upstream contributors for building this plugin and releasing it under the MIT license.

Everything from upstream is preserved; this fork adds:

- **English / Simplified Chinese UI**: switch languages under **Settings → Bookmarker → General → Language**; the settings tab, commands, ribbon tooltips, board, bookmark bar, modals, and notices update immediately.
- **Third-party AI providers**: the **OpenAI-compatible API (third-party)** provider works with OpenAI, DeepSeek, OpenRouter, SiliconFlow, Moonshot (Kimi), Zhipu (GLM), Alibaba DashScope (Qwen), Groq, OpenCode, OpenCode Go, Command Code, Ollama, LM Studio, and any custom OpenAI-compatible endpoint. Claude mode also accepts a custom API base URL for Anthropic-compatible services (e.g. DeepSeek `https://api.deepseek.com/anthropic`, OpenRouter `https://openrouter.ai/api`, OpenCode, Command Code).
- **OpenCode and Command Code**: built-in presets for OpenCode, OpenCode Go, and Command Code in both provider modes. Requests to `opencode.ai` automatically carry the `x-opencode-session` session header, and requests to `api.commandcode.ai` carry `CommandCode-Session-Id`. Model lists are filtered to the models each API actually serves (e.g. Claude models stay on Command Code's Messages endpoint).
- **Custom third-party providers**: choose **Custom provider** in the quick-fill list and enter any OpenAI-compatible or Anthropic-compatible base URL, API key, and model ID yourself; the model picker and connection test work for custom endpoints too.
- **Secure API key storage**: API keys and tokens are no longer written in plaintext to the plugin's `data.json`. They live in Obsidian 1.11.4+'s Keychain (`app.secretStorage`), encrypted by the OS (Windows DPAPI, macOS Keychain, Linux libsecret/kwallet or compatible secret service, platform keystore on mobile). `data.json` only stores the secret's ID, so syncing `.obsidian` no longer syncs the key itself. Plaintext keys saved by older versions are moved into the Keychain automatically on first load and removed from `data.json`.
- **Model picker**: **Choose model…** fetches the provider's model list (`/models` or `/v1/models`) and opens a fuzzy-search picker; a model ID can still be typed manually.
- **Connection test**: a **Test** button sends a minimal request to verify the base URL, API key, and model, and reports the provider's error message on failure.
- **Graceful fallback**: if an AI classification call fails, the plugin falls back to the offline heuristic with a notice instead of interrupting capture.

- **Local Agent API & MCP**: opt-in localhost HTTP API (loopback only, Keychain-backed token) plus an embedded one-click-installed stdio MCP bridge for OpenCode, Claude Code and other local Agents — batch capture up to 2000 URLs per job with progress, cancellation and reconnect support. See "Local Agent API & MCP" below.

For the original plugin, please see [istefox/obsidian-bookmarker](https://github.com/istefox/obsidian-bookmarker) (also available in the Obsidian community plugin store).

**Acknowledgements**: thanks again to the upstream author and contributors. Secure storage uses Obsidian's official `SecretStorage` / `SecretComponent` API; the OpenCode and Command Code endpoints and session headers follow their official documentation and the open-source projects [patlux/pi-commandcode-provider](https://github.com/patlux/pi-commandcode-provider) and [thaolaptrinh/commandcode-api-proxy](https://github.com/thaolaptrinh/commandcode-api-proxy).

## What's new

**0.1.30.** The favicon-fallback and Wayback Machine snapshot settings now actually run (they existed in the UI before but were never wired up). Several correctness and privacy fixes: hidden bookmarks no longer leak into tag counts or the link picker, deduplicate no longer drops custom frontmatter or body content on merge, related-bookmarks mode now respects the active filters, and a cover's body embed is only ever touched when it is the plugin's own, never an unrelated image elsewhere in the note.

**Bookmark bar.** A browser-style strip across the top of the workspace, above the ribbon and both sidebars. Starred bookmarks sit on it as one-click buttons with their favicons; each category becomes a button that drops down its links. Clicking one opens the site, Cmd/Ctrl-click opens the note instead, and the note you are working in stays fully visible the whole time. It is off by default: turn it on in Settings, then toggle it from the ribbon icon or the "Toggle bookmark bar" command, which takes a hotkey.

**Local cover images.** A card's cover can now be an image stored in your vault rather than a remote URL. Sites like Instagram rotate their thumbnail URLs, so a saved preview eventually stops loading; a vault image does not. Right-click a card to pick one with "Set cover from vault…", or use "Save cover to vault" to download the current preview into `_bookmarks/_assets/` once and keep it. The reference is stored as a wikilink, so renaming or moving the image never breaks the card. Refreshing a card also no longer wipes a cover when the page has since dropped its `og:image`.

Deleting a bookmark now takes its downloaded cover with it, so `_bookmarks/_assets/` stops growing forever. Only images the plugin downloaded into that folder are ever removed, only when no other note still points at one, and they go to the trash like any other deleted file. An image you picked from elsewhere in your vault is yours and always survives the bookmark.

Full history in [CHANGELOG.md](CHANGELOG.md), or on the [releases page](https://github.com/istefox/obsidian-bookmarker/releases).

## What it does

- **One-click capture.** Save the current browser tab through a small companion extension, or trigger a capture from inside Obsidian. On iOS/iPad the same path works from the Share Sheet via an Apple Shortcut.
- **AI tags and folder.** An AI classifier (Claude by default, or any OpenAI-compatible or Anthropic-compatible third-party provider) reads the page and proposes tags plus a destination subfolder, reusing the tags and folders already in your vault instead of inventing a fresh taxonomy. An offline heuristic mode is available with no API key.
- **Review before saving.** A review window lets you edit the title, tags, and destination folder before the note is written. Turn it off for a silent one-click save.
- **Preview images.** Bookmarker extracts the page's Open Graph, Twitter, and JSON-LD image, falls back to a Microlink screenshot when a page exposes none, and can serve images through the wsrv.nl cache/proxy. A cover picker in the review window lets you choose among candidates or paste a custom image URL.
- **Duplicate awareness.** Before saving it checks whether the URL is already bookmarked: an exact match is blocked, a same-page-different-tracking match is flagged, and other pages from the same domain raise a quiet notice with a link to them.
- **Type detection and favorites.** Each bookmark is tagged as an article, video, image, document, audio, or link, and can be starred with one click on its card, no need to open the note.
- **Broken-link checker.** An on-demand command tests every saved URL and flags dead ones in frontmatter. It is deliberately conservative: only a 404/410 or a network failure counts as broken, so anti-bot 403/429 and 5xx responses are left alone.
- **Organize.** Bulk tidying for a collection that has grown messy: deduplicate notes that point to the same URL, re-tag in batches, move misfiled bookmarks to a better folder, and remediate dead links by archiving, moving, or marking them. Every operation previews its changes and applies only what you approve.
- **Import.** Pull your whole Raindrop library straight from the Raindrop API, covers and collections included, with a token set in settings. You can also bring in a Pocket, Raindrop, or browser HTML export, or a Raindrop CSV.
- **Bookmark bar.** An optional horizontal bar pinned above the workspace, in the spirit of a browser's bookmark bar: starred bookmarks as favicon buttons, then a dropdown per category. It shrinks the workspace rather than covering it, so the note you are reading stays visible. Off by default; toggle it from the ribbon icon or a hotkey.
- **Insert bookmark link.** A command that fuzzy-searches your saved bookmarks and drops a wiki-link to the one you pick at the cursor, in whatever note you're currently editing.

Several helpers degrade gracefully and stay out of the way: a favicon fallback service, an optional Wayback Machine snapshot, and the image proxy can each be turned off.

## Board view

Opening the board lands you on a **Categories** screen first: a tile per subfolder, each showing an icon and a bookmark count, with an always-last "Uncategorized" tile for root-level bookmarks. Click a tile to drill into a card grid scoped to that category, click "▦ All cards" to see everything at once, or type in the search box to jump straight into a global card search. Each category tile has an edit affordance to give it a custom accent color and icon (emoji or a searchable Lucide icon picker).

Inside the card grid:

- **Filters**: tag panel (collapsible, frequency- or A–Z-sorted, with its own search box), folder and type dropdowns, a domain chip, and Favorites/Broken/Hidden toggle chips. A scope selector lets you search within the current category or across all bookmarks.
- **Card size, sort order, and title source** (frontmatter title vs. file name) are controlled from the board toolbar.
- **Selection**: every card has a checkbox, with Select all/none in the toolbar. A selection feeds the two AI Organize commands, a "Delete broken" bulk action, and a "Hide selected" bulk action; with nothing selected, those commands fall back to whatever the current filters show.
- **Right-click a card** for: open URL, show related bookmarks (ranked by shared tags, domain, and type), refresh the card (re-fetch the page, re-classify tags and folder, re-pick a cover, then reopen the review window with the update pre-filled), set the cover from a vault image, save the current cover into the vault, remove the cover, move to another category, add a dated note, regenerate tags, hide/unhide, or delete (moves to system trash, recoverable).
- **Local covers**: a cover can be an image stored in your vault instead of a remote URL. Pick one with "Set cover from vault…", or use "Save cover to vault" to download the current preview into `_bookmarks/_assets/` once and keep it forever — useful for sites like Instagram whose image URLs rotate and break. The reference is stored as a wikilink, so renaming or moving the image never breaks the card. The same picker is available in the review window during capture.
- **Hidden bookmarks** can be locked behind a password (set in Settings): once locked, revealing hidden cards in a board session asks for the password first.
- **Tag management**: editing a tag from the tag panel lets you rename it everywhere (case-insensitive merge) or delete it from every bookmark that carries it, vault-wide.
- The board refreshes itself automatically as files change, created, or renamed, no manual reload needed.

## Bookmark bar

The board is a full tab, which is the wrong shape when you only want to jump to a link without losing sight of the note you're writing. The bookmark bar covers that: a thin horizontal strip inserted above the workspace, spanning the full window width above the ribbon and both sidebars. It shrinks the area below rather than floating over it, so nothing is covered.

Turn it on under **Settings → Bookmark bar**, then toggle it with the ribbon icon or the **Toggle bookmark bar** command, which accepts a hotkey. It is off by default.

- **Starred bookmarks** come first, each as a favicon plus title. The count is configurable (4–30). A bookmark with no usable favicon falls back to a link glyph.
- **Categories** follow, one button each, in the same order as the board's tiles and wearing the same accent color and icon. Clicking one opens a dropdown of that category's bookmarks; past 40 it offers "Open in board" instead.
- **Click** opens the site in your browser, **Cmd/Ctrl-click** opens the bookmark note, **right-click** a starred item for open URL / open note / unstar.
- The bar tracks the vault live: star a card on the board and it appears here without a reload; rename a category folder and its button follows.

It works on desktop and mobile. Two limitations worth knowing: popout windows get no bar, and hidden bookmarks never appear on it.

## How a note looks

Every bookmark is a Markdown file with YAML frontmatter and an optional preview card:

```markdown
---
url: https://example.com/article
title: The article title
description: A short summary pulled from the page.
created: 2026-06-14T10:00:00.000Z
domain: example.com
type: article
favorite: false
tags:
  - reading
  - research
image: https://wsrv.nl/?url=...
favicon: https://example.com/favicon.ico
archive: ""
source: obsidian-bookmarker
---

# The article title

```embed
title: The article title
image: https://wsrv.nl/?url=...
description: A short summary pulled from the page.
url: https://example.com/article
favicon: https://example.com/favicon.ico
aspectRatio: 1.91
```

[example.com](https://example.com/article)
```

The fallback link at the bottom works even without a preview plugin installed.

When the cover is a vault image, `image` holds a wikilink instead of a URL and the body
uses a native embed, so it renders without any preview plugin at all:

```markdown
image: "[[_bookmarks/_assets/The article title.png]]"
```

```markdown
# The article title

![[_bookmarks/_assets/The article title.png]]
```

## Requirements

- Obsidian 1.11.4 or newer, desktop or mobile. (The Keychain secure storage API requires 1.11.4+.)
- An API key for the AI classifier: Anthropic (Claude) by default, or any OpenAI-compatible or Anthropic-compatible third-party provider. This is optional: the heuristic mode classifies offline with no key, and local servers (Ollama, LM Studio) need no key.
- The [obsidian-link-embed](https://github.com/Seraphli/obsidian-link-embed) community plugin to render preview cards. Without it the note still saves, showing the raw embed block and the fallback link. The plugin settings include an install button for it.

## Install

The original plugin can be installed directly from the Obsidian community plugin store: open Settings, go to Community plugins, Browse, search for "Bookmarker", install, and enable it. To use the additions in this fork, install this repository's build instead:

1. Get `main.js`, `manifest.json`, and `styles.css`: download them from this repository's releases, or run `npm install && npm run build` in the repository and take the generated `main.js` together with `manifest.json` and `styles.css`.
2. Copy them into `<your vault>/.obsidian/plugins/bookmarker/`.
3. Enable Bookmarker in Community plugins, then reload.

### Browser extension (desktop one-click)

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/gmpfgkokpoblhaajglclanlmfnldoiee) (Chrome, Edge, Brave, Arc). Click its toolbar button on any page and Obsidian saves the bookmark.

The `extension/` folder also holds the source. To run it unpacked for development: Chrome `chrome://extensions` → Developer mode → Load unpacked → select `extension/`. The button opens `obsidian://bookmark?url=<current tab>`, which hands the URL to the plugin. See `extension/README.md` for details.

### Mobile (iOS/iPad)

No extension is needed. Make an Apple Shortcut on the Share Sheet that opens `obsidian://bookmark?url=` followed by the shared URL. The plugin handles the rest.

## Usage

Commands available from the command palette:

- **Bookmark a URL**: opens the capture window, prefilled if your clipboard holds a link.
- **Open bookmarks board**: also available from the ribbon icon. Opens the Categories view.
- **Check for broken links**: scans every saved bookmark and flags dead URLs.
- **Import bookmarks…**: opens the import window for an HTML or CSV file.
- **Import from Raindrop**: pulls every bookmark from your Raindrop account through the API, with covers and collections. Set the token in settings first.
- **Insert bookmark link**: fuzzy-search your saved bookmarks and insert a wiki-link to the one you pick at the cursor.

### Importing from Raindrop

1. Get a test token from raindrop.io: **Settings → Integrations → For Developers**, then create a new app and copy its test token.
2. In Obsidian, go to **Settings → Bookmarker → Import**, paste the token into **Raindrop API token** (stored in Obsidian's Keychain), and click **Test** to confirm it works.
3. Open the command palette (Cmd/Ctrl+P) and run **Import from Raindrop**.

That's it, no need to open the board first. The import pulls every bookmark from your Raindrop account, covers and collections included, and writes them as notes under your root folder.

### Organize

Four commands tidy a collection that has grown messy. Each one scans, shows a review window where every proposed change has a checkbox, and applies only what you keep checked.

- **Deduplicate bookmarks**: groups notes that point to the same URL (ignoring trackers, `www.`, and trailing slashes), keeps the richest note in each group, merges the others' tags, notes, and favorite flag into it, then deletes the duplicates you confirm.
- **Bulk re-tag selected bookmarks**: re-runs the classifier and replaces tags, showing the old set next to the new one.
- **Suggest folder moves for selected bookmarks**: proposes a better subfolder for notes that look misfiled and moves the ones you approve.
- **Clean up broken links**: finds dead URLs and offers a per-item fix: swap in a Wayback Machine snapshot, move the note to a `_broken` folder, or mark it with a `broken` flag and a `#broken` tag. Nothing is deleted.

The two AI commands work on the cards you tick on the board (each card has a selection checkbox, with Select all / Select none in the toolbar). With nothing selected they fall back to the cards currently visible under your filters. A batch cap keeps a single run bounded; re-run to continue.

## Local Agent API & MCP

For the workflow "Obsidian is open; let a local Agent (OpenCode, Claude Code, etc.) batch-capture URLs, organize bookmarks, or do other Bookmarker work".

### What it is

- **Localhost HTTP API inside the plugin**: desktop-only, off by default. Enable it under **Settings → Bookmarker → Agent API**. It listens on `127.0.0.1:<port>` (default `27125`) only, requires a random Bearer token stored in Obsidian's Keychain (never in `data.json`), validates Host/Origin, and returns no CORS headers. Mobile never loads it.
- **`agent/` bridge**: a stdio MCP server built on the official MCP SDK (14 tools) plus a CLI. The minified bridge is embedded into `main.js` at build time; click **Install / update bridge script** in settings to write it into the plugin folder — no repo clone or local build needed. Releases also attach a standalone `bookmarker-agent-<version>.mjs`.
- Model API keys stay in Obsidian's Keychain; the Agent never sees them. Classification still runs inside the plugin with your configured provider.

### Quick start

1. Enable **Enable local Agent API** under **Settings → Bookmarker → Agent API** (requires desktop Obsidian 1.11.4+ with a working Keychain; if the Keychain is unavailable the API refuses to start rather than falling back to plaintext).
2. Click **Install / update bridge script**. The machine running the MCP client needs **Node.js 20+**.
3. In **Connect a local Agent**, the plugin detects locally installed OpenCode / Claude Code CLIs. Click **Add to OpenCode** (or **Update OpenCode**) and it invokes that client's own `opencode mcp add` / `claude mcp add` to write the global MCP config with the current port, absolute bridge path and token — no manual copy/paste. Other clients are under the collapsed **Manual setup / other clients** section.
4. Restart the client (or run `/mcps` in OpenCode to reload MCP servers). **Never paste the config JSON into the Agent's chat box** — an Agent can only call MCP tools already loaded by its client; the configuration has to live in the client's MCP config. Once added, just ask the Agent to use Bookmarker.

> If your client is not listed for one-click setup, expand **Manual setup / other clients** or use the per-client table below. After installing/updating the bridge script, rotating the token or changing the port, click the update button again (or refresh the manual config) and restart the MCP server.

#### Manual setup: portable stdio descriptor (works for any local stdio MCP client)

Settings → **Copy stdio descriptor** produces this; map it into `command` / `args` / `env` per your client's docs:

```json
{
  "command": "node",
  "args": ["D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
  "env": {
    "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
    "BOOKMARKER_API_TOKEN": "<token copied from settings>"
  }
}
```

#### Where each client wants it (common formats as of today; check your client's docs)

| Client | File / shape | Copy / use |
|---|---|---|
| Claude Code | `.mcp.json`, `~/.claude.json`, or `claude mcp add ...`; shape `mcpServers.<name>` | **Copy Claude Code command** (`claude mcp add --env ... --transport stdio bookmarker -- node "…"`) or **Copy mcpServers JSON** |
| Claude Desktop | `claude_desktop_config.json`; shape `mcpServers.<name>` | **Copy mcpServers JSON** |
| Cursor / Cline / Windsurf | Cursor `~/.cursor/mcp.json` (or project `.cursor/mcp.json`), etc.; shape `mcpServers.<name>` | **Copy mcpServers JSON** |
| OpenCode (current V2 docs) | `opencode.json`; shape `mcp.servers.<name>` with `type: "local"`, `command` array, `environment` | **Copy OpenCode config** (older OpenCode builds using `mcp.<name>`: place the same server object under the old key) |
| VS Code / Copilot | `.vscode/mcp.json` or user `mcp.json`; shape `servers.<name>`, `type: "stdio"` | Put the stdio descriptor's `command` / `args` / `env` under `servers.bookmarker` |
| OpenAI Codex | `~/.codex/config.toml`; `[mcp_servers.bookmarker]` table with `command` / `args` / env fields per Codex docs | Use the stdio descriptor fields |

`mcpServers` example (Claude Desktop / Claude Code / Cursor / Cline / Windsurf, etc.):

```json
{
  "mcpServers": {
    "bookmarker": {
      "command": "node",
      "args": ["D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
      "env": {
        "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
        "BOOKMARKER_API_TOKEN": "<token copied from settings>"
      }
    }
  }
}
```

OpenCode example (current official V2 `mcp.servers` shape):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "bookmarker": {
        "type": "local",
        "command": ["node", "D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
        "environment": {
          "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
          "BOOKMARKER_API_TOKEN": "<token copied from settings>"
        }
      }
    }
  }
}
```

> Mainstream open-source MCP servers (Playwright MCP, Chrome DevTools MCP, Context7, mcpvault, GitHub MCP Server) follow the same pattern: one portable JSON / npm command snippet plus per-client docs, CLI install commands or deep links. So this plugin treats the stdio descriptor as the portable layer and only ships two common presets.

### The 14 MCP tools

- `status` — plugin version, root folder, bookmark count, provider/model, active job, capability flags (never keys or base URLs).
- `get_taxonomy` — existing category folders with counts and bookmark tags with counts.
- `list_bookmarks` — filter/paginate summaries by folder, tags (`any`/`all`), domain, type, favorite, broken, hidden (`includeHidden`), full-text query, sort/order. Backed by Obsidian's metadata cache and may lag a few seconds behind disk.
- `get_bookmarks` — read 1–100 notes directly from disk (full frontmatter + body; body defaults to 4000 chars, configurable up to 20000).
- `preview_capture` — preview one URL (fetch, AI/heuristic classification, cover candidates, duplicate check) without writing.
- `capture_bookmark` — save one URL as an interactive single-item job (runs between batch items). Waits up to 25 s by default; otherwise returns a `jobId` to continue with `get_job`.
- `capture_bookmarks` — batch capture or preview **up to 2000 URLs per job** (also capped around 1.8 MiB of input), processed in a background FIFO queue. `items` can be URL strings or `{url, overrides}`; top-level `overrides` are defaults. `mode: "preview"` writes nothing; `onDuplicate: "allow"` only allows normalized duplicates — exact duplicates are always skipped. Each item takes at most one page fetch and one model call. The call waits up to 25 s, then returns progress or final results.
- `get_job` — inspect a job with progress and filtered, paginated items (`all`, `problems`, `pending`, `saved`, `previewed`, `duplicates`, `failed`, `cancelled`); `waitMs` long-polls in 5 s slices.
- `list_jobs` — recent job summaries (recover a job after a bridge restart).
- `cancel_job` — cancel a queued job immediately; a running item stops at the next safe point.
- `update_bookmarks` — patch 1–200 notes (title, description, tags/addTags/removeTags, folder, type, favorite, hidden, broken, name). **Dry-run by default**; pass `apply: true` to write. Only frontmatter changes (body/embeds/custom fields preserved). Pass `expectedModified` from the preview to reject overwriting manual edits.
- `rename_tag` / `delete_tag` — rename (case-insensitive, merges) or remove a tag everywhere; **dry-run by default**.
- `delete_bookmarks` — move 1–200 notes to Obsidian's trash and remove orphaned plugin-downloaded covers; **dry-run by default**.

**Reliability details**

- Per-item preparation budgets: fetch ≤20 s, classifier ≤60 s, screenshot ≤15 s, total preparation ≤120 s; a timeout marks that item `failed (timeout)` and the job continues.
- A service-level in-memory duplicate index is built by reading files directly (not from the lagging metadata cache), updated on every write, and rebuilt after external file changes. In-batch duplicates are decided sequentially: a later identical URL is only marked duplicate if the earlier one actually saved; if the earlier one failed, the later one still runs.
- Jobs live in plugin memory: **Agent disconnects, client timeouts and bridge restarts do not stop a running job** — reconnect with `list_jobs` / `get_job`. Restarting Obsidian or reloading the plugin clears job records, but saved notes remain and already-saved URLs are skipped when you resubmit.
- Result compaction: when a job is terminal and has ≤25 items, `capture_bookmarks` returns all items; larger jobs return a summary plus problem items, and `get_job` pages through the rest. Inputs over 2000 items / ~1.8 MiB are rejected by the MCP tool with a clear error; the CLI splits them automatically.
- Default waits are 25 s to stay under common 30–60 s MCP tool timeouts. If your client times out sooner, use `waitMs: 0` + `get_job` or raise the client's tool timeout.
- Safety: all mutating tools except capture default to dry-run; deletion uses `app.fileManager.trashFile` and follows Obsidian's "Deleted files" setting (system trash / vault `.trash` / permanent). Private/loopback target URLs are allowed by default like manual capture and can be disabled in settings (the check is literal-host only and does not resolve DNS). Multi-item jobs show a start/finish Notice; `apply: true` and job events write one console audit line with counts only (no tokens, URLs or payloads).

### CLI

The CLI (`agent/dist/cli.mjs` or the standalone release asset) shares the MCP client and reads `BOOKMARKER_API_URL` (default `http://127.0.0.1:27125`) and `BOOKMARKER_API_TOKEN` from the environment (never from a flag):

```bash
node agent/dist/cli.mjs status
node agent/dist/cli.mjs preview https://example.com/a
node agent/dist/cli.mjs capture https://example.com/a https://example.com/b --folder Tech --tag ai
node agent/dist/cli.mjs capture --file urls.txt --wait-ms 25000
node agent/dist/cli.mjs update plan.json --apply
node agent/dist/cli.mjs job <jobId> --wait-ms 25000
```

`capture --file` reads one URL per line (ignoring blank lines and `#` comments) and automatically splits >2000 items or >~1.8 MiB into sequential jobs. `--preview`, `--no-wait` (= `waitMs: 0`) are supported. Exit codes: 0 success/preview; 1 failures or cancelled job; 2 usage/config error; 3 connection/auth/protocol error.

### Security notes

- The API is off by default and binds loopback only. Its token lives in Obsidian's Keychain (`bookmarker-agent-api-token`); `data.json` only stores non-secret settings (enabled, port, allowPrivateTargets).
- An Agent holding the token can read, create, edit and delete bookmarks. The token is written into your MCP config/env — **do not commit that config**. If it leaks, click **Regenerate token** in settings (old token stops working immediately), update the config and restart the MCP server.
- The Hidden-cards password is only a UI soft lock; an Agent with the API token can see hidden bookmarks. Only connect Agents you trust with this vault.

## Settings

The settings tab covers the interface language (English / 简体中文); the AI provider (Claude / OpenAI-compatible / heuristic, base URL, API key from Obsidian's Keychain, model picker, connection test, provider quick-fill presets); the vault layout (root folder, review before saving); the bookmark bar (show it, how many starred bookmarks it holds); preview behavior (image proxy, screenshot fallback); the free service layers (favicon, Wayback); classification behavior (allow new tags, allow new folders, duplicate and same-domain warnings, max tags, excerpt length); the Organize commands (batch cap, broken-link folder, default broken-link remediation); a Raindrop API token for the Raindrop import; and a password for the board's Hidden-cards lock. The AI provider and the Raindrop token each have a Test button to check they work.

Card size, sort order, title source, and per-category color/icon styling live on the board toolbar itself rather than in this tab, since they're board-viewing preferences rather than plugin configuration.

## Privacy

- API keys and tokens are stored in Obsidian's Keychain (secret storage), not in the plugin's `data.json`; `data.json` only keeps the ID of the selected secret. On desktop the OS provides encryption (Windows DPAPI, macOS Keychain, Linux libsecret/kwallet or a compatible secret service); on mobile the platform keystore is used. If the OS cannot provide encrypted storage, Obsidian shows a warning under **Settings → Keychain**. Syncing your `.obsidian` folder syncs only the secret IDs, not the values.
- Older versions stored keys in plaintext in `data.json`. On first load this version moves them into the Keychain and removes the plaintext fields from `data.json`. Old copies may still exist in sync history or backups; rotate your keys if that matters to you.
- The AI classifier sends the page title, description, and a text excerpt to the configured provider (Anthropic by default, or the OpenAI-compatible / Anthropic-compatible endpoint you set). Use the heuristic mode to keep everything offline.
- The image proxy (wsrv.nl) and the screenshot fallback (Microlink) see the image and page URLs you save. Both are optional and can be turned off in settings.
- The Hidden-cards password is a soft lock stored as a hash, meant to keep bookmarks out of casual view on the board. It is not encryption: hidden notes remain readable as plain Markdown files on disk.
- The Agent API is off by default; when enabled it binds `127.0.0.1` only and its token lives in Obsidian's Keychain (not `data.json`), but it is written into your MCP config/env. An Agent holding that token can read, create, edit and delete bookmarks; never commit the MCP config, and regenerate the token in settings if it leaks.

## How it is built

The capture pipeline is: validate the URL, fetch the HTML with Obsidian's `requestUrl`, extract metadata with `DOMParser`, resolve a preview image, classify, optionally review, then write the note into the chosen subfolder. All network and file access goes through the Obsidian API so the plugin stays mobile-safe, with no Node-only modules. The classifier is a swappable interface with Claude (Anthropic Messages API), OpenAI-compatible, and heuristic implementations. ADR-001 in `docs/architecture/` records the one-click capture design. UI capture and the local Agent API share `src/capture-core.ts`; the Agent API lives in `src/api/` (desktop-only lazily-loaded `http` server), and the stdio MCP bridge/CLI lives in `agent/` (see ADR-006).

## Development

```bash
npm ci
npm ci --prefix agent   # MCP bridge deps (Node 20+)
npm run dev             # esbuild watch (run scripts/embed-bridge.mjs after agent changes)
npm run build           # builds agent → embeds bridge → type-check → production bundle
npm run test:agent      # MCP bridge tests (builds dist/mcp.mjs + runs node:test)
```

Type-check on its own: `npx tsc -noEmit -skipLibCheck`.

Unit tests live in `test/` (i18n coverage, classifier request/parsing, Keychain migration, Agent API validation/jobs/handler/duplicate index/real HTTP server) and `agent/test/` (submit splitting, client errors, MCP stdio smoke). On Windows the root `npm test` script uses POSIX-style environment variable syntax, so run it from Git Bash or compile with `npx tsc -p tsconfig.test.json` and run `node --test` with `NODE_PATH=test/stubs`.

## License

MIT. See [LICENSE](LICENSE).
