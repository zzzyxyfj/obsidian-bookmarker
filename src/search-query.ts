import type { BookmarkItem } from "./bookmark-data";

/**
 * Parsed representation of the bookmark board's search box. Pure data — no Obsidian
 * APIs — so it can be unit-tested and reused by the board's filter predicate.
 */
export interface ParsedSearchQuery {
	/** Plain words/phrases that must all appear (lowercased). */
	textTerms: string[];
	excludedTextTerms: string[];
	/** Lowercased `content:` terms matched against the note body only. */
	bodyTerms: string[];
	excludedBodyTerms: string[];
	tags: string[];
	excludedTags: string[];
	domains: string[];
	excludedDomains: string[];
	types: string[];
	excludedTypes: string[];
	folders: string[];
	excludedFolders: string[];
	flags: {
		favorite: boolean;
		broken: boolean;
		hidden: boolean;
		uncategorized: boolean;
	};
	excludedFlags: {
		favorite: boolean;
		broken: boolean;
		hidden: boolean;
		uncategorized: boolean;
	};
}

interface SearchToken {
	value: string;
	/** True when the raw token begins with a quote (so its leading `-` is literal). */
	startsQuoted: boolean;
	/** True when the token (or the text after a leading `-`) began with a quote. */
	quotedContent: boolean;
}

function emptyQuery(): ParsedSearchQuery {
	return {
		textTerms: [],
		excludedTextTerms: [],
		bodyTerms: [],
		excludedBodyTerms: [],
		tags: [],
		excludedTags: [],
		domains: [],
		excludedDomains: [],
		types: [],
		excludedTypes: [],
		folders: [],
		excludedFolders: [],
		flags: { favorite: false, broken: false, hidden: false, uncategorized: false },
		excludedFlags: { favorite: false, broken: false, hidden: false, uncategorized: false },
	};
}

/**
 * Split the raw query on whitespace while keeping quoted spans (including
 * `key:"quoted value"`) in one token. Quotes are stripped; inside quotes `\"` and
 * `\\` are unescaped. An unclosed quote simply runs to the end of the input.
 */
function tokenize(raw: string): SearchToken[] {
	const tokens: SearchToken[] = [];
	const length = raw.length;
	let i = 0;
	while (i < length) {
		while (i < length && /\s/.test(raw[i])) i++;
		if (i >= length) break;
		let value = "";
		const startsQuoted = raw[i] === '"';
		const quotedContent = startsQuoted || (raw[i] === "-" && raw[i + 1] === '"');
		while (i < length && !/\s/.test(raw[i])) {
			const ch = raw[i];
			if (ch === '"') {
				i++;
				while (i < length) {
					const inner = raw[i];
					if (
						inner === "\\" &&
						i + 1 < length &&
						(raw[i + 1] === '"' || raw[i + 1] === "\\")
					) {
						value += raw[i + 1];
						i += 2;
						continue;
					}
					if (inner === '"') {
						i++;
						break;
					}
					value += inner;
					i++;
				}
				continue;
			}
			value += ch;
			i++;
		}
		tokens.push({ value, startsQuoted, quotedContent });
	}
	return tokens;
}

/** Lowercase, strip `www.`, and extract the hostname when given a full URL. */
export function normalizeDomain(value: string): string {
	let domain = typeof value === "string" ? value.trim().toLowerCase() : "";
	if (!domain) return "";
	if (domain.includes("://")) {
		try {
			domain = new URL(domain).hostname;
		} catch {
			const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(domain);
			domain = match ? match[1] : domain;
		}
	}
	return domain.replace(/^www\./, "");
}

function addText(query: ParsedSearchQuery, text: string, negated: boolean): void {
	const term = text.toLowerCase();
	if (!term) return;
	(negated ? query.excludedTextTerms : query.textTerms).push(term);
}

function addTag(query: ParsedSearchQuery, tag: string, negated: boolean): void {
	if (!tag) return;
	(negated ? query.excludedTags : query.tags).push(tag);
}

function isKnownFlag(value: string): value is keyof ParsedSearchQuery["flags"] {
	return (
		value === "favorite" ||
		value === "broken" ||
		value === "hidden" ||
		value === "uncategorized"
	);
}

