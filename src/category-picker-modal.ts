import { App, FuzzySuggestModal } from "obsidian";

export interface CategoryChoice {
	/** Destination category full path; "" means top level or Uncategorized depending on the caller. */
	value: string;
	/** Display text (full path / Uncategorized / Top level). */
	label: string;
}

/** Reusable fuzzy picker for choosing a destination/parent/target category. */
export class CategoryPickerModal extends FuzzySuggestModal<CategoryChoice> {
	constructor(
		app: App,
		private readonly choices: CategoryChoice[],
		private readonly placeholder: string,
		private readonly onChoose: (value: string) => void,
	) {
		super(app);
		this.setPlaceholder(this.placeholder);
	}

	getItems(): CategoryChoice[] {
		return this.choices;
	}

	getItemText(item: CategoryChoice): string {
		return item.label;
	}

	onChooseItem(item: CategoryChoice): void {
		this.onChoose(item.value);
	}
}
