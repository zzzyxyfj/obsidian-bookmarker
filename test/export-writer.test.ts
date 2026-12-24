import { test } from "node:test";
import assert from "node:assert/strict";
import {
	getFrontMatterInfo,
	normalizePath,
	parseYaml,
	stringifyYaml,
	TFile,
	TFolder,
	type App,
} from "obsidian";
import type { BookmarkItem } from "../src/bookmark-data";
import { parseBackupJson, serializeBackupJson, type BackupFile } from "../src/export";
import {
	collectBackupRecords,
	exportBookmarksToVault,
	resolveExportFolder,
	restoreBookmarks,
} from "../src/export-writer";
import { DEFAULT_SETTINGS, type BookmarkerSettings } from "../src/settings";

function note(frontmatter: Record<string, unknown> | null, body: string): string {
	if (!frontmatter) return body;
	return `---\n${stringifyYaml(frontmatter)}\n---\n${body}`;
}

interface FakeApp {
	app: App;
	contents: Map<string, string>;
}

function createFakeApp(initial: Record<string, string>): FakeApp {
	const folders = new Map<string, TFolder>();
	const files = new Map<string, TFile>();
	const contents = new Map<string, string>();
	const metadata = new Map<string, { frontmatter?: Record<string, unknown> }>();

	const ensureFolderEntries = (path: string): void => {
		const parts = path.split("/").filter(Boolean);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!folders.has(current)) {
				const folder = Object.assign(new TFolder(), { path: current });
				folders.set(current, folder);
			}
		}
	};

	const registerFile = (path: string, content: string): TFile => {
		const normalized = normalizePath(path);
		const slash = normalized.lastIndexOf("/");
		const dir = slash === -1 ? "" : normalized.slice(0, slash);
		if (dir) ensureFolderEntries(dir);
		const base = normalized.slice(slash + 1);
		const file = Object.assign(new TFile(), {
			path: normalized,
			name: base,
			basename: base.replace(/\.md$/i, ""),
			extension: "md",
			parent: folders.get(dir) ?? null,
			stat: { ctime: 0, mtime: 0, size: content.length },
		});
		files.set(normalized, file);
		contents.set(normalized, content);
		const info = getFrontMatterInfo(content);
		if (info.exists) {
			try {
				const parsed: unknown = parseYaml(info.frontmatter);
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
					metadata.set(normalized, { frontmatter: parsed as Record<string, unknown> });
				} else {
					metadata.set(normalized, {});
				}
			} catch {
				metadata.set(normalized, {});
			}
		} else {
			metadata.set(normalized, {});
		}
		return file;
	};

	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => {
				const normalized = normalizePath(path);
				return folders.get(normalized) ?? files.get(normalized) ?? null;
			},
			createFolder: async (path: string) => {
				const normalized = normalizePath(path);
				if (folders.has(normalized)) throw new Error(`Folder already exists: ${normalized}`);
				const folder = Object.assign(new TFolder(), { path: normalized });
				folders.set(normalized, folder);
				return folder;
			},
			create: async (path: string, content: string) => {
				const normalized = normalizePath(path);
				if (files.has(normalized)) throw new Error(`File already exists: ${normalized}`);
				return registerFile(normalized, content);
			},
			read: async (file: TFile) => contents.get(file.path) ?? "",
			getMarkdownFiles: () => Array.from(files.values()),
		},
		metadataCache: {
			getFileCache: (file: TFile) => metadata.get(file.path) ?? null,
		},
	} as unknown as App;

	for (const [path, content] of Object.entries(initial)) registerFile(path, content);
	return { app, contents };
}

function fileAt(app: App, path: string): TFile {
	const file = app.vault.getAbstractFileByPath(path);
	assert.ok(file instanceof TFile, `expected file at ${path}`);
	return file;
}

function bookmark(
	app: App,
	path: string,
	overrides: Partial<BookmarkItem> = {},
): BookmarkItem {
	const file = fileAt(app, path);
	return {
		file,
		title: file.basename,
		url: "https://example.com/test",
		image: "",
		favicon: "",
		tags: [],
		domain: "example.com",
		folder: "",
		created: "2026-12-24T12:00:00.000Z",
		modified: 0,
		type: "link",
		favorite: false,
		broken: false,
		hidden: false,
		description: "",
		readingStatus: "unread",
		reminderAt: "",
		...overrides,
	};
}

