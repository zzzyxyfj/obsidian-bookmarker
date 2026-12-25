import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
	mergeCaptureOverrides,
	normalizedPathKey,
	planUpdate,
	validateCaptureOverrides,
	validateFolder,
	validateOnDuplicate,
	validatePatch,
	validateTagList,
	validateTargetUrl,
} from "../src/api/validate";
import { DEFAULT_SETTINGS } from "../src/settings";

const settings = { ...DEFAULT_SETTINGS };

void test("validateTargetUrl blocks literal private hosts only when private targets are disabled", () => {
	assert.equal(validateTargetUrl("https://example.com/a", false), "https://example.com/a");
	assert.throws(
		() => validateTargetUrl("http://127.0.0.1:8080/x", false),
		(err: unknown) => (err as { code?: string }).code === "private_target_not_allowed",
	);
	assert.equal(validateTargetUrl("http://127.0.0.1:8080/x", true), "http://127.0.0.1:8080/x");
	assert.throws(
		() => validateTargetUrl("ftp://example.com", true),
		(err: unknown) => (err as { code?: string }).code === "invalid_url",
	);
});

void test("domain field validation: tags dedupe, internal/traversal folders rejected, overrides merge", () => {
	assert.deepEqual(validateTagList(["#AI", "ai", " Reading "]), ["AI", "Reading"]);
	assert.throws(() => validateTagList(Array.from({ length: 21 }, (_, i) => `t${i}`)));
	assert.equal(validateFolder("Tech/AI", settings), "Tech/AI");
	assert.equal(validateFolder("", settings), "");
	assert.throws(() => validateFolder("../escape", settings));
	assert.throws(() => validateFolder("_assets/foo", settings));
	assert.throws(() => validateFolder("_trash/x", settings));
	assert.throws(() => validateFolder("_broken/x", settings));

	const base = validateCaptureOverrides({ folder: "Tech", tags: ["a"] }, settings);
	const item = validateCaptureOverrides({ tags: ["b"], favorite: true }, settings);
	const merged = mergeCaptureOverrides(base, item);
	assert.deepEqual(merged, { folder: "Tech", tags: ["b"], favorite: true });
	assert.equal(validateOnDuplicate(undefined), "skip");
	assert.throws(() => validateOnDuplicate("yes"));
});

void test("validatePatch + planUpdate compute diffs and enforce tag rules", () => {
	const prev = {
		title: "Old",
		description: "d",
		tags: ["old", "keep"],
		folder: "",
		type: "article",
		favorite: false,
		hidden: false,
		broken: false,
		name: "Old",
	};
	const patch = validatePatch(
		{ title: "New", addTags: ["new", "keep"], removeTags: ["OLD"], folder: "Tech/AI" },
		settings,
	);
	const planned = planUpdate(prev, patch);
	assert.equal(planned.next.title, "New");
	assert.deepEqual(planned.next.tags, ["keep", "new"]);
	assert.equal(planned.next.folder, "Tech/AI");
	assert.deepEqual(planned.changes.title, { from: "Old", to: "New" });
	assert.deepEqual(planned.changes.folder, { from: "", to: "Tech/AI" });

	assert.throws(() => validatePatch({ tags: [], addTags: ["x"] }, settings));
	assert.throws(() => validatePatch({}, settings));
	assert.throws(() => validatePatch({ title: "   " }, settings));
	assert.throws(() => validatePatch({ folder: "_assets" }, settings));
});

void test("normalizedPathKey collapses slashes", () => {
	assert.equal(normalizedPathKey("\\_bookmarks//Tech/foo.md"), "_bookmarks/Tech/foo.md");
});
