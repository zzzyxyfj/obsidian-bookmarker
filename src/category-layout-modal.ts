import { App, Modal, Setting } from "obsidian";
import { t } from "./i18n";
import { normalizeCategoryPreference } from "./category-prefs";
import type { LayoutDefaults } from "./category-prefs";
import type { CategoryLayoutPreference } from "./settings";

export interface CategoryLayoutModalOptions {
	/** Category path relative to the root ("" = Uncategorized). */
	category: string;
	preference: CategoryLayoutPreference;
	defaults: LayoutDefaults;
	onSave: (preference: CategoryLayoutPreference) => void;
}

const USE_GLOBAL = "__global__";

/** Edit one category's layout, sort and card-size overrides (empty = inherit global). */
export class CategoryLayoutModal extends Modal {
	private readonly opts: CategoryLayoutModalOptions;
	private displayMode: CategoryLayoutPreference["displayMode"];
	private sortMode: CategoryLayoutPreference["sortMode"];
	private cardSize: CategoryLayoutPreference["cardSize"];

	constructor(app: App, opts: CategoryLayoutModalOptions) {
		super(app);
		this.opts = opts;
		const pref = normalizeCategoryPreference(opts.preference);
		this.displayMode = pref.displayMode;
		this.sortMode = pref.sortMode;
		this.cardSize = pref.cardSize;
	}

	onOpen(): void {
		const { contentEl } = this;
		const category = this.opts.category || t("Uncategorized");
		contentEl.createEl("h2", {
			text: t("Layout & sort — {category}", { category }),
		});
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice",
			text: t("Override the global defaults for this category."),
		});

		new Setting(contentEl).setName(t("Layout")).addDropdown((dropdown) => {
			dropdown.addOption(USE_GLOBAL, t("Use global default"));
			dropdown.addOption("cards", t("Cards"));
			dropdown.addOption("list", t("List"));
			dropdown.addOption("headlines", t("Headlines"));
			dropdown.setValue(this.displayMode ?? USE_GLOBAL).onChange((value) => {
				this.displayMode =
					value === "cards" || value === "list" || value === "headlines"
						? value
						: undefined;
			});
		});

		new Setting(contentEl).setName(t("Sort")).addDropdown((dropdown) => {
			dropdown.addOption(USE_GLOBAL, t("Use global default"));
			dropdown.addOption("added", t("Added"));
			dropdown.addOption("modified", t("Modified"));
			dropdown.addOption("az", t("A → Z"));
			dropdown.addOption("za", t("Z → A"));
			dropdown.setValue(this.sortMode ?? USE_GLOBAL).onChange((value) => {
				this.sortMode =
					value === "added" ||
					value === "modified" ||
					value === "az" ||
					value === "za"
						? value
						: undefined;
			});
		});

		new Setting(contentEl).setName(t("Card size")).addDropdown((dropdown) => {
			dropdown.addOption(USE_GLOBAL, t("Use global default"));
			dropdown.addOption("small", t("Small cards"));
			dropdown.addOption("medium", t("Medium cards"));
			dropdown.addOption("large", t("Large cards"));
			dropdown.setValue(this.cardSize ?? USE_GLOBAL).onChange((value) => {
				this.cardSize =
					value === "small" || value === "medium" || value === "large"
						? value
						: undefined;
			});
		});

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(t("Save"))
					.setCta()
					.onClick(() => {
						const next: CategoryLayoutPreference = {};
						if (this.displayMode) next.displayMode = this.displayMode;
						if (this.sortMode) next.sortMode = this.sortMode;
						if (this.cardSize) next.cardSize = this.cardSize;
						this.close();
						this.opts.onSave(next);
					}),
			)
			.addButton((button) =>
				button.setButtonText(t("Reset to global")).onClick(() => {
					this.close();
					this.opts.onSave({});
				}),
			)
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
