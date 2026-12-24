import { Editor, Notice, Plugin, setTooltip } from "obsidian";
import {
	BookmarkerSettings,
	BookmarkerSettingTab,
	DEFAULT_SETTINGS,
} from "./settings";
import { CaptureModal } from "./capture-modal";
import { captureBookmark } from "./capture";
import { isHttpUrl } from "./url-safety";
import { BOOKMARK_VIEW_TYPE, BookmarkView } from "./bookmark-view";
import { BookmarkBar } from "./bookmark-bar";
import { checkBrokenLinks } from "./link-check";
import { ImportModal } from "./import-modal";
import { fetchRaindropItems } from "./raindrop";
import { importBookmarks } from "./import-writer";
import { BookmarkSuggestModal, listBookmarkFiles } from "./bookmark-suggest";
import { deduplicateBookmarks } from "./organize-dedup";
import { cleanUpBrokenLinks } from "./organize-broken";
import { bulkRetagBookmarks, suggestFolderMoves } from "./organize-ai";
import { setLanguage, t } from "./i18n";
import { hydrateRuntimeSecrets, migrateLegacySecrets, persistedSettings } from "./secrets";

/** Raw (unprefixed) ids of every command this plugin registers. */
const COMMAND_IDS = [
	"bookmark-a-url",
	"open-bookmarks-board",
	"toggle-bookmark-bar",
	"check-broken-links",
	"organize-deduplicate",
	"organize-fix-broken-links",
	"organize-retag",
	"organize-suggest-folders",
	"import-bookmarks",
	"import-from-raindrop",
	"insert-bookmark-link",
] as const;

export default class BookmarkerPlugin extends Plugin {
	settings!: BookmarkerSettings;
	/** The browser-style top bar. A Component child, so it unloads with the plugin. */
	private bar!: BookmarkBar;
	/** Ribbon buttons kept so their tooltips can be re-translated in place. */
	private readonly ribbonEls: Array<{ el: HTMLElement; titleKey: string }> = [];

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addChild((this.bar = new BookmarkBar(this)));
		this.registerCommands();

		// One-click entry point: obsidian://bookmark?url=<encoded>
		// Fired by the companion browser extension (desktop) or an Apple Shortcut
		// (iOS/iPad Share Sheet). See ADR-001.
		this.registerObsidianProtocolHandler("bookmark", (params) => {
			const url = (params.url ?? "").trim();
			if (!isHttpUrl(url)) {
				new Notice(t("Bookmarker: obsidian://bookmark needs a valid HTTP(s) URL."));
				return;
			}
			void captureBookmark(this, url);
		});

		// Raindrop-like board: a grid of cover cards for the saved bookmarks.
		this.registerView(
			BOOKMARK_VIEW_TYPE,
			(leaf) => new BookmarkView(leaf, this),
		);
		this.ribbonEls.push(
			{
				el: this.addRibbonIcon("bookmark", t("Open bookmarks board"), () => {
					void this.openBoard();
				}),
				titleKey: "Open bookmarks board",
			},
			{
				el: this.addRibbonIcon("panel-top", t("Toggle bookmark bar"), () => {
					void this.toggleBookmarkBar();
				}),
				titleKey: "Toggle bookmark bar",
			},
		);

