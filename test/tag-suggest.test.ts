import { test } from "node:test";
import assert from "node:assert/strict";
import { collectTagStats, suggestTags } from "../src/tag-suggest";
import type { TagStats } from "../src/tag-suggest";

type TagItem = { tags: string[]; modified: number };

void test("collectTagStats: merges tags case-insensitively keeping first display casing", () => {
	const items: TagItem[] = [
		{ tags: ["AI", "Rust"], modified: 1 },
		{ tags: ["ai", "Web", "rust"], modified: 2 },
		{ tags: ["AI"], modified: 3 },
	];
	const stats = collectTagStats(items);
	assert.deepEqual(stats.all, [
		{ tag: "AI", count: 3 },
		{ tag: "Rust", count: 2 },
		{ tag: "Web", count: 1 },
	]);
});

void test("collectTagStats: sorts by count desc then name asc", () => {
	const items: TagItem[] = [
		{ tags: ["beta", "Alpha", "gamma"], modified: 1 },
		{ tags: ["gamma"], modified: 2 },
	];
	const stats = collectTagStats(items);
	assert.deepEqual(stats.all, [
		{ tag: "gamma", count: 2 },
		{ tag: "Alpha", count: 1 },
		{ tag: "beta", count: 1 },
	]);
});

void test("collectTagStats: recent follows modified descending, dedupes case-insensitively", () => {
	const items: TagItem[] = [
		{ tags: ["old"], modified: 1 },
		{ tags: ["newest", "shared"], modified: 10 },
		{ tags: ["Shared", "Newest", "middle"], modified: 5 },
	];
	const stats = collectTagStats(items);
	assert.deepEqual(stats.recent, ["newest", "shared", "middle", "old"]);
});

void test("collectTagStats: recent caps at 12 and keeps original order on modified ties", () => {
	const many = Array.from({ length: 14 }, (_, i) => `tag${i}`);
	const items: TagItem[] = [
		{ tags: many.slice(0, 7), modified: 5 },
		{ tags: many.slice(7), modified: 5 },
	];
	const stats = collectTagStats(items);
	assert.deepEqual(stats.recent, many.slice(0, 12));
});

void test("collectTagStats: missing modified is treated as 0", () => {
	const older = { tags: ["older"] } as unknown as TagItem;
	const newer: TagItem = { tags: ["newer"], modified: 1 };
	const stats = collectTagStats([older, newer]);
	assert.deepEqual(stats.recent, ["newer", "older"]);
});

void test("suggestTags: empty query shows recent first, then remaining by heat", () => {
	const stats: TagStats = {
		all: [
			{ tag: "ai", count: 5 },
			{ tag: "rust", count: 3 },
			{ tag: "web", count: 1 },
		],
		recent: ["rust"],
	};
	const result = suggestTags("", stats, []);
	assert.deepEqual(result.recent, ["rust"]);
	assert.deepEqual(result.matching, [
		{ tag: "ai", count: 5 },
		{ tag: "web", count: 1 },
	]);
});

void test("suggestTags: query filters case-insensitively without duplicating recent", () => {
	const stats: TagStats = {
		all: [
			{ tag: "AI", count: 5 },
			{ tag: "Machine Learning", count: 3 },
			{ tag: "Rust", count: 2 },
		],
		recent: ["Rust", "AI Research"],
	};
	const result = suggestTags("Ai", stats, []);
	assert.deepEqual(result.recent, ["AI Research"]);
	assert.deepEqual(result.matching, [{ tag: "AI", count: 5 }]);
});

void test("suggestTags: excludes selected tags case-insensitively from both groups", () => {
	const stats: TagStats = {
		all: [
			{ tag: "AI", count: 5 },
			{ tag: "Rust", count: 2 },
		],
		recent: ["ai", "Rust"],
	};
	const result = suggestTags("", stats, ["AI"]);
	assert.deepEqual(result.recent, ["Rust"]);
	assert.deepEqual(result.matching, []);
});

void test("suggestTags: limit applies to each group and no match returns empty", () => {
	const stats: TagStats = {
		all: Array.from({ length: 6 }, (_, i) => ({ tag: `t${i}`, count: 6 - i })),
		recent: ["r1", "r2", "r3"],
	};
	const limited = suggestTags("", stats, [], 2);
	assert.deepEqual(limited.recent, ["r1", "r2"]);
	assert.deepEqual(
		limited.matching.map((s) => s.tag),
		["t0", "t1"],
	);
	const none = suggestTags("zzz", stats, []);
	assert.deepEqual(none.recent, []);
	assert.deepEqual(none.matching, []);
});