function settings(overrides: Partial<BookmarkerSettings> = {}): BookmarkerSettings {
	return { ...DEFAULT_SETTINGS, ...overrides };
}

void test("resolveExportFolder normalizes paths and falls back to Bookmarker Exports", () => {
	assert.equal(resolveExportFolder(undefined), "Bookmarker Exports");
	assert.equal(resolveExportFolder("   "), "Bookmarker Exports");
	assert.equal(resolveExportFolder("Exports"), "Exports");
	assert.equal(resolveExportFolder(" /Exports//2026/ "), "Exports/2026");
	assert.equal(resolveExportFolder("A\\B"), "A/B");
	assert.equal(resolveExportFolder("../.."), "Bookmarker Exports");
});

void test("collectBackupRecords extracts raw frontmatter + body and fails loudly on bad YAML", async () => {
	const custom = {
		url: "https://example.com/a",
		title: "A",
		source: "obsidian-bookmarker",
		readingStatus: "unread",
		customField: "保留",
	};
	const { app } = createFakeApp({
		"_bookmarks/A.md": note(custom, "# A\n\n## Notes\n- hi\n"),
		"_bookmarks/Plain.md": "no frontmatter here",
	});
	const records = await collectBackupRecords(app, [
		bookmark(app, "_bookmarks/Plain.md"),
		bookmark(app, "_bookmarks/A.md", { folder: "Office" }),
	]);
	// Sorted by vault path so backups are stable/diffable.
	assert.deepEqual(
		records.map((record) => record.fileName),
		["A", "Plain"],
	);
	assert.equal(records[0].folder, "Office");
	assert.deepEqual(records[0].frontmatter, custom);
	assert.equal(records[0].body, "# A\n\n## Notes\n- hi\n");
	assert.deepEqual(records[1].frontmatter, {});
	assert.equal(records[1].body, "no frontmatter here");

	const bad = createFakeApp({ "_bookmarks/Bad.md": '---\n"just a string"\n---\nbody' });
	await assert.rejects(
		() => collectBackupRecords(bad.app, [bookmark(bad.app, "_bookmarks/Bad.md")]),
		/Could not read bookmark: _bookmarks\/Bad\.md/,
	);
});

