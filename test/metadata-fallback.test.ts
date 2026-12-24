import { test } from "node:test";
import assert from "node:assert/strict";
import { fallbackMetadataFromUrl, fallbackTitleFromUrl } from "../src/metadata";

void test("fallbackTitleFromUrl derives a readable title from a Medium article slug", () => {
	assert.equal(
		fallbackTitleFromUrl(
			"https://medium.com/@author/how-i-was-able-to-change-reddit-acquired-dubsmash-music-library-sound-5249044a0e9d",
		),
		"How I Was Able To Change Reddit Acquired Dubsmash Music Library Sound",
	);
});

void test("fallbackTitleFromUrl handles profile handles, underscores and encoded paths", () => {
	assert.equal(
		fallbackTitleFromUrl("https://medium.com/@josekuttykunnelthazhebinu"),
		"Josekuttykunnelthazhebinu",
	);
	assert.equal(
		fallbackTitleFromUrl("https://example.com/%E6%B5%8B%E8%AF%95-%E4%B8%AD%E6%96%87_page"),
		"测试 中文 Page",
	);
});

void test("fallbackTitleFromUrl falls back to the host for a root URL", () => {
	assert.equal(fallbackTitleFromUrl("https://www.example.com/"), "example.com");
	assert.equal(fallbackTitleFromUrl("not a url"), "");
});

void test("fallbackMetadataFromUrl builds a safe URL-derived draft payload", () => {
	const medium = fallbackMetadataFromUrl("https://medium.com/@josekuttykunnelthazhebinu");
	assert.equal(medium.domain, "medium.com");
	assert.equal(medium.title, "Josekuttykunnelthazhebinu");
	assert.equal(medium.description, "");
	assert.equal(medium.excerpt, "");
	assert.equal(medium.imageUrl, null);
	assert.deepEqual(medium.imageCandidates, []);
	assert.equal(medium.faviconUrl, null);
	assert.equal(medium.type, "link");

	assert.equal(fallbackMetadataFromUrl("https://www.youtube.com/watch?v=abc").type, "video");
	assert.equal(fallbackMetadataFromUrl("https://example.com/paper.pdf").type, "document");
});
