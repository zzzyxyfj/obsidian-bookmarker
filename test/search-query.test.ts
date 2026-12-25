import { test } from "node:test";
import assert from "node:assert/strict";
import { TFile } from "obsidian";
import type { BookmarkItem } from "../src/bookmark-data";
import { matchesFilters, type BookmarkFilterOptions } from "../src/bookmark-view";
import {
	matchesSearchQuery,
	parseSearchQuery,
	searchHaystack,
} from "../src/search-query";

function makeItem(overrides: Partial<BookmarkItem> = {}): BookmarkItem {
	const file = new TFile();
	file.path = overrides.file?.path ?? `${overrides.title ?? "item"}.md`;
	return {
		file,
		title: "Item",
		url: "https://example.com/page",
		image: "",
		favicon: "",
		tags: [],
		domain: "example.com",
		folder: "",
		created: "2026-01-01T00:00:00.000Z",
		modified: 0,
		type: "article",
		favorite: false,
		broken: false,
		hidden: false,
		description: "",
		readingStatus: "unread",
		reminderAt: "",
		...overrides,
	};
}

function matches(item: BookmarkItem, raw: string): boolean {
	return matchesSearchQuery(item, parseSearchQuery(raw));
}

function baseOpts(overrides: Partial<BookmarkFilterOptions> = {}): BookmarkFilterOptions {
	return {
		search: "",
		searchScope: "category",
		activeCategory: null,
		domainFilter: "",
		folderFilter: "",
		typeFilter: "",
		favoritesOnly: false,
		brokenOnly: false,
		tagFilter: "",
		showHidden: false,
		readingFilter: "all",
		dueOnly: false,
		...overrides,
	};
}

void test("plain words are ANDed, case-insensitive, across the existing haystack", () => {
	const item = makeItem({
		title: "Deep Learning Notes",
		domain: "example.com",
		url: "https://example.com/dl",
		tags: ["AI", "Rust"],
		description: "Neural networks",
	});
	const haystack = searchHaystack(item);
	assert.ok(haystack.includes("Deep Learning Notes"));
	assert.ok(haystack.includes("example.com"));
	assert.ok(haystack.includes("https://example.com/dl"));
	assert.ok(haystack.includes("AI Rust"));
	assert.ok(haystack.includes("Neural networks"));

	assert.equal(matches(item, "deep notes"), true);
	assert.equal(matches(item, "DEEP NOTES"), true);
	assert.equal(matches(item, "deep missing"), false);
	assert.equal(matches(item, "neural rust"), true);
	assert.equal(matches(item, "example.com/dl"), true);
	assert.equal(matches(item, ""), true);
	assert.equal(matches(item, "   "), true);
});

void test("quoted phrases keep spaces, support escapes, and can be negated", () => {
	const item = makeItem({ title: "Bug bounty program", description: "guide" });
	assert.equal(matches(item, '"bug bounty"'), true);
	assert.equal(matches(item, '"bug bounty" guide'), true);
	assert.equal(matches(item, '"bug bounty" missing'), false);
	assert.equal(matches(item, '-"bug bounty"'), false);
	assert.equal(matches(item, '-"missing phrase"'), true);

	const other = makeItem({ title: "Bug report", description: "bounty" });
	assert.equal(matches(other, '"bug bounty"'), false);

	const parsed = parseSearchQuery('"say \\"hi\\""');
	assert.deepEqual(parsed.textTerms, ['say "hi"']);
	const withSlash = parseSearchQuery('"a\\\\b"');
	assert.deepEqual(withSlash.textTerms, ["a\\b"]);
});

void test("unclosed quotes and standalone dashes are deterministic and never throw", () => {
	const parsed = parseSearchQuery('"bug bounty');
	assert.deepEqual(parsed.textTerms, ["bug bounty"]);
	assert.equal(matches(makeItem({ title: "Bug Bounty" }), '"bug bounty'), true);

	const dash = parseSearchQuery("- foo");
	assert.deepEqual(dash.textTerms, ["foo"]);
	assert.deepEqual(dash.excludedTextTerms, []);

	const empty = parseSearchQuery("tag: domain: type: folder: is:");
	assert.deepEqual(empty.tags, []);
	assert.deepEqual(empty.domains, []);
	assert.deepEqual(empty.types, []);
	assert.deepEqual(empty.folders, []);
	assert.deepEqual(empty.flags, {
		favorite: false,
		broken: false,
		hidden: false,
		uncategorized: false,
	});
	assert.equal(matches(makeItem(), "tag: domain: type: folder: is:"), true);

	const nonString = parseSearchQuery(undefined as unknown as string);
	assert.equal(matchesSearchQuery(makeItem(), nonString), true);
});

