import type { BookmarkItem } from "./bookmark-data";

export interface TagSuggestion {
	/** Display casing (first seen for this case-insensitive tag). */
	tag: string;
	/** How many bookmarks carry the tag. */
	count: number;
}

export interface TagStats {
	/** All tags, case-insensitively merged, sorted by count desc then name asc. */
	all: TagSuggestion[];
	/** Recently used tag names (deduped, newest first, at most 12). */
	recent: string[];
}

const MAX_RECENT = 12;
const DEFAULT_SUGGEST_LIMIT = 8;

/** Count tag usage and derive recent tags (by bookmark modification time). */
export function collectTagStats(
	items: Pick<BookmarkItem, "tags" | "modified">[],
): TagStats {
	const byKey = new Map<string, TagSuggestion>();
	for (const item of items) {
		for (const tag of item.tags ?? []) {
			if (!tag) continue;
			const key = tag.toLowerCase();
			const existing = byKey.get(key);
			if (existing) existing.count++;
			else byKey.set(key, { tag, count: 1 });
		}
	}
	const all = [...byKey.values()].sort(
		(a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
	);

	const recent: string[] = [];
	const seen = new Set<string>();
	const ordered = items
		.map((item, index) => ({
			item,
			index,
			modified: typeof item.modified === "number" ? item.modified : 0,
		}))
		.sort((a, b) => b.modified - a.modified || a.index - b.index);
	for (const { item } of ordered) {
		for (const tag of item.tags ?? []) {
			if (!tag) continue;
			const key = tag.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			recent.push(tag);
			if (recent.length >= MAX_RECENT) return { all, recent };
		}
	}
	return { all, recent };
}

/** Filter suggestions for the current query, excluding already-selected tags. */
export function suggestTags(
	query: string,
	stats: TagStats,
	exclude: string[],
	limit: number = DEFAULT_SUGGEST_LIMIT,
): { recent: string[]; matching: TagSuggestion[] } {
	const needle = query.trim().toLowerCase();
	const excluded = new Set(exclude.map((tag) => tag.toLowerCase()));
	const recent = stats.recent
		.filter(
			(tag) =>
				!excluded.has(tag.toLowerCase()) &&
				(needle === "" || tag.toLowerCase().includes(needle)),
		)
		.slice(0, Math.max(0, limit));
	const recentKeys = new Set(recent.map((tag) => tag.toLowerCase()));
	const matching = stats.all
		.filter(
			(entry) =>
				!excluded.has(entry.tag.toLowerCase()) &&
				!recentKeys.has(entry.tag.toLowerCase()) &&
				(needle === "" || entry.tag.toLowerCase().includes(needle)),
		)
		.slice(0, Math.max(0, limit));
	return { recent, matching };
}
