# Changelog

All notable changes to Bookmarker are documented here. Versions follow the plugin's own
`manifest.json`/`versions.json`, released by tag through `.github/workflows/release.yml`.

## Unreleased (after 0.3.0)

### Added
- **In-plugin Trash (Raindrop-style)**: deleted bookmarks move to `<root>/_trash` with their original folder structure preserved and are hidden from the board, search, taxonomy, duplicate checks and API scans. The tree sidebar (and Categories header) gets a **Trash** entry with a live count; the Trash view lists deleted bookmarks with **Restore** (returns to the original folder, recreating it if needed), **Delete permanently** and **Empty Trash** (with confirmations). Downloaded covers stay in `_assets` while a note is in Trash so restore keeps its cover, and are reclaimed only when Trash items are permanently removed. The sidebar Trash menu offers Open Trash / Empty Trash; `src/trash.ts` holds path/load/move/restore helpers with tests.
- **Click opens the default browser**: clicking a card, list row or headline row now opens the saved URL in the system default browser; Ctrl/Cmd-click opens the bookmark note instead, and the right-click menu gained an explicit **Open note** item alongside **Open URL**.
- **Raindrop nested collections & migration**: Raindrop import builds nested folder paths from `parent.$id`; re-import moves old flat notes into the matching nested categories.
- **Category management**: card / tree sidebar navigation (`categoryViewMode`), drag-and-drop ordering (`categoryOrder`), hierarchy moves, category merge, empty-category cleanup command, and a full category context menu.
- **List / Headlines views**: `displayMode` adds `list` and `headlines` alongside the card grid; per-category layout, sort, and card-size overrides (`categoryPreferences`, `Layout & sort…` dialog) inherit global defaults.
- **Search syntax & saved filters**: `tag:` / `#tag`, `domain:`, `type:`, `folder:`, `is:`, quoted phrases, `-` exclusion, plus named `savedFilters` presets.
- **Local full-text search**: `src/fulltext.ts` indexes note bodies (Notes / Highlights / custom text) in memory with incremental vault updates; adds `content:` / `-content:` operators.
- **Reading & highlights**: reading window (`ReaderModal`), `## Highlights` excerpts (`appendHighlight`), optional `readingStatus` / `reminderAt` frontmatter, status filter, Due chip, and startup due-reminder notice.
- **Export & backup**: JSON full backup, Raindrop-compatible CSV, and Netscape HTML export for all / filtered / selected bookmarks into `exportFolder`; JSON backup restore through the import window.
- **UX enhancements**: tag suggestions and recent tags (`src/tag-suggest.ts`, `src/tag-suggest-input.ts`) wired into tag inputs; tree sidebar Expand all / Collapse all.
- **Drag bookmarks onto tree categories**: in the tree-sidebar board, drag any card, list row, or headline row onto a folder row on the left (including **Uncategorized** for the root) to move it there. Dragging a card that is part of a multi-selection moves all selected bookmarks at once (`src/bookmark-dnd.ts`, `src/bookmark-view.ts`); a smaller faded clone is set as the custom drag preview via `setDragImage`, the folder row highlights during hover, and a notice reports the result. Tree category drag ordering / hierarchy moves are unchanged; context-menu **Move to category…** remains the touch-friendly path.
- **Create categories from the tree sidebar**: a visible **＋ New category** action (top of the tree), a hover **+** on every folder row, right-click blank space → **New category**, and the folder context menu's **New subcategory** all open a name prompt, create the folder (recording empty board-created categories), and select it immediately.
- **One-click MCP client registration**: Settings → Agent API → Connect a local Agent detects locally installed OpenCode / Claude Code CLIs and writes Bookmarker into their global MCP config via `opencode mcp add` / `claude mcp add` (no manual config copying). Token rotation/port change can be refreshed with the Update button.
- Manual setup (portable stdio descriptor, `mcpServers`, OpenCode V2, Claude Code command) is moved into a collapsed "Manual setup / other clients" section with a clear warning that config must not be pasted into an Agent chat.
- `src/api/client-setup.ts` desktop-only helper (+ tests). README zh/en rewritten with per-step one-click flow and per-client config table (Claude Code/Desktop, Cursor/Cline/Windsurf, OpenCode, VS Code, Codex).

