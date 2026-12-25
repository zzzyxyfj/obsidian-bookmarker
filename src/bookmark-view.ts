import {
	debounce,
	getFrontMatterInfo,
	ItemView,
	Menu,
	Notice,
	normalizePath,
	TAbstractFile,
	TFile,
	TFolder,
	WorkspaceLeaf,
} from "obsidian";
import type BookmarkerPlugin from "./main";
import { CategoryStyleModal } from "./category-style-modal";
import { CategoryLayoutModal } from "./category-layout-modal";
import { CategoryPickerModal } from "./category-picker-modal";
import { findEmptyCategoryFolders } from "./category-maintenance";
import {
	effectiveLayout,
	remapCategoryPreferenceKeys,
	removeCategoryPreferenceKeys,
} from "./category-prefs";
import type { LayoutDefaults } from "./category-prefs";
import {
	canDropCategory,
	categoryLeaf,
	categoryParent,
	dropDestinationParent,
	isCategoryWithin,
	normalizeCategoryOrder,
	remapCategoryOrder,
	remapCategoryPath,
	removeCategoryBranchFromOrder,
	reorderCategorySiblings,
} from "./category-ops";
import type { CategoryDropPlacement } from "./category-ops";
import {
	BookmarkItem,
	buildCategoryTree,
	CategoryNode,
	collectExpandableCategoryPaths,
	findCategoryNode,
	isUnderRoot,
	loadBookmarks,
} from "./bookmark-data";
import { renderCategoryIcon } from "./category-icon";
import { parseWikilink, resolveCover } from "./cover";
import {
	emptyBookmarkerTrash,
	permanentlyDeleteTrashBookmarks,
	trashBookmarks,
} from "./cover-gc";
import { loadTrashItems, restoreTrashNote } from "./trash";
import type { TrashItem } from "./trash";
import { removeCover, saveCoverToVault, setCoverFromVault } from "./save-cover";
import { fetchHtml, parseMetadata } from "./metadata";
import { internalFolderPaths, readCategoryFolders, readTaxonomy } from "./taxonomy";
import { classifyBookmark } from "./classifier";
import { FolderSuggestModal } from "./folder-suggest";
import { RegenerateTagsModal } from "./regenerate-tags-modal";
import { appendNote, appendHighlight, ensureFolder, sanitizeFolderPath } from "./note-writer";
import { ReaderModal } from "./reader-modal";
import { HighlightModal } from "./highlight-modal";
import { isReminderDue, isValidReminderDate, normalizeReadingStatus } from "./reading";
import type { ReadingStatus } from "./reading";
import { AnnotateModal } from "./annotate-modal";
import { ManageTagModal } from "./manage-tag-modal";
import { changeTagEverywhere, countTagUsage } from "./tag-ops";
import { refreshBookmarkCard } from "./refresh-card";
import { openExternalUrl } from "./external";
import { BOOKMARK_DRAG_MIME, dragBookmarkPaths } from "./bookmark-dnd";
import { hashPassword, PasswordPromptModal } from "./password-modal";
import { ConfirmModal } from "./confirm-modal";
import { TextPromptModal } from "./text-prompt-modal";
import { isHttpUrl, normalizeHttpUrlInput } from "./url-safety";
import { captureBookmark } from "./capture";
import { t } from "./i18n";
import { normalizeDisplayMode } from "./settings";
import type { CategoryLayoutPreference, SavedFilter } from "./settings";
import { collectTagStats } from "./tag-suggest";
import { matchesSearchQuery, parseSearchQuery } from "./search-query";
import { extractSearchableBody, FullTextIndex } from "./fulltext";
import { snapshotMatches, upsertSavedFilter } from "./saved-filters";
import type { FilterSnapshot } from "./saved-filters";

export const BOOKMARK_VIEW_TYPE = "bookmarker-grid";
const MAX_CARD_TAGS = 4;
const MAX_RELATED = 50;
/** Default and bounds for the resizable tree sidebar width, in CSS pixels. */
export const DEFAULT_TREE_SIDEBAR_WIDTH = 240;
export const MIN_TREE_SIDEBAR_WIDTH = 160;
export const MAX_TREE_SIDEBAR_WIDTH = 560;
/** Clamp a stored or dragged tree sidebar width to sane desktop bounds. */
export function clampTreeSidebarWidth(
	value: unknown,
	maxWidth: number = MAX_TREE_SIDEBAR_WIDTH,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return DEFAULT_TREE_SIDEBAR_WIDTH;
	}
	const upper = Math.max(
		MIN_TREE_SIDEBAR_WIDTH,
		Math.min(MAX_TREE_SIDEBAR_WIDTH, maxWidth),
	);
	return Math.round(Math.min(upper, Math.max(MIN_TREE_SIDEBAR_WIDTH, value)));
}
/** Scale of the custom drag preview cloned from a bookmark card/list row. */
const BOOKMARK_DRAG_GHOST_SCALE = 0.88;

/** Raindrop-like board: a grid of cover cards for the saved bookmarks, fully interactive. */
export class BookmarkView extends ItemView {
	private readonly plugin: BookmarkerPlugin;
	private items: BookmarkItem[] = [];
	private search = "";
	private readonly fullTextIndex = new FullTextIndex();
	private fullTextReady = false;
	private fullTextBuilding: Promise<void> | null = null;
	private fullTextBuildGeneration = 0;
	/** Root folder the current full-text index was built for. */
	private fullTextRoot = "";
	private relatedTo: BookmarkItem | null = null;
	private folderFilter = "";
	private tagFilter = "";
	private domainFilter = "";
	private typeFilter = "";
	private favoritesOnly = false;
	private brokenOnly = false;
	private showHidden = false;
	private readingFilter: "all" | ReadingStatus = "all";
	private dueOnly = false;
	/** Per-session unlock for the password-gated Hidden toggle; resets on each new board. */
	private hiddenUnlocked = false;
	/** Landing shows category tiles; entering one switches to the card grid. */
	private viewMode: "categories" | "cards" = "categories";
	/** The category (folder, "" = Uncategorized) entered from a tile, else null. */
	private activeCategory: string | null = null;
	/** Whether the right pane shows Bookmarker's in-plugin Trash instead of a category. */
	private showingTrash = false;
	/** Deleted bookmarks found under `<root>/_trash`, refreshed with the bookmark scan. */
	private trashItems: TrashItem[] = [];
	/** When inside a category, whether search/filters span all bookmarks or just that category. */
	private searchScope: "global" | "category" = "category";
	/** Whether the (potentially large) tag filter panel is expanded. */
	private tagsExpanded = false;
	/** Tag panel sort order: by assignment count (default) or alphabetical. */
	private tagSort: "count" | "alpha" = "count";
	/** Paths of cards the user has ticked for a bulk Organize command. */
	private readonly selected = new Set<string>();
	private gridEl!: HTMLElement;
	private subcategoriesEl: HTMLElement | null = null;
	private treeSidebarEl: HTMLElement | null = null;
	private treeMainEl: HTMLElement | null = null;
	/** Category paths whose children are expanded in the tree sidebar. */
	private readonly expandedTree = new Set<string>();
	private treeExpandedReady = false;
	/** Category path currently being dragged in the tree sidebar, if any. */
	private draggingCategoryPath: string | null = null;
	/** Bookmark note paths currently being dragged from the grid/list, if any. */
	private draggingBookmarkPaths: string[] = [];
	/** Off-screen clone passed to DataTransfer.setDragImage while dragging a bookmark. */
	private dragGhostEl: HTMLElement | null = null;
	private savedFilterSelectEl: HTMLSelectElement | null = null;
	private addPopoverCleanup: (() => void) | null = null;
	private tagSectionEl!: HTMLElement;
	private countEl!: HTMLElement;
	private deleteBrokenBtn!: HTMLButtonElement;
	private hideSelectedBtn!: HTMLButtonElement;

	constructor(leaf: WorkspaceLeaf, plugin: BookmarkerPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return BOOKMARK_VIEW_TYPE;
	}

	getDisplayText(): string {
		return t("Bookmarks");
	}

	getIcon(): string {
		return "bookmark";
	}

