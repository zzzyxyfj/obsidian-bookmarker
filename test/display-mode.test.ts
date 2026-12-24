import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, normalizeDisplayMode } from "../src/settings";

void test("normalizeDisplayMode keeps supported layouts", () => {
	for (const mode of ["cards", "list", "headlines"] as const) {
		assert.equal(normalizeDisplayMode(mode), mode);
	}
});

void test("normalizeDisplayMode falls back to cards for invalid values", () => {
	for (const value of [undefined, null, "", "grid", "LIST", 42, {}, []]) {
		assert.equal(normalizeDisplayMode(value), "cards");
	}
});

void test("DEFAULT_SETTINGS defaults to cards layout", () => {
	assert.equal(DEFAULT_SETTINGS.displayMode, "cards");
});
