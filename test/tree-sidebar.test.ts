import { test } from "node:test";
import assert from "node:assert/strict";
import {
	clampTreeSidebarWidth,
	DEFAULT_TREE_SIDEBAR_WIDTH,
	MAX_TREE_SIDEBAR_WIDTH,
	MIN_TREE_SIDEBAR_WIDTH,
} from "../src/bookmark-view";

void test("clampTreeSidebarWidth keeps in-range widths (rounded)", () => {
	assert.equal(clampTreeSidebarWidth(300), 300);
	assert.equal(clampTreeSidebarWidth(240.4), 240);
	assert.equal(clampTreeSidebarWidth(240.6), 241);
});

void test("clampTreeSidebarWidth clamps to configured bounds", () => {
	assert.equal(clampTreeSidebarWidth(10), MIN_TREE_SIDEBAR_WIDTH);
	assert.equal(clampTreeSidebarWidth(10_000), MAX_TREE_SIDEBAR_WIDTH);
	assert.equal(clampTreeSidebarWidth(500, 400), 400);
	// A custom max below the minimum never collapses below MIN.
	assert.equal(clampTreeSidebarWidth(500, 50), MIN_TREE_SIDEBAR_WIDTH);
});

void test("clampTreeSidebarWidth falls back to the default for invalid input", () => {
	for (const value of [undefined, null, "", "300", NaN, Infinity, -Infinity, {}, []]) {
		assert.equal(clampTreeSidebarWidth(value), DEFAULT_TREE_SIDEBAR_WIDTH);
	}
});
