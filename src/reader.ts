/**
 * Article body extraction for the reading view. Uses DOMParser in the browser /
 * Obsidian runtime; the text helpers are pure and unit-testable in Node.
 * Never returns HTML strings — only plain text blocks.
 */

export type ReaderBlock =
	| { type: "heading"; level: 2 | 3 | 4; text: string }
	| { type: "paragraph"; text: string }
	| { type: "list"; ordered: boolean; items: string[] }
	| { type: "quote"; text: string }
	| { type: "code"; text: string };

export interface ReaderContent {
	title: string;
	siteName: string;
	blocks: ReaderBlock[];
}

/** Collapse whitespace runs (including newlines) to single spaces and trim. */
export function normalizeReaderText(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/** Preserve internal line breaks, trimming only leading/trailing blank lines. */
function normalizeCodeText(value: string): string {
	const lines = value.replace(/\r\n?/g, "\n").split("\n");
	while (lines.length > 0 && lines[0].trim() === "") lines.shift();
	while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
	return lines.join("\n");
}

function blockLength(block: ReaderBlock): number {
	if (block.type === "list") return block.items.join("\n").length;
	return block.text.length;
}

function blockSignature(block: ReaderBlock): string {
	if (block.type === "list") return block.items.join("\n");
	return block.text;
}

export function cleanReaderBlocks(blocks: ReaderBlock[]): ReaderBlock[] {
	const out: ReaderBlock[] = [];
	let previousSignature: string | null = null;
	let totalChars = 0;
	for (const block of blocks) {
		if (out.length >= 400) break;
		let cleaned: ReaderBlock | null = null;
		if (block.type === "list") {
			const items = block.items.map(normalizeReaderText).filter(Boolean);
			if (items.length > 0) cleaned = { type: "list", ordered: block.ordered, items };
		} else if (block.type === "code") {
			const text = normalizeCodeText(block.text);
			if (text) cleaned = { type: "code", text };
		} else if (block.type === "heading") {
			const text = normalizeReaderText(block.text);
			if (text) cleaned = { type: "heading", level: block.level, text };
		} else {
			const text = normalizeReaderText(block.text);
			if (text) cleaned = { type: block.type, text };
		}
		if (!cleaned) continue;
		const signature = blockSignature(cleaned);
		if (signature === previousSignature) continue;
		const length = blockLength(cleaned);
		if (totalChars + length > 120000) break;
		out.push(cleaned);
		totalChars += length;
		previousSignature = signature;
	}
	return out;
}

/** From HTML extract readable plain-text blocks. */
export function extractReaderContent(html: string, pageUrl: string): ReaderContent {
	const doc = new DOMParser().parseFromString(html, "text/html");
	const metaContent = (selector: string): string =>
		doc.querySelector(selector)?.getAttribute("content")?.trim() ?? "";

	const title =
		metaContent('meta[property="og:title"]') ||
		doc.querySelector("title")?.textContent?.trim() ||
		"";
	const siteName = metaContent('meta[property="og:site_name"]') || hostnameOf(pageUrl);

	const root = selectRoot(doc);
	if (!root) return { title, siteName, blocks: [] };

	const clone = root.cloneNode(true) as Element;
	clone
		.querySelectorAll(
			"script, style, nav, header, footer, aside, form, noscript, iframe, svg, canvas, button, input, select, textarea, [aria-hidden=\"true\"]",
		)
		.forEach((el) => el.remove());

	const blocks = extractBlocks(clone);
	return { title, siteName, blocks: cleanReaderBlocks(blocks) };
}

function hostnameOf(url: string): string {
	try {
		return new URL(url).hostname;
	} catch {
		return "";
	}
}

function selectRoot(doc: Document): Element | null {
	const candidates: Array<Element | null> = [
		doc.querySelector("article"),
		doc.querySelector('[role="main"]'),
		doc.querySelector("main"),
		doc.body,
	];
	let fallback: Element | null = null;
	for (const candidate of candidates) {
		if (!candidate) continue;
		if (!fallback) fallback = candidate;
		if (normalizeReaderText(candidate.textContent ?? "").length >= 200) {
			return candidate;
		}
	}
	return doc.body ?? fallback;
}

const INLINE_TAGS = new Set([
	"a",
	"abbr",
	"b",
	"bdi",
	"bdo",
	"br",
	"cite",
	"code",
	"data",
	"del",
	"dfn",
	"em",
	"i",
	"ins",
	"kbd",
	"label",
	"mark",
	"q",
	"s",
	"samp",
	"small",
	"span",
	"strong",
	"sub",
	"sup",
	"time",
	"u",
	"var",
	"wbr",
]);

function headingLevel(level: number): 2 | 3 | 4 {
	if (level <= 2) return 2;
	if (level === 3) return 3;
	return 4;
}

const BLOCK_BOUNDARY_TAGS = new Set([
	"p",
	"div",
	"section",
	"article",
	"main",
	"li",
	"ul",
	"ol",
	"blockquote",
	"pre",
	"table",
	"tr",
	"td",
	"th",
	"figure",
	"figcaption",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
]);

/** Text content with breathing room between nested block elements (avoids glued paragraphs). */
function textOf(el: Element): string {
	let out = "";
	const visit = (node: Node): void => {
		if (node.nodeType === 3) {
			out += node.textContent ?? "";
			return;
		}
		if (node.nodeType !== 1) return;
		const tag = (node as Element).tagName.toLowerCase();
		if (tag === "br") {
			out += " ";
			return;
		}
		const boundary = BLOCK_BOUNDARY_TAGS.has(tag);
		if (boundary) out += " ";
		for (const child of Array.from(node.childNodes)) visit(child);
		if (boundary) out += " ";
	};
	for (const child of Array.from(el.childNodes)) visit(child);
	return normalizeReaderText(out);
}

function extractBlocks(root: Element): ReaderBlock[] {
	const out: ReaderBlock[] = [];
	walkChildren(root, out);
	return out;
}

function walkChildren(parent: Element, out: ReaderBlock[]): void {
	let inlineBuffer = "";
	const flushInline = (): void => {
		const text = normalizeReaderText(inlineBuffer);
		if (text) out.push({ type: "paragraph", text });
		inlineBuffer = "";
	};

	for (const node of Array.from(parent.childNodes)) {
		if (node.nodeType === 3) {
			inlineBuffer += node.textContent ?? "";
			continue;
		}
		if (node.nodeType !== 1) continue;
		const el = node as Element;
		const tag = el.tagName.toLowerCase();
		if (tag === "hr") {
			flushInline();
			continue;
		}
		if (INLINE_TAGS.has(tag)) {
			inlineBuffer += tag === "br" ? " " : (el.textContent ?? "");
			continue;
		}
		flushInline();
		handleElement(el, out);
	}
	flushInline();
}

function handleElement(el: Element, out: ReaderBlock[]): void {
	const tag = el.tagName.toLowerCase();

	if (/^h[1-6]$/.test(tag)) {
		const text = textOf(el);
		if (text) {
			out.push({ type: "heading", level: headingLevel(Number(tag[1])), text });
		}
		return;
	}
	if (tag === "pre") {
		const text = normalizeCodeText(el.textContent ?? "");
		if (text) out.push({ type: "code", text });
		return;
	}
	if (tag === "blockquote") {
		const text = textOf(el);
		if (text) out.push({ type: "quote", text });
		return;
	}
	if (tag === "ul" || tag === "ol") {
		collectList(el, tag === "ol", out);
		return;
	}
	if (tag === "li") {
		const parentOrdered = el.parentElement?.tagName.toLowerCase() === "ol";
		const clone = el.cloneNode(true) as Element;
		clone.querySelectorAll("ul, ol").forEach((nested) => nested.remove());
		const text = textOf(clone);
		if (text) addListBlock(out, parentOrdered, [text]);
		collectNestedLists(el, out);
		return;
	}
	if (tag === "p") {
		const text = textOf(el);
		if (text) out.push({ type: "paragraph", text });
		return;
	}

	// Containers (div, section, article, main, body, figure, table, td, dd, ...).
	walkChildren(el, out);
}

function addListBlock(out: ReaderBlock[], ordered: boolean, items: string[]): void {
	const last = out[out.length - 1];
	if (last && last.type === "list" && last.ordered === ordered) {
		last.items.push(...items);
		return;
	}
	out.push({ type: "list", ordered, items: [...items] });
}

function collectList(listEl: Element, ordered: boolean, out: ReaderBlock[]): void {
	const items: string[] = [];
	for (const child of Array.from(listEl.children)) {
		const tag = child.tagName.toLowerCase();
		if (tag === "li") {
			const clone = child.cloneNode(true) as Element;
			clone.querySelectorAll("ul, ol").forEach((nested) => nested.remove());
			const text = textOf(clone);
			if (text) items.push(text);
		}
	}
	if (items.length > 0) addListBlock(out, ordered, items);

	for (const child of Array.from(listEl.children)) {
		const tag = child.tagName.toLowerCase();
		if (tag === "ul" || tag === "ol") {
			collectList(child, tag === "ol", out);
		} else if (tag === "li") {
			collectNestedLists(child, out);
		}
	}
}

/** Lists nested inside a list item become their own list blocks after the parent items. */
function collectNestedLists(li: Element, out: ReaderBlock[]): void {
	for (const child of Array.from(li.children)) {
		const tag = child.tagName.toLowerCase();
		if (tag === "ul" || tag === "ol") {
			collectList(child, tag === "ol", out);
			continue;
		}
		if (child.getElementsByTagName("ul").length > 0 || child.getElementsByTagName("ol").length > 0) {
			collectNestedLists(child, out);
		}
	}
}
