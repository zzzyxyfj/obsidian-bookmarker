import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { App } from "obsidian";
import { TFile, TFolder } from "obsidian";
import type BookmarkerPlugin from "../src/main";
import {
	emptyBookmarkerTrash,
	permanentlyDeleteTrashBookmarks,
	trashBookmarks,
} from "../src/cover-gc";
import { recordDownloadedAsset } from "../src/save-cover";
import { DEFAULT_SETTINGS, type BookmarkerSettings } from "../src/settings";

/**
 * Bookmark deletion now soft-deletes into `<root>/_trash` (restorable, covers
 * kept) and only permanently removes notes + unused downloaded covers when the
 * Trash is emptied. Ownership of downloaded covers is still tracked explicitly
 * via settings.downloadedAssets (BM-002).
 */

function makeFile(path: string, extension: string): TFile {
	const file = new TFile();
	file.path = path;
	file.extension = extension;
	file.name = path.split("/").pop()!;
	file.basename = file.name.replace(/\.[^.]+$/, "");
	return file;
}

interface FakeAppOptions {
	fileCache: Map<string, { frontmatter?: Record<string, unknown> }>;
	files: Map<string, TFile>;
	trashed: string[];
	renamed: Array<{ from: string; to: string }>;
}

function makeApp(opts: FakeAppOptions): App {
	const folders = new Set<string>();
	const folderCache = new Map<string, TFolder>();
	const isFolder = (path: string): boolean =>
		folders.has(path) ||
		[...opts.files.keys()].some((p) => p.startsWith(`${path}/`)) ||
		[...folders].some((p) => p.startsWith(`${path}/`));
	const getFolder = (path: string): TFolder => {
		let folder = folderCache.get(path);
		if (!folder) {
			folder = new TFolder();
			folder.path = path;
			folderCache.set(path, folder);
		}
		const childFolders = new Set<string>();
		for (const f of folders) {
			if (f === path) continue;
			const parent = f.slice(0, f.lastIndexOf("/"));
			if (parent === path) childFolders.add(f);
		}
		for (const file of opts.files.values()) {
			const parent = file.path.slice(0, file.path.lastIndexOf("/"));
			if (parent === path) childFolders.add(`${path}/${file.name}#file`);
		}
		const children: Array<TFile | TFolder> = [];
		for (const file of opts.files.values()) {
			const parent = file.path.slice(0, file.path.lastIndexOf("/"));
			if (parent === path) children.push(file);
		}
		for (const child of childFolders) {
			if (child.endsWith("#file")) continue;
			children.push(getFolder(child));
		}
		(folder as unknown as { children: Array<TFile | TFolder> }).children = children;
		return folder;
	};
	return {
		metadataCache: {
			getFileCache: (file: TFile) => opts.fileCache.get(file.path),
			getFirstLinkpathDest: (linkpath: string) => opts.files.get(linkpath) ?? null,
			resolvedLinks: {},
		},
		vault: {
			getMarkdownFiles: () =>
				[...opts.files.values()].filter((f) => f.extension === "md"),
			getAbstractFileByPath: (path: string) => {
				if (opts.files.has(path)) return opts.files.get(path)!;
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
				opts.renamed.push({ from: file.path, to: dest });
				opts.files.delete(file.path);
				file.path = dest;
				opts.files.set(dest, file);
			},
			trashFile: async (file: TFile) => {
				opts.trashed.push(file.path);
				opts.files.delete(file.path);
			},
		},
	} as unknown as App;
}

function makePlugin(
	app: App,
	settings: BookmarkerSettings,
): { plugin: BookmarkerPlugin; saveCalls: { count: number } } {
	const saveCalls = { count: 0 };
	const plugin = {
		app,
		settings,
		saveSettings: async () => {
			saveCalls.count++;
		},
	} as unknown as BookmarkerPlugin;
	return { plugin, saveCalls };
}