/**
 * Parse the search box syntax. Never throws: unclosed quotes, empty operator
 * values, and standalone `-` all have deterministic behavior. Unknown `key:value`
 * prefixes (including `https://...`) stay ordinary text terms.
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
	const query = emptyQuery();
	if (typeof raw !== "string") return query;
	for (const token of tokenize(raw)) {
		let negated = false;
		let text = token.value;
		if (!token.startsQuoted && text.startsWith("-")) {
			negated = true;
			text = text.slice(1);
		}
		if (!text) continue;
		if (token.quotedContent) {
			addText(query, text, negated);
			continue;
		}
		if (text.startsWith("#")) {
			addTag(query, text.slice(1).trim(), negated);
			continue;
		}
		const colon = text.indexOf(":");
		if (colon > 0) {
			const key = text.slice(0, colon).toLowerCase();
			const value = text.slice(colon + 1).trim();
			switch (key) {
				case "tag": {
					const tag = value.replace(/^#/, "").trim();
					addTag(query, tag, negated);
					break;
				}
				case "domain": {
					const domain = normalizeDomain(value);
					if (domain) (negated ? query.excludedDomains : query.domains).push(domain);
					break;
				}
				case "type": {
					if (value) (negated ? query.excludedTypes : query.types).push(value);
					break;
				}
				case "folder": {
					if (value) (negated ? query.excludedFolders : query.folders).push(value);
					break;
				}
				case "content": {
					const bodyTerm = value.trim().toLowerCase();
					if (bodyTerm) {
						(negated ? query.excludedBodyTerms : query.bodyTerms).push(bodyTerm);
					}
					break;
				}
				case "is": {
					const flag = value.toLowerCase();
					if (isKnownFlag(flag)) {
						(negated ? query.excludedFlags : query.flags)[flag] = true;
					} else if (value) {
						addText(query, text, negated);
					}
					break;
				}
				default:
					addText(query, text, negated);
					break;
			}
			continue;
		}
		addText(query, text, negated);
	}
	return query;
}

/** The text a search runs against for one bookmark (substring, AND across terms). */
export function searchHaystack(item: BookmarkItem): string {
	return `${item.title} ${item.domain} ${item.url} ${item.tags.join(" ")} ${item.description} ${item.bodyText ?? ""}`;
}

/**
 * True when `item` satisfies the parsed query. Hidden visibility itself is handled
 * by the caller (`matchesFilters`) so `is:hidden` can opt hidden bookmarks in even
 * when the toolbar's Hidden toggle is off.
 */
export function matchesSearchQuery(item: BookmarkItem, query: ParsedSearchQuery): boolean {
	const text = searchHaystack(item).toLowerCase();
	for (const term of query.textTerms) {
		if (!text.includes(term)) return false;
	}
	for (const term of query.excludedTextTerms) {
		if (text.includes(term)) return false;
	}

	const body = (item.bodyText ?? "").toLowerCase();
	for (const term of query.bodyTerms) {
		if (!body.includes(term)) return false;
	}
	for (const term of query.excludedBodyTerms) {
		if (body.includes(term)) return false;
	}

	const itemTags = new Set(item.tags.map((tag) => tag.toLowerCase()));
	for (const tag of query.tags) {
		if (!itemTags.has(tag.toLowerCase())) return false;
	}
	for (const tag of query.excludedTags) {
		if (itemTags.has(tag.toLowerCase())) return false;
	}

	const domain = normalizeDomain(item.domain);
	for (const wanted of query.domains) {
		if (domain !== normalizeDomain(wanted)) return false;
	}
	for (const unwanted of query.excludedDomains) {
		if (domain === normalizeDomain(unwanted)) return false;
	}

	const type = item.type.toLowerCase();
	for (const wanted of query.types) {
		if (type !== wanted.toLowerCase()) return false;
	}
	for (const unwanted of query.excludedTypes) {
		if (type === unwanted.toLowerCase()) return false;
	}

	const folder = item.folder.toLowerCase();
	for (const wanted of query.folders) {
		if (folder !== wanted.toLowerCase()) return false;
	}
	for (const unwanted of query.excludedFolders) {
		if (folder === unwanted.toLowerCase()) return false;
	}

	if (query.flags.favorite && item.favorite !== true) return false;
	if (query.flags.broken && item.broken !== true) return false;
	if (query.flags.hidden && item.hidden !== true) return false;
	if (query.flags.uncategorized && item.folder !== "") return false;
	if (query.excludedFlags.favorite && item.favorite === true) return false;
	if (query.excludedFlags.broken && item.broken === true) return false;
	if (query.excludedFlags.hidden && item.hidden === true) return false;
	if (query.excludedFlags.uncategorized && item.folder === "") return false;
	return true;
}
