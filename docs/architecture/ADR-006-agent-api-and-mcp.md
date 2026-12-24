# ADR-006 — Local Agent API and stdio MCP bridge

## Status

Accepted — 2026-12-24 (v0.3.0)

## Context

Users want a same-machine Agent (OpenCode, Claude Code, …) to drive the running
Bookmarker plugin: batch-capture URL lists, organize bookmarks, edit tags/folders and
delete notes. The plugin remains mobile-safe (`isDesktopOnly: false`) and must keep
API keys in Obsidian's Keychain. External filesystem MCP servers would duplicate
plugin rules and lose Obsidian APIs (trash, metadata cache refresh, review), so the
plugin itself exposes its real capabilities over a loopback interface.

## Decision

1. **Plugin-hosted localhost HTTP API** (`src/api/`), desktop-only and off by default.
   - Bind `127.0.0.1:<port>` (default 27125) only; generate a 64-hex bearer token with
     Web Crypto, store it in Obsidian's Keychain (`bookmarker-agent-api-token`), verify
     with constant-time comparison. Refuse to start when the Keychain is unavailable.
   - Check Host (`127.0.0.1:<port>` / `localhost:<port>`), reject any `Origin`, send no
     CORS headers, require JSON POST bodies ≤ 2 MiB, and cap body reads in the Node adapter.
   - `http` is the only Node module needed and is loaded lazily via `window.require("http")`
     inside `AgentApiServer.start()`; all other `src/api/` code is mobile-safe TS.
   - The pure request handler (`handler.ts`) is separated from the Node adapter for tests.
2. **Headless capture core** (`src/capture-core.ts`) shared by UI capture and the API:
   `prepareCapture` (fetch → metadata → classify → screenshot → overrides; optional step
   and total budgets) and `commitCaptureDraft` (write + Wayback). No modals/notices/open.
   `classifyBookmark` gained optional `onFallback` and timeout handling.
3. **Shared write lock** (`plugin.runWriteExclusive`): UI capture commits and API
   mutations are serialized; network preparation does not hold the lock. `ensureFolder`
   tolerates concurrent creation.
4. **Jobs instead of long tool calls**: `capture_bookmark` is a 1-item interactive job
   and `capture_bookmarks` accepts up to 2000 URLs (and ~1.8 MiB). A single-worker
   scheduler prioritizes interactive jobs between batch items; batch jobs are FIFO.
   Jobs live in plugin memory, survive Agent/bridge disconnects, expose progress and
   filtering, support cancellation at safe points and slim terminal preview payloads.
   `label` defaults wait 25 s, then return a `jobId` for `get_job` long-polling.
5. **Duplicate index**: service-level in-memory index built by directly reading bookmark
   files (not metadataCache), incrementally maintained on writes and rebuilt on external
   vault changes. Duplicates are checked before preparing and again inside the write lock;
   in-batch duplicates are resolved sequentially so an earlier failure never skips a later
   retry.
6. **Safety**: `update_bookmarks`, `rename_tag`, `delete_tag`, `delete_bookmarks` default
   to dry-run and require `apply: true`; delete uses Obsidian's `trashFile` and the shared
   cover garbage collection. `allowPrivateTargets` defaults to true (matching manual
   capture) and can be disabled (literal-host check only). Audit lines carry counts only.
7. **Bridge (`agent/`)**: independent Node 20+ package using the official MCP SDK and Zod;
   built to self-contained `dist/mcp.mjs` + `dist/cli.mjs`. The minified `mcp.mjs` is
   embedded into `main.js` at build time via gitignored `src/generated/bridge-source.ts`
   and installed by settings under `<manifest.dir>/agent/mcp.mjs`; releases also attach a
   standalone `bookmarker-agent-<version>.mjs`. If the embedded bundle ever exceeds the
   size budget (main.js ~2 MB), fall back to the release asset + a manual script path
   rather than hand-writing the MCP protocol. The bridge shares tool handlers between MCP
   and CLI; MCP rejects >1 job per call, CLI splits automatically.

## Alternatives rejected

- **Direct filesystem MCP server**: cannot use Obsidian APIs or the plugin's classifier,
  duplicate rules and cover GC, and races the open vault.
- **MCP-over-HTTP inside the plugin**: larger protocol surface (JSON-RPC + Streamable HTTP
  sessions), harder to keep mobile-safe, and uneven client support. The stdio bridge keeps
  protocol complexity in Node and lets the CLI reuse the same tool layer.
- **Synchronous batch inside the bridge**: ties jobs to MCP client timeouts. Server-side
  jobs plus `waitMs`/`get_job` make long batches robust to disconnects.

## Consequences

- `main.js` grows by the embedded minified bridge (~358 KiB uncompressed at v0.3.0;
  main.js ~600 KiB total), well under the threshold.
- `npm run build` now requires agent dependencies (`npm ci --prefix agent`) and rebuilds the
  embedded bridge; CI/release install both dependency trees and attach the standalone bridge.
- Job records are in-memory only; Obsidian/plugin reload clears them (saved notes survive,
  resubmission skips duplicates).
- Token rotation and bridge updates require updating the Agent config / restarting its MCP
  server; 401 error text tells the user.
- `src/capture-core.ts` now carries explicit budgets; UI capture keeps its interactive
  behaviour (Notice + ReviewModal + open file) while API calls are headless.
