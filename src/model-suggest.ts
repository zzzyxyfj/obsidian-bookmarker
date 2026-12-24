import { App, FuzzySuggestModal } from "obsidian";
import { t } from "./i18n";

/** Fuzzy picker over model IDs fetched from the configured AI provider. */
export class ModelSuggestModal extends FuzzySuggestModal<string> {
	private readonly models: string[];
	private readonly onChoose: (model: string) => void;

	constructor(app: App, models: string[], onChoose: (model: string) => void) {
		super(app);
		this.models = models;
		this.onChoose = onChoose;
		this.setPlaceholder(t("Search models…"));
	}

	getItems(): string[] {
		return this.models;
	}

	getItemText(model: string): string {
		return model;
	}

	onChooseItem(model: string): void {
		this.onChoose(model);
	}
}
