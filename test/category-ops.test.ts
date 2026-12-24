import { test } from "node:test";
import assert from "node:assert/strict";
import type { CategoryNode } from "../src/bookmark-data";
import {
	canDropCategory,
	categoryLeaf,
	categoryParent,
	dropDestinationParent,
	isCategoryWithin,
	normalizeCategoryOrder,
	remapCategoryOrder,
	remapCategoryPath,
	removeCategoryBranchFromOrder,
	reorderCategorySiblings,
	sortCategoryTreeByOrder,
} from "../src/category-ops";

void test("normalizeCategoryOrder: non-array and malformed input", () => {
	assert.deepEqual(normalizeCategoryOrder(null), []);
	assert.deepEqual(normalizeCategoryOrder("Office"), []);
	assert.deepEqual(normalizeCategoryOrder(42), []);
	assert.deepEqual(normalizeCategoryOrder({}), []);
	assert.deepEqual(
		normalizeCategoryOrder([
			" /Office/ ",
			"Office",
			"\\AI\\Tools",
			"",
			42,
			"/",
			".",
			"..",
			"A/../B",
			"Office//Video",
			null,
		]),
		["Office", "AI/Tools", "A/B", "Office/Video"],
	);
});

void test("categoryParent / categoryLeaf: top-level and nested paths", () => {
	assert.equal(categoryParent("Office"), "");
	assert.equal(categoryParent("Office/Video"), "Office");
	assert.equal(categoryParent("A/B/C"), "A/B");
	assert.equal(categoryLeaf("Office"), "Office");
	assert.equal(categoryLeaf("Office/Video"), "Video");
	assert.equal(categoryLeaf("A/B/C"), "C");
});

void test("isCategoryWithin: exact, descendants, and prefix-similar siblings", () => {
	assert.equal(isCategoryWithin("Office", "Office"), true);
	assert.equal(isCategoryWithin("Office/Video", "Office"), true);
	assert.equal(isCategoryWithin("Office/Video/Convert", "Office"), true);
	assert.equal(isCategoryWithin("Office2", "Office"), false);
	assert.equal(isCategoryWithin("Office", "Office/Video"), false);
	assert.equal(isCategoryWithin("Office", ""), false);
});

void test("remapCategoryPath / remapCategoryOrder: remaps exact path and descendants", () => {
	assert.equal(remapCategoryPath("Office", "Office", "Work"), "Work");
	assert.equal(remapCategoryPath("Office/Video", "Office", "Work"), "Work/Video");
	assert.equal(remapCategoryPath("Office2", "Office", "Work"), "Office2");
	assert.equal(remapCategoryPath("AI", "Office", "Work"), "AI");
	assert.deepEqual(
		remapCategoryOrder(
			["Office", "Office/Video", "Office", "AI", "Office2"],
			"Office",
			"Work",
		),
		["Work", "Work/Video", "AI", "Office2"],
	);
	assert.deepEqual(
		remapCategoryOrder(["Office", "AI"], "Office", "AI"),
		["AI"],
	);
});

void test("removeCategoryBranchFromOrder: removes only the branch and normalizes", () => {
	assert.deepEqual(
		removeCategoryBranchFromOrder(
			["Office", "Office/Video", "Office2", "AI", "Office", "AI/ML"],
			"Office",
		),
		["Office2", "AI", "AI/ML"],
	);
	assert.deepEqual(removeCategoryBranchFromOrder(["A", "B"], "A"), ["B"]);
});

void test("reorderCategorySiblings: before/after moves and immutability", () => {
	const original = ["C", "B", "A"];
	const siblings = ["A", "B", "C"];
	assert.deepEqual(
		reorderCategorySiblings(original, siblings, "C", "A", "before"),
		["C", "A", "B"],
	);
	assert.deepEqual(
		reorderCategorySiblings(original, siblings, "A", "C", "after"),
		["B", "C", "A"],
	);
	assert.deepEqual(
		reorderCategorySiblings(original, siblings, "C", "B", "before"),
		["A", "C", "B"],
	);
	assert.deepEqual(
		reorderCategorySiblings(original, siblings, "A", "B", "after"),
		["B", "A", "C"],
	);
	assert.deepEqual(original, ["C", "B", "A"]);
	assert.deepEqual(siblings, ["A", "B", "C"]);
});

