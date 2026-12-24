import { test } from "node:test";
import assert from "node:assert/strict";
import type { BookmarkItem } from "../src/bookmark-data";
import {
	buildCategoryTree,
	collectExpandableCategoryPaths,
	findCategoryNode,
	isInCategory,
} from "../src/bookmark-data";

function itemIn(folder: string): BookmarkItem {
	return { folder } as BookmarkItem;
}

void test("isInCategory: matches the category and nested descendants only", () => {
	assert.equal(isInCategory("Office/Video", "Office"), true);
	assert.equal(isInCategory("Office/Video", "Office/Video"), true);
	assert.equal(isInCategory("Office", "Office/Video"), false);
	assert.equal(isInCategory("Office2", "Office"), false);
	assert.equal(isInCategory("", ""), true);
	assert.equal(isInCategory("Office", ""), false);
});

void test("buildCategoryTree: nests paths under their parent and totals branch counts", () => {
	const tree = buildCategoryTree([
		itemIn("Office"),
		itemIn("Office/Video"),
		itemIn("Office/Video/Convert"),
		itemIn("Office/Video"),
		itemIn("AI/Programming"),
		itemIn(""),
	]);

	assert.deepEqual(
		tree.map((node) => [node.path, node.name, node.totalCount, node.directCount]),
		[
			["AI", "AI", 1, 0],
			["Office", "Office", 4, 1],
			["", "", 1, 1],
		],
	);
	const office = findCategoryNode(tree, "Office");
	assert.ok(office);
	assert.deepEqual(
		office.children.map((node) => [node.path, node.totalCount, node.directCount]),
		[["Office/Video", 3, 2]],
	);
	const video = findCategoryNode(tree, "Office/Video");
	assert.ok(video);
	assert.deepEqual(
		video.children.map((node) => [node.path, node.totalCount, node.directCount]),
		[["Office/Video/Convert", 1, 1]],
	);
	assert.equal(findCategoryNode(tree, "Missing"), null);
});

void test("buildCategoryTree: extra empty folders stay visible with zero counts", () => {
	const tree = buildCategoryTree([itemIn("Office/Video")], ["Office/New", "Empty/Deep"]);
	const office = findCategoryNode(tree, "Office");
	assert.ok(office);
	assert.equal(office.totalCount, 1);
	const empty = findCategoryNode(tree, "Office/New");
	assert.ok(empty);
	assert.equal(empty.totalCount, 0);
	assert.equal(empty.directCount, 0);
	const deep = findCategoryNode(tree, "Empty/Deep");
	assert.ok(deep);
	assert.equal(deep.totalCount, 0);
});

void test("buildCategoryTree: applies categoryOrder per level, alphabetical fallback, uncategorized last", () => {
	const tree = buildCategoryTree(
		[
			itemIn("Office"),
			itemIn("Office/Video"),
			itemIn("Office/Audio"),
			itemIn("Office/Books"),
			itemIn("AI"),
			itemIn("Music"),
			itemIn("Zeta"),
			itemIn(""),
		],
		["Empty", "Alpha"],
		["Music", "Office/Books", "Office/Video", "Office", "Empty", "", "Unknown"],
	);
	assert.deepEqual(
		tree.map((node) => node.path),
		["Music", "Office", "Empty", "AI", "Alpha", "Zeta", ""],
	);
	const office = findCategoryNode(tree, "Office");
	assert.ok(office);
	assert.deepEqual(
		office.children.map((node) => node.path),
		["Office/Books", "Office/Video", "Office/Audio"],
	);
});

void test("buildCategoryTree: no order keeps alphabetical behavior", () => {
	const tree = buildCategoryTree([itemIn("Office"), itemIn("AI"), itemIn(""), itemIn("Office/Video"), itemIn("Office/Audio")]);
	assert.deepEqual(
		tree.map((node) => node.path),
		["AI", "Office", ""],
	);
	const office = findCategoryNode(tree, "Office");
	assert.ok(office);
	assert.deepEqual(
		office.children.map((node) => node.path),
		["Office/Audio", "Office/Video"],
	);
});

void test("collectExpandableCategoryPaths: returns only nodes with children at every depth", () => {
	const tree = buildCategoryTree([
		itemIn("Office"),
		itemIn("Office/Video"),
		itemIn("Office/Video/Convert"),
		itemIn("AI"),
		itemIn(""),
	]);
	const paths = collectExpandableCategoryPaths(tree);
	assert.deepEqual(paths, ["Office", "Office/Video"]);
});

void test("collectExpandableCategoryPaths: empty tree returns [] and leaves are skipped", () => {
	assert.deepEqual(collectExpandableCategoryPaths([]), []);
	const tree = buildCategoryTree([itemIn("Alpha"), itemIn("Beta"), itemIn("")]);
	assert.deepEqual(collectExpandableCategoryPaths(tree), []);
});
