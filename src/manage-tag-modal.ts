import { App, ButtonComponent, Modal, Setting } from "obsidian";
import { t } from "./i18n";
import { attachTagSuggestions } from "./tag-suggest-input";
import { suggestTags } from "./tag-suggest";
import type { TagStats } from "./tag-suggest";

interface ManageTagOptions {
	tag: string;
	usage: number;
	/** Tag usage/recency stats for the replacement input autocomplete. */
	suggestions?: TagStats;
	onReplace: (replacement: string) => void | Promise<void>;
	onDelete: () => void | Promise<void>;
}

/**
 * Right-click action for a tag chip: replace the tag with another across all
 * bookmarks, or delete it everywhere. Replace is enabled once a new tag is typed;
 * Delete removes it from every note (and therefore from the tag panel).
 */
export class ManageTagModal extends Modal {
	private readonly opts: ManageTagOptions;
	private replacement = "";
	private replaceButton: ButtonComponent | null = null;
	private readonly tagSuggestionCleanups: Array<() => void> = [];

	constructor(app: App, opts: ManageTagOptions) {
		super(app);
		this.opts = opts;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: t('Manage tag "{tag}"', { tag: this.opts.tag }) });
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice",
			text: t(
				"Used on {usage} bookmark(s). Replace it with another tag, or delete it from all of them.",
				{ usage: this.opts.usage },
			),
		});

		new Setting(contentEl).setName(t("Replace with")).addText((text) => {
			text.setPlaceholder(t("new tag (optional)")).onChange((value) => {
				this.replacement = value.replace(/^#/, "").trim();
				this.replaceButton?.setDisabled(this.replacement.length === 0);
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter" && this.replacement) {
					event.preventDefault();
					this.doReplace();
				}
			});
			const stats = this.opts.suggestions ?? { all: [], recent: [] };
			this.tagSuggestionCleanups.push(
				attachTagSuggestions(text.inputEl, {
					getSuggestions: (query) => {
						const { recent, matching } = suggestTags(query, stats, [this.opts.tag]);
						return { recent, matching: matching.map((entry) => entry.tag) };
					},
					onPick: (tag) => {
						this.replacement = tag;
						text.setValue(tag);
						this.replaceButton?.setDisabled(this.replacement.length === 0);
					},
				}),
			);
		});

		new Setting(contentEl)
			.addButton((button) => {
				this.replaceButton = button;
				button.setButtonText(t("Replace")).setCta().setDisabled(true).onClick(() => this.doReplace());
			})
			.addButton((button) => {
				// mod-warning is the stable CSS class behind the (version-gated) destructive
				// button helpers; applying it directly keeps minAppVersion at 1.7.2.
				button.buttonEl.addClass("mod-warning");
				button.setButtonText(t("Delete from all")).onClick(() => this.doDelete());
			})
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		for (const cleanup of this.tagSuggestionCleanups) cleanup();
		this.tagSuggestionCleanups.length = 0;
		this.contentEl.empty();
	}

	private doReplace(): void {
		if (!this.replacement) return;
		this.close();
		void this.opts.onReplace(this.replacement);
	}

	private doDelete(): void {
		this.close();
		void this.opts.onDelete();
	}
}