	async onOpen(): Promise<void> {
		this.rebuild();
		void this.ensureFullTextIndex();

		// Keep the board live. metadataCache "changed" fires once a file's
		// frontmatter is parsed, so a freshly saved bookmark appears on its own,
		// no manual refresh or app reload. Create/delete/rename cover the rest.
		const refresh = debounce(() => this.refreshData(), 300);
		this.registerEvent(
			this.app.metadataCache.on("changed", (file) => {
				if (this.isUnderRoot(file.path)) refresh();
			}),
		);
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (
					this.isUnderRoot(file.path) &&
					file instanceof TFile &&
					file.extension === "md"
				) {
					void this.updateFullTextFile(file);
				}
			}),
		);
		this.registerEvent(
			this.app.vault.on("create", (file) => {
				if (this.isUnderRoot(file.path)) {
					refresh();
					if (file instanceof TFile && file.extension === "md") {
						void this.updateFullTextFile(file);
					}
				}
			}),
		);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (this.isUnderRoot(file.path)) {
					refresh();
					void this.removeFullTextPath(file.path);
				}
			}),
		);
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (this.isUnderRoot(file.path) || this.isUnderRoot(oldPath)) {
					refresh();
					void this.renameFullTextPath(file, oldPath);
				}
			}),
		);
	}

	/** True when a path is the root folder or sits under it. */
	private isUnderRoot(path: string): boolean {
		return isUnderRoot(path, this.plugin.settings.rootFolder);
	}

	/** True when the board uses the Raindrop-style category tree sidebar. */
	private isTreeMode(): boolean {
		return this.plugin.settings.categoryViewMode === "tree";
	}

	/** Global layout defaults inherited by categories. */
	private layoutDefaults(): LayoutDefaults {
		return {
			displayMode: normalizeDisplayMode(this.plugin.settings.displayMode),
			sortMode: this.plugin.settings.sortMode,
			cardSize: this.plugin.settings.cardSize,
		};
	}

	/** Effective layout for the active category (null = All bookmarks). */
	private effectiveLayout(): LayoutDefaults {
		return effectiveLayout(
			this.plugin.settings.categoryPreferences ?? {},
			this.activeCategory,
			this.layoutDefaults(),
		);
	}

	/** How bookmark items are laid out; invalid stored values fall back to cards. */
	private displayMode(): "cards" | "list" | "headlines" {
		return this.effectiveLayout().displayMode;
	}

	/**
	 * Write a layout override for the active category, or the global default when
	 * viewing All bookmarks (activeCategory === null).
	 */
	private setCategoryPreference<K extends keyof CategoryLayoutPreference>(
		key: K,
		value: CategoryLayoutPreference[K] | undefined,
	): void {
		if (this.activeCategory === null) {
			if (key === "displayMode") {
				this.plugin.settings.displayMode = normalizeDisplayMode(value);
			} else if (key === "sortMode") {
				const mode = value;
				this.plugin.settings.sortMode =
					mode === "modified" || mode === "az" || mode === "za" ? mode : "added";
			} else if (key === "cardSize") {
				const size = value;
				this.plugin.settings.cardSize =
					size === "small" || size === "large" ? size : "medium";
			}
		} else {
			const prefs = (this.plugin.settings.categoryPreferences ??= {});
			const current: CategoryLayoutPreference = {
				...(prefs[this.activeCategory] ?? {}),
			};
			if (value === undefined) delete current[key];
			else current[key] = value;
			if (Object.keys(current).length === 0) delete prefs[this.activeCategory];
			else prefs[this.activeCategory] = current;
		}
		void this.plugin.saveSettings();
	}

	/** Re-scan the vault and redraw the grid, keeping the toolbar, filters, and selection. */
	private refreshData(): void {
		// Selection persists across background vault events; it is cleared only on an
		// explicit rebuild (Refresh button, filter/domain/related change). Stale paths
		// are harmless: getSelectedFiles() resolves against the current item set.
		this.loadBookmarks();
		// Leave related mode if its source bookmark was deleted.
		const related = this.relatedTo;
		if (related && !this.items.some((i) => i.file.path === related.file.path)) {
			this.relatedTo = null;
			this.rebuild();
			return;
		}
		if (this.showingTrash) {
			if (this.isTreeMode()) {
				if (this.treeSidebarEl?.isConnected && this.treeMainEl?.isConnected) {
					this.renderTreeSidebar();
					this.renderTreeMain();
				} else {
					this.rebuild();
				}
			} else {
				this.rebuild();
			}
			return;
		}
		if (this.isTreeMode()) {
			if (this.treeSidebarEl?.isConnected && this.treeMainEl?.isConnected) {
				this.renderTreeSidebar();
				this.renderGrid();
			} else {
				this.rebuild();
			}
			return;
		}
		// Category landing has no grid/selection to preserve; redraw it in place.
		if (this.viewMode === "categories" && !this.domainFilter && !this.relatedTo) {
			this.contentEl.empty();
			this.contentEl.addClass("bookmarker-board");
			this.subcategoriesEl = null;
			this.renderCategories();
			return;
		}
		this.renderGrid();
	}

	async onClose(): Promise<void> {
		this.addPopoverCleanup?.();
		this.addPopoverCleanup = null;
		this.fullTextIndex.clear();
		this.fullTextReady = false;
		this.fullTextBuilding = null;
		this.fullTextBuildGeneration++;
		this.contentEl.empty();
	}

	/** Redraw with the newly selected interface language (called by the plugin). */
	refreshLanguage(): void {
		// WorkspaceLeaf.updateHeader() is not in the public typings but refreshes the tab title.
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.rebuild();
	}

	/** Redraw after the category navigation setting changes to cards or tree. */
	refreshCategoryLayout(): void {
		this.showingTrash = false;
		this.viewMode = "categories";
		this.rebuild();
	}

	/** Redraw after the item layout setting changes, keeping current category and filters. */
	refreshDisplayMode(): void {
		this.rebuild();
	}

	/** Filter the board to a single domain (www-insensitive) and redraw. */
	filterByDomain(domain: string): void {
		this.showingTrash = false;
		this.domainFilter = domain.toLowerCase().replace(/^www\./, "");
		this.viewMode = "cards";
		this.rebuild();
	}

	/** Drill into one category ("" = Uncategorized) and redraw, as clicking its tile does. */
	filterByCategory(category: string): void {
		this.showingTrash = false;
		this.activeCategory = category;
		this.searchScope = "category";
		this.domainFilter = "";
		this.relatedTo = null;
		this.search = "";
		this.viewMode = "cards";
		this.rebuild();
	}

	/** Snapshot of the search box and filter controls stored in a saved filter. */
	private filterSnapshot(): FilterSnapshot {
		return {
			search: this.search,
			folderFilter: this.folderFilter,
			tagFilter: this.tagFilter,
			domainFilter: this.domainFilter,
			typeFilter: this.typeFilter,
			favoritesOnly: this.favoritesOnly,
			brokenOnly: this.brokenOnly,
			showHidden: this.showHidden,
		};
	}

	/** First saved preset exactly matching the current search/filter state, if any. */
	private matchingSavedFilter(): SavedFilter | undefined {
		const snapshot = this.filterSnapshot();
		return this.plugin.settings.savedFilters.find((filter) =>
			snapshotMatches(filter, snapshot),
		);
	}

	/**
	 * Keep the toolbar dropdown in sync with the current filter state without a
	 * full rebuild: highlight the matching preset and show/hide the delete option.
	 */
	private syncSavedFilterSelect(): void {
		const sel = this.savedFilterSelectEl;
		if (!sel) return;
		const matching = this.matchingSavedFilter();
		let deleteOption = sel.querySelector<HTMLOptionElement>('option[value="__delete__"]');
		if (matching) {
			if (!deleteOption) {
				deleteOption = sel.createEl("option", {
					value: "__delete__",
					text: t("Delete saved filter"),
				});
			}
			sel.value = matching.id;
		} else {
			deleteOption?.remove();
			sel.value = "";
		}
	}

	/** Ask for the Hidden password before running `onUnlocked` (when a lock is set). */
	private requestUnlockHidden(onUnlocked: () => void): void {
		const lockHash = this.plugin.settings.hiddenLockHash;
		if (!lockHash) {
			onUnlocked();
			return;
		}
		new PasswordPromptModal(this.app, (entered) => {
			void (async () => {
				try {
					if ((await hashPassword(entered)) !== lockHash) {
						new Notice(t("Incorrect password."));
						return;
					}
					this.hiddenUnlocked = true;
					onUnlocked();
				} catch {
					new Notice(t("Could not verify password."));
				}
			})();
		}).open();
	}

	/** Apply a saved preset, keeping the current category, search scope and layout. */
	private applySavedFilter(filter: SavedFilter): void {
		const apply = (): void => {
			this.search = filter.search;
			this.folderFilter = filter.folderFilter;
			this.tagFilter = filter.tagFilter;
			this.domainFilter = filter.domainFilter;
			this.typeFilter = filter.typeFilter;
			this.favoritesOnly = filter.favoritesOnly;
			this.brokenOnly = filter.brokenOnly;
			this.showHidden = filter.showHidden;
			this.rebuild();
		};
		if (
			filter.showHidden &&
			this.plugin.settings.hiddenLockHash &&
			!this.hiddenUnlocked
		) {
			// Revert the dropdown to the current state until the unlock succeeds.
			this.syncSavedFilterSelect();
			this.requestUnlockHidden(apply);
			return;
		}
		apply();
	}

	private promptSaveFilter(): void {
		new TextPromptModal(this.app, {
			title: t("Save current filter"),
			placeholder: t("Filter name"),
			onSubmit: (name) => {
				void (async () => {
					this.plugin.settings.savedFilters = upsertSavedFilter(
						this.plugin.settings.savedFilters,
						name,
						this.filterSnapshot(),
					);
					await this.plugin.saveSettings();
					this.rebuild();
				})();
			},
		}).open();
	}

	private async onSavedFilterChange(value: string): Promise<void> {
		if (value === "__delete__") {
			const match = this.matchingSavedFilter();
			if (match) {
				this.plugin.settings.savedFilters = this.plugin.settings.savedFilters.filter(
					(filter) => filter.id !== match.id,
				);
				await this.plugin.saveSettings();
				new Notice(t("Saved filter deleted."));
			}
			this.rebuild();
			return;
		}
		const filter = this.plugin.settings.savedFilters.find((f) => f.id === value);
		if (filter) {
			this.applySavedFilter(filter);
			return;
		}
		this.rebuild();
	}

	/** Files of the cards the user has selected (resolved against the current set). */
	getSelectedFiles(): TFile[] {
		return this.items.filter((i) => this.selected.has(i.file.path)).map((i) => i.file);
	}

	/** Files currently visible under the active filters/search. */
	getVisibleFiles(): TFile[] {
		return this.filtered().map((i) => i.file);
	}

	/** Full rebuild: re-scan the vault and redraw the active view (categories, cards, or tree). */
	private rebuild(): void {
		this.addPopoverCleanup?.();
		this.addPopoverCleanup = null;
		this.selected.clear();
		this.contentEl.empty();
		this.contentEl.addClass("bookmarker-board");
		this.subcategoriesEl = null;
		this.treeSidebarEl = null;
		this.treeMainEl = null;
		this.savedFilterSelectEl = null;
		this.loadBookmarks();
		if (this.isTreeMode()) {
			this.renderTreeLayout();
			return;
		}
		if (this.showingTrash) {
			this.renderTrashView(this.contentEl, true);
			return;
		}
		// Domain/related drilldowns are inherently card views; force cards mode for them.
		if (this.viewMode === "categories" && !this.domainFilter && !this.relatedTo) {
			this.renderCategories();
			return;
		}
		this.renderToolbar(this.contentEl);
		this.subcategoriesEl = this.contentEl.createDiv({
			cls: "bookmarker-subcategories bookmarker-hidden",
		});
		this.gridEl = this.contentEl.createDiv({ cls: this.itemsContainerClass() });
		if (this.displayMode() === "cards") this.applyCardSize();
		this.renderGrid();
	}

	/** Raindrop-style board: persistent category tree sidebar + toolbar/cards on the right. */
	private renderTreeLayout(): void {
		const layout = this.contentEl.createDiv({ cls: "bookmarker-tree-layout" });
		const sidebar = layout.createDiv({ cls: "bookmarker-tree-sidebar" });
		this.treeSidebarEl = sidebar;
		const resizer = layout.createDiv({
			cls: "bookmarker-tree-resizer",
			attr: {
				role: "separator",
				tabindex: "0",
				"aria-orientation": "vertical",
				"aria-label": t("Resize sidebar"),
				"aria-valuemin": String(MIN_TREE_SIDEBAR_WIDTH),
				"aria-valuemax": String(MAX_TREE_SIDEBAR_WIDTH),
				title: t("Resize sidebar"),
			},
		});
		this.bindTreeSidebarResizer(layout, sidebar, resizer);
		const main = layout.createDiv({ cls: "bookmarker-tree-main" });
		this.treeMainEl = main;
		this.renderTreeSidebar();
		this.renderTreeMain();
	}

	/** Drag (or arrow-key) the divider between tree sidebar and board; double-click resets. */
	private bindTreeSidebarResizer(
		layout: HTMLElement,
		sidebar: HTMLElement,
		resizer: HTMLElement,
	): void {
		const doc = resizer.ownerDocument;
		const win = doc.defaultView ?? window;
		const maxWidthNow = (): number => {
			const layoutWidth = layout.getBoundingClientRect().width;
			return layoutWidth > 0 ? layoutWidth - 280 : MAX_TREE_SIDEBAR_WIDTH;
		};
		const writeWidth = (width: number, maxWidth: number): number => {
			const next = clampTreeSidebarWidth(width, maxWidth);
			layout.setCssProps({ "--bm-tree-sidebar-w": `${next}px` });
			return next;
		};
		const setWidth = (width: number): number => {
			const next = writeWidth(width, maxWidthNow());
			resizer.setAttribute("aria-valuenow", String(next));
			this.plugin.settings.treeSidebarWidth = next;
			return next;
		};
		setWidth(clampTreeSidebarWidth(this.plugin.settings.treeSidebarWidth));

		resizer.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			const pointerId = event.pointerId;
			const startX = event.clientX;
			const startWidth = sidebar.getBoundingClientRect().width;
			const maxWidth = maxWidthNow();
			let pendingWidth = startWidth;
			let frame = 0;
			let changed = false;
			resizer.addClass("is-dragging");
			doc.body.classList.add("bookmarker-col-resizing");
			try {
				resizer.setPointerCapture(pointerId);
			} catch {
				// Pointer capture is best-effort; document listeners still track the drag.
			}

			const flush = (): void => {
				frame = 0;
				const next = writeWidth(pendingWidth, maxWidth);
				if (next !== this.plugin.settings.treeSidebarWidth) {
					this.plugin.settings.treeSidebarWidth = next;
					changed = true;
				}
			};
			const onMove = (moveEvent: PointerEvent): void => {
				if (moveEvent.pointerId !== pointerId) return;
				const next = startWidth + moveEvent.clientX - startX;
				if (next === pendingWidth) return;
				pendingWidth = next;
				// Coalesce high-rate pointer events into one width update per frame.
				if (frame === 0) frame = win.requestAnimationFrame(flush);
			};
			const onEnd = (endEvent: PointerEvent): void => {
				if (endEvent.pointerId !== pointerId) return;
				if (frame !== 0) {
					win.cancelAnimationFrame(frame);
					frame = 0;
					flush();
				}
				resizer.setAttribute(
					"aria-valuenow",
					String(clampTreeSidebarWidth(this.plugin.settings.treeSidebarWidth)),
				);
				resizer.removeClass("is-dragging");
				doc.body.classList.remove("bookmarker-col-resizing");
				doc.removeEventListener("pointermove", onMove, true);
				doc.removeEventListener("pointerup", onEnd, true);
				doc.removeEventListener("pointercancel", onEnd, true);
				try {
					resizer.releasePointerCapture(pointerId);
				} catch {
					// Already released.
				}
				if (changed) void this.plugin.saveSettings();
			};
			doc.addEventListener("pointermove", onMove, true);
			doc.addEventListener("pointerup", onEnd, true);
			doc.addEventListener("pointercancel", onEnd, true);
		});

		resizer.addEventListener("dblclick", () => {
			setWidth(DEFAULT_TREE_SIDEBAR_WIDTH);
			void this.plugin.saveSettings();
		});

		resizer.addEventListener("keydown", (event) => {
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
			event.preventDefault();
			const current = clampTreeSidebarWidth(this.plugin.settings.treeSidebarWidth);
			const step = event.shiftKey ? 48 : 16;
			setWidth(event.key === "ArrowLeft" ? current - step : current + step);
			void this.plugin.saveSettings();
		});
	}

	/** Rebuild everything on the right of the tree sidebar (e.g. after selecting a node). */
	private renderTreeMain(): void {
		const main = this.treeMainEl;
		if (!main) return;
		main.empty();
		if (this.showingTrash) {
			this.renderTrashView(main, false);
			return;
		}
		this.renderToolbar(main);
		this.subcategoriesEl = null;
		this.gridEl = main.createDiv({ cls: this.itemsContainerClass() });
		if (this.displayMode() === "cards") this.applyCardSize();
		this.renderGrid();
	}

	private ensureTreeExpanded(tree: CategoryNode[]): void {
		if (this.treeExpandedReady) return;
		const walk = (nodes: CategoryNode[]): void => {
			for (const node of nodes) {
				if (node.children.length > 0) this.expandedTree.add(node.path);
				walk(node.children);
			}
		};
		walk(tree);
		this.treeExpandedReady = true;
	}

	private renderTreeSidebar(): void {
		const sidebar = this.treeSidebarEl;
		if (!sidebar) return;
		const scrollTop = sidebar.scrollTop;
		sidebar.empty();

		const visible = visibleItems(this.items, this.showHidden);
		const tree = this.categoryTree();
		this.ensureTreeExpanded(tree);
		const named = tree.filter((node) => node.path !== "");
		const uncategorized = tree.find((node) => node.path === "");
		const expandablePaths = collectExpandableCategoryPaths(tree);

		// Virtual rows at the top, like Raindrop's All bookmarks / Unsorted.
		this.renderTreeRow(sidebar, {
			label: t("All bookmarks"),
			count: visible.length,
			depth: 0,
			icon: "library",
			active: this.activeCategory === null && !this.showingTrash,
			onSelect: () => this.selectTreeCategory(null),
		});
		this.renderTreeRow(sidebar, {
			label: t("Uncategorized"),
			count: uncategorized?.directCount ?? 0,
			depth: 0,
			icon: "inbox",
			active: this.activeCategory === "" && !this.showingTrash,
			onSelect: () => this.selectTreeCategory(""),
			dropCategoryPath: "",
		});
		this.renderTreeRow(sidebar, {
			label: t("Trash"),
			count: this.trashItems.length,
			depth: 0,
			icon: "trash-2",
			active: this.showingTrash,
			onSelect: () => this.showTrash(),
			onMenu: (event) => this.showTrashMenu(event),
		});
		const actions = sidebar.createDiv({ cls: "bookmarker-tree-actions" });
		const newCategory = actions.createEl("button", {
			cls: "bookmarker-tree-action bookmarker-tree-action-primary",
			text: `＋ ${t("New category")}`,
			attr: { type: "button", title: t("New category") },
		});
		newCategory.addEventListener("click", () => this.promptCreateCategory(""));
		if (expandablePaths.length > 0) {
			const expandAll = actions.createEl("button", {
				cls: "bookmarker-tree-action",
				text: t("Expand all"),
				attr: { type: "button" },
			});
			expandAll.addEventListener("click", () => {
				for (const path of expandablePaths) this.expandedTree.add(path);
				this.renderTreeSidebar();
			});
			const collapseAll = actions.createEl("button", {
				cls: "bookmarker-tree-action",
				text: t("Collapse all"),
				attr: { type: "button" },
			});
			collapseAll.addEventListener("click", () => {
				this.expandedTree.clear();
				this.renderTreeSidebar();
			});
		}
		if (named.length > 0) sidebar.createDiv({ cls: "bookmarker-tree-separator" });
		for (const node of named) this.renderTreeNode(sidebar, node, 0);

		if (this.emptyCategoryFolders().length > 0) {
			const cleanup = sidebar.createEl("button", {
				cls: "bookmarker-tree-cleanup",
				text: t("Clean up empty categories"),
				attr: { type: "button" },
			});
			cleanup.addEventListener("click", () => this.cleanUpEmptyCategories());
		}

		// Right-clicking blank space in the tree creates a top-level category.
		sidebar.oncontextmenu = (event: MouseEvent) => {
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest(".bookmarker-tree-row, .bookmarker-tree-actions, .bookmarker-tree-cleanup")
			) {
				return;
			}
			event.preventDefault();
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle(t("New category"))
					.setIcon("folder-plus")
					.onClick(() => this.promptCreateCategory("")),
			);
			menu.showAtMouseEvent(event);
		};

		sidebar.scrollTop = scrollTop;
	}

	private renderTreeNode(container: HTMLElement, node: CategoryNode, depth: number): void {
		const hasChildren = node.children.length > 0;
		const expanded = !hasChildren || this.expandedTree.has(node.path);
		const style = this.plugin.settings.categoryStyles[node.path];
		const row = this.renderTreeRow(container, {
			label: node.name || t("Uncategorized"),
			count: node.directCount,
			depth,
			icon: style?.icon || "folder",
			color: style?.color,
			active: this.activeCategory === node.path,
			hasChildren,
			expanded,
			dropCategoryPath: node.path,
			onAdd: () => this.promptCreateCategory(node.path),
			onToggle: () => {
				if (this.expandedTree.has(node.path)) this.expandedTree.delete(node.path);
				else this.expandedTree.add(node.path);
				this.renderTreeSidebar();
			},
			onSelect: () => this.selectTreeCategory(node.path),
			onMenu: (event) => this.showCategoryMenu(event, node),
		});
		this.bindTreeDragEvents(row, node);
		if (hasChildren && expanded) {
			for (const child of node.children) this.renderTreeNode(container, child, depth + 1);
		}
	}

	private renderTreeRow(
		container: HTMLElement,
		opts: {
			label: string;
			count: number;
			depth: number;
			icon: string;
			color?: string;
			active: boolean;
			hasChildren?: boolean;
			expanded?: boolean;
			onToggle?: () => void;
			onSelect: () => void;
			onMenu?: (event: MouseEvent) => void;
			onAdd?: () => void;
			/** Relative category path that accepts dragged bookmarks; "" is the root. Omit for non-targets. */
			dropCategoryPath?: string;
		},
	): HTMLElement {
		const row = container.createEl("button", {
			cls: "bookmarker-tree-row",
			attr: { type: "button" },
		});
		row.setCssProps({ "--bm-tree-depth": String(opts.depth) });
		if (opts.color) row.setCssProps({ "--bm-cat-color": opts.color });
		if (opts.active) row.addClass("is-active");

		const caret = row.createSpan({ cls: "bookmarker-tree-caret" });
		if (opts.hasChildren) {
			caret.setText(opts.expanded ? "▾" : "▸");
			caret.addEventListener("click", (event) => {
				event.stopPropagation();
				opts.onToggle?.();
			});
		}
		const iconEl = row.createSpan({ cls: "bookmarker-tree-icon" });
		renderCategoryIcon(iconEl, opts.icon);
		row.createSpan({
			cls: "bookmarker-tree-label",
			text: opts.label,
			attr: { title: opts.label },
		});
		row.createSpan({ cls: "bookmarker-tree-count", text: String(opts.count) });
		if (opts.onAdd) {
			const addLabel = t("New subcategory");
			const add = row.createSpan({
				cls: "bookmarker-tree-add",
				text: "+",
				attr: { "aria-label": addLabel, title: addLabel },
			});
			add.addEventListener("click", (event) => {
				event.stopPropagation();
				opts.onAdd?.();
			});
		}
		if (opts.onMenu) {
			const moreLabel = t("More actions");
			const more = row.createSpan({
				cls: "bookmarker-tree-more",
				text: "⋯",
				attr: { "aria-label": moreLabel, title: moreLabel },
			});
			more.addEventListener("click", (event) => {
				event.stopPropagation();
				opts.onMenu?.(event);
			});
			row.addEventListener("contextmenu", (event) => {
				event.preventDefault();
				opts.onMenu?.(event);
			});
		}
		row.addEventListener("click", () => opts.onSelect());
		if (opts.dropCategoryPath !== undefined) {
			this.bindBookmarkDropTarget(row, opts.dropCategoryPath);
		}
		return row;
	}

	/** Drop placement from the pointer position within the row: top/bottom quarters vs middle. */
	private treeDropPlacement(row: HTMLElement, clientY: number): CategoryDropPlacement {
		const rect = row.getBoundingClientRect();
		const ratio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
		return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
	}

	private clearTreeDropIndicators(): void {
		const sidebar = this.treeSidebarEl;
		if (!sidebar) return;
		sidebar.querySelectorAll(".bookmarker-tree-row").forEach((el) => {
			el.removeClass("bookmarker-drop-before");
			el.removeClass("bookmarker-drop-after");
			el.removeClass("bookmarker-drop-inside");
		});
	}

	private clearTreeDropState(): void {
		this.draggingCategoryPath = null;
		const sidebar = this.treeSidebarEl;
		if (!sidebar) return;
		sidebar.querySelectorAll(".bookmarker-tree-row").forEach((el) => {
			el.removeClass("is-dragging");
		});
		this.clearTreeDropIndicators();
	}

	/** Whether a tree drop is structurally valid AND does not collide with an existing folder. */
	private isTreeDropAllowed(
		sourcePath: string,
		targetPath: string,
		placement: CategoryDropPlacement,
	): boolean {
		if (!canDropCategory(sourcePath, targetPath, placement)) return false;
		const sourceParent = categoryParent(sourcePath);
		const destParent = dropDestinationParent(sourcePath, targetPath, placement);
		if (destParent === sourceParent && placement !== "inside") return true;
		const newPath = destParent
			? `${destParent}/${categoryLeaf(sourcePath)}`
			: categoryLeaf(sourcePath);
		if (newPath === sourcePath) return false;
		const root = normalizePath(this.plugin.settings.rootFolder);
		return !this.app.vault.getAbstractFileByPath(normalizePath(`${root}/${newPath}`));
	}

	private bindTreeDragEvents(row: HTMLElement, node: CategoryNode): void {
		row.setAttr("draggable", "true");

		row.addEventListener("dragstart", (event) => {
			this.draggingCategoryPath = node.path;
			const dt = event.dataTransfer;
			if (dt) {
				dt.setData("text/plain", node.path);
				dt.effectAllowed = "move";
			}
			row.addClass("is-dragging");
		});

		row.addEventListener("dragend", () => this.clearTreeDropState());

		row.addEventListener("dragleave", (event) => {
			const related = event.relatedTarget;
			if (related instanceof Node && row.contains(related)) return;
			row.removeClass("bookmarker-drop-before");
			row.removeClass("bookmarker-drop-after");
			row.removeClass("bookmarker-drop-inside");
		});

		row.addEventListener("dragover", (event) => {
			// A dragged bookmark card handled this first; keep its highlight.
			if (event.defaultPrevented) return;
			const source = this.draggingCategoryPath;
			if (!source) return;
			const placement = this.treeDropPlacement(row, event.clientY);
			if (!this.isTreeDropAllowed(source, node.path, placement)) {
				row.removeClass("bookmarker-drop-before");
				row.removeClass("bookmarker-drop-after");
				row.removeClass("bookmarker-drop-inside");
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
			this.clearTreeDropIndicators();
			row.addClass(`bookmarker-drop-${placement}`);
		});

		row.addEventListener("drop", (event) => {
			if (event.defaultPrevented) return;
			event.preventDefault();
			event.stopPropagation();
			const source = this.draggingCategoryPath;
			const placement = this.treeDropPlacement(row, event.clientY);
			this.clearTreeDropState();
			if (!source) return;
			if (!this.isTreeDropAllowed(source, node.path, placement)) return;
			void this.handleCategoryDrop(source, node.path, placement);
		});
	}

	private clearBookmarkDragState(): void {
		this.draggingBookmarkPaths = [];
		if (this.dragGhostEl) {
			this.dragGhostEl.remove();
			this.dragGhostEl = null;
		}
		this.clearTreeDropIndicators();
	}

	/** Whether a dragged bookmark would actually change folder when dropped on `categoryPath`. */
	private isBookmarkDropAllowed(categoryPath: string): boolean {
		if (this.draggingBookmarkPaths.length === 0) return false;
		const root = normalizePath(this.plugin.settings.rootFolder);
		const targetDir = categoryPath ? normalizePath(`${root}/${categoryPath}`) : root;
		const dragged = new Set(this.draggingBookmarkPaths);
		return this.items.some(
			(item) =>
				dragged.has(item.file.path) &&
				normalizePath(item.file.parent?.path ?? "") !== targetDir,
		);
	}

	/** Accept dragged bookmark cards/rows on a folder row ("" = Uncategorized root). */
	private bindBookmarkDropTarget(row: HTMLElement, categoryPath: string): void {
		row.addEventListener("dragover", (event) => {
			if (this.draggingBookmarkPaths.length === 0) return;
			if (!this.isBookmarkDropAllowed(categoryPath)) return;
			event.preventDefault();
			event.stopPropagation();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
			this.clearTreeDropIndicators();
			row.addClass("bookmarker-drop-inside");
		});

		row.addEventListener("dragleave", (event) => {
			const related = event.relatedTarget;
			if (related instanceof Node && row.contains(related)) return;
			row.removeClass("bookmarker-drop-inside");
		});

		row.addEventListener("drop", (event) => {
			if (this.draggingBookmarkPaths.length === 0) return;
			if (!this.isBookmarkDropAllowed(categoryPath)) return;
			event.preventDefault();
			event.stopPropagation();
			const paths = [...this.draggingBookmarkPaths];
			this.clearBookmarkDragState();
			void this.moveBookmarkPathsToCategory(paths, categoryPath);
		});
	}

	/** Build a visibly smaller off-screen clone for DataTransfer.setDragImage. */
	private buildBookmarkDragGhost(
		el: HTMLElement,
		event: DragEvent,
	): { element: HTMLElement; offsetX: number; offsetY: number } | null {
		const doc = activeDocument;
		if (!doc) return null;
		const rect = el.getBoundingClientRect();
		if (rect.width < 2 || rect.height < 2) return null;
		const scale = BOOKMARK_DRAG_GHOST_SCALE;
		const width = Math.max(1, Math.round(rect.width * scale));
		const height = Math.max(1, Math.round(rect.height * scale));
		const clone = el.cloneNode(true) as HTMLElement;
		clone.removeClass("is-dragging");
		clone.addClass("bookmarker-drag-ghost");
		clone.removeAttribute("draggable");
		clone.removeAttribute("id");
		clone.querySelectorAll("img").forEach((img) => img.removeAttribute("loading"));
		clone.setCssProps({
			width: `${rect.width}px`,
			height: `${rect.height}px`,
			transform: `scale(${scale})`,
		});
		const wrapper = doc.createElement("div");
		wrapper.className = "bookmarker-drag-ghost-wrapper";
		wrapper.setCssProps({ width: `${width}px`, height: `${height}px` });
		wrapper.appendChild(clone);
		doc.body.appendChild(wrapper);
		this.dragGhostEl = wrapper;
		const rawX = (event.clientX - rect.left) * scale;
		const rawY = (event.clientY - rect.top) * scale;
		return {
			element: wrapper,
			offsetX: Math.max(0, Math.min(width - 1, Math.round(rawX))),
			offsetY: Math.max(0, Math.min(height - 1, Math.round(rawY))),
		};
	}

	/** Make a card/list/headline row draggable onto tree categories. */
	private bindBookmarkDrag(el: HTMLElement, item: BookmarkItem): void {
		el.setAttr("draggable", "true");
		el.addEventListener("dragstart", (event) => {
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest(
					"input, textarea, button, a, .bookmarker-card-star, .bookmarker-list-star, .bookmarker-headline-star",
				)
			) {
				event.preventDefault();
				return;
			}
			const known = new Set(this.items.map((i) => i.file.path));
			const paths = dragBookmarkPaths(item.file.path, this.selected).filter((path) =>
				known.has(path),
			);
			if (paths.length === 0) paths.push(item.file.path);
			this.draggingBookmarkPaths = paths;
			el.addClass("is-dragging");
			const dt = event.dataTransfer;
			if (dt) {
				dt.effectAllowed = "move";
				dt.setData(BOOKMARK_DRAG_MIME, JSON.stringify(paths));
				dt.setData(
					"text/plain",
					paths.length > 1 ? `${paths.length} bookmarks` : item.title,
				);
				const ghost = this.buildBookmarkDragGhost(el, event);
				if (ghost) dt.setDragImage(ghost.element, ghost.offsetX, ghost.offsetY);
			}
			event.stopPropagation();
		});
		el.addEventListener("dragend", () => {
			el.removeClass("is-dragging");
			this.clearBookmarkDragState();
		});
	}

	/** Move dragged bookmarks into a category folder ("" = root / Uncategorized). */
	private async moveBookmarkPathsToCategory(paths: string[], rel: string): Promise<void> {
		const wanted = new Set(paths);
		const dragged = this.items.filter((item) => wanted.has(item.file.path));
		if (dragged.length === 0) return;
		const root = normalizePath(this.plugin.settings.rootFolder);
		const cleanRel = sanitizeFolderPath(rel);
		const targetDir = cleanRel ? normalizePath(`${root}/${cleanRel}`) : root;
		const folderLabel = cleanRel || t("Uncategorized");
		let moved = 0;
		let firstError = "";
		try {
			await ensureFolder(this.app, targetDir);
			const targetFolder = this.app.vault.getAbstractFileByPath(targetDir);
			if (!(targetFolder instanceof TFolder)) {
				throw new Error(t("Folder not found: {path}", { path: folderLabel }));
			}
			for (const item of dragged) {
				if (normalizePath(item.file.parent?.path ?? "") === targetDir) continue;
				const oldPath = item.file.path;
				const dest = this.uniqueTargetFilePath(targetFolder, item.file);
				if (dest === oldPath) continue;
				try {
					await this.app.fileManager.renameFile(item.file, dest);
					this.selected.delete(oldPath);
					moved++;
				} catch (error) {
					if (!firstError) {
						firstError = error instanceof Error ? error.message : String(error);
					}
				}
			}
		} catch (error) {
			if (!firstError) {
				firstError = error instanceof Error ? error.message : String(error);
			}
		}
		if (moved > 0) {
			new Notice(
				t("Moved {count} bookmark(s) to {folder}.", {
					count: moved,
					folder: folderLabel,
				}),
			);
		}
		if (firstError) {
			new Notice(t("Move failed: {msg}", { msg: firstError }));
		}
	}

	private siblingPathsInTree(parentPath: string): string[] {
		const tree = this.categoryTree();
		if (!parentPath) {
			return tree.filter((node) => node.path !== "").map((node) => node.path);
		}
		const parent = findCategoryNode(tree, parentPath);
		if (!parent) return [];
		return parent.children.filter((node) => node.path !== "").map((node) => node.path);
	}

	private namedCategoryPaths(tree: CategoryNode[]): string[] {
		const out: string[] = [];
		const walk = (nodes: CategoryNode[]): void => {
			for (const node of nodes) {
				if (node.path !== "") out.push(node.path);
				walk(node.children);
			}
		};
		walk(tree);
		return out;
	}

	/** Same-parent sibling reorder triggered by drag or the Move up/down menu items. */
	private async reorderCategorySibling(
		path: string,
		targetPath: string,
		placement: "before" | "after",
	): Promise<void> {
		const siblings = this.siblingPathsInTree(categoryParent(path));
		this.plugin.settings.categoryOrder = reorderCategorySiblings(
			normalizeCategoryOrder(this.plugin.settings.categoryOrder),
			siblings,
			path,
			targetPath,
			placement,
		);
		await this.plugin.saveSettings();
		if (this.isTreeMode()) this.renderTreeSidebar();
		else this.rebuild();
	}

	private async handleCategoryDrop(
		sourcePath: string,
		targetPath: string,
		placement: CategoryDropPlacement,
	): Promise<void> {
		if (!canDropCategory(sourcePath, targetPath, placement)) return;
		const sourceParent = categoryParent(sourcePath);
		const destParent = dropDestinationParent(sourcePath, targetPath, placement);

		// Same-level reorder: only categoryOrder changes, no folders move.
		if (destParent === sourceParent && placement !== "inside") {
			const siblings = this.siblingPathsInTree(sourceParent);
			this.plugin.settings.categoryOrder = reorderCategorySiblings(
				normalizeCategoryOrder(this.plugin.settings.categoryOrder),
				siblings,
				sourcePath,
				targetPath,
				placement,
			);
			await this.plugin.saveSettings();
			if (this.isTreeMode()) this.renderTreeSidebar();
			else this.rebuild();
			return;
		}

		// Dropping inside its current parent changes nothing.
		if (placement === "inside" && destParent === sourceParent) return;
		await this.moveCategoryToParent(sourcePath, destParent, { targetPath, placement });
	}

	/** Move a category folder under `destParent` ("", top level, or a category path). */
	private async moveCategoryToParent(
		sourcePath: string,
		destParent: string,
		position?: { targetPath: string; placement: CategoryDropPlacement },
	): Promise<void> {
		const sourceParent = categoryParent(sourcePath);
		if (destParent === sourceParent) return;
		const newPath = destParent
			? `${destParent}/${categoryLeaf(sourcePath)}`
			: categoryLeaf(sourcePath);
		if (newPath === sourcePath) return;

		const root = normalizePath(this.plugin.settings.rootFolder);
		const sourceFull = normalizePath(`${root}/${sourcePath}`);
		const sourceFolder = this.app.vault.getAbstractFileByPath(sourceFull);
		if (!(sourceFolder instanceof TFolder)) {
			new Notice(t("Folder not found: {path}", { path: sourcePath }));
			return;
		}
		const targetFull = normalizePath(`${root}/${newPath}`);
		if (this.app.vault.getAbstractFileByPath(targetFull)) {
			new Notice(t("Folder already exists: {path}", { path: newPath }));
			return;
		}
		try {
			await this.app.fileManager.renameFile(sourceFolder, targetFull);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Move category failed: {msg}", { msg }));
			return;
		}

		this.rewriteCategoryPaths(sourcePath, newPath);
		// Reload so the tree sees the renamed folder before computing sibling order.
		this.loadBookmarks();
		const siblings = this.siblingPathsInTree(destParent);
		let order = normalizeCategoryOrder(this.plugin.settings.categoryOrder);
		if (!siblings.includes(newPath)) {
			order = normalizeCategoryOrder([...order, newPath]);
		} else if (position && position.placement !== "inside") {
			order = reorderCategorySiblings(
				order,
				siblings,
				newPath,
				position.targetPath,
				position.placement,
			);
		} else {
			const others = siblings.filter((path) => path !== newPath);
			if (others.length > 0) {
				order = reorderCategorySiblings(
					order,
					siblings,
					newPath,
					others[others.length - 1],
					"after",
				);
			} else {
				order = normalizeCategoryOrder([...order, newPath]);
			}
		}
		this.plugin.settings.categoryOrder = order;

		let expanded = destParent;
		while (expanded) {
			this.expandedTree.add(expanded);
			expanded = categoryParent(expanded);
		}
		this.selected.clear();
		await this.plugin.saveSettings();
		this.rebuild();
	}

	private promptMoveCategory(path: string): void {
		const choices = [{ value: "", label: t("Top level") }];
		for (const candidate of this.namedCategoryPaths(this.categoryTree())) {
			if (isCategoryWithin(candidate, path)) continue;
			choices.push({ value: candidate, label: candidate });
		}
		new CategoryPickerModal(
			this.app,
			choices,
			t("Choose destination category…"),
			(value) => {
				if (value === categoryParent(path)) return;
				void this.moveCategoryToParent(path, value);
			},
		).open();
	}

	private countFolderFiles(folder: TFolder): number {
		let count = 0;
		for (const child of folder.children) {
			if (child instanceof TFile) count++;
			else if (child instanceof TFolder) count += this.countFolderFiles(child);
		}
		return count;
	}

	private promptMergeCategory(path: string): void {
		const choices = [{ value: "", label: t("Uncategorized") }];
		for (const candidate of this.namedCategoryPaths(this.categoryTree())) {
			if (isCategoryWithin(candidate, path)) continue;
			choices.push({ value: candidate, label: candidate });
		}
		new CategoryPickerModal(
			this.app,
			choices,
			t("Choose destination category…"),
			(value) => {
				if (value && isCategoryWithin(value, path)) return;
				const root = normalizePath(this.plugin.settings.rootFolder);
				const sourceFolder = this.app.vault.getAbstractFileByPath(
					normalizePath(`${root}/${path}`),
				);
				const count =
					sourceFolder instanceof TFolder ? this.countFolderFiles(sourceFolder) : 0;
				const targetLabel = value || t("Uncategorized");
				new ConfirmModal(this.app, {
					title: t("Merge category"),
					message: t(
						'Merge "{source}" into "{target}"? {count} bookmark(s) will be moved, and the source category and its subcategories will be removed.',
						{ source: path, target: targetLabel, count },
					),
					onConfirm: () => void this.doMergeCategory(path, value),
				}).open();
			},
		).open();
	}

	private childNameTaken(folder: TFolder, name: string): boolean {
		const lower = name.toLowerCase();
		if (folder.children.some((child) => child.name.toLowerCase() === lower)) {
			return true;
		}
		return this.app.vault.getAbstractFileByPath(normalizePath(`${folder.path}/${name}`)) !== null;
	}

	private uniqueChildFolderName(targetFolder: TFolder, desired: string): string {
		let candidate = desired;
		let n = 1;
		while (this.childNameTaken(targetFolder, candidate)) {
			candidate = `${desired} ${n++}`;
		}
		return candidate;
	}

	private uniqueTargetFilePath(targetFolder: TFolder, file: TFile): string {
		const ext = file.extension ? `.${file.extension}` : "";
		const rawName = file.name || `${file.basename}${ext}`;
		const base =
			ext && rawName.toLowerCase().endsWith(ext.toLowerCase())
				? rawName.slice(0, rawName.length - ext.length)
				: rawName;
		let candidate = rawName;
		let n = 1;
		while (this.childNameTaken(targetFolder, candidate)) {
			candidate = `${base} ${n++}${ext}`;
		}
		return normalizePath(`${targetFolder.path}/${candidate}`);
	}

	private async mergeFolderInto(sourceFolder: TFolder, targetFolder: TFolder): Promise<number> {
		let moved = 0;
		const children = [...sourceFolder.children]; // rename mutates sourceFolder.children
		for (const child of children) {
			if (child instanceof TFolder) {
				const match = targetFolder.children.find(
					(c) => c.name.toLowerCase() === child.name.toLowerCase(),
				);
				if (match instanceof TFolder) {
					moved += await this.mergeFolderInto(child, match);
					// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- merged empty folder must be removed, not trashed
					if (child.children.length === 0) await this.app.vault.delete(child);
				} else {
					const name = match
						? this.uniqueChildFolderName(targetFolder, child.name)
						: child.name;
					const destPath = normalizePath(`${targetFolder.path}/${name}`);
					moved += this.countFolderFiles(child);
					await this.app.fileManager.renameFile(child, destPath);
				}
			} else if (child instanceof TFile) {
				const destPath = this.uniqueTargetFilePath(targetFolder, child);
				await this.app.fileManager.renameFile(child, destPath);
				moved++;
			}
		}
		return moved;
	}

	private cleanupSettingsAfterMerge(sourcePath: string, targetPath: string): void {
		const styles: Record<string, { color: string; icon: string }> = {};
		for (const [key, value] of Object.entries(this.plugin.settings.categoryStyles)) {
			if (!isCategoryWithin(key, sourcePath)) styles[key] = value;
		}
		this.plugin.settings.categoryStyles = styles;
		this.plugin.settings.categoryPreferences = removeCategoryPreferenceKeys(
			this.plugin.settings.categoryPreferences ?? {},
			sourcePath,
		);
		this.plugin.settings.createdCategories = (
			this.plugin.settings.createdCategories ?? []
		).filter((path) => !isCategoryWithin(path, sourcePath));
		this.plugin.settings.categoryOrder = removeCategoryBranchFromOrder(
			this.plugin.settings.categoryOrder ?? [],
			sourcePath,
		);
		for (const expanded of [...this.expandedTree]) {
			if (isCategoryWithin(expanded, sourcePath)) this.expandedTree.delete(expanded);
		}
		if (targetPath) {
			let current = targetPath;
			while (current) {
				this.expandedTree.add(current);
				current = categoryParent(current);
			}
		}
		if (this.activeCategory !== null && isCategoryWithin(this.activeCategory, sourcePath)) {
			this.activeCategory = targetPath;
		}
	}

	private async doMergeCategory(sourcePath: string, targetPath: string): Promise<void> {
		const root = normalizePath(this.plugin.settings.rootFolder);
		const sourceFull = normalizePath(`${root}/${sourcePath}`);
		const sourceFolder = this.app.vault.getAbstractFileByPath(sourceFull);
		if (!(sourceFolder instanceof TFolder)) {
			new Notice(t("Folder not found: {path}", { path: sourcePath }));
			return;
		}
		if (targetPath && isCategoryWithin(targetPath, sourcePath)) return;

		try {
			const targetFull = targetPath ? normalizePath(`${root}/${targetPath}`) : root;
			await ensureFolder(this.app, targetFull);
			const targetFolder = this.app.vault.getAbstractFileByPath(targetFull);
			if (!(targetFolder instanceof TFolder)) {
				throw new Error(t("Folder not found: {path}", { path: targetPath || root }));
			}
			const moved = await this.mergeFolderInto(sourceFolder, targetFolder);
			if (sourceFolder.children.length > 0) {
				throw new Error(
					t("Source category is not empty: {path}", { path: sourcePath }),
				);
			}
			// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- merged source category must be removed, not trashed
			await this.app.vault.delete(sourceFolder);
			this.cleanupSettingsAfterMerge(sourcePath, targetPath);
			this.selected.clear();
			await this.plugin.saveSettings();
			const targetLabel = targetPath || t("Uncategorized");
			new Notice(
				t("Merged {count} bookmark(s) into {target}.", {
					count: moved,
					target: targetLabel,
				}),
			);
			this.rebuild();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Merge failed: {msg}", { msg }));
			try {
				const remaining = this.app.vault.getAbstractFileByPath(sourceFull);
				if (remaining instanceof TFolder && remaining.children.length === 0) {
					// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- best-effort removal of an empty merged source category
					await this.app.vault.delete(remaining);
				}
				const after = this.app.vault.getAbstractFileByPath(sourceFull);
				if (!(after instanceof TFolder)) {
					this.cleanupSettingsAfterMerge(sourcePath, targetPath);
					this.selected.clear();
					await this.plugin.saveSettings();
				}
			} catch {
				// Best-effort cleanup after a partial failure; rebuild still reflects moved files.
			}
			this.rebuild();
		}
	}

	/**
	 * All existing category folders under the root, including empty ones, so an
	 * emptied category and its ancestors stay visible until deleted or cleaned up.
	 */
	private extraCategoryPaths(): string[] {
		return readCategoryFolders(
			this.app,
			this.plugin.settings.rootFolder,
			this.plugin.settings.brokenFolderName,
		);
	}

	/** Visible category tree, including empty board-created categories. */
	private categoryTree(): CategoryNode[] {
		return buildCategoryTree(
			visibleItems(this.items, this.showHidden),
			this.extraCategoryPaths(),
			normalizeCategoryOrder(this.plugin.settings.categoryOrder),
		);
	}

	/** Select a tree category (null = All bookmarks, "" = Uncategorized) in place. */
	private selectTreeCategory(category: string | null): void {
		this.showingTrash = false;
		this.selected.clear();
		this.activeCategory = category;
		this.searchScope = category === null ? "global" : "category";
		this.domainFilter = "";
		this.relatedTo = null;
		this.search = "";
		this.renderTreeSidebar();
		this.renderTreeMain();
	}

	/** Context menu for a named category in the tree sidebar (Raindrop-style actions). */
	private showCategoryMenu(event: MouseEvent, node: CategoryNode): void {
		const menu = new Menu();
		const siblings = this.siblingPathsInTree(categoryParent(node.path));
		const siblingIndex = siblings.indexOf(node.path);
		menu.addItem((item) =>
			item
				.setTitle(t("Open all bookmarks"))
				.setIcon("external-link")
				.onClick(() => this.openAllCategoryBookmarks(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("New subcategory"))
				.setIcon("folder-plus")
				.onClick(() => this.promptCreateCategory(node.path)),
		);
		if (siblingIndex > 0) {
			menu.addItem((item) =>
				item
					.setTitle(t("Move up"))
					.setIcon("arrow-up")
					.onClick(() =>
						void this.reorderCategorySibling(
							node.path,
							siblings[siblingIndex - 1],
							"before",
						),
					),
			);
		}
		if (siblingIndex !== -1 && siblingIndex < siblings.length - 1) {
			menu.addItem((item) =>
				item
					.setTitle(t("Move down"))
					.setIcon("arrow-down")
					.onClick(() =>
						void this.reorderCategorySibling(
							node.path,
							siblings[siblingIndex + 1],
							"after",
						),
					),
			);
		}
		menu.addItem((item) =>
			item
				.setTitle(t("Move to…"))
				.setIcon("folder")
				.onClick(() => this.promptMoveCategory(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Merge into…"))
				.setIcon("git-merge")
				.onClick(() => this.promptMergeCategory(node.path)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t("Select bookmarks"))
				.setIcon("list-checks")
				.onClick(() => this.selectCategoryBookmarks(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Rename"))
				.setIcon("pencil")
				.onClick(() => this.renameCategory(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Change icon / color"))
				.setIcon("image")
				.onClick(() => this.editCategoryStyle(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Layout & sort…"))
				.setIcon("sliders-horizontal")
				.onClick(() => this.editCategoryLayout(node.path)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Copy links"))
				.setIcon("share-2")
				.onClick(() => void this.copyCategoryLinks(node.path)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t("Delete"))
				.setIcon("trash-2")
				.onClick(() =>
					this.confirmDeleteCategory(
						node.path,
						node.name || t("Uncategorized"),
						node.totalCount,
					),
				),
		);
		menu.showAtMouseEvent(event);
	}

	/** Visible bookmarks filed directly in this category (not nested subcategories). */
	private visibleCategoryItems(path: string): BookmarkItem[] {
		return visibleItems(this.items, this.showHidden).filter((item) => item.folder === path);
	}

	/** Open every bookmark URL in this category (capped at 40, like Raindrop). */
	private openAllCategoryBookmarks(path: string): void {
		const urls = this.visibleCategoryItems(path)
			.map((item) => item.url)
			.filter((url) => isHttpUrl(url));
		if (urls.length === 0) {
			new Notice(t("No bookmarks to open."));
			return;
		}
		const limit = 40;
		const batch = urls.slice(0, limit);
		for (const url of batch) openExternalUrl(url);
		new Notice(
			batch.length < urls.length
				? t("Opened {count} bookmarks (first 40 of {total}).", {
						count: batch.length,
						total: urls.length,
					})
				: t("Opened {count} bookmarks.", { count: batch.length }),
		);
	}

	/** Tick every bookmark directly in this category for bulk actions. */
	private selectCategoryBookmarks(path: string): void {
		this.selected.clear();
		for (const item of this.visibleCategoryItems(path)) {
			this.selected.add(item.file.path);
		}
		this.activeCategory = path;
		this.searchScope = "category";
		this.domainFilter = "";
		this.relatedTo = null;
		this.search = "";
		this.renderTreeSidebar();
		this.renderTreeMain();
	}

	private promptCreateCategory(parentPath: string): void {
		new TextPromptModal(this.app, {
			title: parentPath ? t("New subcategory") : t("New category"),
			placeholder: t("New category name…"),
			onSubmit: (value) => void this.doCreateCategory(parentPath, value),
		}).open();
	}

	private async doCreateCategory(parentPath: string, rawName: string): Promise<void> {
		const clean = sanitizeFolderPath(rawName).trim();
		if (!clean) {
			new Notice(t("Enter a category name."));
			return;
		}
		const relative = parentPath ? `${parentPath}/${clean}` : clean;
		const root = normalizePath(this.plugin.settings.rootFolder);
		const target = normalizePath(`${root}/${relative}`);
		if (this.app.vault.getAbstractFileByPath(target)) {
			new Notice(t("A category named \"{name}\" already exists.", { name: clean }));
			return;
		}
		try {
			await ensureFolder(this.app, target);
			const created = this.plugin.settings.createdCategories;
			if (!created.includes(relative)) created.push(relative);
			const segments = relative.split("/");
			let prefix = "";
			for (let i = 0; i < segments.length - 1; i++) {
				prefix = prefix ? `${prefix}/${segments[i]}` : segments[i];
				this.expandedTree.add(prefix);
			}
			await this.plugin.saveSettings();
			this.activeCategory = relative;
			this.searchScope = "category";
			this.domainFilter = "";
			this.relatedTo = null;
			this.search = "";
			this.rebuild();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Create failed: {msg}", { msg }));
		}
	}

	private renameCategory(path: string): void {
		const current = path.split("/").pop() || path;
		new TextPromptModal(this.app, {
			title: t("Rename category"),
			initial: current,
			placeholder: t("Category name…"),
			onSubmit: (value) => void this.doRenameCategory(path, value),
		}).open();
	}

	private async doRenameCategory(oldPath: string, rawName: string): Promise<void> {
		const clean = sanitizeFolderPath(rawName).trim();
		if (!clean || clean.includes("/")) {
			new Notice(t("Enter a single folder name."));
			return;
		}
		const slash = oldPath.lastIndexOf("/");
		const parent = slash === -1 ? "" : oldPath.slice(0, slash);
		const oldLeaf = oldPath.slice(slash + 1);
		if (clean === oldLeaf) return;
		const newPath = parent ? `${parent}/${clean}` : clean;
		const root = normalizePath(this.plugin.settings.rootFolder);
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(`${root}/${oldPath}`));
		if (!(folder instanceof TFolder)) {
			new Notice(t("Folder not found: {path}", { path: oldPath }));
			return;
		}
		const target = normalizePath(`${root}/${newPath}`);
		if (this.app.vault.getAbstractFileByPath(target)) {
			new Notice(t("Folder already exists: {path}", { path: newPath }));
			return;
		}
		try {
			await this.app.fileManager.renameFile(folder, target);
			this.rewriteCategoryPaths(oldPath, newPath);
			await this.plugin.saveSettings();
			this.rebuild();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Rename failed: {msg}", { msg }));
		}
	}

	/** Keep styles, created folders, order, expansion and selection coherent after a rename. */
	private rewriteCategoryPaths(oldPrefix: string, newPrefix: string): void {
		const styles = this.plugin.settings.categoryStyles;
		const nextStyles: Record<string, { color: string; icon: string }> = {};
		for (const [key, value] of Object.entries(styles)) {
			nextStyles[remapCategoryPath(key, oldPrefix, newPrefix)] = value;
		}
		this.plugin.settings.categoryStyles = nextStyles;
		this.plugin.settings.categoryPreferences = remapCategoryPreferenceKeys(
			this.plugin.settings.categoryPreferences ?? {},
			oldPrefix,
			newPrefix,
		);
		this.plugin.settings.createdCategories = (
			this.plugin.settings.createdCategories ?? []
		).map((path) => remapCategoryPath(path, oldPrefix, newPrefix));
		this.plugin.settings.categoryOrder = remapCategoryOrder(
			this.plugin.settings.categoryOrder ?? [],
			oldPrefix,
			newPrefix,
		);
		const nextExpanded = new Set<string>();
		for (const path of this.expandedTree) {
			nextExpanded.add(remapCategoryPath(path, oldPrefix, newPrefix));
		}
		this.expandedTree.clear();
		for (const path of nextExpanded) this.expandedTree.add(path);
		if (this.activeCategory !== null) {
			this.activeCategory = remapCategoryPath(this.activeCategory, oldPrefix, newPrefix);
		}
	}

	private confirmDeleteCategory(path: string, label: string, count: number): void {
		new ConfirmModal(this.app, {
			title: t("Delete category"),
			message: t(
				'Delete category "{name}" and its {count} bookmark(s)? They will be moved to the trash.',
				{ name: label, count },
			),
			confirmLabel: t("Delete"),
			onConfirm: () => void this.deleteCategory(path),
		}).open();
	}

	private async deleteCategory(path: string): Promise<void> {
		const root = normalizePath(this.plugin.settings.rootFolder);
		const folder = this.app.vault.getAbstractFileByPath(normalizePath(`${root}/${path}`));
		try {
			if (folder instanceof TFolder) await this.app.fileManager.trashFile(folder);
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Delete failed: {msg}", { msg }));
			return;
		}

		const keep = (key: string): boolean => key !== path && !key.startsWith(`${path}/`);
		const styles: Record<string, { color: string; icon: string }> = {};
		for (const [key, value] of Object.entries(this.plugin.settings.categoryStyles)) {
			if (keep(key)) styles[key] = value;
		}
		this.plugin.settings.categoryStyles = styles;
		this.plugin.settings.categoryPreferences = removeCategoryPreferenceKeys(
			this.plugin.settings.categoryPreferences ?? {},
			path,
		);
		this.plugin.settings.createdCategories = (
			this.plugin.settings.createdCategories ?? []
		).filter(keep);
		this.plugin.settings.categoryOrder = removeCategoryBranchFromOrder(
			this.plugin.settings.categoryOrder ?? [],
			path,
		);
		for (const expanded of [...this.expandedTree]) {
			if (!keep(expanded)) this.expandedTree.delete(expanded);
		}
		if (this.activeCategory !== null && !keep(this.activeCategory)) {
			this.activeCategory = null;
			this.searchScope = "global";
		}
		await this.plugin.saveSettings();
		this.rebuild();
	}

	private emptyCategoryFolders(): TFolder[] {
		const root = normalizePath(this.plugin.settings.rootFolder);
		const rootFolder = this.app.vault.getAbstractFileByPath(root);
		if (!(rootFolder instanceof TFolder)) return [];
		const internal = internalFolderPaths(root, this.plugin.settings.brokenFolderName);
		return findEmptyCategoryFolders(rootFolder, root, internal);
	}

	private relativeCategoryPath(path: string, root: string): string {
		const prefix = `${root}/`;
		return path.startsWith(prefix) ? path.slice(prefix.length) : path;
	}

	/** Command palette and tree-sidebar entrypoint: confirm, then remove empty folders. */
	cleanUpEmptyCategories(): void {
		const folders = this.emptyCategoryFolders();
		if (folders.length === 0) {
			new Notice(t("No empty categories to clean up."));
			return;
		}
		const root = normalizePath(this.plugin.settings.rootFolder);
		const relativePaths = folders.map((folder) =>
			this.relativeCategoryPath(folder.path, root),
		);
		const shown = relativePaths.slice(0, 8).join("\n");
		const list = relativePaths.length > 8 ? `${shown}\n…` : shown;
		const message =
			t("Clean up {count} empty category(ies)?", { count: folders.length }) +
			"\n" +
			t(
				"This removes empty folders under the bookmark root. Bookmarks are not affected.\n\n{list}",
				{ list },
			);
		new ConfirmModal(this.app, {
			title: t("Clean up empty categories"),
			message,
			onConfirm: () => void this.removeEmptyCategoryFolders(folders),
		}).open();
	}

	private async removeEmptyCategoryFolders(folders: TFolder[]): Promise<void> {
		const root = normalizePath(this.plugin.settings.rootFolder);
		let removed = 0;
		let failed = 0;
		let lastError = "";
		const removedPaths: string[] = [];
		for (const snapshot of folders) {
			const current = this.app.vault.getAbstractFileByPath(snapshot.path);
			if (!(current instanceof TFolder)) continue;
			if (this.countFolderFiles(current) > 0) {
				failed++;
				continue;
			}
			try {
				const relative = this.relativeCategoryPath(current.path, root);
				// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- empty category folders are deleted without trash by design
				await this.app.vault.delete(current);
				removed++;
				if (relative) removedPaths.push(relative);
			} catch (error) {
				failed++;
				lastError = error instanceof Error ? error.message : String(error);
			}
		}
		if (removedPaths.length > 0) {
			const keep = (key: string): boolean =>
				!removedPaths.some((removedPath) => isCategoryWithin(key, removedPath));
			const styles: Record<string, { color: string; icon: string }> = {};
			for (const [key, value] of Object.entries(this.plugin.settings.categoryStyles)) {
				if (keep(key)) styles[key] = value;
			}
			this.plugin.settings.categoryStyles = styles;
			let preferences = this.plugin.settings.categoryPreferences ?? {};
			for (const removedPath of removedPaths) {
				preferences = removeCategoryPreferenceKeys(preferences, removedPath);
			}
			this.plugin.settings.categoryPreferences = preferences;
			this.plugin.settings.createdCategories = (
				this.plugin.settings.createdCategories ?? []
			).filter(keep);
			let order = normalizeCategoryOrder(this.plugin.settings.categoryOrder);
			for (const removedPath of removedPaths) {
				order = removeCategoryBranchFromOrder(order, removedPath);
			}
			this.plugin.settings.categoryOrder = order;
			for (const expanded of [...this.expandedTree]) {
				if (!keep(expanded)) this.expandedTree.delete(expanded);
			}
			if (this.activeCategory !== null && !keep(this.activeCategory)) {
				this.activeCategory = null;
				this.searchScope = "global";
			}
			await this.plugin.saveSettings();
		}
		this.rebuild();
		if (removed > 0) {
			new Notice(t("Removed {count} empty categories.", { count: removed }));
		}
		if (failed > 0) {
			new Notice(
				lastError
					? t("Cleanup failed: {msg}", { msg: lastError })
					: failed === 1
						? t("{count} removal failed.", { count: failed })
						: t("{count} removals failed.", { count: failed }),
			);
		}
	}

	/** Local equivalent of Raindrop's Share: copy this category's bookmarks as Markdown links. */
	private async copyCategoryLinks(path: string): Promise<void> {
		const items = this.visibleCategoryItems(path).filter((item) => Boolean(item.url));
		if (items.length === 0) {
			new Notice(t("No bookmarks to copy."));
			return;
		}
		const text = items
			.map((item) => {
				const title = item.title.replace(/[[\]]/g, "\\$&");
				return `- [${title}](${item.url})`;
			})
			.join("\n");
		try {
			await navigator.clipboard.writeText(text);
			new Notice(t("Copied {count} links.", { count: items.length }));
		} catch {
			new Notice(t("Could not copy links."));
		}
	}

	/** Minimum grid column width for the chosen card size. */
	private cardMin(): string {
		return this.sizeVars()["--bm-card-min"];
	}

	/** Grid CSS variables for the chosen card size: width, fixed height/cover, title/tag scale. */
	private sizeVars(): Record<string, string> {
		switch (this.effectiveLayout().cardSize) {
			case "small":
				return {
					"--bm-card-min": "160px",
					"--bm-card-h": "250px",
					"--bm-card-cover-h": "96px",
					"--bm-card-title": "0.85em",
					"--bm-card-tag": "0.7em",
				};
			case "large":
				return {
					"--bm-card-min": "300px",
					"--bm-card-h": "380px",
					"--bm-card-cover-h": "176px",
					"--bm-card-title": "1.2em",
					"--bm-card-tag": "0.85em",
				};
			default:
				return {
					"--bm-card-min": "220px",
					"--bm-card-h": "320px",
					"--bm-card-cover-h": "132px",
					"--bm-card-title": "1em",
					"--bm-card-tag": "var(--font-ui-smaller)",
				};
		}
	}

	/** Drive the grid's column width and title/tag scale from the chosen card size. */
	private applyCardSize(): void {
		this.gridEl.setCssProps(this.sizeVars());
	}

	/** Items container class for the active display mode. */
	private itemsContainerClass(): string {
		switch (this.displayMode()) {
			case "list":
				return "bookmarker-list";
			case "headlines":
				return "bookmarker-headlines";
			default:
				return "bookmarker-grid";
		}
	}

	/**
	 * Category landing: one tile per top-level category so the board opens without
	 * loading every card. Nested categories open from tiles shown inside a category
	 * (see `renderSubcategories`), and each tile carries a customizable color and icon.
	 */
	private renderCategories(): void {
		const header = this.contentEl.createDiv({ cls: "bookmarker-toolbar" });
		header.createSpan({ cls: "bookmarker-board-title", text: t("Categories") });

		// Switch straight to the full card grid (all bookmarks, no category scope).
		const allCards = header.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("▦ All cards"),
		});
		allCards.addEventListener("click", () => {
			this.showingTrash = false;
			this.viewMode = "cards";
			this.activeCategory = null;
			this.searchScope = "global";
			this.search = "";
			this.rebuild();
		});

		const searchInput = header.createEl("input", {
			cls: "bookmarker-search",
			attr: { type: "search", placeholder: t("Search all bookmarks…") },
		});
		// Searching from the landing drops straight into a global card view.
		searchInput.addEventListener("input", () => {
			const query = searchInput.value.toLowerCase().trim();
			if (!query) return;
			this.search = query;
			this.searchScope = "global";
			this.activeCategory = null;
			this.viewMode = "cards";
			this.rebuild();
			// rebuild() swaps in the toolbar's search input; carry focus and cursor there
			// so the user can keep typing instead of having to click back in.
			const newSearchInput = this.contentEl.querySelector<HTMLInputElement>(".bookmarker-search");
			newSearchInput?.focus();
			newSearchInput?.setSelectionRange(newSearchInput.value.length, newSearchInput.value.length);
		});

		const refresh = header.createEl("button", { cls: "bookmarker-toolbar-btn", text: t("Refresh") });
		refresh.addEventListener("click", () => this.rebuild());
		this.renderAddBookmarkControl(header, undefined);
		const trashBtn = header.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: `${t("Trash")} (${this.trashItems.length})`,
			attr: { type: "button", title: t("Open Trash") },
		});
		trashBtn.addEventListener("click", () => this.showTrash());

		const tree = this.categoryTree();

		const grid = this.contentEl.createDiv({ cls: "bookmarker-category-grid" });
		grid.setCssProps({ "--bm-card-min": this.cardMin() });
		if (tree.length === 0) {
			grid.createDiv({
				cls: "bookmarker-empty",
				text: this.items.length ? t("No categories.") : t("No bookmarks yet."),
			});
			return;
		}

		// Top-level categories in user order; Uncategorized ("") always last.
		for (const node of tree) this.renderCategoryTile(grid, node);
	}

	/** Child category tiles shown above the cards while browsing a nested category. */
	private renderSubcategories(): void {
		const container = this.subcategoriesEl;
		if (!container) return;
		container.empty();
		container.addClass("bookmarker-hidden");
		if (this.activeCategory === null) return;

		const tree = this.categoryTree();
		const node = findCategoryNode(tree, this.activeCategory);
		if (!node || node.children.length === 0) return;

		container.removeClass("bookmarker-hidden");
		container.createDiv({ cls: "bookmarker-subcategory-title", text: t("Subcategories") });
		const grid = container.createDiv({ cls: "bookmarker-category-grid" });
		grid.setCssProps({ "--bm-card-min": this.cardMin() });
		for (const child of node.children) this.renderCategoryTile(grid, child);
	}

	private renderCategoryTile(grid: HTMLElement, node: CategoryNode): void {
		const category = node.path;
		const style = this.plugin.settings.categoryStyles[category] ?? { color: "", icon: "" };
		const tile = grid.createDiv({ cls: "bookmarker-category-tile" });
		if (style.color) tile.setCssProps({ "--bm-cat-color": style.color });

		const iconEl = tile.createSpan({ cls: "bookmarker-category-icon" });
		renderCategoryIcon(iconEl, style.icon || "folder");

		const body = tile.createDiv({ cls: "bookmarker-category-body" });
		body.createDiv({ cls: "bookmarker-category-name", text: node.name || t("Uncategorized") });
		const count = node.directCount;
		body.createDiv({
			cls: "bookmarker-category-count",
			text:
				count === 1
					? t("{count} bookmark", { count })
					: t("{count} bookmarks", { count }),
		});

		const editLabel = t("Edit category color and icon");
		const edit = tile.createSpan({
			cls: "bookmarker-category-edit",
			text: "✎",
			attr: { "aria-label": editLabel, title: editLabel },
		});
		edit.addEventListener("click", (event) => {
			event.stopPropagation();
			this.editCategoryStyle(category);
		});

		tile.addEventListener("click", () => this.filterByCategory(category));
	}

	private editCategoryStyle(category: string): void {
		const current = this.plugin.settings.categoryStyles[category] ?? { color: "", icon: "" };
		new CategoryStyleModal(this.app, {
			category: category || t("Uncategorized"),
			color: current.color,
			icon: current.icon,
			onSave: (color, icon) => {
				if (!color && !icon) delete this.plugin.settings.categoryStyles[category];
				else this.plugin.settings.categoryStyles[category] = { color, icon };
				void this.plugin.saveSettings();
				if (this.isTreeMode()) this.renderTreeSidebar();
				else this.rebuild();
			},
		}).open();
	}

	private editCategoryLayout(category: string): void {
		const preferences = this.plugin.settings.categoryPreferences ?? {};
		new CategoryLayoutModal(this.app, {
			category,
			preference: preferences[category] ?? {},
			defaults: this.layoutDefaults(),
			onSave: (preference) => {
				const prefs = (this.plugin.settings.categoryPreferences ??= {});
				if (Object.keys(preference).length === 0) delete prefs[category];
				else prefs[category] = preference;
				void this.plugin.saveSettings();
				this.rebuild();
			},
		}).open();
	}

	/** Open Bookmarker's Trash in the right pane (tree sidebar) or as a full view (cards mode). */
	private showTrash(): void {
		this.loadBookmarks();
		this.showingTrash = true;
		this.selected.clear();
		this.activeCategory = null;
		this.relatedTo = null;
		this.domainFilter = "";
		this.search = "";
		if (
			this.isTreeMode() &&
			this.treeSidebarEl?.isConnected &&
			this.treeMainEl?.isConnected
		) {
			this.renderTreeSidebar();
			this.renderTreeMain();
		} else {
			this.rebuild();
		}
	}

	private showTrashMenu(event: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(t("Open Trash"))
				.setIcon("trash-2")
				.onClick(() => this.showTrash()),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("Empty Trash"))
				.setIcon("trash")
				.onClick(() => this.confirmEmptyTrash()),
		);
		menu.showAtMouseEvent(event);
	}

	/** Reload data and redraw the sidebar/Trash pane after a restore or permanent delete. */
	private refreshAfterTrashChange(): void {
		this.loadBookmarks();
		if (this.isTreeMode()) {
			if (this.treeSidebarEl?.isConnected && this.treeMainEl?.isConnected) {
				this.renderTreeSidebar();
				this.renderTreeMain();
			} else {
				this.rebuild();
			}
		} else {
			this.rebuild();
		}
	}

	/** Render Bookmarker's Trash view. `standalone` adds a Back button when not in tree layout. */
	private renderTrashView(container: HTMLElement, standalone: boolean): void {
		const toolbar = container.createDiv({ cls: "bookmarker-toolbar" });
		if (standalone) {
			const back = toolbar.createEl("button", {
				cls: "bookmarker-toolbar-btn",
				text: t("← Categories"),
				attr: { type: "button" },
			});
			back.addEventListener("click", () => {
				this.showingTrash = false;
				this.viewMode = "categories";
				this.activeCategory = null;
				this.rebuild();
			});
		}
		toolbar.createSpan({ cls: "bookmarker-board-title", text: t("Trash") });
		const count = this.trashItems.length;
		toolbar.createSpan({
			cls: "bookmarker-count",
			text:
				count === 1
					? t("{count} bookmark", { count })
					: t("{count} bookmarks", { count }),
		});
		const emptyBtn = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn mod-warning",
			text: t("Empty Trash"),
			attr: { type: "button" },
		});
		emptyBtn.disabled = count === 0;
		emptyBtn.addEventListener("click", () => this.confirmEmptyTrash());

		const list = container.createDiv({ cls: "bookmarker-trash-list" });
		if (count === 0) {
			list.createDiv({ cls: "bookmarker-empty", text: t("Trash is empty.") });
			return;
		}
		for (const item of this.trashItems) this.renderTrashRow(list, item);
	}

	private renderTrashRow(container: HTMLElement, item: TrashItem): void {
		const row = container.createDiv({ cls: "bookmarker-trash-row" });
		const cover = row.createDiv({ cls: "bookmarker-trash-cover" });
		const source = resolveCover(this.app, item.image, item.file.path);
		if (source.kind !== "none") {
			cover.createEl("img", {
				attr: { src: source.src, loading: "lazy", draggable: "false" },
			});
		} else {
			cover.setText(item.domain || t("No cover"));
		}
		const body = row.createDiv({ cls: "bookmarker-trash-body" });
		body.createDiv({ cls: "bookmarker-trash-title", text: item.title });
		const meta = body.createDiv({ cls: "bookmarker-trash-meta" });
		if (item.domain) {
			meta.createSpan({ cls: "bookmarker-trash-domain", text: item.domain });
		}
		meta.createSpan({
			cls: "bookmarker-trash-folder",
			text: t("Original folder: {folder}", {
				folder: item.originalFolder || t("Uncategorized"),
			}),
		});

		const actions = row.createDiv({ cls: "bookmarker-trash-actions" });
		const restore = actions.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("Restore"),
			attr: { type: "button" },
		});
		restore.addEventListener("click", () => void this.restoreTrashItem(item));
		const remove = actions.createEl("button", {
			cls: "bookmarker-toolbar-btn mod-warning",
			text: t("Delete permanently"),
			attr: { type: "button" },
		});
		remove.addEventListener("click", () => this.confirmPermanentTrashDelete(item));
	}

	private async restoreTrashItem(item: TrashItem): Promise<void> {
		try {
			await restoreTrashNote(this.app, this.plugin.settings.rootFolder, item.file);
			new Notice(t("Restored bookmark: {name}", { name: item.title }));
			this.refreshAfterTrashChange();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Restore failed: {msg}", { msg }));
		}
	}

	private confirmPermanentTrashDelete(item: TrashItem): void {
		new ConfirmModal(this.app, {
			title: t("Delete permanently"),
			message: t(
				"Delete this bookmark permanently? It cannot be restored from Bookmarker's Trash afterward.",
			),
			confirmLabel: t("Delete permanently"),
			onConfirm: () => void this.permanentlyDeleteTrashFiles([item.file]),
		}).open();
	}

	private async permanentlyDeleteTrashFiles(files: TFile[]): Promise<void> {
		const result = await permanentlyDeleteTrashBookmarks(this.plugin, files);
		if (result.deleted > 0) {
			new Notice(
				t("Bookmarker: permanently deleted {count} bookmark(s).", {
					count: result.deleted,
				}),
			);
		}
		if (result.failed > 0) {
			new Notice(t("Delete failed — see the console for details."));
		}
		this.refreshAfterTrashChange();
	}

	private confirmEmptyTrash(): void {
		const count = this.trashItems.length;
		if (count === 0) {
			new Notice(t("Trash is empty."));
			return;
		}
		new ConfirmModal(this.app, {
			title: t("Empty Trash"),
			message: t(
				"Empty Trash? {count} bookmark(s) will be removed permanently from Bookmarker's Trash.",
				{ count },
			),
			confirmLabel: t("Empty Trash"),
			onConfirm: () => void this.emptyTrash(),
		}).open();
	}

	private async emptyTrash(): Promise<void> {
		const result = await emptyBookmarkerTrash(this.plugin);
		if (result.deleted > 0) {
			new Notice(
				t("Bookmarker: emptied Trash ({count}).", { count: result.deleted }),
			);
		}
		if (result.failed > 0) {
			new Notice(t("Delete failed — see the console for details."));
		}
		this.refreshAfterTrashChange();
	}

	private loadBookmarks(): void {
		const root = normalizePath(this.plugin.settings.rootFolder);
		const rootChanged = this.fullTextRoot !== root;
		if (rootChanged) {
			this.fullTextRoot = root;
			this.fullTextReady = false;
			this.fullTextBuildGeneration++;
			this.fullTextBuilding = null;
			this.fullTextIndex.clear();
		}
		this.items = loadBookmarks(this.app, this.plugin.settings);
		this.trashItems = loadTrashItems(this.app, this.plugin.settings);
		this.applyFullTextToItems();
		if (rootChanged || (!this.fullTextReady && !this.fullTextBuilding)) {
			void this.ensureFullTextIndex();
		}
	}

	/** Fill `bodyText` on the current items from the full-text index. */
	private applyFullTextToItems(): void {
		for (const item of this.items) {
			item.bodyText = this.fullTextIndex.get(item.file.path);
		}
	}

	/** Read a note's body (frontmatter stripped) as searchable lowercase text. */
	private async indexFile(file: TFile): Promise<string> {
		try {
			const content = await this.app.vault.cachedRead(file);
			const info = getFrontMatterInfo(content);
			return extractSearchableBody(content.slice(info.contentStart));
		} catch {
			return "";
		}
	}

	/** Build the full-text index once for the current bookmark set. */
	private async ensureFullTextIndex(): Promise<void> {
		if (this.fullTextReady) return;
		if (this.fullTextBuilding) return this.fullTextBuilding;
		const generation = ++this.fullTextBuildGeneration;
		const files = this.items.map((item) => item.file);
		const build = (async () => {
			try {
				const next = new FullTextIndex();
				await Promise.all(
					files.map(async (file) => {
						const text = await this.indexFile(file);
						if (text) next.setText(file.path, text);
					}),
				);
				if (generation !== this.fullTextBuildGeneration) return;
				this.fullTextIndex.clear();
				for (const file of files) {
					const text = next.get(file.path);
					if (text) this.fullTextIndex.setText(file.path, text);
				}
				this.fullTextReady = true;
				this.applyFullTextToItems();
				this.rerenderIfSearching();
			} catch {
				// Single-file failures are handled in indexFile; leave the index
				// not-ready so a later open/rebuild can retry.
			}
		})();
		this.fullTextBuilding = build;
		try {
			await build;
		} finally {
			if (this.fullTextBuilding === build) this.fullTextBuilding = null;
		}
	}

	/** Re-read one note and update its indexed body. */
	private async updateFullTextFile(file: TFile): Promise<void> {
		const building = this.fullTextBuilding;
		if (building) await building.catch(() => undefined);
		if (!this.isUnderRoot(file.path)) return;
		const text = await this.indexFile(file);
		if (!this.isUnderRoot(file.path)) return;
		this.fullTextIndex.setText(file.path, text);
		this.applyFullTextToItems();
		this.rerenderIfSearching();
	}

	private async removeFullTextPath(path: string): Promise<void> {
		const building = this.fullTextBuilding;
		if (building) await building.catch(() => undefined);
		this.fullTextIndex.remove(path);
		this.applyFullTextToItems();
		this.rerenderIfSearching();
	}

	private async renameFullTextPath(file: TAbstractFile, oldPath: string): Promise<void> {
		const building = this.fullTextBuilding;
		if (building) await building.catch(() => undefined);
		const oldUnderRoot = this.isUnderRoot(oldPath);
		const newUnderRoot = this.isUnderRoot(file.path);
		if (!oldUnderRoot && !newUnderRoot) return;
		if (file instanceof TFolder) {
			// A folder rename can change many child paths at once; rebuild from
			// the refreshed bookmark list instead of trying to remap individually.
			this.fullTextReady = false;
			this.fullTextBuildGeneration++;
			this.fullTextBuilding = null;
			this.fullTextIndex.clear();
			this.applyFullTextToItems();
			this.rerenderIfSearching();
			return;
		}
		if (newUnderRoot && file instanceof TFile && file.extension === "md") {
			if (oldUnderRoot) this.fullTextIndex.rename(oldPath, file.path);
			await this.updateFullTextFile(file);
			return;
		}
		if (oldUnderRoot) this.fullTextIndex.remove(oldPath);
		if (newUnderRoot) this.fullTextIndex.remove(file.path);
		this.applyFullTextToItems();
		this.rerenderIfSearching();
	}

	private rerenderIfSearching(): void {
		if (this.search.trim() && this.gridEl?.isConnected) this.renderGrid();
	}

	private renderToolbar(containerEl: HTMLElement): void {
		const toolbar = containerEl.createDiv({ cls: "bookmarker-toolbar" });

		if (!this.isTreeMode()) {
			const back = toolbar.createEl("button", {
				cls: "bookmarker-toolbar-btn",
				text: t("← Categories"),
			});
			back.addEventListener("click", () => {
				this.viewMode = "categories";
				this.activeCategory = null;
				this.domainFilter = "";
				this.relatedTo = null;
				this.search = "";
				this.rebuild();
			});
		}

		// Breadcrumb trail while browsing a category (click an ancestor to move up).
		if (this.activeCategory !== null) {
			const crumbs = toolbar.createDiv({ cls: "bookmarker-breadcrumbs" });
			if (this.activeCategory === "") {
				crumbs.createSpan({
					cls: "bookmarker-crumb bookmarker-crumb-current",
					text: t("Uncategorized"),
				});
			} else {
				const segments = this.activeCategory.split("/").filter(Boolean);
				let prefix = "";
				segments.forEach((segment, index) => {
					prefix = prefix ? `${prefix}/${segment}` : segment;
					if (index > 0) {
						crumbs.createSpan({ cls: "bookmarker-crumb-sep", text: "›" });
					}
					const isLast = index === segments.length - 1;
					if (isLast) {
						crumbs.createSpan({
							cls: "bookmarker-crumb bookmarker-crumb-current",
							text: segment,
						});
					} else {
						const crumb = crumbs.createEl("button", {
							cls: "bookmarker-crumb",
							text: segment,
						});
						crumb.addEventListener("click", () => {
							if (this.isTreeMode()) this.selectTreeCategory(prefix);
							else this.filterByCategory(prefix);
						});
					}
				});
			}
		}

		// Scope toggle: search/filter within the entered category, or across all bookmarks.
		if (this.activeCategory !== null && !this.isTreeMode()) {
			const lastSegment = this.activeCategory.split("/").pop();
			const label = this.activeCategory === "" ? t("Uncategorized") : lastSegment || this.activeCategory;
			const scopeSel = toolbar.createEl("select", { cls: "bookmarker-scope-select" });
			scopeSel.createEl("option", { value: "category", text: t('In "{label}"', { label }) });
			scopeSel.createEl("option", { value: "global", text: t("All bookmarks") });
			scopeSel.value = this.searchScope;
			scopeSel.addEventListener("change", () => {
				this.searchScope = scopeSel.value === "global" ? "global" : "category";
				this.renderGrid();
			});
		}

		if (this.domainFilter) {
			const chip = toolbar.createSpan({
				cls: "bookmarker-tag-chip bookmarker-tag-active",
				text: `${this.domainFilter} ✕`,
			});
			chip.addEventListener("click", () => {
				this.domainFilter = "";
				this.rebuild();
			});
		}

		if (this.relatedTo) {
			const chip = toolbar.createSpan({
				cls: "bookmarker-tag-chip bookmarker-tag-active",
				text: t("Related to {title} ✕", { title: this.relatedTo.title }),
			});
			chip.addEventListener("click", () => {
				this.relatedTo = null;
				this.rebuild();
			});
		}

		const searchSyntaxHint = t(
			'Search syntax: tag:foo domain:example.com type:article folder:Work/Sub content:"exact phrase" is:favorite -word',
		);
		const searchInput = toolbar.createEl("input", {
			cls: "bookmarker-search",
			attr: {
				type: "search",
				placeholder: t("Search bookmarks…"),
				title: searchSyntaxHint,
				"aria-label": searchSyntaxHint,
			},
		});
		searchInput.value = this.search;
		searchInput.addEventListener("input", () => {
			this.search = searchInput.value.toLowerCase().trim();
			this.renderGrid();
		});

		const savedSel = toolbar.createEl("select", {
			cls: "bookmarker-saved-filter-select",
			attr: { "aria-label": t("Saved filters") },
		});
		this.savedFilterSelectEl = savedSel;
		savedSel.createEl("option", { value: "", text: t("Saved filters…") });
		for (const filter of this.plugin.settings.savedFilters) {
			savedSel.createEl("option", { value: filter.id, text: filter.name });
		}
		savedSel.createEl("option", { value: "__save__", text: t("Save current filter…") });
		this.syncSavedFilterSelect();
		savedSel.addEventListener("change", () => {
			const value = savedSel.value;
			if (value === "__save__") {
				// Reset before opening the modal so cancelling leaves no stale selection.
				this.syncSavedFilterSelect();
				this.promptSaveFilter();
				return;
			}
			if (!value) {
				savedSel.value = "";
				return;
			}
			void this.onSavedFilterChange(value);
		});

		const folders = unique(
			visibleItems(this.items, this.showHidden).map((i) => i.folder).filter(Boolean),
		).sort();
		const folderSel = toolbar.createEl("select", { cls: "bookmarker-folder-select" });
		folderSel.createEl("option", { value: "", text: t("All folders") });
		for (const folder of folders) {
			folderSel.createEl("option", { value: folder, text: folder });
		}
		if (this.folderFilter && !folders.includes(this.folderFilter)) {
			folderSel.createEl("option", { value: this.folderFilter, text: this.folderFilter });
		}
		folderSel.value = this.folderFilter;
		folderSel.addEventListener("change", () => {
			this.folderFilter = folderSel.value;
			this.renderGrid();
		});

		const types = unique(
			visibleItems(this.items, this.showHidden).map((i) => i.type).filter(Boolean),
		).sort();
		const typeSel = toolbar.createEl("select", { cls: "bookmarker-type-select" });
		typeSel.createEl("option", { value: "", text: t("All types") });
		for (const type of types) typeSel.createEl("option", { value: type, text: t(type) });
		if (this.typeFilter && !types.includes(this.typeFilter)) {
			typeSel.createEl("option", { value: this.typeFilter, text: t(this.typeFilter) });
		}
		typeSel.value = this.typeFilter;
		typeSel.addEventListener("change", () => {
			this.typeFilter = typeSel.value;
			this.renderGrid();
		});

		const readingSel = toolbar.createEl("select", { cls: "bookmarker-reading-select" });
		readingSel.createEl("option", { value: "all", text: t("All statuses") });
		readingSel.createEl("option", { value: "unread", text: t("Unread") });
		readingSel.createEl("option", { value: "reading", text: t("Reading") });
		readingSel.createEl("option", { value: "done", text: t("Done") });
		readingSel.value = this.readingFilter;
		readingSel.addEventListener("change", () => {
			const value = readingSel.value;
			this.readingFilter =
				value === "unread" || value === "reading" || value === "done" ? value : "all";
			this.renderGrid();
		});

		const dueChip = toolbar.createSpan({
			cls: "bookmarker-tag-chip",
			text: t("Due"),
		});
		if (this.dueOnly) dueChip.addClass("bookmarker-tag-active");
		dueChip.addEventListener("click", () => {
			this.dueOnly = !this.dueOnly;
			dueChip.toggleClass("bookmarker-tag-active", this.dueOnly);
			this.renderGrid();
		});

		const favChip = toolbar.createSpan({
			cls: "bookmarker-tag-chip",
			text: t("★ Favorites"),
		});
		if (this.favoritesOnly) favChip.addClass("bookmarker-tag-active");
		favChip.addEventListener("click", () => {
			this.favoritesOnly = !this.favoritesOnly;
			favChip.toggleClass("bookmarker-tag-active", this.favoritesOnly);
			this.renderGrid();
		});

		const brokenChip = toolbar.createSpan({
			cls: "bookmarker-tag-chip",
			text: t("Broken"),
		});
		if (this.brokenOnly) brokenChip.addClass("bookmarker-tag-active");
		brokenChip.addEventListener("click", () => {
			this.brokenOnly = !this.brokenOnly;
			brokenChip.toggleClass("bookmarker-tag-active", this.brokenOnly);
			this.renderGrid();
		});

		const showHiddenChip = toolbar.createSpan({
			cls: "bookmarker-tag-chip",
			text: t("Hidden"),
		});
		if (this.showHidden) showHiddenChip.addClass("bookmarker-tag-active");
		showHiddenChip.addEventListener("click", () => {
			const lockHash = this.plugin.settings.hiddenLockHash;
			// Turning off, no lock, or already unlocked this session → toggle directly.
			if (this.showHidden || !lockHash || this.hiddenUnlocked) {
				this.showHidden = !this.showHidden;
				showHiddenChip.toggleClass("bookmarker-tag-active", this.showHidden);
				this.refreshAfterVisibilityChange();
				return;
			}
			// Locked and turning on → require the password first.
			this.requestUnlockHidden(() => {
				this.showHidden = true;
				showHiddenChip.toggleClass("bookmarker-tag-active", this.showHidden);
				this.refreshAfterVisibilityChange();
			});
		});

		const selectAll = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("Select all"),
		});
		selectAll.addEventListener("click", () => {
			for (const item of this.filtered()) this.selected.add(item.file.path);
			this.renderGrid();
		});

		const selectNone = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("Select none"),
		});
		selectNone.addEventListener("click", () => {
			this.selected.clear();
			this.renderGrid();
		});

		const deleteBrokenBtn = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn bookmarker-delete-broken bookmarker-hidden",
			text: t("Delete broken"),
		});
		deleteBrokenBtn.addEventListener("click", () => void this.deleteBrokenSelected());
		this.deleteBrokenBtn = deleteBrokenBtn;

		const hideSelectedBtn = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn bookmarker-hide-selected bookmarker-hidden",
			text: t("Hide selected"),
		});
		hideSelectedBtn.addEventListener("click", () => void this.hideSelected());
		this.hideSelectedBtn = hideSelectedBtn;

		const layout = this.effectiveLayout();

		const layoutSel = toolbar.createEl("select", { cls: "bookmarker-layout-select" });
		layoutSel.createEl("option", { value: "cards", text: t("Cards") });
		layoutSel.createEl("option", { value: "list", text: t("List") });
		layoutSel.createEl("option", { value: "headlines", text: t("Headlines") });
		layoutSel.value = layout.displayMode;
		layoutSel.addEventListener("change", () => {
			this.setCategoryPreference("displayMode", normalizeDisplayMode(layoutSel.value));
			this.rebuild();
		});

		const sizeSel = toolbar.createEl("select", { cls: "bookmarker-size-select" });
		for (const [value, label] of [
			["small", t("Small cards")],
			["medium", t("Medium cards")],
			["large", t("Large cards")],
		] as const) {
			sizeSel.createEl("option", { value, text: label });
		}
		sizeSel.value = layout.cardSize;
		sizeSel.addEventListener("change", () => {
			const size = sizeSel.value;
			this.setCategoryPreference(
				"cardSize",
				size === "small" || size === "large" ? size : "medium",
			);
			this.applyCardSize();
		});
		if (this.displayMode() !== "cards") sizeSel.addClass("bookmarker-hidden");

		const sortSel = toolbar.createEl("select", { cls: "bookmarker-sort-select" });
		for (const [value, label] of [
			["added", t("Added")],
			["modified", t("Modified")],
			["az", t("A → Z")],
			["za", t("Z → A")],
		] as const) {
			sortSel.createEl("option", { value, text: label });
		}
		sortSel.value = layout.sortMode;
		sortSel.addEventListener("change", () => {
			const mode = sortSel.value;
			this.setCategoryPreference(
				"sortMode",
				mode === "modified" || mode === "az" || mode === "za" ? mode : "added",
			);
			this.renderGrid();
		});

		// Quick toggle: card title source (frontmatter title vs file name).
		const titleSrc = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: this.plugin.settings.useFileNameAsTitle
				? t("Title: file name")
				: t("Title: metadata"),
		});
		titleSrc.addEventListener("click", () => {
			this.plugin.settings.useFileNameAsTitle = !this.plugin.settings.useFileNameAsTitle;
			void this.plugin.saveSettings();
			this.rebuild();
		});

		const refresh = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("Refresh"),
		});
		refresh.addEventListener("click", () => {
			this.relatedTo = null;
			this.rebuild();
		});

		this.renderAddBookmarkControl(toolbar, this.addBookmarkFolder());

		this.countEl = toolbar.createSpan({ cls: "bookmarker-count" });

		this.tagSectionEl = containerEl.createDiv({ cls: "bookmarker-tag-section" });
		this.renderTagSection();
	}

	/** Destination folder for quick-add: the focused category, unless in a non-category drilldown. */
	private addBookmarkFolder(): string | undefined {
		if (this.domainFilter || this.relatedTo) return undefined;
		return this.activeCategory ?? undefined;
	}

	/** Toolbar "Add bookmark" button with a Raindrop-style inline URL popover. */
	private renderAddBookmarkControl(toolbar: HTMLElement, folder: string | undefined): void {
		this.addPopoverCleanup?.();
		this.addPopoverCleanup = null;

		const addBtn = toolbar.createEl("button", {
			cls: "bookmarker-toolbar-btn bookmarker-add-btn mod-cta",
			text: `＋ ${t("Add bookmark")}`,
			attr: {
				type: "button",
				"aria-haspopup": "dialog",
				"aria-expanded": "false",
			},
		});
		const popover = toolbar.createDiv({
			cls: "bookmarker-add-popover bookmarker-hidden",
			attr: { role: "dialog", "aria-label": t("Add bookmark") },
		});
		popover.createDiv({ cls: "bookmarker-add-label", text: t("URL") });
		const input = popover.createEl("input", {
			cls: "bookmarker-add-input",
			attr: {
				type: "url",
				placeholder: "https://",
				"aria-label": t("URL"),
				autocomplete: "off",
				spellcheck: "false",
			},
		});
		const errorEl = popover.createDiv({ cls: "bookmarker-add-error" });
		const actions = popover.createDiv({ cls: "bookmarker-add-actions" });
		const cancelBtn = actions.createEl("button", {
			cls: "bookmarker-toolbar-btn",
			text: t("Cancel"),
			attr: { type: "button" },
		});
		const submitBtn = actions.createEl("button", {
			cls: "bookmarker-toolbar-btn bookmarker-add-submit mod-cta",
			text: t("Add"),
			attr: { type: "button" },
		});
		const doc = popover.ownerDocument;
		const win = doc.defaultView ?? window;
		let loading = false;
		let detachDocListeners: (() => void) | null = null;
		const detach = (): void => {
			detachDocListeners?.();
			detachDocListeners = null;
		};

		const close = (restoreFocus = false): void => {
			popover.addClass("bookmarker-hidden");
			addBtn.setAttribute("aria-expanded", "false");
			detach();
			if (restoreFocus) addBtn.focus();
		};

		const open = (): void => {
			errorEl.setText("");
			popover.removeClass("bookmarker-hidden");
			addBtn.setAttribute("aria-expanded", "true");
			detach();
			const onDocPointerDown = (event: PointerEvent): void => {
				const target = event.target;
				if (
					target instanceof Node &&
					(popover.contains(target) || addBtn.contains(target))
				) {
					return;
				}
				close();
			};
			const onDocKeyDown = (event: KeyboardEvent): void => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				close(true);
			};
			doc.addEventListener("pointerdown", onDocPointerDown, true);
			doc.addEventListener("keydown", onDocKeyDown);
			detachDocListeners = () => {
				doc.removeEventListener("pointerdown", onDocPointerDown, true);
				doc.removeEventListener("keydown", onDocKeyDown);
			};
			this.addPopoverCleanup = detach;
			win.setTimeout(() => {
				if (!popover.classList.contains("bookmarker-hidden")) {
					input.focus();
					input.select();
				}
			}, 0);
		};

		const submit = (): void => {
			if (loading) return;
			const candidate = normalizeHttpUrlInput(input.value);
			if (!candidate) {
				errorEl.setText(t("Enter a valid HTTP(s) URL."));
				input.focus();
				return;
			}
			input.value = candidate;
			errorEl.setText("");
			loading = true;
			input.disabled = true;
			cancelBtn.disabled = true;
			submitBtn.disabled = true;
			submitBtn.setText(t("Adding…"));
			void (async () => {
				let saved = false;
				try {
					saved = await captureBookmark(this.plugin, candidate, {
						folder,
						openNote: false,
					});
				} catch {
					saved = false;
				} finally {
					loading = false;
					input.disabled = false;
					cancelBtn.disabled = false;
					submitBtn.disabled = false;
					submitBtn.setText(t("Add"));
				}
				if (saved) {
					input.value = "";
					close();
					this.refreshData();
				} else if (!popover.classList.contains("bookmarker-hidden")) {
					input.focus();
					input.select();
				}
			})();
		};

		addBtn.addEventListener("click", () => {
			if (popover.classList.contains("bookmarker-hidden")) open();
			else close(true);
		});
		input.addEventListener("input", () => errorEl.setText(""));
		input.addEventListener("keydown", (event) => {
			if (event.key !== "Enter") return;
			event.preventDefault();
			submit();
		});
		submitBtn.addEventListener("click", submit);
		cancelBtn.addEventListener("click", () => close(true));
	}

	/**
	 * Tag filter, collapsed by default so it never buries the cards. Expanding shows a
	 * height-capped, scrollable panel of tags sorted by frequency, with an in-panel
	 * filter input. Re-renders in place (no full rebuild) so it keeps the selection.
	 */
	private renderTagSection(): void {
		this.tagSectionEl.empty();

		const counts = new Map<string, number>();
		for (const item of visibleItems(this.items, this.showHidden)) {
			for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
		}
		const tags = [...counts.keys()].sort((a, b) =>
			this.tagSort === "alpha"
				? a.localeCompare(b)
				: (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
		);
		if (tags.length === 0) return;

		const header = this.tagSectionEl.createDiv({ cls: "bookmarker-tag-header" });
		const toggle = header.createSpan({
			cls: "bookmarker-tag-toggle",
			text: `${this.tagsExpanded ? "▾" : "▸"} ${t("Tags ({count})", { count: tags.length })}`,
		});
		toggle.addEventListener("click", () => {
			this.tagsExpanded = !this.tagsExpanded;
			this.renderTagSection();
		});

		// When expanded, offer a sort order: by assignment count or alphabetical.
		if (this.tagsExpanded) {
			const sort = header.createEl("select", { cls: "bookmarker-tag-sort" });
			sort.createEl("option", { value: "count", text: t("Most used") });
			sort.createEl("option", { value: "alpha", text: "A–Z" });
			sort.value = this.tagSort;
			sort.addEventListener("change", () => {
				this.tagSort = sort.value === "alpha" ? "alpha" : "count";
				this.renderTagSection();
			});
		}

		// When collapsed, surface the active tag so the filter stays visible.
		if (!this.tagsExpanded && this.tagFilter) {
			const active = header.createSpan({
				cls: "bookmarker-tag-chip bookmarker-tag-active",
				text: `${this.tagFilter} ✕`,
			});
			active.addEventListener("click", () => {
				this.tagFilter = "";
				this.renderTagSection();
				this.renderGrid();
			});
		}

		if (!this.tagsExpanded) return;

		const search = this.tagSectionEl.createEl("input", {
			cls: "bookmarker-tag-search",
			attr: { type: "search", placeholder: t("Filter tags…") },
		});
		const panel = this.tagSectionEl.createDiv({ cls: "bookmarker-tag-filter" });
		const draw = (needle: string): void => {
			panel.empty();
			const shown = needle
				? tags.filter((t) => t.toLowerCase().includes(needle))
				: tags;
			for (const tag of shown) {
				const chip = panel.createSpan({ cls: "bookmarker-tag-chip" });
				chip.createSpan({
					cls: "bookmarker-tag-label",
					text: `${tag} (${counts.get(tag) ?? 0})`,
				});
				// Visible, tap-friendly rename/delete affordance (right-click is not
				// available on mobile, which the plugin must support).
				const tagEditLabel = t("Rename or delete tag");
				const edit = chip.createSpan({
					cls: "bookmarker-tag-edit",
					text: "✎",
					attr: { "aria-label": tagEditLabel, title: tagEditLabel },
				});
				if (tag === this.tagFilter) chip.addClass("bookmarker-tag-active");
				chip.addEventListener("click", () => {
					this.tagFilter = this.tagFilter === tag ? "" : tag;
					panel
						.querySelectorAll(".bookmarker-tag-chip")
						.forEach((el) => el.removeClass("bookmarker-tag-active"));
					if (this.tagFilter) chip.addClass("bookmarker-tag-active");
					this.renderGrid();
				});
				edit.addEventListener("click", (event) => {
					// Don't let the rename tap also toggle the tag filter.
					event.stopPropagation();
					this.manageTag(tag);
				});
				chip.addEventListener("contextmenu", (event) => {
					event.preventDefault();
					this.manageTag(tag);
				});
			}
		};
		draw("");
		search.addEventListener("input", () => draw(search.value.toLowerCase().trim()));
	}

	/** Right-click a tag: replace it everywhere with another, or delete it everywhere. */
	private manageTag(tag: string): void {
		const usage = countTagUsage(this.app, this.plugin.settings, tag);
		new ManageTagModal(this.app, {
			tag,
			usage,
			suggestions: collectTagStats(this.items),
			onReplace: (replacement) => this.applyTagChange(tag, replacement),
			onDelete: () => this.applyTagChange(tag, null),
		}).open();
	}

	private async applyTagChange(oldTag: string, replacement: string | null): Promise<void> {
		try {
			const changed = await changeTagEverywhere(
				this.app,
				this.plugin.settings,
				oldTag,
				replacement,
			);
			// Keep the active filter coherent with the rename/removal.
			if (this.tagFilter.toLowerCase() === oldTag.toLowerCase()) {
				this.tagFilter = replacement ?? "";
			}
			new Notice(
				replacement
					? t('Renamed "{oldTag}" → "{replacement}" on {changed} bookmark(s).', {
							oldTag,
							replacement,
							changed,
						})
					: t('Removed "{oldTag}" from {changed} bookmark(s).', { oldTag, changed }),
			);
			// Rebuild so the tag panel drops/updates the affected chip.
			this.rebuild();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Tag update failed: {msg}", { msg }));
		}
	}

	private renderGrid(): void {
		this.syncSavedFilterSelect();
		this.renderSubcategories();
		this.gridEl.empty();
		const items = this.filtered();
		this.countEl.setText(
			items.length === 1
				? t("{count} bookmark", { count: items.length })
				: t("{count} bookmarks", { count: items.length }),
		);
		this.deleteBrokenBtn.toggleClass(
			"bookmarker-hidden",
			!(this.brokenOnly && this.selected.size > 0),
		);
		this.hideSelectedBtn.toggleClass(
			"bookmarker-hidden",
			this.selected.size === 0,
		);
		if (items.length === 0) {
			this.gridEl.createDiv({
				cls: "bookmarker-empty",
				text: this.items.length ? t("No matches.") : t("No bookmarks yet."),
			});
			return;
		}
		const mode = this.displayMode();
		for (const item of items) {
			if (mode === "list") this.renderListRow(item);
			else if (mode === "headlines") this.renderHeadlineRow(item);
			else this.renderCard(item);
		}
	}

	/** Builds the shared filter options from current view state, for `matchesFilters`. */
	private filterOptions(): BookmarkFilterOptions {
		return {
			search: this.search,
			searchScope: this.searchScope,
			activeCategory: this.activeCategory,
			domainFilter: this.domainFilter,
			folderFilter: this.folderFilter,
			typeFilter: this.typeFilter,
			favoritesOnly: this.favoritesOnly,
			brokenOnly: this.brokenOnly,
			tagFilter: this.tagFilter,
			showHidden: this.showHidden,
			readingFilter: this.readingFilter,
			dueOnly: this.dueOnly,
		};
	}

	private filtered(): BookmarkItem[] {
		const opts = this.filterOptions();
		if (this.relatedTo) return this.relatedItems(this.relatedTo, opts);
		const result = this.items.filter((item) => matchesFilters(item, opts));
		return this.sortItems(result);
	}

	/** Order the cards by the chosen sort mode (added/modified date, or title A–Z/Z–A). */
	private sortItems(items: BookmarkItem[]): BookmarkItem[] {
		const byTitle = (a: BookmarkItem, b: BookmarkItem): number =>
			a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
		switch (this.effectiveLayout().sortMode) {
			case "modified":
				return items.sort((a, b) => b.modified - a.modified);
			case "az":
				return items.sort(byTitle);
			case "za":
				return items.sort((a, b) => byTitle(b, a));
			default:
				return items.sort((a, b) => b.created.localeCompare(a.created));
		}
	}

	/** Bookmarks related to the source, ranked by shared tags, then domain, then type. */
	private relatedItems(source: BookmarkItem, opts: BookmarkFilterOptions): BookmarkItem[] {
		return computeRelatedItems(this.items, source, opts);
	}

	private bindSelectCheckbox(input: HTMLInputElement, item: BookmarkItem, cls?: string): void {
		if (cls) input.addClass(cls);
		input.checked = this.selected.has(item.file.path);
		input.addEventListener("click", (event) => event.stopPropagation());
		input.addEventListener("change", () => {
			if (input.checked) this.selected.add(item.file.path);
			else this.selected.delete(item.file.path);
			this.renderGrid();
		});
	}

	private bindStarToggle(star: HTMLElement, item: BookmarkItem): void {
		let busy = false;
		star.addEventListener("click", (event) => {
			event.stopPropagation();
			if (busy) return;
			busy = true;
			const next = !item.favorite;
			void this.app.fileManager
				.processFrontMatter(item.file, (fm: Record<string, unknown>) => {
					fm.favorite = next;
				})
				.then(() => {
					// Update in-memory state only after the write succeeds.
					item.favorite = next;
					this.renderGrid();
				})
				.catch((err: unknown) => {
					const msg = err instanceof Error ? err.message : String(err);
					new Notice(t("Failed to update favorite: {message}", { message: msg }));
				})
				.finally(() => {
					busy = false;
				});
		});
	}

	private bindOpenAndMenu(el: HTMLElement, item: BookmarkItem): void {
		el.addEventListener("click", (event) => {
			// Default click opens the saved URL in the system default browser;
			// Ctrl/Cmd-click keeps direct access to the bookmark note.
			if (event.ctrlKey || event.metaKey || !isHttpUrl(item.url)) {
				void this.app.workspace.getLeaf(false).openFile(item.file);
				return;
			}
			openExternalUrl(item.url);
		});

		el.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			this.showCardMenu(event, item);
		});
	}

	/** Type / broken / hidden/status badges shared by list and headline rows. */
	private renderItemMetaBadges(parent: HTMLElement, item: BookmarkItem): void {
		if (item.readingStatus === "reading") {
			parent.createSpan({
				cls: "bookmarker-list-badge bookmarker-list-badge--reading",
				text: t("Reading"),
			});
		} else if (item.readingStatus === "done") {
			parent.createSpan({
				cls: "bookmarker-list-badge bookmarker-list-badge--done",
				text: t("Done"),
			});
		}
		if (item.type && item.type !== "link") {
			parent.createSpan({ cls: "bookmarker-list-badge", text: t(item.type) });
		}
		if (item.broken) {
			parent.createSpan({
				cls: "bookmarker-list-badge bookmarker-list-badge--broken",
				text: t("broken"),
			});
		}
		if (item.hidden && this.showHidden) {
			parent.createSpan({
				cls: "bookmarker-list-badge bookmarker-list-badge--hidden",
				text: t("hidden"),
			});
		}
	}

	private renderCard(item: BookmarkItem): void {
		const card = this.gridEl.createDiv({ cls: "bookmarker-card" });

		const cover = card.createDiv({ cls: "bookmarker-card-cover" });

		// Checkbox and star live on the card (not the cover) so they sit in the
		// small strip above the image instead of glued to its top edge.
		const select = card.createEl("input", {
			cls: "bookmarker-card-select",
			attr: { type: "checkbox", "aria-label": t("Select bookmark") },
		});
		this.bindSelectCheckbox(select, item);

		const source = resolveCover(this.app, item.image, item.file.path);
		if (source.kind !== "none") {
			cover.createEl("img", {
				attr: { src: source.src, loading: "lazy", draggable: "false" },
			});
		} else {
			cover.addClass("bookmarker-card-cover-empty");
			// A wikilink that no longer resolves reads as "missing", not "never had one".
			const missing = parseWikilink(item.image) !== null;
			cover.setText(missing ? t("Missing cover") : item.domain || t("No cover"));
		}

		const star = card.createSpan({
			cls: "bookmarker-card-star",
			text: item.favorite ? "★" : "☆",
		});
		if (item.favorite) star.addClass("bookmarker-card-star-on");
		this.bindStarToggle(star, item);

		if (item.type && item.type !== "link") {
			cover.createSpan({ cls: "bookmarker-card-type", text: t(item.type) });
		}
		if (item.broken) {
			cover.createSpan({ cls: "bookmarker-card-broken", text: t("broken") });
		}
		if (item.hidden && this.showHidden) {
			card.addClass("bookmarker-card--hidden");
			cover.createSpan({ cls: "bookmarker-card-hidden-badge", text: t("hidden") });
		}

		card.createDiv({ cls: "bookmarker-card-title", text: item.title });
		if (item.domain) {
			card.createDiv({ cls: "bookmarker-card-domain", text: item.domain });
		}
		if (item.tags.length) {
			const tagsEl = card.createDiv({ cls: "bookmarker-card-tags" });
			for (const tag of item.tags.slice(0, MAX_CARD_TAGS)) {
				tagsEl.createSpan({ cls: "bookmarker-tag-chip", text: tag });
			}
		}

		this.bindOpenAndMenu(card, item);
		this.bindBookmarkDrag(card, item);
	}

	private renderListRow(item: BookmarkItem): void {
		const row = this.gridEl.createDiv({ cls: "bookmarker-list-row" });
		if (item.hidden && this.showHidden) row.addClass("bookmarker-list-row--hidden");

		const select = row.createEl("input", {
			cls: "bookmarker-list-select",
			attr: { type: "checkbox", "aria-label": t("Select bookmark") },
		});
		this.bindSelectCheckbox(select, item);

		const cover = row.createDiv({ cls: "bookmarker-list-cover" });
		const source = resolveCover(this.app, item.image, item.file.path);
		if (source.kind !== "none") {
			cover.createEl("img", {
				attr: { src: source.src, loading: "lazy", draggable: "false" },
			});
		} else {
			const missing = parseWikilink(item.image) !== null;
			cover.setText(missing ? t("Missing cover") : item.domain || t("No cover"));
		}

		const body = row.createDiv({ cls: "bookmarker-list-body" });
		body.createDiv({ cls: "bookmarker-list-title", text: item.title });
		const meta = body.createDiv({ cls: "bookmarker-list-meta" });
		if (item.domain) meta.createSpan({ cls: "bookmarker-list-domain", text: item.domain });
		this.renderItemMetaBadges(meta, item);
		if (item.description) {
			body.createDiv({ cls: "bookmarker-list-desc", text: item.description });
		}
		if (item.tags.length) {
			const tagsEl = body.createDiv({ cls: "bookmarker-list-tags" });
			for (const tag of item.tags.slice(0, MAX_CARD_TAGS)) {
				tagsEl.createSpan({ cls: "bookmarker-tag-chip", text: tag });
			}
		}

		const star = row.createSpan({
			cls: "bookmarker-list-star",
			text: item.favorite ? "★" : "☆",
		});
		if (item.favorite) star.addClass("bookmarker-card-star-on");
		this.bindStarToggle(star, item);

		this.bindOpenAndMenu(row, item);
		this.bindBookmarkDrag(row, item);
	}

	private renderHeadlineRow(item: BookmarkItem): void {
		const row = this.gridEl.createDiv({ cls: "bookmarker-headline-row" });
		if (item.hidden && this.showHidden) row.addClass("bookmarker-headline-row--hidden");

		const select = row.createEl("input", {
			cls: "bookmarker-headline-select",
			attr: { type: "checkbox", "aria-label": t("Select bookmark") },
		});
		this.bindSelectCheckbox(select, item);

		row.createDiv({ cls: "bookmarker-headline-title", text: item.title });
		const meta = row.createDiv({ cls: "bookmarker-headline-meta" });
		if (item.domain) {
			meta.createSpan({ cls: "bookmarker-headline-domain", text: item.domain });
		}
		this.renderItemMetaBadges(meta, item);

		const star = row.createSpan({
			cls: "bookmarker-headline-star",
			text: item.favorite ? "★" : "☆",
		});
		if (item.favorite) star.addClass("bookmarker-card-star-on");
		this.bindStarToggle(star, item);

		this.bindOpenAndMenu(row, item);
		this.bindBookmarkDrag(row, item);
	}

	private showCardMenu(event: MouseEvent, item: BookmarkItem): void {
		const menu = new Menu();
		menu.addItem((i) =>
			i
				.setTitle(t("Open URL"))
				.setIcon("external-link")
				.onClick(() => openExternalUrl(item.url)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Open note"))
				.setIcon("file-text")
				.onClick(() => void this.app.workspace.getLeaf(false).openFile(item.file)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Read article"))
				.setIcon("book-open")
				.onClick(() => new ReaderModal(this.app, item).open()),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Add highlight…"))
				.setIcon("highlighter")
				.onClick(() =>
					new HighlightModal(this.app, item.title, "", (text) => {
						void this.addHighlight(item, text);
					}).open(),
				),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Show related"))
				.setIcon("layers")
				.onClick(() => this.showRelated(item)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Refresh card"))
				.setIcon("refresh-cw")
				.onClick(() => void refreshBookmarkCard(this.plugin, item.file)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Set cover from vault…"))
				.setIcon("image")
				.onClick(() => setCoverFromVault(this.plugin, item.file)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Save cover to vault"))
				.setIcon("download")
				.onClick(() => void saveCoverToVault(this.plugin, item.file)),
		);
		if (item.image) {
			menu.addItem((i) =>
				i
					.setTitle(t("Remove cover"))
					.setIcon("image-off")
					.onClick(() => void removeCover(this.app, item.file)),
			);
		}
		menu.addItem((i) =>
			i
				.setTitle(t("Move to category…"))
				.setIcon("folder")
				.onClick(() => this.moveToCategory(item)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Add note"))
				.setIcon("pencil")
				.onClick(() => this.addNote(item)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("Regenerate tags"))
				.setIcon("tags")
				.onClick(() => void this.regenerateTags(item)),
		);
		menu.addItem((i) =>
			i
				.setTitle(item.hidden ? t("Unhide") : t("Hide"))
				.setIcon(item.hidden ? "eye" : "eye-off")
				.onClick(() => void this.toggleHidden(item)),
		);
		menu.addSeparator();
		const statusItems: Array<[ReadingStatus, string]> = [
			["unread", "Mark unread"],
			["reading", "Mark reading"],
			["done", "Mark done"],
		];
		for (const [status, titleKey] of statusItems) {
			menu.addItem((i) =>
				i
					.setTitle(t(titleKey))
					.setChecked(item.readingStatus === status)
					.onClick(() => void this.setReadingStatus(item, status)),
			);
		}
		menu.addItem((i) =>
			i
				.setTitle(t("Set reminder…"))
				.setIcon("alarm-clock")
				.onClick(() => this.promptReminder(item)),
		);
		if (item.reminderAt) {
			menu.addItem((i) =>
				i
					.setTitle(t("Clear reminder"))
					.setIcon("bell-off")
					.onClick(() => void this.clearReminder(item)),
			);
		}
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle(t("Delete"))
				.setIcon("trash-2")
				.onClick(() => void this.deleteBookmark(item)),
		);
		menu.showAtMouseEvent(event);
	}

	/** Enter related mode: the board shows the bookmarks related to this one. */
	private showRelated(item: BookmarkItem): void {
		this.showingTrash = false;
		this.relatedTo = item;
		this.viewMode = "cards";
		this.rebuild();
	}

	private addNote(item: BookmarkItem): void {
		new AnnotateModal(this.app, item.title, (text) => {
			void appendNote(this.app, item.file, text).catch((error: unknown) => {
				const msg = error instanceof Error ? error.message : String(error);
				new Notice(t("Add note failed: {msg}", { msg }));
			});
		}).open();
	}

	private async addHighlight(item: BookmarkItem, text: string): Promise<void> {
		try {
			await appendHighlight(this.app, item.file, text);
			new Notice(t("Highlight saved."));
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Save highlight failed: {msg}", { msg }));
		}
	}

	private async setReadingStatus(item: BookmarkItem, status: ReadingStatus): Promise<void> {
		try {
			await this.app.fileManager.processFrontMatter(
				item.file,
				(fm: Record<string, unknown>) => {
					fm.readingStatus = status;
				},
			);
			item.readingStatus = normalizeReadingStatus(status);
			this.renderGrid();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Failed to update reading status: {msg}", { msg }));
		}
	}

	private promptReminder(item: BookmarkItem): void {
		new TextPromptModal(this.app, {
			title: t("Set reminder"),
			placeholder: "YYYY-MM-DD",
			initial: item.reminderAt,
			onSubmit: (value) => {
				const trimmed = value.trim();
				if (!isValidReminderDate(trimmed)) {
					new Notice(t("Enter a valid date (YYYY-MM-DD)."));
					return;
				}
				void (async () => {
					try {
						await this.app.fileManager.processFrontMatter(
							item.file,
							(fm: Record<string, unknown>) => {
								fm.reminderAt = trimmed;
							},
						);
						item.reminderAt = trimmed;
						this.renderGrid();
					} catch (error) {
						const msg = error instanceof Error ? error.message : String(error);
						new Notice(t("Failed to update reminder: {msg}", { msg }));
					}
				})();
			},
		}).open();
	}

	private async clearReminder(item: BookmarkItem): Promise<void> {
		try {
			await this.app.fileManager.processFrontMatter(
				item.file,
				(fm: Record<string, unknown>) => {
					delete fm.reminderAt;
				},
			);
			item.reminderAt = "";
			this.renderGrid();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Failed to update reminder: {msg}", { msg }));
		}
	}

	private async deleteBookmark(item: BookmarkItem): Promise<void> {
		// Soft-delete into Bookmarker's Trash; the board auto-refreshes from vault events.
		const oldPath = item.file.path;
		const { failed } = await trashBookmarks(this.plugin, [item.file]);
		if (!failed) this.selected.delete(oldPath);
		if (failed) new Notice(t("Delete failed — see the console for details."));
	}

	private async toggleHidden(item: BookmarkItem): Promise<void> {
		const next = !item.hidden;
		try {
			await this.app.fileManager.processFrontMatter(
				item.file,
				(fm: Record<string, unknown>) => {
					if (next) fm.hidden = true;
					else delete fm.hidden;
				},
			);
			item.hidden = next;
			this.refreshAfterVisibilityChange();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Failed to update hidden: {msg}", { msg }));
		}
	}

	private async deleteBrokenSelected(): Promise<void> {
		const targets = this.items.filter(
			(i) => i.broken && this.selected.has(i.file.path),
		);
		if (targets.length === 0) return;
		const { trashedPaths, failed } = await trashBookmarks(
			this.plugin,
			targets.map((item) => item.file),
		);
		for (const path of trashedPaths) this.selected.delete(path);
		if (failed > 0)
			new Notice(
				failed === 1
					? t("{count} deletion failed.", { count: failed })
					: t("{count} deletions failed.", { count: failed }),
			);
	}

	private async hideSelected(): Promise<void> {
		const targets = this.items.filter((i) => this.selected.has(i.file.path));
		if (targets.length === 0) return;
		let failed = 0;
		for (const item of targets) {
			try {
				await this.app.fileManager.processFrontMatter(
					item.file,
					(fm: Record<string, unknown>) => {
						fm.hidden = true;
					},
				);
				item.hidden = true;
			} catch {
				failed++;
			}
		}
		this.selected.clear();
		if (failed > 0)
			new Notice(
				failed === 1
					? t("{count} bookmark could not be hidden.", { count: failed })
					: t("{count} bookmarks could not be hidden.", { count: failed }),
			);
		this.refreshAfterVisibilityChange();
	}

	/** Hidden-state changes affect both the card list and the tree sidebar counts. */
	private refreshAfterVisibilityChange(): void {
		if (this.isTreeMode()) this.renderTreeSidebar();
		this.renderGrid();
	}

	private moveToCategory(item: BookmarkItem): void {
		const folders = readTaxonomy(
			this.app,
			this.plugin.settings.rootFolder,
			this.plugin.settings.brokenFolderName,
		).folders;
		new FolderSuggestModal(this.app, folders, (rel) => {
			void this.doMove(item, sanitizeFolderPath(rel));
		}).open();
	}

	private async doMove(item: BookmarkItem, rel: string): Promise<void> {
		await this.moveBookmarkPathsToCategory([item.file.path], rel);
	}

	private async regenerateTags(item: BookmarkItem): Promise<void> {
		const notice = new Notice(t("Fetching tags…"), 0);
		try {
			const html = await fetchHtml(item.url);
			const metadata = parseMetadata(html, item.url, this.plugin.settings.excerptLength);
			const taxonomy = readTaxonomy(
				this.app,
				this.plugin.settings.rootFolder,
				this.plugin.settings.brokenFolderName,
			);
			const classification = await classifyBookmark(
				this.plugin.settings,
				{
					url: item.url,
					domain: metadata.domain,
					title: metadata.title,
					description: metadata.description,
					excerpt: metadata.excerpt,
				},
				taxonomy,
			);
			notice.hide();
			new RegenerateTagsModal(
				this.app,
				item.title,
				classification.tags,
				(tags) => {
					void this.app.fileManager
						.processFrontMatter(item.file, (fm: Record<string, unknown>) => {
							fm.tags = tags;
						})
						.catch((error: unknown) => {
							const msg = error instanceof Error ? error.message : String(error);
							new Notice(t("Failed to update tags: {msg}", { msg }));
						});
				},
				collectTagStats(this.items),
			).open();
		} catch (error) {
			notice.hide();
			const msg = error instanceof Error ? error.message : String(error);
			new Notice(t("Regenerate tags failed: {msg}", { msg }));
		}
	}

}

/** The shared filter criteria applied by both normal browsing and related-bookmarks mode. */
export interface BookmarkFilterOptions {
	search: string;
	searchScope: "global" | "category";
	activeCategory: string | null;
	domainFilter: string;
	folderFilter: string;
	typeFilter: string;
	favoritesOnly: boolean;
	brokenOnly: boolean;
	tagFilter: string;
	showHidden: boolean;
	readingFilter: "all" | ReadingStatus;
	dueOnly: boolean;
}

/**
 * True when `item` satisfies every active filter (search terms, category scope,
 * domain/folder/type filters, favorites/broken-only, tag filter, hidden visibility).
 * Shared by `filtered()`'s normal-mode branch and `relatedItems()`'s candidate
 * filtering, so related-bookmarks mode narrows by the same criteria instead of
 * bypassing them.
 */
export function matchesFilters(item: BookmarkItem, opts: BookmarkFilterOptions): boolean {
	const query = parseSearchQuery(opts.search);
	const explicitHidden = query.flags.hidden === true;
	if (item.hidden && !opts.showHidden && !explicitHidden) return false;
	// Category scope shows bookmarks filed directly in the entered category only,
	// matching folder semantics: moving a bookmark into a subcategory removes it
	// from the parent category's view and count. Global scope still shows everything.
	if (
		opts.searchScope === "category" &&
		opts.activeCategory !== null &&
		item.folder !== opts.activeCategory
	) {
		return false;
	}
	if (
		opts.domainFilter &&
		item.domain.toLowerCase().replace(/^www\./, "") !== opts.domainFilter
	) {
		return false;
	}
	if (opts.folderFilter && item.folder !== opts.folderFilter) return false;
	if (opts.typeFilter && item.type !== opts.typeFilter) return false;
	if (opts.favoritesOnly && !item.favorite) return false;
	if (opts.brokenOnly && !item.broken) return false;
	if (opts.tagFilter && !item.tags.includes(opts.tagFilter)) return false;
	if (opts.readingFilter !== "all" && item.readingStatus !== opts.readingFilter) {
		return false;
	}
	if (
		opts.dueOnly &&
		!(
			item.reminderAt !== "" &&
			isReminderDue(item.reminderAt) &&
			item.readingStatus !== "done"
		)
	) {
		return false;
	}
	return matchesSearchQuery(item, query);
}

/**
 * Bookmarks related to `source` out of `candidates`, ranked by shared tags, then
 * domain, then type. Candidates are narrowed by `matchesFilters(c, opts)` (the same
 * criteria as normal browsing mode) before scoring/ranking, so an over-`MAX_RELATED`
 * candidate pool is filtered first and then truncated, not the other way around.
 */
export function computeRelatedItems(
	candidates: BookmarkItem[],
	source: BookmarkItem,
	opts: BookmarkFilterOptions,
): BookmarkItem[] {
	const srcTags = new Set(source.tags.map((t) => t.toLowerCase()));
	const srcDomain = source.domain.toLowerCase().replace(/^www\./, "");
	const scored = candidates
		.filter((c) => {
			if (c.file.path === source.file.path) return false;
			return matchesFilters(c, opts);
		})
		.map((c) => {
			const sharedTags = c.tags.filter((t) => srcTags.has(t.toLowerCase())).length;
			const cDomain = c.domain.toLowerCase().replace(/^www\./, "");
			const sameDomain = srcDomain && cDomain === srcDomain ? 1 : 0;
			const sameType = c.type === source.type ? 1 : 0;
			return { item: c, sharedTags, sameDomain, sameType };
		})
		// Include on at least one shared tag or the same domain; type alone is too broad.
		.filter((s) => s.sharedTags >= 1 || s.sameDomain === 1);
	scored.sort(
		(a, b) =>
			b.sharedTags - a.sharedTags ||
			b.sameDomain - a.sameDomain ||
			b.sameType - a.sameType ||
			b.item.created.localeCompare(a.item.created),
	);
	return scored.slice(0, MAX_RELATED).map((s) => s.item);
}

function unique(values: string[]): string[] {
	return Array.from(new Set(values));
}

/**
 * Items the board's other surfaces (tag counts, folder/type filter options) may derive
 * from: excludes hidden bookmarks unless the Hidden toggle is on, mirroring the same
 * `item.hidden && !showHidden` condition the card grid and category tiles already use.
 * Exported so it can be unit-tested without instantiating the `ItemView`.
 */
export function visibleItems(items: BookmarkItem[], showHidden: boolean): BookmarkItem[] {
	return items.filter((item) => !(item.hidden && !showHidden));
}
