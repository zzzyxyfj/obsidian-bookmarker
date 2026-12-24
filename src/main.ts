import { Editor, normalizePath, Notice, Platform, Plugin, setTooltip } from "obsidian";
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
import { ExportModal } from "./export-modal";
import { resolveExportFolder } from "./export-writer";
import { fetchRaindropItems } from "./raindrop";
import { importBookmarks } from "./import-writer";
import { BookmarkSuggestModal, listBookmarkFiles } from "./bookmark-suggest";
import { deduplicateBookmarks } from "./organize-dedup";
import { cleanUpBrokenLinks } from "./organize-broken";
import { bulkRetagBookmarks, suggestFolderMoves } from "./organize-ai";
import { setLanguage, t } from "./i18n";
import { normalizeSavedFilters } from "./saved-filters";
import { normalizeCategoryOrder } from "./category-ops";
import { loadBookmarks } from "./bookmark-data";
import { isReminderDue } from "./reading";
import {
	ensureAgentToken,
	hydrateRuntimeSecrets,
	migrateLegacySecrets,
	persistedSettings,
	rotateAgentToken,
} from "./secrets";
import { WaybackPacer } from "./api/wayback-pacer";
import { triggerWaybackSnapshot } from "./archive";
import { AgentApiService } from "./api/service";
import { AgentApiServer } from "./api/server";
import { BRIDGE_SOURCE, BRIDGE_VERSION } from "./generated/bridge-source";

