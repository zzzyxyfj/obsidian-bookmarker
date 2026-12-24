import { test } from "node:test";
import assert from "node:assert/strict";
import {
	effectiveLayout,
	normalizeCategoryPreference,
	remapCategoryPreferenceKeys,
	removeCategoryPreferenceKeys,
} from "../src/category-prefs";
import type { LayoutDefaults } from "../src/category-prefs";
import type { CategoryLayoutPreference } from "../src/settings";

const DEFAULTS: LayoutDefaults = {
	displayMode: "cards",
	sortMode: "added",
	cardSize: "medium",
};

void test("normalizeCategoryPreference: keeps valid fields and drops invalid ones", () => {
	assert.deepEqual(
		normalizeCategoryPreference({
			displayMode: "list",
			sortMode: "az",
			cardSize: "large",
		}),
		{ displayMode: "list", sortMode: "az", cardSize: "large" },
	);
	assert.deepEqual(
		normalizeCategoryPreference({
			displayMode: "grid",
			sortMode: "random",
			cardSize: "huge",
		}),
		{},
	);
	assert.deepEqual(normalizeCategoryPreference(null), {});
	assert.deepEqual(normalizeCategoryPreference("list"), {});
	assert.deepEqual(normalizeCategoryPreference(["cards"]), {});
});

void test("effectiveLayout: null category always uses global defaults", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		"": { displayMode: "list" },
		Work: { sortMode: "za" },
	};
	assert.deepEqual(effectiveLayout(prefs, null, DEFAULTS), DEFAULTS);
});

void test("effectiveLayout: missing/empty preference inherits all defaults", () => {
	assert.deepEqual(effectiveLayout({}, "Work", DEFAULTS), DEFAULTS);
	assert.deepEqual(effectiveLayout({ Work: {} }, "Work", DEFAULTS), DEFAULTS);
});

void test("effectiveLayout: single field override keeps other global defaults", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		Work: { displayMode: "headlines" },
		Reading: { sortMode: "modified", cardSize: "small" },
	};
	assert.deepEqual(effectiveLayout(prefs, "Work", DEFAULTS), {
		displayMode: "headlines",
		sortMode: "added",
		cardSize: "medium",
	});
	assert.deepEqual(effectiveLayout(prefs, "Reading", DEFAULTS), {
		displayMode: "cards",
		sortMode: "modified",
		cardSize: "small",
	});
});

void test("effectiveLayout: empty string is the Uncategorized key", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		"": { displayMode: "list", cardSize: "large" },
	};
	assert.deepEqual(effectiveLayout(prefs, "", DEFAULTS), {
		displayMode: "list",
		sortMode: "added",
		cardSize: "large",
	});
});

void test("remapCategoryPreferenceKeys: renames the category and all descendants", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		Work: { displayMode: "list" },
		"Work/AI": { sortMode: "az" },
		"Work/AI/Papers": { cardSize: "small" },
		"Workshop": { cardSize: "large" },
		Reading: { displayMode: "headlines" },
	};
	const next = remapCategoryPreferenceKeys(prefs, "Work", "Office");
	assert.deepEqual(next, {
		Office: { displayMode: "list" },
		"Office/AI": { sortMode: "az" },
		"Office/AI/Papers": { cardSize: "small" },
		Workshop: { cardSize: "large" },
		Reading: { displayMode: "headlines" },
	});
	// Does not mutate the input.
	assert.ok("Work" in prefs);
	assert.ok(!("Office" in prefs));
});

void test("remapCategoryPreferenceKeys: empty oldPrefix is left untouched", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		"": { displayMode: "list" },
		Work: { sortMode: "az" },
	};
	assert.deepEqual(remapCategoryPreferenceKeys(prefs, "", "Renamed"), prefs);
});

void test("removeCategoryPreferenceKeys: removes category and descendants only", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		Work: { displayMode: "list" },
		"Work/AI": { sortMode: "az" },
		"Work/AI/Papers": { cardSize: "small" },
		"Work2": { cardSize: "large" },
		Reading: { displayMode: "headlines" },
	};
	assert.deepEqual(removeCategoryPreferenceKeys(prefs, "Work"), {
		"Work2": { cardSize: "large" },
		Reading: { displayMode: "headlines" },
	});
	// Removing a nested category keeps its parent and siblings.
	assert.deepEqual(removeCategoryPreferenceKeys(prefs, "Work/AI"), {
		Work: { displayMode: "list" },
		"Work2": { cardSize: "large" },
		Reading: { displayMode: "headlines" },
	});
});

void test("removeCategoryPreferenceKeys: empty prefix removes only Uncategorized", () => {
	const prefs: Record<string, CategoryLayoutPreference> = {
		"": { displayMode: "list" },
		Work: { sortMode: "az" },
	};
	assert.deepEqual(removeCategoryPreferenceKeys(prefs, ""), {
		Work: { sortMode: "az" },
	});
});
