import { test } from "node:test";
import assert from "node:assert/strict";
import {
	formatHighlightBlock,
	formatLocalDate,
	isReminderDue,
	isValidReminderDate,
	normalizeReadingStatus,
	READING_STATUSES,
} from "../src/reading";
import {
	cleanReaderBlocks,
	normalizeReaderText,
	type ReaderBlock,
} from "../src/reader";

void test("normalizeReadingStatus: accepts the three canonical values and falls back to unread", () => {
	assert.deepEqual([...READING_STATUSES], ["unread", "reading", "done"]);
	assert.equal(normalizeReadingStatus("unread"), "unread");
	assert.equal(normalizeReadingStatus("reading"), "reading");
	assert.equal(normalizeReadingStatus("done"), "done");
	assert.equal(normalizeReadingStatus(undefined), "unread");
	assert.equal(normalizeReadingStatus(null), "unread");
	assert.equal(normalizeReadingStatus(""), "unread");
	assert.equal(normalizeReadingStatus("DONE"), "unread");
	assert.equal(normalizeReadingStatus("finished"), "unread");
	assert.equal(normalizeReadingStatus(1), "unread");
});

void test("formatLocalDate: formats local year-month-day with zero padding", () => {
	assert.equal(formatLocalDate(new Date(2026, 11, 24, 23, 59)), "2026-12-24");
	assert.equal(formatLocalDate(new Date(2026, 0, 5, 0, 1)), "2026-01-05");
});

void test("isValidReminderDate: requires strict YYYY-MM-DD and a real calendar date", () => {
	assert.equal(isValidReminderDate("2026-12-24"), true);
	assert.equal(isValidReminderDate("2024-02-29"), true);
	assert.equal(isValidReminderDate("2026-02-31"), false);
	assert.equal(isValidReminderDate("2026-13-01"), false);
	assert.equal(isValidReminderDate("2026-00-10"), false);
	assert.equal(isValidReminderDate("2026-2-3"), false);
	assert.equal(isValidReminderDate(""), false);
	assert.equal(isValidReminderDate("2026/12/24"), false);
	assert.equal(isValidReminderDate(null as unknown as string), false);
	assert.equal(isValidReminderDate(20261224 as unknown as string), false);
});

void test("isReminderDue: due on or before today, false for future or invalid", () => {
	assert.equal(isReminderDue("2026-12-23", "2026-12-24"), true);
	assert.equal(isReminderDue("2026-12-24", "2026-12-24"), true);
	assert.equal(isReminderDue("2026-12-25", "2026-12-24"), false);
	assert.equal(isReminderDue("", "2026-12-24"), false);
	assert.equal(isReminderDue("2026-02-31", "2026-12-24"), false);
	assert.equal(isReminderDue("not-a-date", "2026-12-24"), false);
	// Uses the local date when `today` is omitted.
	assert.equal(isReminderDue("2000-01-01"), true);
	assert.equal(isReminderDue("2999-01-01"), false);
});

void test("formatHighlightBlock: single line, multiple lines and blank-line normalization", () => {
	assert.equal(
		formatHighlightBlock("Hello world", "2026-12-24"),
		"> [!quote] 2026-12-24\n> Hello world",
	);
	assert.equal(
		formatHighlightBlock("first line\nsecond line", "2026-12-24"),
		"> [!quote] 2026-12-24\n> first line\n> second line",
	);
	assert.equal(
		formatHighlightBlock("  para one  \n\n\n  para two\n\n", "2026-12-24"),
		"> [!quote] 2026-12-24\n> para one\n>\n> para two",
	);
	assert.equal(formatHighlightBlock("   \n\n  ", "2026-12-24"), "");
});

void test("formatHighlightBlock: truncates content over 4000 characters with an ellipsis", () => {
	const block = formatHighlightBlock("a".repeat(4500), "2026-12-24");
	const [first, second] = block.split("\n");
	assert.equal(first, "> [!quote] 2026-12-24");
	assert.ok(second.startsWith("> "));
	const content = second.slice(2);
	assert.equal(content.length, 4001);
	assert.equal(content.endsWith("…"), true);
});

void test("normalizeReaderText: collapses whitespace and trims", () => {
	assert.equal(normalizeReaderText("  hello \n\t world  "), "hello world");
	assert.equal(normalizeReaderText("\n \u00a0 "), "");
});

void test("cleanReaderBlocks: drops empties, dedupes adjacent blocks, normalizes text", () => {
	const input: ReaderBlock[] = [
		{ type: "paragraph", text: "  Same   text " },
		{ type: "paragraph", text: "Same text" },
		{ type: "paragraph", text: "   " },
		{ type: "heading", level: 2, text: "Title" },
		{ type: "list", ordered: false, items: [" one ", "", "two"] },
		{ type: "code", text: "\nline 1\n  line 2\n\n" },
	];
	assert.deepEqual(cleanReaderBlocks(input), [
		{ type: "paragraph", text: "Same text" },
		{ type: "heading", level: 2, text: "Title" },
		{ type: "list", ordered: false, items: ["one", "two"] },
		{ type: "code", text: "line 1\n  line 2" },
	]);
});

void test("cleanReaderBlocks: caps block count at 400 and total characters at 120000", () => {
	const many: ReaderBlock[] = Array.from({ length: 450 }, (_, i) => ({
		type: "paragraph",
		text: `block ${i}`,
	}));
	assert.equal(cleanReaderBlocks(many).length, 400);

	const huge: ReaderBlock[] = [
		{ type: "paragraph", text: "a".repeat(70000) },
		{ type: "paragraph", text: "b".repeat(60000) },
	];
	const cleaned = cleanReaderBlocks(huge);
	assert.equal(cleaned.length, 1);
	assert.equal(cleaned[0].type === "paragraph" && cleaned[0].text.length, 70000);
});
