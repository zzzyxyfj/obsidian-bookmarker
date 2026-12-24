import { test } from "node:test";
import assert from "node:assert/strict";
import {
	extractSearchableBody,
	FullTextIndex,
	MAX_INDEXED_CHARS,
} from "../src/fulltext";

void test("extractSearchableBody removes embed blocks but keeps notes, highlights, and code blocks", () => {
	const markdown = [
		"# Title",
		"",
		"## Notes",
		"- [2026-12-24] ZebraCross insight",
		"",
		"## Highlights",
		"> Key quote",
		"",
		"```js",
		"const embeds = 'kept';",
		"```",
		"",
		"```embed",
		"title: Should not match",
		"description: Hidden",
		"```",
		"",
		"After embed paragraph.",
	].join("\n");
	const text = extractSearchableBody(markdown);
	assert.ok(text.includes("zebracross insight"));
	assert.ok(text.includes("key quote"));
	assert.ok(text.includes("const embeds = 'kept';"));
	assert.ok(text.includes("after embed paragraph."));
	assert.ok(!text.includes("should not match"));
	assert.ok(!text.includes("description: hidden"));
	assert.ok(!text.includes("```embed"));
});

void test("extractSearchableBody handles unclosed embed blocks and CRLF", () => {
	assert.equal(extractSearchableBody("keep\r\n```embed\r\ntitle: x"), "keep");
	assert.equal(extractSearchableBody("before\r\n```embed\r\ncard\r\n```\r\nafter"), "before after");
});

void test("extractSearchableBody collapses whitespace, lowercases, and trims", () => {
	assert.equal(
		extractSearchableBody("  Hello\n\n\tWORLD  \r\n next  "),
		"hello world next",
	);
	assert.equal(extractSearchableBody(""), "");
	assert.equal(extractSearchableBody("  \n\t "), "");
	assert.equal(extractSearchableBody("```embed\ntitle: x\n```"), "");
});

void test("extractSearchableBody truncates to MAX_INDEXED_CHARS", () => {
	assert.equal(MAX_INDEXED_CHARS, 100_000);
	const text = extractSearchableBody("A".repeat(MAX_INDEXED_CHARS + 50));
	assert.equal(text.length, MAX_INDEXED_CHARS);
	assert.equal(text, "a".repeat(MAX_INDEXED_CHARS));
});

void test("FullTextIndex update/get/remove/setText/clear/size", () => {
	const index = new FullTextIndex();
	assert.equal(index.get("missing.md"), "");
	assert.equal(index.size(), 0);

	index.update("a.md", "# Heading\n\nBody TEXT");
	assert.equal(index.get("a.md"), "# heading body text");
	assert.equal(index.size(), 1);

	index.update("a.md", "replaced");
	assert.equal(index.get("a.md"), "replaced");

	index.update("b.md", "second");
	assert.equal(index.size(), 2);
	index.update("b.md", "   ");
	assert.equal(index.get("b.md"), "");
	assert.equal(index.size(), 1);

	index.setText("c.md", "pre-extracted");
	assert.equal(index.get("c.md"), "pre-extracted");
	index.setText("c.md", "");
	assert.equal(index.get("c.md"), "");
	assert.equal(index.size(), 1);

	index.remove("a.md");
	assert.equal(index.get("a.md"), "");
	assert.equal(index.size(), 0);

	index.update("x.md", "x");
	index.clear();
	assert.equal(index.size(), 0);
	assert.equal(index.get("x.md"), "");
});

void test("FullTextIndex rename moves text, overwrites targets, and ignores missing sources", () => {
	const index = new FullTextIndex();
	index.update("old.md", "moved text");
	index.update("target.md", "old target");
	index.rename("old.md", "target.md");
	assert.equal(index.get("old.md"), "");
	assert.equal(index.get("target.md"), "moved text");
	assert.equal(index.size(), 1);

	index.rename("missing.md", "dest.md");
	assert.equal(index.get("dest.md"), "");
	assert.equal(index.size(), 1);

	index.rename("missing.md", "target.md");
	assert.equal(index.get("target.md"), "moved text");

	index.rename("target.md", "target.md");
	assert.equal(index.get("target.md"), "moved text");
	assert.equal(index.size(), 1);

	index.update("src.md", "source");
	index.rename("src.md", "target.md");
	assert.equal(index.get("src.md"), "");
	assert.equal(index.get("target.md"), "source");
	assert.equal(index.size(), 1);
});
