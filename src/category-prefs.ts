import type { CategoryLayoutPreference } from "./settings";

/** Global layout defaults inherited by categories without their own override. */
export interface LayoutDefaults {
	displayMode: "cards" | "list" | "headlines";
	sortMode: "added" | "modified" | "az" | "za";
	cardSize: "small" | "medium" | "large";
}

function isDisplayMode(value: unknown): value is LayoutDefaults["displayMode"] {
	return value === "cards" || value === "list" || value === "headlines";
}

function isSortMode(value: unknown): value is LayoutDefaults["sortMode"] {
	return value === "added" || value === "modified" || value === "az" || value === "za";
}

function isCardSize(value: unknown): value is LayoutDefaults["cardSize"] {
	return value === "small" || value === "medium" || value === "large";
}

/** Clean one category override object, dropping invalid fields. */
export function normalizeCategoryPreference(raw: unknown): CategoryLayoutPreference {
	const out: CategoryLayoutPreference = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	const record = raw as Record<string, unknown>;
	if (isDisplayMode(record.displayMode)) out.displayMode = record.displayMode;
	if (isSortMode(record.sortMode)) out.sortMode = record.sortMode;
	if (isCardSize(record.cardSize)) out.cardSize = record.cardSize;
	return out;
}

/**
 * Resolve the effective layout for a category. `null` (All bookmarks) uses the
 * global defaults; otherwise each valid override field replaces its default.
 */
export function effectiveLayout(
	preferences: Record<string, CategoryLayoutPreference>,
	category: string | null,
	defaults: LayoutDefaults,
): LayoutDefaults {
	if (category === null) return { ...defaults };
	const pref = normalizeCategoryPreference((preferences ?? {})[category]);
	return {
		displayMode: pref.displayMode ?? defaults.displayMode,
		sortMode: pref.sortMode ?? defaults.sortMode,
		cardSize: pref.cardSize ?? defaults.cardSize,
	};
}

/** Rewrite override keys when a category is renamed or moved. */
export function remapCategoryPreferenceKeys(
	preferences: Record<string, CategoryLayoutPreference>,
	oldPrefix: string,
	newPrefix: string,
): Record<string, CategoryLayoutPreference> {
	const out: Record<string, CategoryLayoutPreference> = {};
	const source = preferences ?? {};
	if (!oldPrefix) {
		for (const [key, value] of Object.entries(source)) out[key] = value;
		return out;
	}
	const childPrefix = `${oldPrefix}/`;
	for (const [key, value] of Object.entries(source)) {
		let nextKey = key;
		if (key === oldPrefix) nextKey = newPrefix;
		else if (key.startsWith(childPrefix)) nextKey = `${newPrefix}${key.slice(oldPrefix.length)}`;
		out[nextKey] = value;
	}
	return out;
}

/** Drop overrides for a removed category and all of its descendants. */
export function removeCategoryPreferenceKeys(
	preferences: Record<string, CategoryLayoutPreference>,
	prefix: string,
): Record<string, CategoryLayoutPreference> {
	const out: Record<string, CategoryLayoutPreference> = {};
	const childPrefix = `${prefix}/`;
	for (const [key, value] of Object.entries(preferences ?? {})) {
		if (key === prefix || (prefix !== "" && key.startsWith(childPrefix))) continue;
		out[key] = value;
	}
	return out;
}