void test("exportBookmarksToVault writes timestamped JSON/CSV/HTML into the export folder and never overwrites", async () => {
	const fm = {
		url: "https://example.com/a",
		title: "A",
		source: "obsidian-bookmarker",
		customField: "保留",
	};
	const { app } = createFakeApp({
		"_bookmarks/Office/A.md": note(fm, "# A\n\n## Highlights\n> quote\n"),
	});
	const items = [
		bookmark(app, "_bookmarks/Office/A.md", {
			folder: "Office",
			url: "https://example.com/a",
			title: "A",
		}),
	];
	const config = settings({ exportFolder: "Exports/Custom" });

	const jsonResult = await exportBookmarksToVault(app, config, items, "json", "0.3.0");
	assert.equal(jsonResult.count, 1);
	assert.match(
		jsonResult.path,
		/^Exports\/Custom\/bookmarks-\d{8}-\d{6}\.json$/,
	);
	const backup = parseBackupJson(
		(await app.vault.read(fileAt(app, jsonResult.path))) ?? "",
	);
	assert.equal(backup.pluginVersion, "0.3.0");
	assert.equal(backup.rootFolder, "_bookmarks");
	assert.equal(backup.bookmarks.length, 1);
	assert.equal(backup.bookmarks[0].folder, "Office");
	assert.equal(backup.bookmarks[0].fileName, "A");
	assert.deepEqual(backup.bookmarks[0].frontmatter, fm);
	assert.equal(backup.bookmarks[0].body, "# A\n\n## Highlights\n> quote\n");

	const secondResult = await exportBookmarksToVault(app, config, items, "json", "0.3.0");
	assert.notEqual(secondResult.path, jsonResult.path);
	assert.ok(app.vault.getAbstractFileByPath(secondResult.path));

	const csvResult = await exportBookmarksToVault(app, config, items, "csv");
	assert.match(csvResult.path, /^Exports\/Custom\/bookmarks-\d{8}-\d{6}( 1)?\.csv$/);
	const csv = await app.vault.read(fileAt(app, csvResult.path));
	assert.ok(csv.startsWith("url,title,tags,folder,created,cover,excerpt,favorite"));

	const htmlResult = await exportBookmarksToVault(app, config, items, "html");
	assert.match(htmlResult.path, /^Exports\/Custom\/bookmarks-\d{8}-\d{6}( 1)?\.html$/);
	const html = await app.vault.read(fileAt(app, htmlResult.path));
	assert.ok(html.includes("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
	assert.ok(html.includes("<DT><H3>Office</H3>"));
});

void test("restoreBookmarks skips duplicates, creates folders/notes, preserves frontmatter/body, and numbers collisions", async () => {
	const { app } = createFakeApp({
		"_bookmarks/Dup.md": note(
			{ url: "https://example.com/dup", source: "obsidian-bookmarker" },
			"existing",
		),
		"_bookmarks/Same.md": note(
			{ url: "https://example.com/other", source: "obsidian-bookmarker" },
			"other",
		),
	});
	const newFrontmatter = {
		url: "https://example.com/new",
		title: "Dashboard",
		source: "obsidian-bookmarker",
		hidden: true,
		readingStatus: "unread",
		reminderAt: "2026-12-24",
		customField: "保留",
	};
	const newBody =
		"# Dashboard\n\n## Notes\n- [2026-12-24] note\n\n## Highlights\n> [!quote] 2026-12-24\n> quote\n";
	const backup: BackupFile = {
		format: "bookmarker-backup",
		version: 1,
		exportedAt: "2026-12-24T21:30:00.000Z",
		bookmarks: [
			{
				folder: "Office",
				fileName: "Dup",
				frontmatter: {
					url: "https://example.com/dup",
					source: "obsidian-bookmarker",
				},
				body: "duplicate",
			},
			{
				folder: "办公/视频处理",
				fileName: "Dashboard Vozo",
				frontmatter: newFrontmatter,
				body: newBody,
			},
			{
				folder: "",
				fileName: "Same",
				frontmatter: {
					url: "https://example.com/new2",
					title: "Same 2",
					source: "obsidian-bookmarker",
				},
				body: "body 2",
			},
			{
				folder: "",
				fileName: "Bad",
				frontmatter: { url: "ftp://example.com/nope", title: "Bad" },
				body: "bad",
			},
			{
				folder: "",
				fileName: "",
				frontmatter: { url: "https://example.com/new3", title: "Title Fallback" },
				body: "",
			},
		],
	};
	const progress: Array<[number, number]> = [];
	const result = await restoreBookmarks(app, settings(), backup, (done, total) =>
		progress.push([done, total]),
	);
	assert.deepEqual(result, { restored: 3, skipped: 1, failed: 1 });
	assert.equal(progress.length, 5);
	assert.deepEqual(progress[4], [5, 5]);

	// Duplicate skipped before creating its target folder.
	assert.equal(app.vault.getAbstractFileByPath("_bookmarks/Office"), null);
	assert.equal(
		(await app.vault.read(fileAt(app, "_bookmarks/Dup.md"))).includes("duplicate"),
		false,
	);

	const restoredPath = "_bookmarks/办公/视频处理/Dashboard Vozo.md";
	const restored = await app.vault.read(fileAt(app, restoredPath));
	const info = getFrontMatterInfo(restored);
	assert.equal(info.exists, true);
	assert.deepEqual(parseYaml(info.frontmatter), newFrontmatter);
	assert.ok(restored.endsWith(newBody));

	const collision = await app.vault.read(fileAt(app, "_bookmarks/Same 1.md"));
	assert.ok(collision.includes("https://example.com/new2"));

	const fallback = await app.vault.read(fileAt(app, "_bookmarks/Title Fallback.md"));
	assert.ok(fallback.includes("https://example.com/new3"));
	assert.ok(fallback.endsWith("\n---\n"));

	// Roundtrip the writer output through parseBackupJson to ensure it stays valid.
	const exported = serializeBackupJson(backup.bookmarks, {
		exportedAt: backup.exportedAt,
	});
	const reparsed = parseBackupJson(exported);
	assert.equal(reparsed.bookmarks.length, backup.bookmarks.length);
	assert.deepEqual(reparsed.bookmarks[1], backup.bookmarks[1]);
	// Missing fileName falls back to frontmatter.title when parsed.
	assert.equal(reparsed.bookmarks[4].fileName, "Title Fallback");
});
