import { App, ButtonComponent, Modal, Notice, Setting } from "obsidian";
import type BookmarkerPlugin from "./main";
import { BOOKMARK_VIEW_TYPE, BookmarkView } from "./bookmark-view";
import { loadBookmarks, type BookmarkItem } from "./bookmark-data";
import { exportBookmarksToVault, type ExportFormat } from "./export-writer";
import { t } from "./i18n";

type ExportScope = "all" | "filtered" | "selected";

function findBookmarkView(app: App): BookmarkView | null {
	for (const leaf of app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)) {
		if (leaf.view instanceof BookmarkView) return leaf.view;
	}
	return null;
}

function sortByPath(items: BookmarkItem[]): BookmarkItem[] {
	return [...items].sort((a, b) => a.file.path.localeCompare(b.file.path));
}

/** Export all, currently visible, or selected bookmarks as JSON backup / CSV / HTML. */
export class ExportModal extends Modal {
	private readonly plugin: BookmarkerPlugin;
	private format: ExportFormat = "json";
	private exportScope: ExportScope = "all";
	private statusEl!: HTMLElement;
	private exportButton?: ButtonComponent;
	private exporting = false;

	constructor(app: App, plugin: BookmarkerPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: t("Export bookmarks") });
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice",
			text: t(
				"Exports are written inside your vault as a new file; existing files are never overwritten.",
			),
		});

		const view = findBookmarkView(this.app);
		const selectedCount = view ? view.getSelectedFiles().length : 0;

		new Setting(contentEl)
			.setName(t("Export format"))
			.addDropdown((dropdown) => {
				dropdown.selectEl.id = "bookmarker-export-format";
				dropdown
					.addOption("json", t("JSON backup (full fidelity)"))
					.addOption("csv", t("CSV (Raindrop-compatible)"))
					.addOption("html", t("HTML (browser bookmarks)"))
					.setValue(this.format)
					.onChange((value) => {
						if (value === "json" || value === "csv" || value === "html") {
							this.format = value;
						}
					});
			});

		new Setting(contentEl)
			.setName(t("Export scope"))
			.addDropdown((dropdown) => {
				dropdown.selectEl.id = "bookmarker-export-scope";
				dropdown.addOption("all", t("All bookmarks"));
				if (view) {
					dropdown.addOption("filtered", t("Current filtered view"));
					if (selectedCount > 0) {
						dropdown.addOption(
							"selected",
							t("Selected bookmarks ({count})", { count: selectedCount }),
						);
					}
				}
				dropdown.setValue(this.exportScope).onChange((value) => {
					if (value === "all" || value === "filtered" || value === "selected") {
						this.exportScope = value;
					}
				});
			});

		this.statusEl = contentEl.createEl("p", { cls: "bookmarker-domain-notice" });

		new Setting(contentEl)
			.addButton((button) => {
				this.exportButton = button;
				button
					.setButtonText(t("Export"))
					.setCta()
					.onClick(() => void this.runExport());
			})
			.addButton((button) =>
				button.setButtonText(t("Cancel")).onClick(() => this.close()),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private async runExport(): Promise<void> {
		if (this.exporting) return;
		this.exporting = true;
		this.exportButton?.setDisabled(true);
		this.statusEl.setText(t("Exporting…"));
		try {
			const items = this.collectItems();
			if (!items || items.length === 0) {
				this.statusEl.setText(t("No bookmarks to export."));
				return;
			}
			const { path, count } = await exportBookmarksToVault(
				this.app,
				this.plugin.settings,
				items,
				this.format,
				this.plugin.manifest.version,
			);
			this.close();
			new Notice(t("Exported {count} bookmarks to {path}.", { count, path }));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.statusEl.setText(t("Export failed: {message}", { message }));
		} finally {
			this.exporting = false;
			this.exportButton?.setDisabled(false);
		}
	}

	/** Resolve the chosen scope; null means the required bookmarks panel is gone. */
	private collectItems(): BookmarkItem[] | null {
		const all = loadBookmarks(this.app, this.plugin.settings);
		if (this.exportScope === "all") return sortByPath(all);
		const view = findBookmarkView(this.app);
		if (!view) return null;
		const files =
			this.exportScope === "filtered" ? view.getVisibleFiles() : view.getSelectedFiles();
		const paths = new Set(files.map((file) => file.path));
		return sortByPath(all.filter((item) => paths.has(item.file.path)));
	}
}
