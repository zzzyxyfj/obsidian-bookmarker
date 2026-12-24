import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHttpUrlInput } from "../src/url-safety";

void test("normalizeHttpUrlInput keeps valid http(s) URLs", () => {
	assert.equal(
		normalizeHttpUrlInput("https://example.com/path?q=1"),
		"https://example.com/path?q=1",
	);
	assert.equal(normalizeHttpUrlInput("  http://example.com  "), "http://example.com");
});

void test("normalizeHttpUrlInput defaults a missing scheme to https", () => {
	assert.equal(normalizeHttpUrlInput("example.com"), "https://example.com");
	assert.equal(normalizeHttpUrlInput("example.com:8080/a"), "https://example.com:8080/a");
});

void test("normalizeHttpUrlInput rejects empty and non-http schemes", () => {
	for (const value of ["", "   ", "ftp://example.com", "javascript:alert(1)", "mailto:a@b.com"]) {
		assert.equal(normalizeHttpUrlInput(value), "");
	}
});
