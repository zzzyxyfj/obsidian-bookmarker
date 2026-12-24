import { test } from "node:test";
import assert from "node:assert/strict";
import { TFile, TFolder } from "obsidian";
import { findEmptyCategoryFolders } from "../src/category-maintenance";

function folder(path: string, children: Array<TFolder | TFile> = []): TFolder {
	const node = new TFolder();
	node.path = path;
	node.children = children;
	return node;
}

function file(path: string): TFile {
	const node = new TFile();
	node.path = path;
	return node;
}

const INTERNAL = ["_bookmarks/_assets", "_bookmarks/_broken"];

void test("findEmptyCategoryFolders: finds a pure empty leaf folder, never the root", () => {
	const leaf = folder("_bookmarks/Empty");
	const root = folder("_bookmarks", [leaf]);
	assert.deepEqual(findEmptyCategoryFolders(root, "_bookmarks", INTERNAL), [leaf]);

	const emptyRoot = folder("_bookmarks", []);
	assert.deepEqual(findEmptyCategoryFolders(emptyRoot, "_bookmarks", INTERNAL), []);
});

void test("findEmptyCategoryFolders: maximal empty subtree (A and A/B both empty -> A only)", () => {
	const b = folder("_bookmarks/A/B");
	const a = folder("_bookmarks/A", [b]);
	const root = folder("_bookmarks", [a]);
	assert.deepEqual(findEmptyCategoryFolders(root, "_bookmarks", INTERNAL), [a]);
});

void test("findEmptyCategoryFolders: A has a file and A/B is empty -> only A/B", () => {
	const b = folder("_bookmarks/A/B");
	const a = folder("_bookmarks/A", [file("_bookmarks/A/note.md"), b]);
	const root = folder("_bookmarks", [a]);
	assert.deepEqual(findEmptyCategoryFolders(root, "_bookmarks", INTERNAL), [b]);
});

void test("findEmptyCategoryFolders: any ordinary file makes the folder non-empty", () => {
	const image = file("_bookmarks/A/image.png");
	const a = folder("_bookmarks/A", [image]);
	const root = folder("_bookmarks", [a]);
	assert.deepEqual(findEmptyCategoryFolders(root, "_bookmarks", INTERNAL), []);
});

void test("findEmptyCategoryFolders: internal folders are excluded and keep parents non-empty", () => {
	const assets = folder("_bookmarks/_assets");
	const broken = folder("_bookmarks/_broken");
	const empty = folder("_bookmarks/Empty");
	const root = folder("_bookmarks", [assets, broken, empty]);
	assert.deepEqual(findEmptyCategoryFolders(root, "_bookmarks", INTERNAL), [empty]);

	const nestedInternal = folder("_bookmarks/Parent/_assets");
	const parent = folder("_bookmarks/Parent", [nestedInternal]);
	const root2 = folder("_bookmarks", [parent]);
	assert.deepEqual(
		findEmptyCategoryFolders(root2, "_bookmarks", [
			...INTERNAL,
			"_bookmarks/Parent/_assets",
		]),
		[],
	);
});

void test("findEmptyCategoryFolders: custom broken folder name is honored", () => {
	const broken = folder("_bookmarks/Broken Links");
	const root = folder("_bookmarks", [broken]);
	assert.deepEqual(
		findEmptyCategoryFolders(root, "_bookmarks", ["_bookmarks/_assets", "_bookmarks/Broken Links"]),
		[],
	);
});

void test("findEmptyCategoryFolders: orders multiple empty categories shallow-to-deep", () => {
	const nested = folder("_bookmarks/A/Deep");
	const a = folder("_bookmarks/A", [nested, file("_bookmarks/A/note.md")]);
	const top = folder("_bookmarks/Top");
	const root = folder("_bookmarks", [a, top]);
	assert.deepEqual(
		findEmptyCategoryFolders(root, "_bookmarks", INTERNAL),
		[top, nested],
	);
});
