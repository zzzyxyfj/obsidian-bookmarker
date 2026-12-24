# CLAUDE.md

## What is this project
Obsidian Bookmarker is a custom Obsidian plugin that captures web URLs as Markdown
bookmarks in the vault, with og:image preview, AI-proposed tags, and AI-proposed
destination subfolder.

## Stack
TypeScript, Obsidian Plugin API, esbuild (standard `obsidian-sample-plugin` scaffold).
Node for tooling, package manager: npm. Runtime npm deps for v1: none beyond `obsidian`.

## Commands
- Commands:
  - Install: `npm install && npm ci --prefix agent` (agent deps are required for `npm run build`)
  - Dev:     `npm run dev` (esbuild watch; rebuild embedded bridge with `node scripts/embed-bridge.mjs` after changing `agent/`)
  - Build:   `npm run build` (agent build → embed bridge → tsc type-check → esbuild production bundle)
  - Type:    `tsc -noEmit -skipLibCheck`
  - Tests:   `npm test` (plugin), `npm run test:agent` (MCP bridge)

## Architecture
Capture pipeline: validate URL → `requestUrl` fetch → DOMParser metadata extraction →
image download/fallback → classify → review modal → write note into chosen subfolder.
- Swappable `Classifier` interface: `ClaudeClassifier` (Anthropic Messages API, official or
  custom base URL), `OpenAICompatibleClassifier` (any OpenAI-compatible provider; presets in
  `classifier.ts`, with gateway session headers for OpenCode / Command Code) and
  `HeuristicClassifier` (offline, zero-cost) as fallback.
- `src/i18n.ts`: English-text keys + `t()` for all user-facing text (English / 简体中文);
  `test/i18n.test.ts` enforces coverage. Don't route structural note data through `t()`.
- `src/secrets.ts`: API keys/tokens live in Obsidian's Keychain (`app.secretStorage`,
  minAppVersion 1.11.4+); `data.json` stores only secret IDs. `saveSettings()` strips the
  runtime-only `anthropicApiKey` / `openaiApiKey` / `raindropToken` fields; legacy plaintext
  values are migrated on `loadSettings()`.
- Free service layers, all default-on, all degrade gracefully: Microlink (image fallback),
  favicon fallback, Wayback archive snapshot.
- Root folder `_bookmarks`; categories = subfolders; assets in `_bookmarks/_assets/`.
- Settings via `PluginSettingTab` + `loadData`/`saveData`.
- Agent API & MCP (v0.3.0, see `docs/plans/2026-12-24-agent-api-and-mcp.md` and ADR-006):
  - `src/capture-core.ts`: headless capture (`prepareCapture`/`commitCaptureDraft`) shared by UI
    `src/capture.ts` and API; optional budgets/overrides and `classifyBookmark` `onFallback`.
  - `src/api/`: `service.ts` (operations, shared write lock via `plugin.runWriteExclusive`,
    notices/audit), `duplicate-index.ts` (direct-read index), `jobs.ts` (interactive-priority
    scheduler, budgets handled by service, waiters/filters/slimming), `handler.ts` (pure HTTP
    router/auth), `server.ts` (desktop-only lazy `http` via `window.require`), `validate.ts`.
  - `src/secrets.ts` also stores the Agent token (`bookmarker-agent-api-token`) in Keychain.
  - `agent/`: independent Node 20+ package — official MCP SDK stdio server (14 tools) + CLI.
    Built to `agent/dist/mcp.mjs`, embedded by `scripts/embed-bridge.mjs` into gitignored
    `src/generated/bridge-source.ts`, installed by settings to `<plugin dir>/agent/mcp.mjs`.

## Gotchas
- Mobile + desktop both supported (`isDesktopOnly: false`). Every constraint below exists
  to keep the bundle mobile-safe.
- HTTP: use Obsidian `requestUrl` for ALL network calls. Never `fetch`, Node `http`,
  `axios`, or `electron` (CORS + mobile break).
- HTML parsing: `new DOMParser()`. No cheerio/jsdom.
- File I/O: Obsidian vault API only (`vault.create`, `createBinary`, `createFolder`).
  No Node-only modules anywhere (`fs`, `path`, `child_process`, `electron`, `puppeteer`).
- Never log API keys or full request bodies. Keys/tokens live in Obsidian's Keychain via
  `app.secretStorage` (`src/secrets.ts`), never in plaintext `data.json`; only secret IDs are
  persisted. Do not lower `minAppVersion` below 1.11.4 without a fallback.
- Never use `fetch`, Node modules, or hardcode `.obsidian` (see HTTP/DOM/File rules above).
- All user-facing strings go through `t()` from `src/i18n.ts` (add the Chinese entry too).
- Agent API server is the ONE exception to the no-Node-module rule, and only in desktop-only code:
  - `src/api/server.ts` lazily loads `http` inside `start()` via `window.require("http")`;
  - `src/api/client-setup.ts` lazily loads `child_process` / `fs` / `path` / `os` inside
    functions via `window.require` to call `opencode mcp add` / `claude mcp add` when the user
    clicks a detected-client install button.
  `src/` must never statically import Node builtins (only `import type`). Outbound HTTP still
  uses `requestUrl`. `agent/` is a separate Node package and not subject to plugin constraints.
- `src/api/` strings are English agent-facing API/tool messages (not `t()`); user-visible
  task Notices in `service.ts` still need Chinese entries in `src/i18n.ts`.
- Never log tokens, request bodies or URL lists; Agent API audit lines carry counts only.
