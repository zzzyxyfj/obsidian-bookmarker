import { App, Modal, Setting } from "obsidian";
import { t } from "./i18n";

export interface ConfirmModalOptions {
	title: string;
	message: string;
	confirmLabel?: string;
	onConfirm: () => void | Promise<void>;
}

/** Small confirmation modal for destructive category actions. */
export class ConfirmModal extends Modal {
	private readonly opts: ConfirmModalOptions;

	constructor(app: App, opts: ConfirmModalOptions) {
		super(app);
		this.opts = opts;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("h2", { text: this.opts.title });
		contentEl.createEl("p", {
			cls: "bookmarker-domain-notice bookmarker-confirm-message",
			text: this.opts.message,
		});

		new Setting(contentEl)
			.addButton((button) => {
				button.setButtonText(this.opts.confirmLabel ?? t("Delete")).onClick(() => {
					this.close();
					void this.opts.onConfirm();
				});
				button.buttonEl.addClass("mod-warning");
			})
			.addButton((button) => button.setButtonText(t("Cancel")).onClick(() => this.close()));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
