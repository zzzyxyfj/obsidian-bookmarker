import type { SavedFilter } from "./settings";

/** Everything a saved filter stores besides its identity and display name. */
export type FilterSnapshot = Omit<SavedFilter, "id" | "name">;

/** Generate a unique id for a new saved filter (Web Crypto when available). */
export function newSavedFilterId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `filter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/**
 * Sanitize persisted saved filters from a possibly damaged `data.json`: drop
 * entries that are not objects or lack a usable id/name, fill missing string
 * fields with "", coerce booleans, and keep the first entry for duplicate ids.
 */
export function normalizeSavedFilters(raw: unknown): SavedFilter[] {
	if (!Array.isArray(raw)) return [];
	const out: SavedFilter[] = [];
	const seen = new Set<string>();
	for (const entry of raw) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const record = entry as Record<string, unknown>;
		const id = typeof record.id === "string" ? record.id.trim() : "";
		const name = typeof record.name === "string" ? record.name.trim() : "";
		if (!id || !name || seen.has(id)) continue;
		seen.add(id);
		out.push({
			id,
			name,
			search: asString(record.search),
			folderFilter: asString(record.folderFilter),
			tagFilter: asString(record.tagFilter),
			domainFilter: asString(record.domainFilter),
			typeFilter: asString(record.typeFilter),
			favoritesOnly: Boolean(record.favoritesOnly),
			brokenOnly: Boolean(record.brokenOnly),
			showHidden: Boolean(record.showHidden),
		});
	}
	return out;
}

/** True when a saved filter's snapshot exactly equals the current filter state. */
export function snapshotMatches(filter: SavedFilter, snapshot: FilterSnapshot): boolean {
	return (
		filter.search === snapshot.search &&
		filter.folderFilter === snapshot.folderFilter &&
		filter.tagFilter === snapshot.tagFilter &&
		filter.domainFilter === snapshot.domainFilter &&
		filter.typeFilter === snapshot.typeFilter &&
		filter.favoritesOnly === snapshot.favoritesOnly &&
		filter.brokenOnly === snapshot.brokenOnly &&
		filter.showHidden === snapshot.showHidden
	);
}

/**
 * Save a snapshot under `name`. An existing filter with the same name
 * (case-insensitive) is updated in place and keeps its id; otherwise a new
 * entry is appended. Empty names are ignored. Input arrays are never mutated.
 */
export function upsertSavedFilter(
	filters: SavedFilter[],
	name: string,
	snapshot: FilterSnapshot,
	idFactory: () => string = newSavedFilterId,
): SavedFilter[] {
	const trimmed = name.trim();
	if (!trimmed) return filters.slice();
	const index = filters.findIndex(
		(filter) => filter.name.toLowerCase() === trimmed.toLowerCase(),
	);
	if (index >= 0) {
		const next = filters.slice();
		next[index] = { ...next[index], ...snapshot };
		return next;
	}
	return [...filters, { id: idFactory(), name: trimmed, ...snapshot }];
}