void test("tag operators and #tag syntax match case-insensitively and AND together", () => {
	const parsed = parseSearchQuery('tag:foo #bar tag:#baz tag:"bug bounty" TAG:Upper');
	assert.deepEqual(parsed.tags, ["foo", "bar", "baz", "bug bounty", "Upper"]);

	const item = makeItem({ tags: ["Foo", "bar", "baz", "Bug Bounty", "upper"] });
	assert.equal(matches(item, "tag:foo #bar tag:#baz"), true);
	assert.equal(matches(item, 'tag:"bug bounty"'), true);
	assert.equal(matches(item, "tag:foo tag:missing"), false);
	assert.equal(matches(item, "-tag:foo"), false);
	assert.equal(matches(item, "-#missing"), true);
	assert.equal(matches(item, "-tag:missing"), true);
});

void test("domain operator normalizes www, case, and full URLs", () => {
	const item = makeItem({ domain: "www.Example.com" });
	assert.equal(matches(item, "domain:example.com"), true);
	assert.equal(matches(item, "DOMAIN:WWW.EXAMPLE.COM"), true);
	assert.equal(matches(item, "domain:https://www.Example.com/path"), true);
	assert.equal(matches(item, "domain:other.com"), false);
	assert.equal(matches(item, "-domain:example.com"), false);
	assert.equal(matches(item, "-domain:other.com"), true);
	assert.equal(matches(makeItem({ domain: "sub.example.com" }), "domain:example.com"), false);
});

void test("type operator compares content type case-insensitively", () => {
	const video = makeItem({ type: "video" });
	assert.equal(matches(video, "type:video"), true);
	assert.equal(matches(video, 'type:"VIDEO"'), true);
	assert.equal(matches(video, "type:article"), false);
	assert.equal(matches(video, "type:unknown-type"), false);
	assert.equal(matches(video, "-type:article"), true);
	assert.equal(matches(video, "-type:video"), false);
});

void test("folder operator is an exact case-insensitive path match", () => {
	const item = makeItem({ folder: "办公/视频处理" });
	assert.equal(matches(item, "folder:办公/视频处理"), true);
	assert.equal(matches(item, 'folder:"办公/视频处理"'), true);
	assert.equal(matches(item, "folder:办公"), false);
	assert.equal(matches(item, "folder:办公/视频处理/子目录"), false);
	assert.equal(matches(item, "-folder:办公/视频处理"), false);
	assert.equal(matches(item, "-folder:办公"), true);

	const spaced = makeItem({ folder: "带 空格/路径" });
	assert.equal(matches(spaced, 'folder:"带 空格/路径"'), true);

	const ascii = makeItem({ folder: "Work/Sub" });
	assert.equal(matches(ascii, "folder:work/sub"), true);
});

void test("is flags and negated flags work; unknown is values stay plain text", () => {
	const favorite = makeItem({ favorite: true, tags: ["ai"] });
	const broken = makeItem({ broken: true });
	const hidden = makeItem({ hidden: true });
	const uncategorized = makeItem({ folder: "" });
	const categorized = makeItem({ folder: "Work" });

	assert.equal(matches(favorite, "is:favorite"), true);
	assert.equal(matches(favorite, "IS:FAVORITE"), true);
	assert.equal(matches(favorite, "-is:favorite"), false);
	assert.equal(matches(categorized, "is:favorite"), false);

	assert.equal(matches(broken, "is:broken"), true);
	assert.equal(matches(broken, "-is:broken"), false);
	assert.equal(matches(hidden, "is:hidden"), true);
	assert.equal(matches(hidden, "-is:hidden"), false);
	assert.equal(matches(uncategorized, "is:uncategorized"), true);
	assert.equal(matches(categorized, "is:uncategorized"), false);
	assert.equal(matches(uncategorized, "-is:uncategorized"), false);

	const parsedUnknown = parseSearchQuery("is:read");
	assert.deepEqual(parsedUnknown.textTerms, ["is:read"]);
	assert.equal(matches(makeItem({ title: "is:read docs" }), "is:read"), true);
	assert.equal(matches(makeItem({ title: "unrelated" }), "is:read"), false);
	assert.deepEqual(parseSearchQuery("-is:read").excludedTextTerms, ["is:read"]);
});