### Fixed
- **Bookmark clicks now use the OS default browser** even when Obsidian's Web Viewer core plugin is enabled: desktop opens URLs through Electron `shell.openExternal` (lazily required, mobile-safe `src/external.ts`) instead of `window.open`, which Obsidian routes to its built-in web viewer. Mobile keeps the `window.open` fallback; bookmark-bar and reader buttons use the same helper.
- **Moving a bookmark into a subfolder now visibly removes it from the parent view**: category browsing and sidebar/tile counts now use direct bookmarks only (`directCount`), matching folder semantics; previously the parent category view and its count included all nested subcategories, so dragging a bookmark from a parent to its child looked like a copy. Global view and category branch actions are unchanged.
- The earlier "generic MCP JSON" shape mixed OpenCode's config into `mcpServers`; `mcpServers` now uses the standard `command`/`args`/`env` shape.
- **Blocked pages no longer fail quick-add capture**: when `fetchHtml` fails for a non-timeout reason (e.g. Medium/Cloudflare returning HTTP 403), UI capture (`captureBookmark` → `prepareCapture(..., { fallbackOnFetchError: true })`) saves the bookmark with a readable title derived from the URL (`src/metadata.ts`), records a `fetch_failed` warning, shows a notice (and a warning in Review when open), and leaves later metadata retry to **Refresh card**. API capture keeps returning `fetch_failed` by default.
- Empty category folders (and their parent chain) no longer vanish from the tree sidebar: `extraCategoryPaths()` now includes every existing folder under the bookmark root (excluding internal folders), not only folders with bookmarks or board-created records from `createdCategories`.

## 0.3.0 — 2026-12-24

### Added
- **Local Agent API + MCP bridge**: opt-in desktop-only localhost HTTP API (`127.0.0.1`, bearer token in Obsidian Keychain, Host/Origin checks) that lets a same-machine Agent drive the real plugin pipeline. Settings → Bookmarker → Agent API can enable it, copy OpenCode/Claude Code MCP configs, copy/regenerate the token, toggle private-network targets and install the embedded bridge script with one click.
- **14 MCP tools + CLI** (`agent/`): `status`, `get_taxonomy`, `list_bookmarks`, `get_bookmarks`, `preview_capture`, `capture_bookmark`, `capture_bookmarks` (background job, up to 2000 URLs, progress, cancel), `get_job`, `list_jobs`, `cancel_job`, `update_bookmarks`, `rename_tag`, `delete_tag`, `delete_bookmarks`. Mutations default to dry-run; deletes use Obsidian's trash and cover cleanup.
- **Headless capture core** (`src/capture-core.ts`) with preparation budgets (fetch 20s / classify 60s / screenshot 15s / total 120s) and shared UI/API write lock; race-tolerant folder creation; service-level duplicate index built by direct reads; interactive single-item jobs prioritized between batch items.
- Chinese/English UI strings for the Agent API section; new ADR-006, README sections, CI agent job and release bridge asset.

## 0.2.0 — 2026-12-24

### Added
- English / Simplified Chinese UI with instant language switching.
- Third-party AI providers (OpenAI-compatible and Anthropic-compatible custom endpoints), presets including OpenCode / OpenCode Go / Command Code, model picker, connection test.
- Secure Keychain storage for API keys/tokens with automatic migration from legacy plaintext `data.json`.

## 0.1.30 — 2026-12-12

