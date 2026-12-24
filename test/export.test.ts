import { test } from "node:test";
import assert from "node:assert/strict";
import type { BookmarkItem } from "../src/bookmark-data";
import {
	csvEscape,
	htmlEscape,
	parseBackupJson,
	serializeBackupJson,
	serializeCsv,
	serializeNetscapeHtml,
	type BackupRecord,
} from "../src/export";
import { parseImport } from "../src/import";

function item(overrides: Partial<BookmarkItem> = {}): BookmarkItem {
	const base: BookmarkItem = {
		file: {
			path: "_bookmarks/Test.md",
			basename: "Test",
		} as BookmarkItem["file"],
		title: "Test",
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
	};
	return { ...base, ...overrides };
}

function decodeEntities(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, "&");
}

/** Node has no DOMParser; provide just enough for parseImport's HTML roundtrip test. */
function ensureDomParser(): void {
	const globalWithDom = globalThis as { DOMParser?: unknown };
	if (globalWithDom.DOMParser) return;
	globalWithDom.DOMParser = class {
		parseFromString(html: string) {
			const anchors: Array<{
				getAttribute(name: string): string | null;
				textContent: string;
			}> = [];
			const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
			let match: RegExpExecArray | null;
			while ((match = anchorRe.exec(html)) !== null) {
				const attrs: Record<string, string> = {};
				const attrRe = /([a-z0-9_-]+)\s*=\s*"([^"]*)"/gi;
				let attrMatch: RegExpExecArray | null;
				while ((attrMatch = attrRe.exec(match[1])) !== null) {
					attrs[attrMatch[1].toLowerCase()] = decodeEntities(attrMatch[2]);
				}
				const text = decodeEntities(match[2].replace(/<[^>]+>/g, ""));
				anchors.push({
					getAttribute: (name: string) => attrs[name.toLowerCase()] ?? null,
					textContent: text,
				});
			}
			return {
				querySelectorAll: (selector: string) =>
					selector === "a[href]"
						? anchors.filter((anchor) => anchor.getAttribute("href") !== null)
						: [],
			};
		}
	};
}

void test("csvEscape quotes commas, quotes, CR/LF, and leaves plain/empty fields alone", () => {
	assert.equal(csvEscape("plain"), "plain");
	assert.equal(csvEscape(""), "");
	assert.equal(csvEscape("a,b"), '"a,b"');
	assert.equal(csvEscape('a"b'), '"a""b"');
	assert.equal(csvEscape("line1\nline2"), '"line1\nline2"');
	assert.equal(csvEscape("line1\r\nline2"), '"line1\r\nline2"');
});

void test("serializeCsv maps fields, keeps remote covers only, and round-trips through parseImport", () => {
	const items = [
		item({
			url: "https://example.com/a?x=1&y=2",
			title: 'Title, with "quotes"',
			tags: ["tag1", "tag2"],
			folder: "办公/视频处理",
			created: "2026-12-24T12:00:00.000Z",
			image: "https://img.example.com/cover.png",
			description: "Excerpt, with comma",
			favorite: true,
			type: "video",
			domain: "example.com",
			hidden: true,
			broken: true,
			readingStatus: "reading",
			reminderAt: "2026-12-24",
		}),
		item({
			url: "https://example.com/b",
			title: "Local cover",
			image: "[[cover.png]]",
			favorite: false,
		}),
	];
	const csv = serializeCsv(items);
	const header =
		"url,title,tags,folder,created,cover,excerpt,favorite,type,domain,hidden,broken,readingStatus,reminderAt";
	assert.equal(csv.split("\n")[0], header);
	assert.ok(csv.endsWith("\n"));
	assert.ok(csv.includes('"Title, with ""quotes"""'));
	assert.ok(csv.includes(",example.com,true,true,reading,2026-12-24"));
	const localRow = csv.split("\n")[2];
	assert.ok(localRow.includes("Local cover"));
	assert.ok(!localRow.includes("[[cover.png]]"));

	const parsed = parseImport("x.csv", csv);
	assert.equal(parsed.length, 2);
	assert.equal(parsed[0].url, "https://example.com/a?x=1&y=2");
	assert.equal(parsed[0].title, 'Title, with "quotes"');
	assert.deepEqual(parsed[0].tags, ["tag1", "tag2"]);
	assert.equal(parsed[0].folder, "办公/视频处理");
	assert.equal(parsed[0].created, "2026-12-24T12:00:00.000Z");
	assert.equal(parsed[0].cover, "https://img.example.com/cover.png");
	assert.equal(parsed[0].description, "Excerpt, with comma");
	assert.equal(parsed[0].favorite, true);
	assert.equal(parsed[1].cover, undefined);
});

void test("htmlEscape escapes the four HTML-sensitive characters", () => {
	assert.equal(htmlEscape(`A & B <tag attr="x">`), "A &amp; B &lt;tag attr=&quot;x&quot;&gt;");
});

