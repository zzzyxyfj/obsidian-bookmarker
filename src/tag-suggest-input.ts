import { t } from "./i18n";

export interface TagSuggestOptions {
	/** Return the candidates for the current query (already filtered by the caller). */
	getSuggestions: (query: string) => { recent: string[]; matching: string[] };
	/** Called when a suggestion is chosen (usually commit and clear the input). */
	onPick: (tag: string) => void;
}

/**
 * Attach a suggestions dropdown to an existing tag input. Returns a cleanup
 * function that removes the DOM and listeners (useful from Modal.onClose).
 */
export function attachTagSuggestions(
	inputEl: HTMLInputElement,
	opts: TagSuggestOptions,
): () => void {
	const host = inputEl.parentElement;
	if (!host) return () => {};
	host.addClass("bookmarker-tag-suggest-host");
	const dropdown = host.createDiv({
		cls: "bookmarker-tag-suggestions bookmarker-hidden",
		attr: { role: "listbox" },
	});

	let visible = false;
	let activeIndex = -1;
	let items: string[] = [];
	let itemEls: HTMLElement[] = [];
	let blurTimer: number | null = null;

	const setActive = (index: number): void => {
		if (index < 0 || index >= itemEls.length) {
			activeIndex = -1;
			for (const el of itemEls) el.removeClass("is-active");
			return;
		}
		activeIndex = index;
		itemEls.forEach((el, i) => el.toggleClass("is-active", i === index));
		itemEls[index]?.scrollIntoView?.({ block: "nearest" });
	};

	const hide = (): void => {
		visible = false;
		activeIndex = -1;
		dropdown.addClass("bookmarker-hidden");
		while (dropdown.firstChild) dropdown.removeChild(dropdown.firstChild);
		items = [];
		itemEls = [];
	};

	const pick = (tag: string): void => {
		hide();
		opts.onPick(tag);
	};

	const refresh = (): void => {
		const { recent, matching } = opts.getSuggestions(inputEl.value);
		items = [];
		itemEls = [];
		while (dropdown.firstChild) dropdown.removeChild(dropdown.firstChild);

		const addGroup = (title: string, tags: string[]): void => {
			if (tags.length === 0) return;
			dropdown.createDiv({ cls: "bookmarker-tag-suggestion-group", text: title });
			for (const tag of tags) {
				const index = items.length;
				items.push(tag);
				const item = dropdown.createDiv({
					cls: "bookmarker-tag-suggestion",
					text: tag,
					attr: { role: "option" },
				});
				item.addEventListener("mousedown", (event) => event.preventDefault());
				item.addEventListener("mouseenter", () => setActive(index));
				item.addEventListener("click", () => pick(tag));
				itemEls.push(item);
			}
		};
		addGroup(t("Recent tags"), recent);
		addGroup(t("Suggestions"), matching);

		if (items.length === 0) {
			visible = false;
			activeIndex = -1;
			dropdown.addClass("bookmarker-hidden");
			return;
		}
		visible = true;
		activeIndex = -1;
		dropdown.removeClass("bookmarker-hidden");
	};

	const onFocus = (): void => {
		if (blurTimer !== null) {
			window.clearTimeout(blurTimer);
			blurTimer = null;
		}
		activeIndex = -1;
		refresh();
	};
	const onInput = (): void => {
		activeIndex = -1;
		refresh();
	};
	const onBlur = (): void => {
		if (blurTimer !== null) window.clearTimeout(blurTimer);
		blurTimer = window.setTimeout(() => {
			blurTimer = null;
			hide();
		}, 120);
	};
	const onKeyDown = (event: KeyboardEvent): void => {
		if (event.key === "ArrowDown") {
			if (!visible) refresh();
			if (items.length === 0) return;
			event.preventDefault();
			event.stopPropagation();
			setActive((activeIndex + 1) % items.length);
			return;
		}
		if (event.key === "ArrowUp") {
			if (!visible || items.length === 0) return;
			event.preventDefault();
			event.stopPropagation();
			setActive(activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
			return;
		}
		if (event.key === "Enter") {
			if (visible && activeIndex >= 0 && activeIndex < items.length) {
				event.preventDefault();
				event.stopImmediatePropagation();
				pick(items[activeIndex]);
			}
			return;
		}
		if (event.key === "Escape" || event.key === "Tab") {
			if (!visible) return;
			hide();
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
			}
		}
	};

	inputEl.addEventListener("focus", onFocus);
	inputEl.addEventListener("input", onInput);
	inputEl.addEventListener("blur", onBlur);
	// Capture so Enter on a highlighted suggestion runs before the modal's own
	// bubble-phase "commit typed tag" handler.
	inputEl.addEventListener("keydown", onKeyDown, true);

	return () => {
		if (blurTimer !== null) window.clearTimeout(blurTimer);
		inputEl.removeEventListener("focus", onFocus);
		inputEl.removeEventListener("input", onInput);
		inputEl.removeEventListener("blur", onBlur);
		inputEl.removeEventListener("keydown", onKeyDown, true);
		dropdown.remove();
		host.removeClass("bookmarker-tag-suggest-host");
	};
}
