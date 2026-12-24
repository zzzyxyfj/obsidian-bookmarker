import { App, Modal, Setting } from "obsidian";
import { t } from "./i18n";

/** Small multi-line prompt to add or paste a highlight for a bookmark. */
export class HighlightModal extends Modal {
	private readonly bookmarkTitle: string;
	private readonly initialText: string;
	private readonly onSave: (text: string) => void;
	private text = "";

	constructor(
		app: App,
		bookmarkTitle: string,
		initialText: string,
		onSave: (text: string) => void,
	) {
		super(app);
		this.bookmarkTitle = bookmarkTitle;
		this.initialText = initialText;
		this.text = initialText;
		this.onSave = onSave;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: t("Add highlight") });
		contentEl.createEl("p", { cls: "bookmarker-domain-notice", text: this.bookmarkTitle });

		new Setting(contentEl).addTextArea((area) => {
			area.setValue(this.initialText).onChange((value) => {
				this.text = value;
			});
			area.inputEl.addClass("bookmarker-wide-input");
			area.inputEl.addClass("bookmarker-highlight-input");
			area.inputEl.rows = 6;
			window.setTimeout(() => area.inputEl.focus(), 0);
		});

		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(t("Save"))
					.setCta()
					.onClick(() => {
						const text = this.text.trim();
						if (!text) return;
						this.onSave(text);
						this.close();
					}),
			)
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