### Added
- Favicon fallback and automatic Wayback Machine snapshot now actually run: both settings existed in the UI before but were never read anywhere in the capture/refresh pipeline (#71).

### Fixed
- Hidden bookmarks no longer leak through tag counts, folder/type dropdowns, or the "Insert bookmark link" picker (#68).
- Deduplicate no longer silently drops a merged note's custom frontmatter properties or body content beyond the Notes bullets (#67).
- The board's related-bookmarks mode now respects the active search/scope/domain/folder/type/favorites/broken/tag filters instead of bypassing them (#66).
- A card's checkbox now immediately updates the "Hide selected"/"Delete broken" button visibility (#66).
- Cover ownership is tracked by an explicit registry instead of inferred from folder location, so a user's own image under `_bookmarks/_assets/` can no longer be swept when its bookmark is deleted (#69).
- Closed an IPv4-mapped IPv6 SSRF bypass (dotted and compressed hex forms) and a false-positive rejection of public hostnames starting with `fc`/`fd` in the URL safety guard (#72).
- Bulk AI classification no longer expands to the whole vault (hidden bookmarks included) when the board is open with nothing selected or visible; capped batches now advance per-command on re-run instead of always restarting from the first bookmark (#70).
- The taxonomy offered to the classifier excludes the plugin's own internal `_assets` and broken-link folders, including a customized broken-folder name at every call site, not just the default (#70, #77).
- The cover body sync now only ever touches the plugin's own previously-inserted embed line, never an unrelated embed further down the note; card refresh now resyncs the body embed instead of leaving it stale after a frontmatter-only update (#78).
- Disabling the image proxy now actually stops the origin-download fallback from contacting wsrv.nl, including when the stored cover URL was already a proxied one (#79).

### Changed
- CI now runs build, lint, and the test suite on every pull request and push to `main` (#76).
- Resolved the non-breaking npm audit advisories in dev dependencies (#73).

### Docs
- Fixed stale CONTRIBUTING.md claims about CI and lint enforcement, and stale source comments describing already-shipped behavior as upcoming (#74).

## 0.1.29 — 2026-08-15

### Changed
- CI and release workflows moved to Node 24, with `actions/checkout`/`actions/setup-node` bumped to v7 (#63, #64).

## 0.1.28 — 2026-08-15

### Added
- A browser-style bookmark bar above the workspace: starred bookmarks and per-category dropdowns, off by default (#59).

### Fixed
- Deleting a bookmark now reclaims its downloaded cover from `_bookmarks/_assets/` instead of leaving it orphaned (#61).

### Docs
- Documented the local cover images feature in the README's What's new section (#57).

## 0.1.27 — 2026-08-02

### Added
- Local covers: a card's cover can be an image stored in the vault instead of a remote URL, referenced by wikilink so it survives renames and URL rot (`feat(cover)`).

### Docs
- Documented all board and command features in the README (#53).

## 0.1.26 — 2026-07-11

### Fixed
- Search text and focus now carry over from the Categories screen into the card view (#51).

## 0.1.25 — 2026-07-04

### Fixed
- Replaced fuzzy board search with substring/token matching for more predictable results (#49).

### Changed
- Release workflow actions bumped to Node 24 runtime versions (#48).

## 0.1.24 — 2026-06-17

### Added
- An optional password lock for the Hidden-bookmarks toggle (#46).

## 0.1.23 — 2026-06-16

### Added
- A hide-bookmarks toolbar toggle and matching context-menu action on the board (#44).

## 0.1.22 — 2026-06-16

### Added
- A toolbar toggle to use the note's file name as the card title instead of its frontmatter title (#42).

## 0.1.21 — 2026-06-16

### Added
- A sort control for the card grid (#40).

## 0.1.20 — 2026-06-16

### Added
- Every card now gets a fixed, uniform size per size mode (#38).

## 0.1.19 — 2026-06-16

### Added
- Card height now scales with the size setting; added a board view switch and an icon palette (#36).

## 0.1.18 — 2026-06-16

### Added
- A category landing view ahead of the card grid, with a per-category color and icon (#34).

## 0.1.17 — 2026-06-16

### Added
- Configurable card size and gap on the board toolbar (#32).

## 0.1.16 — 2026-06-16

### Added
- A visible rename/delete affordance on tag chips (#30).

## 0.1.15 — 2026-06-16

### Fixed
- The delete-button state now toggles via a CSS class instead of an inline style (#28).

## 0.1.14 — 2026-06-16

### Added
- Unified toolbar button sizing; a bulk-delete action for broken links (#26).

## 0.1.13 — 2026-06-16

### Added
- A manageable tag panel, card refresh, and smarter link checks on the board.

## 0.1.12 — 2026-06-15

### Added
- Bulk Organize commands: deduplicate, re-tag, folder-move, and clean up broken links.

### Changed
- Extracted shared tag/timeout/scanner utilities; switched to `FileManager.trashFile` and disabled a false-positive lint rule.

## 0.1.11 — 2026-06-15

### Added
- "Insert bookmark link" command and quick notes on a bookmark (#23).

## 0.1.10 — 2026-06-15

### Added
- Fuzzy board search and a "Show related" card action (#22).

### Docs
- Documented Raindrop import and the board's card menu; recorded the saved-page badge decision in ADR-001 (#20, #21).

## 0.1.9 — 2026-06-15

### Added
- Create a new category on the fly when moving a card (#19).

## 0.1.8 — 2026-06-15

### Added
- A right-click context menu for cards on the board (#18).

## 0.1.7 — 2026-06-15

### Added
- Import bookmarks straight from Raindrop via its API (#17).

## 0.1.6 — 2026-06-15

### Changed
- Release actions moved to Node 24, build to Node 22; untracked internal files and refreshed post-publish docs (#14, #15, #16).

## 0.1.5 — 2026-06-15

### Added
- Auto-refresh for the board, a first test, and better folder classification (#13).

### Docs
- Linked the Chrome Web Store listing in the READMEs; removed em dashes from the extension README (#11, #12).

## 0.1.4 — 2026-06-15

### Changed
- Community scorecard improvements: native builtins, CONTRIBUTING guide, CI release workflow (#9, #10).

## 0.1.3 — 2026-06-15

### Fixed
- Replaced the deprecated `setWarning` call with the native warning class (#8).

## 0.1.2 — 2026-06-15

### Fixed
- Cleared Obsidian community-plugin validator errors; raised `minAppVersion` to 1.7.2 (#7).

## 0.1.1 — 2026-06-15

### Changed
- Renamed the plugin id to `bookmarker` (#6).

## 0.1.0 — 2026-06-14

Initial release: capture, AI tags/folder classification, review modal, board view, organize commands, and Raindrop/Pocket/browser import.