void test("serializeNetscapeHtml nests folders once, escapes content, and round-trips through parseImport", () => {
	ensureDomParser();
	const created = "2026-12-24T12:00:00.000Z";
	const epoch = Math.floor(Date.parse(created) / 1000);
	const items = [
		item({
			url: "https://example.com/office?x=1&y=2",
			title: "Office <Doc>",
			tags: ["t1", "t&2"],
			folder: "Office",
			created,
			description: "Desc & <more>",
		}),
		item({
			url: "https://example.com/video",
			title: "Video",
			tags: ["video"],
			folder: "Office/Video",
			created,
		}),
		item({
			url: "https://example.com/video2",
			title: "Video 2",
			folder: "Office/Video",
			created: "not-a-date",
		}),
		item({
			url: "https://example.com/root",
			title: "Root bookmark",
			folder: "",
			created,
		}),
	];
	const html = serializeNetscapeHtml(items);
	assert.ok(html.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
	assert.equal(html.split("<H3>Office</H3>").length - 1, 1);
	assert.equal(html.split("<H3>Video</H3>").length - 1, 1);
	const officeAt = html.indexOf("<H3>Office</H3>");
	const videoAt = html.indexOf("<H3>Video</H3>");
	const videoAnchorAt = html.indexOf("https://example.com/video");
	assert.ok(officeAt < videoAt && videoAt < videoAnchorAt);
	assert.ok(html.includes(`ADD_DATE="${epoch}"`));
	assert.ok(html.includes('TAGS="t1,t&amp;2"'));
	assert.ok(html.includes(">Office &lt;Doc&gt;</A>"));
	assert.ok(html.includes("<DD>Desc &amp; &lt;more&gt;"));
	assert.ok(html.includes('HREF="https://example.com/office?x=1&amp;y=2"'));
	assert.match(html, /\n {2}<DT><A HREF="https:\/\/example\.com\/root"/);
	const video2Line = html.split("\n").find((line) => line.includes("https://example.com/video2"));
	assert.ok(video2Line);
	assert.ok(!video2Line.includes("ADD_DATE="));

	const parsed = parseImport("x.html", html);
	assert.equal(parsed.length, 4);
	const byUrl = new Map(parsed.map((entry) => [entry.url, entry]));
	const office = byUrl.get("https://example.com/office?x=1&y=2");
	assert.ok(office);
	assert.equal(office.title, "Office <Doc>");
	assert.deepEqual(office.tags, ["t1", "t&2"]);
	assert.ok(byUrl.has("https://example.com/video"));
	assert.ok(byUrl.has("https://example.com/video2"));
	assert.ok(byUrl.has("https://example.com/root"));
});

void test("serializeBackupJson and parseBackupJson round-trip full-fidelity records", () => {
	const records: BackupRecord[] = [
		{
			folder: "办公/视频处理",
			fileName: "Dashboard Vozo",
			frontmatter: {
				url: "https://app.vozo.ai/dashboard",
				title: "Dashboard | Vozo",
				created: "2026-06-24T12:29:26.448Z",
				favorite: false,
				tags: [],
				hidden: false,
				readingStatus: "unread",
				reminderAt: "2026-12-24",
				customField: "保留",
			},
			body: "# Dashboard | Vozo\n\n## Notes\n- [2026-12-24] hi\n\n## Highlights\n> [!quote] quote\n",
		},
	];
	const text = serializeBackupJson(records, {
		exportedAt: "2026-12-24T21:30:00.000Z",
		pluginVersion: "0.3.0",
		rootFolder: "_bookmarks",
	});
	const raw = JSON.parse(text) as Record<string, unknown>;
	assert.equal(raw.format, "bookmarker-backup");
	assert.equal(raw.version, 1);
	const parsed = parseBackupJson(text);
	assert.equal(parsed.format, "bookmarker-backup");
	assert.equal(parsed.version, 1);
	assert.equal(parsed.exportedAt, "2026-12-24T21:30:00.000Z");
	assert.equal(parsed.pluginVersion, "0.3.0");
	assert.equal(parsed.rootFolder, "_bookmarks");
	assert.deepEqual(parsed.bookmarks, records);
});

void test("parseBackupJson allows empty bookmarks and fills defaults", () => {
	const empty = parseBackupJson(
		JSON.stringify({ format: "bookmarker-backup", version: 1, bookmarks: [] }),
	);
	assert.deepEqual(empty.bookmarks, []);
	assert.equal(empty.exportedAt, "");

	const loose = parseBackupJson(
		JSON.stringify({
			format: "bookmarker-backup",
			version: 1,
			bookmarks: [
				{ frontmatter: { url: "https://example.com/a", title: "Fallback title" } },
				{ frontmatter: {} },
			],
		}),
	);
	assert.equal(loose.bookmarks[0].folder, "");
	assert.equal(loose.bookmarks[0].fileName, "Fallback title");
	assert.equal(loose.bookmarks[0].body, "");
	assert.equal(loose.bookmarks[1].fileName, "Bookmark");
});

void test("parseBackupJson rejects malformed JSON, wrong format/version, and invalid entries", () => {
	assert.throws(() => parseBackupJson("not json"), /Invalid backup file/);
	assert.throws(() => parseBackupJson(JSON.stringify({ format: "other", version: 1 })), /Invalid backup file/);
	assert.throws(
		() =>
			parseBackupJson(
				JSON.stringify({ format: "bookmarker-backup", version: 2, bookmarks: [] }),
			),
		/Unsupported backup version: 2/,
	);
	assert.throws(
		() =>
			parseBackupJson(
				JSON.stringify({ format: "bookmarker-backup", version: 1, bookmarks: {} }),
			),
		/Invalid backup file/,
	);
	const badEntries: unknown[] = [
		null,
		{ frontmatter: [] },
		{ frontmatter: {}, folder: 1 },
		{ frontmatter: {}, body: 5 },
		{ frontmatter: {}, fileName: {} },
	];
	for (const entry of badEntries) {
		assert.throws(
			() =>
				parseBackupJson(
					JSON.stringify({
						format: "bookmarker-backup",
						version: 1,
						bookmarks: [entry],
					}),
				),
			/Invalid backup file.*bookmarks\[0\]/,
		);
	}
});
