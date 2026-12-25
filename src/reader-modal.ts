import { App, Modal, Notice } from "obsidian";
import type { BookmarkItem } from "./bookmark-data";
import { HighlightModal } from "./highlight-modal";
import { openExternalUrl } from "./external";
import { t } from "./i18n";
import { fetchHtml } from "./metadata";
import { appendHighlight } from "./note-writer";
import { extractReaderContent, ReaderBlock } from "./reader";

/** Distraction-free reading window with selection-to-highlight support. */
export class ReaderModal extends Modal {
	private readonly item: BookmarkItem;
	private bodyEl: HTMLElement | null = null;
	private readerTitleEl: HTMLElement | null = null;
	private readerDomainEl: HTMLElement | null = null;
	private closed = false;
	private loadToken = 0;

	constructor(app: App, item: BookmarkItem) {
		super(app);
		this.item = item;
	}

	onOpen(): void {
		this.closed = false;
		this.loadToken++;
		const token = this.loadToken;
		this.modalEl.addClass("bookmarker-reader-modal");

		const { contentEl } = this;
		contentEl.empty();

		const header = contentEl.createDiv({ cls: "bookmarker-reader-header" });
		const titleWrap = header.createDiv({ cls: "bookmarker-reader-title" });
		this.readerTitleEl = titleWrap.createEl("h2");
		this.readerTitleEl.setText(this.item.title);
		this.readerDomainEl = titleWrap.createSpan({ cls: "bookmarker-reader-status" });
		this.readerDomainEl.setText(this.item.domain);

		const actions = header.createDiv({ cls: "bookmarker-reader-actions" });
		const openBtn = actions.createEl("button", { text: t("Open original") });
		openBtn.addEventListener("click", () => openExternalUrl(this.item.url));
		const highlightBtn = actions.createEl("button", { text: t("Highlight selection") });
		highlightBtn.addEventListener("click", () => this.promptHighlight());
		const closeBtn = actions.createEl("button", { text: t("Close") });
		closeBtn.addEventListener("click", () => this.close());

		this.bodyEl = contentEl.createDiv({ cls: "bookmarker-reader-content" });
		const loading = this.bodyEl.createEl("p", { cls: "bookmarker-reader-status" });
		loading.setText(t("Loading article…"));

		void this.loadArticle(token);
	}

	private async loadArticle(token: number): Promise<void> {
		let html: string;
		try {
			html = await fetchHtml(this.item.url);
		} catch {
			if (!this.isCurrent(token)) return;
			this.renderError();
			return;
		}
		if (!this.isCurrent(token)) return;
		try {
			const content = extractReaderContent(html, this.item.url);
			if (!content.blocks.length) {
				this.renderError();
				return;
			}
			if (content.title) this.readerTitleEl?.setText(content.title);
			if (content.siteName) this.readerDomainEl?.setText(content.siteName);
			this.renderBlocks(content.blocks);
		} catch {
			this.renderError();
		}
	}

	private isCurrent(token: number): boolean {
		return (
			!this.closed &&
			token === this.loadToken &&
			Boolean(this.bodyEl?.isConnected)
		);
	}

	private renderBlocks(blocks: ReaderBlock[]): void {
		const body = this.bodyEl;
		if (!body) return;
		body.empty();
		for (const block of blocks) {
			switch (block.type) {
				case "heading": {
					const tag = block.level === 2 ? "h2" : block.level === 3 ? "h3" : "h4";
					const heading = body.createEl(tag);
					heading.setText(block.text);
					break;
				}
				case "paragraph": {
					const p = body.createEl("p");
					p.setText(block.text);
					break;
				}
				case "quote": {
					const quote = body.createEl("blockquote");
					quote.setText(block.text);
					break;
				}
				case "code": {
					const pre = body.createEl("pre");
					const code = pre.createEl("code");
					code.setText(block.text);
					break;
				}
				case "list": {
					const list = body.createEl(block.ordered ? "ol" : "ul");
					for (const entry of block.items) {
						const li = list.createEl("li");
						li.setText(entry);
					}
					break;
				}
			}
		}
	}

	private renderError(): void {
		const body = this.bodyEl;
		if (!body) return;
		body.empty();
		const error = body.createEl("p", { cls: "bookmarker-reader-error" });
		error.setText(t("Could not load article text."));
		if (this.item.description) {
			const fallback = body.createEl("p", { cls: "bookmarker-reader-status" });
			fallback.setText(this.item.description);
		}
	}

	private promptHighlight(): void {
		let selected = "";
		const selection = window.getSelection();
		if (selection && selection.rangeCount > 0) {
			const anchor = selection.anchorNode;
			if (anchor && this.bodyEl && this.bodyEl.contains(anchor)) {
				selected = selection.toString().trim();
			}
		}
		new HighlightModal(this.app, this.item.title, selected, (text) => {
			void appendHighlight(this.app, this.item.file, text)
				.then(() => new Notice(t("Highlight saved.")))
				.catch((error: unknown) => {
					const msg = error instanceof Error ? error.message : String(error);
					new Notice(t("Save highlight failed: {msg}", { msg }));
				});
		}).open();
	}

	onClose(): void {
		this.closed = true;
		this.loadToken++;
		this.bodyEl = null;
		this.readerTitleEl = null;
		this.readerDomainEl = null;
		this.contentEl.empty();
	}
}
