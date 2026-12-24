import { test } from "node:test";
import assert from "node:assert/strict";
import {
	newSavedFilterId,
	normalizeSavedFilters,
	snapshotMatches,
	upsertSavedFilter,
	type FilterSnapshot,
} from "../src/saved-filters";
import type { SavedFilter } from "../src/settings";

function snapshot(overrides: Partial<FilterSnapshot> = {}): FilterSnapshot {
	return {
		search: "",
		folderFilter: "",
		tagFilter: "",
		domainFilter: "",
		typeFilter: "",
		favoritesOnly: false,
		brokenOnly: false,
		showHidden: false,
		...overrides,
	};
}

function saved(overrides: Partial<SavedFilter> = {}): SavedFilter {
	return {
		id: "id-1",
		name: "Preset",
		...snapshot(),
		...overrides,
	};
}

void test("normalizeSavedFilters drops damaged entries, fills defaults, and dedupes ids", () => {
	assert.deepEqual(normalizeSavedFilters(null), []);
	assert.deepEqual(normalizeSavedFilters("nope"), []);
	assert.deepEqual(normalizeSavedFilters({}), []);

	const raw: unknown[] = [
		null,
		"string",
		[],
		{ name: "No id" },
		{ id: "no-name" },
		{ id: "", name: "Empty id" },
		{ id: "empty-name", name: "   " },
		{ id: "id-1", name: "First", search: "tag:ai", favoritesOnly: 1, showHidden: "yes" },
		{ id: "id-1", name: "Duplicate", search: "other" },
		{
			id: "id-2",
			name: "Second",
			search: 42,
			folderFilter: null,
			tagFilter: "rust",
			domainFilter: undefined,
			typeFilter: ["video"],
			brokenOnly: 0,
		},
	];
	const out = normalizeSavedFilters(raw);
	assert.deepEqual(out, [
		{
			id: "id-1",
			name: "First",
			search: "tag:ai",
			folderFilter: "",
			tagFilter: "",
			domainFilter: "",
			typeFilter: "",
			favoritesOnly: true,
			brokenOnly: false,
			showHidden: true,
		},
		{
			id: "id-2",
			name: "Second",
			search: "",
			folderFilter: "",
			tagFilter: "rust",
			domainFilter: "",
			typeFilter: "",
			favoritesOnly: false,
			brokenOnly: false,
			showHidden: false,
		},
	]);
	// Fresh objects, not the input entries.
	assert.notEqual(out[0], raw[7]);
	assert.notEqual(out, raw);
});

void test("snapshotMatches ignores id/name and compares every filter field", () => {
	const base = saved({ id: "a", name: "One" });
	const snap = snapshot();
	assert.equal(snapshotMatches(base, snap), true);
	assert.equal(snapshotMatches(saved({ id: "b", name: "Other" }), snap), true);

	const differences: Partial<FilterSnapshot>[] = [
		{ search: "x" },
		{ folderFilter: "Work" },
		{ tagFilter: "ai" },
		{ domainFilter: "example.com" },
		{ typeFilter: "video" },
		{ favoritesOnly: true },
		{ brokenOnly: true },
		{ showHidden: true },
	];
	for (const diff of differences) {
		const filter = saved(diff);
		assert.equal(snapshotMatches(filter, snap), false);
		assert.equal(snapshotMatches(filter, snapshot(diff)), true);
	}
});

void test("upsertSavedFilter appends, overwrites same name case-insensitively, and rejects empty names", () => {
	const ids = ["id-1", "id-2", "id-3"];
	let call = 0;
	const idFactory = (): string => ids[call++];

	const empty: SavedFilter[] = [];
	const first = upsertSavedFilter(empty, "  Work  ", snapshot({ search: "tag:ai" }), idFactory);
	assert.equal(empty.length, 0);
	assert.deepEqual(first, [
		{
			id: "id-1",
			name: "Work",
			...snapshot({ search: "tag:ai" }),
		},
	]);

	// Empty / whitespace names are not written and do not consume an id.
	const unchanged = upsertSavedFilter(first, "   ", snapshot({ search: "x" }), idFactory);
	assert.deepEqual(unchanged, first);
	assert.equal(call, 1);

	const second = upsertSavedFilter(
		first,
		"Favorites",
		snapshot({ favoritesOnly: true }),
		idFactory,
	);
	assert.equal(second.length, 2);
	assert.equal(second[1].id, "id-2");
	assert.equal(second[1].name, "Favorites");

	const overwritten = upsertSavedFilter(
		second,
		" work ",
		snapshot({ search: "tag:rust", showHidden: true }),
		idFactory,
	);
	assert.equal(call, 2);
	assert.equal(overwritten.length, 2);
	assert.equal(overwritten[0].id, "id-1");
	assert.equal(overwritten[0].name, "Work");
	assert.equal(overwritten[0].search, "tag:rust");
	assert.equal(overwritten[0].showHidden, true);
	assert.deepEqual(overwritten[1], second[1]);
	// Input array is not mutated.
	assert.equal(second[0].search, "tag:ai");
});

void test("newSavedFilterId returns non-empty unique ids", () => {
	const a = newSavedFilterId();
	const b = newSavedFilterId();
	assert.equal(typeof a, "string");
	assert.ok(a.length > 0);
	assert.notEqual(a, b);
});
