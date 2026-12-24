import { App, Modal, Setting } from "obsidian";
import { t } from "./i18n";

export interface TextPromptOptions {
	title: string;
	description?: string;
	initial?: string;
	placeholder?: string;
	onSubmit: (value: string) => void | Promise<void>;
}

/** Small single-field prompt modal (folder creation / rename). */
export class TextPromptModal extends Modal {
	private readonly opts: TextPromptOptions;
	private value: string;

	constructor(app: App, opts: TextPromptOptions) {
		super(app);
		this.opts = opts;
		this.value = opts.initial ?? "";
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: this.opts.title });
		if (this.opts.description) {
			contentEl.createEl("p", { cls: "bookmarker-domain-notice", text: this.opts.description });
		}

		const submit = (): void => {
			const value = this.value.trim();
			if (!value) return;
			this.close();
			void this.opts.onSubmit(value);
		};

		new Setting(contentEl).addText((text) => {
			text
				.setPlaceholder(this.opts.placeholder ?? "")
				.setValue(this.value)
				.onChange((value) => {
					this.value = value;
				});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					submit();
				}
			});
			window.setTimeout(() => {
				text.inputEl.focus();
				text.inputEl.select();
			}, 0);
		});

		new Setting(contentEl)
			.addButton((button) =>
				button.setButtonText(t("Save")).setCta().onClick(submit),
			)
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