void test("reorderCategorySiblings: unknown or identical paths return normalized order", () => {
	const order = ["/B/", "A", "B"];
	assert.deepEqual(
		reorderCategorySiblings(order, ["A", "B", "C"], "A", "A", "before"),
		["B", "A"],
	);
	assert.deepEqual(
		reorderCategorySiblings(order, ["A", "B", "C"], "Missing", "B", "before"),
		["B", "A"],
	);
	assert.deepEqual(
		reorderCategorySiblings(order, ["A", "B", "C"], "A", "Missing", "after"),
		["B", "A"],
	);
});

void test("reorderCategorySiblings: unrelated/descendant order entries are preserved", () => {
	assert.deepEqual(
		reorderCategorySiblings(
			["A", "A/Child", "B", "C"],
			["A", "B", "C"],
			"C",
			"A",
			"before",
		),
		["A/Child", "C", "A", "B"],
	);
});

void test("dropDestinationParent: inside vs before/after", () => {
	assert.equal(dropDestinationParent("A/X", "B", "inside"), "B");
	assert.equal(dropDestinationParent("A/X", "B", "before"), "");
	assert.equal(dropDestinationParent("A/X", "B", "after"), "");
	assert.equal(dropDestinationParent("A/X", "B/C", "before"), "B");
	assert.equal(dropDestinationParent("A/X", "B/C", "after"), "B");
});

void test("canDropCategory: rejects self/descendants and allows valid moves", () => {
	assert.equal(canDropCategory("Office", "Office", "inside"), false);
	assert.equal(canDropCategory("Office", "Office", "before"), false);
	assert.equal(canDropCategory("Office", "Office/Video", "inside"), false);
	assert.equal(canDropCategory("Office", "Office/Video", "before"), false);
	assert.equal(canDropCategory("Office", "Office/Video", "after"), false);
	assert.equal(canDropCategory("Office", "Office/Video/Convert", "inside"), false);

	assert.equal(canDropCategory("Office", "AI", "inside"), true);
	assert.equal(canDropCategory("Office", "AI", "before"), true);
	assert.equal(canDropCategory("Office", "AI", "after"), true);
	assert.equal(canDropCategory("Office/Video", "Work/Sub", "inside"), true);
	assert.equal(canDropCategory("Office/Video", "Work/Sub", "before"), true);
	assert.equal(canDropCategory("Office", "Office2", "inside"), true);
	assert.equal(canDropCategory("Office", "Office2", "before"), true);
	assert.equal(canDropCategory("", "AI", "inside"), false);
});

function category(path: string, children: CategoryNode[] = []): CategoryNode {
	const slash = path.lastIndexOf("/");
	return {
		path,
		name: path === "" ? "" : slash === -1 ? path : path.slice(slash + 1),
		children,
		directCount: 0,
		totalCount: 0,
	};
}

void test("sortCategoryTreeByOrder: specified order, alphabetical fallback, nested, uncategorized last", () => {
	const tree = [
		category("Office", [
			category("Office/Video"),
			category("Office/Audio"),
			category("Office/Books"),
		]),
		category("AI"),
		category("Music"),
		category("", []),
	];
	sortCategoryTreeByOrder(tree, [
		"Office",
		"Office/Books",
		"Office/Video",
		"Music",
		"",
		"Unknown",
	]);
	assert.deepEqual(
		tree.map((node) => node.path),
		["Office", "Music", "AI", ""],
	);
	const office = tree.find((node) => node.path === "Office");
	assert.ok(office);
	assert.deepEqual(
		office.children.map((node) => node.path),
		["Office/Books", "Office/Video", "Office/Audio"],
	);
});

void test("sortCategoryTreeByOrder: uncategorized stays last even when listed first", () => {
	const tree = [category("", []), category("B"), category("A")];
	sortCategoryTreeByOrder(tree, ["", "B"]);
	assert.deepEqual(
		tree.map((node) => node.path),
		["B", "A", ""],
	);
});
