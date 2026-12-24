import { test } from "node:test";
import * as assert from "node:assert/strict";
import { dragBookmarkPaths } from "../src/bookmark-dnd";

void test("dragging an unselected bookmark moves only that bookmark", () => {
	const selected = new Set(["_bookmarks/A/one.md", "_bookmarks/B/two.md"]);
	assert.deepEqual(dragBookmarkPaths("_bookmarks/C/three.md", selected), [
		"_bookmarks/C/three.md",
	]);
});

void test("dragging inside an empty selection moves only the source", () => {
	assert.deepEqual(dragBookmarkPaths("_bookmarks/A/one.md", new Set()), [
		"_bookmarks/A/one.md",
	]);
});

void test("dragging a selected bookmark moves the whole selection", () => {
	const selected = new Set(["_bookmarks/A/one.md", "_bookmarks/B/two.md"]);
	assert.deepEqual(dragBookmarkPaths("_bookmarks/B/two.md", selected), [
		"_bookmarks/A/one.md",
		"_bookmarks/B/two.md",
	]);
});

void test("blank paths are ignored", () => {
	assert.deepEqual(dragBookmarkPaths("", new Set(["_bookmarks/A/one.md"])), []);
	const selected = new Set(["", "_bookmarks/A/one.md"]);
	assert.deepEqual(dragBookmarkPaths("_bookmarks/A/one.md", selected), [
		"_bookmarks/A/one.md",
	]);
});