test("cover-gc: trashBookmarks moves a note into _trash and keeps its downloaded cover", async () => {
	const note = makeFile("_bookmarks/Work/note.md", "md");
	const owned = makeFile("_bookmarks/_assets/owned.png", "png");
	const settings: BookmarkerSettings = {
		...DEFAULT_SETTINGS,
		downloadedAssets: [owned.path],
	};
	const trashed: string[] = [];
	const renamed: Array<{ from: string; to: string }> = [];
	const files = new Map<string, TFile>([
		[note.path, note],
		[owned.path, owned],
	]);
	const app = makeApp({
		fileCache: new Map([[note.path, { frontmatter: { image: `[[${owned.path}]]` } }]]),
		files,
		trashed,
		renamed,
	});
	const { plugin } = makePlugin(app, settings);

	const result = await trashBookmarks(plugin, [note]);

	assert.equal(result.failed, 0);
	assert.equal(result.trashed.length, 1);
	assert.deepEqual(result.trashedPaths, ["_bookmarks/Work/note.md"]);
	assert.equal(result.coversRemoved, 0);
	// The note file now lives under _trash preserving its original folder.
	assert.equal(note.path, "_bookmarks/_trash/Work/note.md");
	assert.ok(files.has("_bookmarks/_trash/Work/note.md"));
	assert.ok(!files.has("_bookmarks/Work/note.md"));
	// Cover stays in _assets so restoring the bookmark keeps its cover.
	assert.deepEqual(trashed, []);
	assert.ok(files.has("_bookmarks/_assets/owned.png"));
	assert.deepEqual(settings.downloadedAssets, ["_bookmarks/_assets/owned.png"]);
});

test("cover-gc: permanently deleting Trash notes sweeps only unused registered covers", async () => {
	const note1 = makeFile("_bookmarks/_trash/note1.md", "md");
	const note2 = makeFile("_bookmarks/_trash/note2.md", "md");
	const owned = makeFile("_bookmarks/_assets/owned.png", "png");
	const userPicked = makeFile("_bookmarks/_assets/user-picked.png", "png");
	const settings: BookmarkerSettings = {
		...DEFAULT_SETTINGS,
		downloadedAssets: [owned.path],
	};
	const trashed: string[] = [];
	const files = new Map<string, TFile>([
		[note1.path, note1],
		[note2.path, note2],
		[owned.path, owned],
		[userPicked.path, userPicked],
	]);
	const app = makeApp({
		fileCache: new Map([
			[note1.path, { frontmatter: { image: `[[${owned.path}]]` } }],
			[note2.path, { frontmatter: { image: `[[${userPicked.path}]]` } }],
		]),
		files,
		trashed,
		renamed: [],
	});
	const { plugin, saveCalls } = makePlugin(app, settings);

	const result = await permanentlyDeleteTrashBookmarks(plugin, [note1, note2]);

	assert.equal(result.deleted, 2);
	assert.equal(result.failed, 0);
	assert.equal(result.coversRemoved, 1);
	assert.ok(trashed.includes(note1.path));
	assert.ok(trashed.includes(note2.path));
	assert.ok(trashed.includes(owned.path));
	assert.ok(!trashed.includes(userPicked.path));
	assert.deepEqual(settings.downloadedAssets, []);
	assert.ok(saveCalls.count >= 1);
});

test("cover-gc: emptyBookmarkerTrash removes all bookmarker notes under _trash", async () => {
	const note = makeFile("_bookmarks/_trash/Work/note.md", "md");
	const settings: BookmarkerSettings = { ...DEFAULT_SETTINGS, downloadedAssets: [] };
	const trashed: string[] = [];
	const files = new Map<string, TFile>([[note.path, note]]);
	const app = makeApp({
		fileCache: new Map([
			[note.path, { frontmatter: { source: "obsidian-bookmarker", title: "Note" } }],
		]),
		files,
		trashed,
		renamed: [],
	});
	const { plugin } = makePlugin(app, settings);

	const result = await emptyBookmarkerTrash(plugin);

	assert.equal(result.deleted, 1);
	assert.deepEqual(trashed, ["_bookmarks/_trash/Work/note.md"]);
});

test("recordDownloadedAsset dedupes and reports whether it persisted", () => {
	const settings: BookmarkerSettings = { ...DEFAULT_SETTINGS, downloadedAssets: [] };
	const path = "_bookmarks/_assets/a.png";

	assert.equal(recordDownloadedAsset(settings, path), true);
	assert.deepEqual(settings.downloadedAssets, [path]);

	assert.equal(recordDownloadedAsset(settings, path), false);
	assert.deepEqual(settings.downloadedAssets, [path]);
});