		this.addSettingTab(new BookmarkerSettingTab(this.app, this));
	}

	onunload(): void {}

	/** Register every palette command with its name in the active language. */
	private registerCommands(): void {
		this.addCommand({
			id: "bookmark-a-url",
			name: t("Bookmark a URL"),
			callback: async () => {
				const initialUrl = await this.readClipboardUrl();
				new CaptureModal(
					this.app,
					this,
					(url) => {
						void captureBookmark(this, url);
					},
					initialUrl,
				).open();
			},
		});

		this.addCommand({
			id: "open-bookmarks-board",
			name: t("Open bookmarks board"),
			callback: () => void this.openBoard(),
		});
		this.addCommand({
			id: "toggle-bookmark-bar",
			name: t("Toggle bookmark bar"),
			callback: () => void this.toggleBookmarkBar(),
		});
		this.addCommand({
			id: "check-broken-links",
			name: t("Check for broken links"),
			callback: () => void this.runBrokenLinkCheck(),
		});
		this.addCommand({
			id: "organize-deduplicate",
			name: t("Deduplicate bookmarks"),
			callback: () => void deduplicateBookmarks(this),
		});
		this.addCommand({
			id: "organize-fix-broken-links",
			name: t("Clean up broken links"),
			callback: () => void cleanUpBrokenLinks(this),
		});
		this.addCommand({
			id: "organize-retag",
			name: t("Bulk re-tag selected bookmarks"),
			callback: () => void bulkRetagBookmarks(this),
		});
		this.addCommand({
			id: "organize-suggest-folders",
			name: t("Suggest folder moves for selected bookmarks"),
			callback: () => void suggestFolderMoves(this),
		});
		this.addCommand({
			id: "import-bookmarks",
			name: t("Import bookmarks…"),
			callback: () => new ImportModal(this.app, this).open(),
		});
		this.addCommand({
			id: "import-from-raindrop",
			name: t("Import from Raindrop"),
			callback: () => void this.runRaindropImport(),
		});
		this.addCommand({
			id: "insert-bookmark-link",
			name: t("Insert bookmark link"),
			editorCallback: (editor: Editor) => {
				const refs = listBookmarkFiles(this.app, this.settings);
				if (refs.length === 0) {
					new Notice(t("Bookmarker: no bookmarks yet."));
					return;
				}
				new BookmarkSuggestModal(this.app, refs, (file) => {
					editor.replaceSelection(`[[${file.basename}]]`);
				}).open();
			},
		});
	}

	/**
	 * Re-apply the current language everywhere the plugin has already drawn:
	 * palette commands, ribbon tooltips, the bookmark bar, and open boards.
	 * The settings tab redraws itself from the language dropdown's handler.
	 */
	refreshLanguage(): void {
		for (const id of COMMAND_IDS) this.removeCommand(id);
		this.registerCommands();
		for (const { el, titleKey } of this.ribbonEls) {
			setTooltip(el, t(titleKey), { placement: "right" });
		}
		this.bar?.sync();
		for (const leaf of this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)) {
			if (leaf.view instanceof BookmarkView) leaf.view.refreshLanguage();
		}
	}

	/** Show or hide the top bar. The setting doubles as the open/collapsed state. */
	private async toggleBookmarkBar(): Promise<void> {
		this.settings.showBookmarkBar = !this.settings.showBookmarkBar;
		await this.saveSettings();
	}

	private async runBrokenLinkCheck(): Promise<void> {
		const notice = new Notice(t("Checking links…"), 0);
		try {
			const { checked, broken, unreachable } = await checkBrokenLinks(
				this.app,
				this.settings,
				(done, total) =>
					notice.setMessage(t("Checking links {done}/{total}…", { done, total })),
			);
			notice.hide();
			const tail = unreachable
				? t(", {count} unreachable (unchanged)", { count: unreachable })
				: "";
			new Notice(
				t("Checked {checked} bookmark(s): {broken} broken{tail}.", {
					checked,
					broken,
					tail,
				}),
			);
		} catch (error) {
			notice.hide();
			const message = error instanceof Error ? error.message : String(error);
			new Notice(t("Link check failed: {message}", { message }));
		}
	}

	private async runRaindropImport(): Promise<void> {
		const token = this.settings.raindropToken;
		if (!token) {
			new Notice(t("Bookmarker: set your Raindrop API token in settings first."));
			return;
		}
		const notice = new Notice(t("Fetching from Raindrop…"), 0);
		try {
			const items = await fetchRaindropItems(token, (count) =>
				notice.setMessage(t("Fetching from Raindrop… {count} found", { count })),
			);
			if (items.length === 0) {
				notice.hide();
				new Notice(t("Bookmarker: no bookmarks found in Raindrop."));
				return;
			}
			const { imported, skipped, failed } = await importBookmarks(
				this.app,
				this.settings,
				items,
				(done, total) =>
					notice.setMessage(t("Importing {done}/{total}…", { done, total })),
			);
			notice.hide();
			const tail = failed ? t(", {failed} failed", { failed }) : "";
			new Notice(
				t("Raindrop import: {imported} imported, {skipped} skipped{tail}.", {
					imported,
					skipped,
					tail,
				}),
			);
		} catch (error) {
			notice.hide();
			const message = error instanceof Error ? error.message : String(error);
			new Notice(t("Raindrop import failed: {message}", { message }));
		}
	}

	/**
	 * Reveal the bookmarks board, creating its leaf if needed. Optionally drill straight
	 * into one domain or one category ("" = Uncategorized, so check for undefined).
	 */
	async openBoard(filter?: { domain?: string; category?: string }): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getLeaf("tab");
			await leaf.setViewState({ type: BOOKMARK_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		if (!(leaf.view instanceof BookmarkView)) return;
		if (filter?.domain) leaf.view.filterByDomain(filter.domain);
		else if (filter?.category !== undefined) leaf.view.filterByCategory(filter.category);
	}

	async loadSettings(): Promise<void> {
		const data = (await this.loadData()) as (Partial<BookmarkerSettings> & Record<string, unknown>) | null;
		// Copy before migrating so mutating the parsed data never affects later reads.
		const raw = data ? { ...data } : null;
		// One-time migration: plaintext keys from older versions move into Obsidian's Keychain.
		const migration = raw ? migrateLegacySecrets(this.app, raw) : { changed: false, moved: 0 };
		this.settings = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
		hydrateRuntimeSecrets(this.app, this.settings);
		setLanguage(this.settings.language);
		if (migration.changed) {
			await this.saveData(persistedSettings(this.settings));
			if (migration.moved > 0) {
				new Notice(t("Bookmarker: saved API keys were moved to Obsidian's Keychain."));
			}
		}
	}

	async saveSettings(): Promise<void> {
		// persistedSettings() strips the runtime-only secret values: only Keychain IDs are saved.
		await this.saveData(persistedSettings(this.settings));
		// Covers every input the bar reads — visibility, root folder, category styles,
		// favourites cap — without threading a callback through each settings control.
		this.bar?.sync();
	}

	/** Prefill the modal when the clipboard holds an http(s) URL. Safe on mobile. */
	private async readClipboardUrl(): Promise<string> {
		try {
			const clip = (await navigator.clipboard.readText())?.trim();
			return clip && /^https?:\/\//i.test(clip) ? clip : "";
		} catch {
			// Clipboard API unavailable or permission denied — ignore.
			return "";
		}
	}
}
