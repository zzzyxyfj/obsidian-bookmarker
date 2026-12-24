# CLAUDE.md

## What is this project
Obsidian Bookmarker is a custom Obsidian plugin that captures web URLs as Markdown
bookmarks in the vault, with og:image preview, AI-proposed tags, and AI-proposed
destination subfolder.

## Stack
TypeScript, Obsidian Plugin API, esbuild (standard `obsidian-sample-plugin` scaffold).
Node for tooling, package manager: npm. Runtime npm deps for v1: none beyond `obsidian`.

## Commands
- Install: `npm install`
- Dev:     `npm run dev`      (esbuild watch)
- Build:   `npm run build`    (tsc type-check + esbuild production bundle)
- Type:    `tsc -noEmit -skipLibCheck`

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
