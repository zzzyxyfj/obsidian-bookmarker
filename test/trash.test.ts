import { test } from "node:test";
import assert from "node:assert/strict";
import type { App } from "obsidian";
import { TFile, TFolder } from "obsidian";
import {
	isInTrash,
	loadTrashItems,
	moveNoteToTrash,
	originalFolderFromTrashPath,
	restoreTrashNote,
	trashFolderPath,
	trashRelativePath,
} from "../src/trash";
import { DEFAULT_SETTINGS } from "../src/settings";

function makeFile(path: string, basename?: string): TFile {
	const file = new TFile();
	file.path = path;
	file.extension = "md";
	file.name = path.split("/").pop()!;
	file.basename = basename ?? file.name.replace(/\.md$/, "");
	return file;
}

void test("trash path helpers mirror the original relative folder", () => {
	assert.equal(trashFolderPath("_bookmarks"), "_bookmarks/_trash");
	assert.equal(isInTrash("_bookmarks/_trash/a.md", "_bookmarks"), true);
	assert.equal(isInTrash("_bookmarks/Work/a.md", "_bookmarks"), false);
	assert.equal(isInTrash("_bookmarks/_trashcan/a.md", "_bookmarks"), false);
	assert.equal(trashRelativePath("_bookmarks/_trash/Work/note.md", "_bookmarks"), "Work/note.md");
	assert.equal(trashRelativePath("_bookmarks/Work/note.md", "_bookmarks"), null);
	assert.equal(
		originalFolderFromTrashPath("_bookmarks/_trash/Work/Deep/note.md", "_bookmarks"),
		"Work/Deep",
	);
	assert.equal(originalFolderFromTrashPath("_bookmarks/_trash/note.md", "_bookmarks"), "");
});

void test("loadTrashItems reads bookmarker notes under _trash with original folders", () => {
	const note = makeFile("_bookmarks/_trash/Work/note.md");
	const stray = makeFile("_bookmarks/_trash/other.md");
	const live = makeFile("_bookmarks/Work/live.md");
	const app = {
		vault: { getMarkdownFiles: () => [note, stray, live] },
		metadataCache: {
			getFileCache: (file: TFile) => {
				if (file.path === note.path) {
					return {
						frontmatter: {
							source: "obsidian-bookmarker",
							title: "Deleted note",
							url: "https://example.com/a",
							domain: "example.com",
							image: "https://example.com/cover.png",
							type: "article",
						},
					};
				}
				if (file.path === stray.path) {
					return { frontmatter: { title: "Not a bookmark" } };
				}
				return {
					frontmatter: { source: "obsidian-bookmarker", title: "Live", url: "https://example.com/b" },
				};
			},
		},
	} as unknown as App;

	const items = loadTrashItems(app, DEFAULT_SETTINGS);
	assert.equal(items.length, 1);
	assert.equal(items[0].file.path, "_bookmarks/_trash/Work/note.md");
	assert.equal(items[0].title, "Deleted note");
	assert.equal(items[0].url, "https://example.com/a");
	assert.equal(items[0].domain, "example.com");
	assert.equal(items[0].type, "article");
	assert.equal(items[0].originalFolder, "Work");
});

void test("moveNoteToTrash and restoreTrashNote round-trip through mirrored folders", async () => {
	const folders = new Set<string>();
	const files = new Map<string, TFile>();
	const note = makeFile("_bookmarks/Work/note.md");
	files.set(note.path, note);
	const folderCache = new Map<string, TFolder>();
	const isFolder = (path: string): boolean =>
		folders.has(path) ||
		[...files.keys()].some((p) => p.startsWith(`${path}/`)) ||
		[...folders].some((p) => p.startsWith(`${path}/`));
	const getFolder = (path: string): TFolder => {
		let folder = folderCache.get(path);
		if (!folder) {
			folder = new TFolder();
			folder.path = path;
			folderCache.set(path, folder);
		}
		const children: Array<TFile | TFolder> = [];
		for (const file of files.values()) {
			if (file.path.slice(0, file.path.lastIndexOf("/")) === path) children.push(file);
		}
		for (const f of folders) {
			if (f !== path && f.slice(0, f.lastIndexOf("/")) === path) children.push(getFolder(f));
		}
		(folder as unknown as { children: Array<TFile | TFolder> }).children = children;
		return folder;
	};
	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => {
				if (files.has(path)) return files.get(path)!;
				return isFolder(path) ? getFolder(path) : null;
			},
			createFolder: async (path: string) => {
				folders.add(path);
			},
			delete: async (folder: TFolder) => {
				folders.delete(folder.path);
				folderCache.delete(folder.path);
			},
		},
		fileManager: {
			renameFile: async (file: TFile, dest: string) => {
				files.delete(file.path);
				file.path = dest;
				files.set(dest, file);
			},
		},
	} as unknown as App;

	const trashedPath = await moveNoteToTrash(app, "_bookmarks", note);
	assert.equal(trashedPath, "_bookmarks/_trash/Work/note.md");
	assert.equal(note.path, "_bookmarks/_trash/Work/note.md");

	const restoredPath = await restoreTrashNote(app, "_bookmarks", note);
	assert.equal(restoredPath, "_bookmarks/Work/note.md");
	assert.equal(note.path, "_bookmarks/Work/note.md");
	// Empty mirrored folders and _trash itself are pruned after restore.
	assert.equal(folders.has("_bookmarks/_trash/Work"), false);
	assert.equal(folders.has("_bookmarks/_trash"), false);
});
