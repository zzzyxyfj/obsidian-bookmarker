# Contributing to Bookmarker

Thanks for considering a contribution. This is a small, personal-first plugin, but issues and pull requests are welcome.

## Setup

```bash
npm install && npm ci --prefix agent
npm run dev     # esbuild watch: rebuilds main.js on save
```

After changing `agent/`, run `node scripts/embed-bridge.mjs` (or `npm run build`) to refresh the embedded MCP bridge. Node 20+ is required for the agent package.

To try your build in Obsidian, copy `main.js`, `manifest.json`, and `styles.css` into `<plugin folder>` (for example `<your vault>/.obsidian/plugins/bookmarker/`), then enable Bookmarker in Community Plugins and reload. Never overwrite `data.json`.

## Before you open a pull request

Run these locally before opening a PR; the reviewer expects them green:

```bash
npm run build    # agent build → embed bridge → type-check → production bundle
npm run lint     # eslint-plugin-obsidianmd rules
npm test         # plugin unit tests
npm run test:agent
```

CI (`.github/workflows/ci.yml`) runs build, lint, plugin tests and agent tests on every pull request and push to `main`. `.github/workflows/release.yml` runs on a semver tag and publishes `main.js`, `manifest.json`, `styles.css` plus the standalone `bookmarker-agent-<version>.mjs` bridge asset with build provenance.

The `obsidianmd/ui/sentence-case` rule is disabled project-wide (`eslint.config.mjs`): it would lowercase proper nouns (Wayback Machine, Pocket, Raindrop, Netscape), URL/protocol examples, and key prefixes (`sk-ant-`) that must stay as-is.

## Mobile-safe constraints

The plugin ships for desktop and mobile (`isDesktopOnly: false`). Every network and file path has to stay mobile-safe:

- HTTP: use Obsidian's `requestUrl` for all outbound network calls. No `fetch`, Node `http`, `axios`, or `electron`. **One exception:** the desktop-only Agent API listener in `src/api/server.ts` lazily loads `http` via `window.require("http")` inside `start()`; never statically import Node builtins anywhere in `src/` (type-only imports are fine).
- HTML parsing: `new DOMParser()`. No cheerio or jsdom.
- File I/O: the Obsidian vault API only (`vault.create`, `createBinary`, `createFolder`). No Node-only modules (`fs`, `path`, `child_process`, `electron`, `puppeteer`).
- Read the config folder from `vault.configDir` / `manifest.dir`, never a hardcoded `.obsidian`.
- `agent/` is an independent Node 20+ package (MCP SDK stdio bridge + CLI); it is not bundled into the mobile plugin except as an inert embedded file installed on demand on desktop.

## Commits and branches

- Branch off `main`. Name it `type/short-description`.
- Use Conventional Commits in English: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `perf:`.
- Keep changes focused. Explain the why in the body when it is not obvious from the diff.

## Releases

Releases are built and signed in CI. Pushing a semver tag (for example `0.1.5`) triggers `.github/workflows/release.yml`, which builds the plugin, attaches `main.js`, `manifest.json`, and `styles.css`, and attaches build provenance. Bump `version` in `manifest.json` and `package.json` and add the entry to `versions.json` before tagging.

## Security and privacy

- Never log API keys, tokens, or full request bodies.
- Secrets live in Obsidian's Keychain (`app.secretStorage`, minAppVersion 1.11.4+) through `src/secrets.ts`; `data.json` only stores the selected secret IDs. Never write plaintext keys to `data.json`, and never log secret values.
- New outbound requests should degrade gracefully when the service is down or blocked.
- User-facing strings must go through `t()` (`src/i18n.ts`) with both English and Chinese entries; `test/i18n.test.ts` enforces coverage.