void test("unknown prefixes and URLs remain ordinary text terms", () => {
	const foo = parseSearchQuery("foo:bar");
	assert.deepEqual(foo.textTerms, ["foo:bar"]);
	assert.deepEqual(foo.tags, []);

	const url = parseSearchQuery("https://example.com/path");
	assert.deepEqual(url.textTerms, ["https://example.com/path"]);

	const item = makeItem({ url: "https://example.com/path" });
	assert.equal(matches(item, "https://example.com/path"), true);
	assert.equal(matches(item, "foo:bar"), false);
	assert.equal(matches(makeItem({ title: "foo:bar guide" }), "foo:bar"), true);
	assert.equal(matches(makeItem({ title: "foo:bar guide" }), "-foo:bar"), false);

	const quoted = parseSearchQuery('"tag:foo"');
	assert.deepEqual(quoted.tags, []);
	assert.deepEqual(quoted.textTerms, ["tag:foo"]);
	assert.equal(matches(makeItem({ tags: ["foo"], title: "nothing" }), '"tag:foo"'), false);
	assert.equal(matches(makeItem({ title: "tag:foo" }), '"tag:foo"'), true);
});

void test("matchesFilters: hidden visibility and explicit is:hidden ordering", () => {
	const hidden = makeItem({ title: "Secret", hidden: true, favorite: true, tags: ["ai"] });
	const visible = makeItem({ title: "Public", hidden: false });

	// Ordinary search still hides hidden bookmarks when showHidden is off.
	assert.equal(matchesFilters(hidden, baseOpts({ search: "secret" })), false);
	assert.equal(matchesFilters(hidden, baseOpts({ search: "tag:ai" })), false);
	assert.equal(matchesFilters(visible, baseOpts({ search: "public" })), true);

	// Explicit is:hidden opts hidden bookmarks in even with showHidden off.
	assert.equal(matchesFilters(hidden, baseOpts({ search: "is:hidden" })), true);
	assert.equal(matchesFilters(visible, baseOpts({ search: "is:hidden" })), false);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "is:hidden is:favorite tag:ai" })),
		true,
	);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "is:hidden tag:missing" })),
		false,
	);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "is:hidden", favoritesOnly: true })),
		true,
	);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "is:hidden", favoritesOnly: false })),
		true,
	);

	// showHidden + -is:hidden excludes hidden items.
	assert.equal(matchesFilters(hidden, baseOpts({ search: "-is:hidden", showHidden: true })), false);
	assert.equal(matchesFilters(visible, baseOpts({ search: "-is:hidden", showHidden: true })), true);
});

void test("matchesFilters: query syntax combines with toolbar filters and category scope", () => {
	const item = makeItem({
		title: "AI Video",
		domain: "www.youtube.com",
		folder: "Work/Video",
		type: "video",
		tags: ["ai", "rust"],
		favorite: true,
	});
	assert.equal(
		matchesFilters(
			item,
			baseOpts({
				search: "tag:ai domain:youtube.com type:video folder:work/video is:favorite ai",
				domainFilter: "youtube.com",
				folderFilter: "Work/Video",
				typeFilter: "video",
				tagFilter: "ai",
				favoritesOnly: true,
				searchScope: "category",
				activeCategory: "Work/Video",
			}),
		),
		true,
	);
	assert.equal(
		matchesFilters(
			item,
			baseOpts({
				search: "tag:ai domain:youtube.com",
				activeCategory: "Reading",
				searchScope: "category",
			}),
		),
		false,
	);
	assert.equal(
		matchesFilters(
			item,
			baseOpts({
				search: "tag:ai",
				activeCategory: "Reading",
				searchScope: "global",
			}),
		),
		true,
	);
});