export interface AgentApiStatus {
	state: "disabled" | "starting" | "running" | "error";
	port: number;
	error?: string;
	/** True on mobile / environments where the API cannot run at all. */
	desktopOnly?: boolean;
}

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
	"clean-up-empty-categories",
	"export-bookmarks",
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
	/** Runtime-only FIFO write lock shared by UI capture commits and the Agent API. */
	private writeQueue: Promise<unknown> = Promise.resolve();
	/** Best-effort Wayback pacer used by API capture jobs. */
	waybackPacer!: WaybackPacer;
	private agentApiService: AgentApiService | null = null;
	private agentApiServer: AgentApiServer | null = null;
	private agentApiStatus: AgentApiStatus = { state: "disabled", port: 27125 };
	private agentApiSyncTask: Promise<void> = Promise.resolve();
	private agentApiNoTokenNoticeShown = false;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.waybackPacer = new WaybackPacer(triggerWaybackSnapshot);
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
		void this.syncAgentApi();
		this.app.workspace.onLayoutReady(() => this.notifyDueReminders());
	}

	/** One summary Notice per plugin load when any unfinished bookmark reminder is due. */
	private notifyDueReminders(): void {
		const due = loadBookmarks(this.app, this.settings).filter(
			(item) =>
				item.reminderAt !== "" &&
				isReminderDue(item.reminderAt) &&
				item.readingStatus !== "done",
		);
		if (due.length > 0) {
			new Notice(
				t("Bookmarker: {count} bookmark reminder(s) are due.", { count: due.length }),
			);
		}
	}

	onunload(): void {
		this.agentApiService?.shutdown();
		this.waybackPacer?.clear();
		const server = this.agentApiServer;
		this.agentApiServer = null;
		this.agentApiStatus = {
			state: "disabled",
			port: this.agentApiStatus.port,
			desktopOnly: !Platform.isDesktopApp,
		};
		if (server) void server.stop().catch(() => undefined);
	}

	/** Run a vault write under the plugin-wide FIFO lock (capture commits, API mutations). */
	runWriteExclusive<T>(task: () => Promise<T>): Promise<T> {
		const run = this.writeQueue.then(task, task);
		this.writeQueue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	getAgentApiStatus(): AgentApiStatus {
		return { ...this.agentApiStatus };
	}

	/** Serialize start/stop/restart requests so rapid toggling cannot race on the port. */
	syncAgentApi(): Promise<void> {
		this.agentApiSyncTask = this.agentApiSyncTask.then(
			() => this.doSyncAgentApi(),
			() => this.doSyncAgentApi(),
		);
		return this.agentApiSyncTask;
	}

	private async doSyncAgentApi(): Promise<void> {
		const port = this.settings.agentApiPort;
		const validPort = Number.isInteger(port) && port >= 1024 && port <= 65535;
		const desktop = Platform.isDesktopApp;
		const want = desktop && this.settings.agentApiEnabled;
		if (!want) {
			await this.stopAgentServer();
			this.agentApiStatus = {
				state: "disabled",
				port: validPort ? port : 27125,
				desktopOnly: !desktop,
			};
			return;
		}
		if (!validPort) {
			await this.stopAgentServer();
			this.agentApiStatus = {
				state: "error",
				port: 27125,
				error: "port must be between 1024 and 65535",
			};
			return;
		}
		const tokenResult = ensureAgentToken(this.app);
		if (!tokenResult.token) {
			await this.stopAgentServer();
			this.agentApiStatus = {
				state: "error",
				port,
				error: tokenResult.error ?? "could not create an Agent API token in Obsidian's Keychain",
			};
			if (!this.agentApiNoTokenNoticeShown) {
				this.agentApiNoTokenNoticeShown = true;
				new Notice(
					t("Bookmarker: Agent API cannot start — {reason}", {
						reason: tokenResult.error ?? "Keychain unavailable",
					}),
				);
			}
			return;
		}
		this.agentApiNoTokenNoticeShown = false;
		if (this.agentApiServer?.running && this.agentApiServer.port === port) {
			this.agentApiServer.setToken(tokenResult.token);
			this.agentApiStatus = { state: "running", port };
			return;
		}
		await this.stopAgentServer();
		this.agentApiStatus = { state: "starting", port };
		try {
			if (!this.agentApiService) this.agentApiService = new AgentApiService(this);
			this.agentApiServer = new AgentApiServer(this.agentApiService);
			await this.agentApiServer.start(port, tokenResult.token);
			this.agentApiStatus = { state: "running", port };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.agentApiServer = null;
			this.agentApiStatus = { state: "error", port, error: message };
			new Notice(t("Bookmarker: Agent API failed to start — {message}", { message }));
		}
	}

	private async stopAgentServer(): Promise<void> {
		const server = this.agentApiServer;
		this.agentApiServer = null;
		if (server) {
			try {
				await server.stop();
			} catch {
				// ignore close errors during restart/unload
			}
		}
	}

	/** Replace the Keychain token; running servers use it immediately, old tokens get 401. */
	async rotateAgentApiToken(): Promise<{ token: string | null; error?: string }> {
		const result = rotateAgentToken(this.app);
		if (result.token && this.agentApiServer?.running) {
			this.agentApiServer.setToken(result.token);
		}
		return result;
	}

	getAgentBridgeRelativePath(): string {
		const dir = normalizePath(
			this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`,
		);
		return normalizePath(`${dir}/agent/mcp.mjs`);
	}

	async getAgentBridgeState(): Promise<{
		installed: boolean;
		installedVersion: string | null;
		embeddedVersion: string;
		available: boolean;
		relativePath: string;
	}> {
		const relativePath = this.getAgentBridgeRelativePath();
		const available = BRIDGE_SOURCE.length > 0;
		let installed = false;
		let installedVersion: string | null = null;
		try {
			const adapter = this.app.vault.adapter;
			if (await adapter.exists(relativePath)) {
				installed = true;
				const head = (await adapter.read(relativePath)).slice(0, 80);
				const m = /bookmarker-agent\s+([0-9A-Za-z.+-]+)/.exec(head);
				installedVersion = m ? m[1] : "unknown";
			}
		} catch {
			installed = false;
		}
		return { installed, installedVersion, embeddedVersion: BRIDGE_VERSION, available, relativePath };
	}

	async installAgentBridge(): Promise<{ ok: boolean; path?: string; error?: string }> {
		if (!BRIDGE_SOURCE) {
			return { ok: false, error: t("This build does not embed the bridge script yet.") };
		}
		const relativePath = this.getAgentBridgeRelativePath();
		const dir = relativePath.slice(0, relativePath.lastIndexOf("/"));
		try {
			const adapter = this.app.vault.adapter;
			try {
				await adapter.mkdir(dir);
			} catch {
				// Directory may already exist.
			}
			await adapter.write(relativePath, BRIDGE_SOURCE);
			const check = await adapter.read(relativePath);
			if (check.length !== BRIDGE_SOURCE.length) {
				return { ok: false, error: "bridge file verification failed" };
			}
			return { ok: true, path: relativePath };
		} catch (error) {
			return { ok: false, error: error instanceof Error ? error.message : String(error) };
		}
	}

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
			id: "clean-up-empty-categories",
			name: t("Clean up empty categories"),
			callback: async () => {
				const existing = this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)[0];
				if (!existing) await this.openBoard();
				const leaf = this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)[0];
				if (leaf?.view instanceof BookmarkView) leaf.view.cleanUpEmptyCategories();
			},
		});
		this.addCommand({
			id: "export-bookmarks",
			name: t("Export bookmarks…"),
			callback: () => new ExportModal(this.app, this).open(),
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

	/** Redraw open bookmark boards after the category layout setting changes. */
	refreshBookmarkBoards(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)) {
			if (leaf.view instanceof BookmarkView) leaf.view.refreshCategoryLayout();
		}
	}

	/** Redraw open bookmark boards after the item layout setting changes. */
	refreshBookmarkLayout(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)) {
			if (leaf.view instanceof BookmarkView) leaf.view.refreshDisplayMode();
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
			const { imported, moved, skipped, failed } = await importBookmarks(
				this.app,
				this.settings,
				items,
				(done, total) =>
					notice.setMessage(t("Importing {done}/{total}…", { done, total })),
				{ refileFlattened: true },
			);
			notice.hide();
			const tail = failed ? t(", {failed} failed", { failed }) : "";
			new Notice(
				t(
					"Raindrop import: {imported} imported, {moved} re-filed, {skipped} skipped{tail}.",
					{
						imported,
						moved,
						skipped,
						tail,
					},
				),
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
		this.settings.exportFolder = resolveExportFolder(this.settings.exportFolder);
		this.settings.savedFilters = normalizeSavedFilters(this.settings.savedFilters);
		this.settings.categoryOrder = normalizeCategoryOrder(this.settings.categoryOrder);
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
