import { App, ButtonComponent, Modal, Notice, Setting } from "obsidian";
import type BookmarkerPlugin from "./main";
import { parseImport } from "./import";
import { importBookmarks } from "./import-writer";
import { parseBackupJson, type BackupFile } from "./export";
import { restoreBookmarks } from "./export-writer";
import { t } from "./i18n";

/** Import bookmarks from Netscape HTML, Raindrop CSV, or a Bookmarker JSON backup. */
export class ImportModal extends Modal {
	private readonly plugin: BookmarkerPlugin;
	private file: File | null = null;
	private statusEl!: HTMLElement;
	private importButton?: ButtonComponent;
	private importing = false;

	constructor(app: App, plugin: BookmarkerPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: t("Import bookmarks") });
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice",
			text: t(
				"Pick a Netscape HTML export (Pocket, Raindrop, browser) or a Raindrop CSV. Existing URLs are skipped.",
			),
		});
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice",
			text: t(
				"A Bookmarker JSON backup restores full notes including highlights and custom frontmatter.",
			),
		});

		const fileInput = contentEl.createEl("input", {
			attr: { type: "file", accept: ".html,.htm,.csv,.json" },
		});
		fileInput.addEventListener("change", () => {
			this.file = fileInput.files?.[0] ?? null;
		});

		this.statusEl = contentEl.createEl("p", { cls: "bookmarker-domain-notice" });

		new Setting(contentEl)
			.addButton((button) => {
				this.importButton = button;
				button
					.setButtonText(t("Import"))
					.setCta()
					.onClick(() => void this.run());
			})
			.addButton((button) =>
				button.setButtonText(t("Cancel")).onClick(() => this.close()),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private async run(): Promise<void> {
		if (this.importing) return;
		if (!this.file) {
			this.statusEl.setText(t("Choose a file first."));
			return;
		}
		this.importing = true;
		this.importButton?.setDisabled(true);
		try {
			const content = await this.file.text();
			const backup = readBackup(this.file.name, content);
			if (backup) {
				if (backup.bookmarks.length === 0) {
					this.statusEl.setText(t("No bookmarks found in that file."));
					return;
				}
				const { restored, skipped, failed } = await restoreBookmarks(
					this.app,
					this.plugin.settings,
					backup,
					(done, total) =>
						this.statusEl.setText(t("Importing {done}/{total}…", { done, total })),
				);
				const tail = failed ? t(", {failed} failed", { failed }) : "";
				new Notice(
					t("Restored {restored}, skipped {skipped} duplicate(s){tail}.", {
						restored,
						skipped,
						tail,
					}),
				);
				this.close();
				return;
			}
			const items = parseImport(this.file.name, content);
			if (items.length === 0) {
				this.statusEl.setText(t("No bookmarks found in that file."));
				return;
			}
			const { imported, skipped, failed } = await importBookmarks(
				this.app,
				this.plugin.settings,
				items,
				(done, total) =>
					this.statusEl.setText(t("Importing {done}/{total}…", { done, total })),
			);
			const tail = failed ? t(", {failed} failed", { failed }) : "";
			new Notice(t("Imported {imported}, skipped {skipped} duplicate(s){tail}.", {
				imported,
				skipped,
				tail,
			}));
			this.close();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.statusEl.setText(t("Import failed: {message}", { message }));
		} finally {
			this.importing = false;
			this.importButton?.setDisabled(false);
		}
	}
}

/** Parse a .json file or JSON-looking backup content; other files use the legacy importer. */
function readBackup(filename: string, content: string): BackupFile | null {
	if (/\.json$/i.test(filename)) return parseBackupJson(content);
	if (!content.trimStart().startsWith("{")) return null;
	try {
		const raw: unknown = JSON.parse(content);
		if (
			typeof raw !== "object" ||
			raw === null ||
			Array.isArray(raw) ||
			(raw as { format?: unknown }).format !== "bookmarker-backup"
		) {
			return null;
		}
	} catch {
		return null;
	}
	return parseBackupJson(content);
}