void test("plain terms and quoted phrases match bodyText as well as metadata", () => {
	const item = makeItem({
		title: "Metadata only",
		description: "No keyword here",
		bodyText: "notes zebracross two words",
	});
	assert.equal(matches(item, "zebracross"), true);
	assert.equal(matches(item, "ZEBRACROSS"), true);
	assert.equal(matches(item, '"two words"'), true);
	assert.equal(matches(item, '-zebracross'), false);
	assert.equal(matches(item, '-"two words"'), false);
	assert.equal(matches(item, "zebracross metadata"), true);
	assert.ok(searchHaystack(item).includes("zebracross two words"));

	const legacy = makeItem({ title: "Legacy", description: "two words" });
	assert.equal(legacy.bodyText, undefined);
	assert.equal(matches(legacy, "legacy"), true);
	assert.equal(matches(legacy, "zebracross"), false);
});

void test("content: matches only bodyText and supports phrases, negation, and casing", () => {
	const item = makeItem({
		title: "foo in title",
		description: "two words",
		bodyText: "bar foo two words",
	});
	assert.equal(matches(item, "content:foo"), true);
	assert.equal(matches(item, "CONTENT:FOO"), true);
	assert.equal(matches(item, 'content:"two words"'), true);
	assert.equal(matches(item, 'content:"two missing"'), false);
	assert.equal(matches(item, "-content:foo"), false);
	assert.equal(matches(item, "-content:missing"), true);

	const metadataOnly = makeItem({ title: "foo", description: "two words", bodyText: "" });
	assert.equal(matches(metadataOnly, "content:foo"), false);
	assert.equal(matches(metadataOnly, 'content:"two words"'), false);
	assert.equal(matches(metadataOnly, "-content:foo"), true);

	const noBody = makeItem({ title: "foo" });
	assert.equal(matches(noBody, "content:foo"), false);

	const parsed = parseSearchQuery('content:foo content:"two words" -content:bar');
	assert.deepEqual(parsed.bodyTerms, ["foo", "two words"]);
	assert.deepEqual(parsed.excludedBodyTerms, ["bar"]);
	assert.deepEqual(parseSearchQuery("content:").bodyTerms, []);

	const quoted = parseSearchQuery('"content:foo"');
	assert.deepEqual(quoted.bodyTerms, []);
	assert.deepEqual(quoted.textTerms, ["content:foo"]);
});

void test("content: combines with tag/domain/type/is operators", () => {
	const item = makeItem({
		title: "AI Video",
		domain: "www.youtube.com",
		folder: "Work/Video",
		type: "video",
		tags: ["ai"],
		favorite: true,
		bodyText: "transcript mentions zebracross",
	});
	assert.equal(
		matches(item, "content:zebracross tag:ai domain:youtube.com type:video is:favorite"),
		true,
	);
	assert.equal(matches(item, "content:zebracross tag:missing"), false);
	assert.equal(matches(item, "content:missing tag:ai"), false);
});

void test("matchesFilters exposes bodyText search through searchHaystack", () => {
	const item = makeItem({
		title: "Metadata only",
		description: "",
		bodyText: "notes about zebracross",
	});
	assert.equal(matchesFilters(item, baseOpts({ search: "zebracross" })), true);
	assert.equal(
		matchesFilters(item, baseOpts({ search: 'content:"about zebracross"' })),
		true,
	);
	assert.equal(matchesFilters(item, baseOpts({ search: "content:missing" })), false);
});

void test("matchesFilters keeps hidden bookmarks hidden even on bodyText matches", () => {
	const hidden = makeItem({
		title: "Secret",
		hidden: true,
		bodyText: "zebracross notes",
	});
	assert.equal(matchesFilters(hidden, baseOpts({ search: "zebracross" })), false);
	assert.equal(matchesFilters(hidden, baseOpts({ search: "content:zebracross" })), false);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "zebracross", showHidden: true })),
		true,
	);
	assert.equal(
		matchesFilters(hidden, baseOpts({ search: "content:zebracross", showHidden: true })),
		true,
	);
});
