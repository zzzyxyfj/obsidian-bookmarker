import { test } from "node:test";
import * as assert from "node:assert/strict";
import type { App } from "obsidian";
import { buildDuplicateIndex, DuplicateIndex } from "../src/api/duplicate-index";
import { DEFAULT_SETTINGS } from "../src/settings";

function fakeApp(contents: Record<string, string>): App {
	const files = Object.keys(contents).map((p) => ({ path: p, extension: "md" }));
	return {
		vault: {
			getMarkdownFiles: () => files,
			cachedRead: async (file: { path: string }) => contents[file.path],
		},
	} as unknown as App;
}

void test("DuplicateIndex: exact + normalized lookup, multiple paths per key, move/remove keep other paths", () => {
	const idx = new DuplicateIndex();
	idx.register("https://example.com/a", "_bookmarks/1.md");
	idx.register("http://www.example.com/a/?utm_source=x", "_bookmarks/2.md");
	idx.register("https://example.com/b", "_bookmarks/3.md");
	assert.deepEqual(idx.lookupExact("https://example.com/a"), { path: "_bookmarks/1.md", match: "exact" });
	assert.deepEqual(idx.lookupAny("https://example.com/a/"), { path: "_bookmarks/1.md", match: "normalized" });
	// Removing the first duplicate must not drop the second one's normalized mapping.
	idx.removePath("_bookmarks/1.md");
	assert.equal(idx.lookupExact("https://example.com/a"), null);
	assert.deepEqual(idx.lookupAny("https://example.com/a/"), { path: "_bookmarks/2.md", match: "normalized" });
	idx.movePath("_bookmarks/3.md", "_bookmarks/Tech/3.md");
	assert.deepEqual(idx.lookupExact("https://example.com/b"), { path: "_bookmarks/Tech/3.md", match: "exact" });
	idx.removePath("_bookmarks/2.md");
	assert.equal(idx.lookupAny("https://example.com/a/"), null);
});

void test("buildDuplicateIndex scans files directly and ignores non-Bookmarker notes", async () => {
	const app = fakeApp({
		"_bookmarks/a.md": "---\nsource: obsidian-bookmarker\nurl: https://example.com/a\n---\nbody",
		"_bookmarks/Tech/b.md": "---\nsource: obsidian-bookmarker\nurl: http://www.example.com/a/\n---\nbody",
		"_bookmarks/plain.md": "---\nsource: other\nurl: https://example.com/c\n---\nbody",
		"Other/d.md": "---\nsource: obsidian-bookmarker\nurl: https://example.com/d\n---\nbody",
	});
	// The test stub parses simple `key: value` YAML, which covers this fixture.
	const idx = await buildDuplicateIndex(app, { ...DEFAULT_SETTINGS });
	assert.equal(idx.size, 2);
	assert.deepEqual(idx.lookupExact("https://example.com/a"), { path: "_bookmarks/a.md", match: "exact" });
	assert.deepEqual(idx.lookupAny("https://example.com/a/?utm_source=z"), { path: "_bookmarks/Tech/b.md", match: "normalized" });
	assert.equal(idx.lookupAny("https://example.com/d"), null);
});
