import { App, Modal, Setting } from "obsidian";
import { t } from "./i18n";
import { attachTagSuggestions } from "./tag-suggest-input";
import { suggestTags } from "./tag-suggest";
import type { TagStats } from "./tag-suggest";

/**
 * Review window for re-proposed tags: shows the AI suggestion as removable chips
 * plus an add-tag input, and applies the final list on Save.
 */
export class RegenerateTagsModal extends Modal {
	private readonly title: string;
	private tags: string[];
	private readonly onApply: (tags: string[]) => void;
	private readonly stats: TagStats;
	private tagsEl!: HTMLElement;
	private readonly tagSuggestionCleanups: Array<() => void> = [];

	constructor(
		app: App,
		title: string,
		tags: string[],
		onApply: (tags: string[]) => void,
		stats?: TagStats,
	) {
		super(app);
		this.title = title;
		this.tags = [...tags];
		this.onApply = onApply;
		this.stats = stats ?? { all: [], recent: [] };
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: t("Regenerate tags") });
		contentEl.createEl("p", { cls: "bookmarker-domain-notice", text: this.title });

		const tagsSetting = new Setting(contentEl).setName(t("Tags"));
		this.tagsEl = tagsSetting.controlEl.createDiv({ cls: "bookmarker-tags" });
		this.renderTags();

		new Setting(contentEl).setName(t("Add tag")).addText((text) => {
			const addTag = (raw: string) => {
				const tag = raw.replace(/^#/, "").trim();
				if (tag && !this.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
					this.tags.push(tag);
					this.renderTags();
				}
				text.setValue("");
			};
			text.inputEl.addEventListener("keydown", (e) => {
				if (e.key !== "Enter") return;
				e.preventDefault();
				addTag(text.getValue());
			});
			this.tagSuggestionCleanups.push(
				attachTagSuggestions(text.inputEl, {
					getSuggestions: (query) => {
						const { recent, matching } = suggestTags(query, this.stats, this.tags);
						return { recent, matching: matching.map((entry) => entry.tag) };
					},
					onPick: (tag) => addTag(tag),
				}),
			);
		});

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(t("Save"))
					.setCta()
					.onClick(() => {
						this.onApply(this.tags);
						this.close();
					}),
			)
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		for (const cleanup of this.tagSuggestionCleanups) cleanup();
		this.tagSuggestionCleanups.length = 0;
		this.contentEl.empty();
	}

	private renderTags(): void {
		this.tagsEl.empty();
		if (this.tags.length === 0) {
			this.tagsEl.createSpan({ cls: "bookmarker-domain-notice", text: t("No tags.") });
			return;
		}
		for (const tag of this.tags) {
			const chip = this.tagsEl.createSpan({ cls: "bookmarker-tag-chip", text: tag });
			const remove = chip.createSpan({ cls: "bookmarker-tag-remove", text: " ✕" });
			remove.addEventListener("click", () => {
				this.tags = this.tags.filter((t) => t !== tag);
				this.renderTags();
			});
		}
	}
}
