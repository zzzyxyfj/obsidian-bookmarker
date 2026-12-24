import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { setLanguage, t, zhTranslations } from "../src/i18n";

function placeholders(s: string): string[] {
	const out: string[] = [];
	const re = /\{(\w+)\}/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s)) !== null) out.push(m[1]);
	return out.sort();
}

void test("English is the default and leaves keys untouched", () => {
	setLanguage("en");
	assert.equal(t("Open bookmarks board"), "Open bookmarks board");
	assert.equal(
		t("Checking links {done}/{total}…", { done: 2, total: 5 }),
		"Checking links 2/5…",
	);
	assert.equal(t("unknown key"), "unknown key");
});

void test("Chinese translates literal keys, fills placeholders, and falls back", () => {
	setLanguage("zh");
	assert.equal(t("Open bookmarks board"), "打开书签面板");
	assert.equal(
		t("Checking links {done}/{total}…", { done: 2, total: 5 }),
		"正在检查链接 2/5…",
	);
	assert.equal(t("Open URL"), "打开网址");
	assert.equal(t("unknown key"), "unknown key");
	assert.equal(t("Bookmarker: no images in the vault."), "Bookmarker：仓库中没有图片。");
	setLanguage("en");
});

void test("every t() key in src has a Chinese translation with matching placeholders", () => {
	const srcDir = path.join(process.cwd(), "src");
	const files = fs
		.readdirSync(srcDir)
		.filter((f) => f.endsWith(".ts") && f !== "i18n.ts");
	const missing: string[] = [];
	const badPlaceholders: string[] = [];
	const re = /\bt\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;
	for (const file of files) {
		const text = fs.readFileSync(path.join(srcDir, file), "utf8");
		let m: RegExpExecArray | null;
		while ((m = re.exec(text)) !== null) {
			const raw = m[1] !== undefined ? m[1] : m[2];
			const key = raw.replace(/\\(['"\\])/g, "$1");
			if (!Object.prototype.hasOwnProperty.call(zhTranslations, key)) {
				missing.push(`${file}: ${key}`);
				continue;
			}
			const zh = zhTranslations[key];
			if (placeholders(key).join(",") !== placeholders(zh).join(",")) {
				badPlaceholders.push(`${file}: ${key} -> ${zh}`);
			}
		}
	}
	assert.deepEqual(missing, []);
	assert.deepEqual(badPlaceholders, []);
});

void test("bookmark type display names are translated while canonical values stay English", () => {
	setLanguage("zh");
	assert.equal(t("article"), "文章");
	assert.equal(t("video"), "视频");
	assert.equal(t("some-custom-type"), "some-custom-type");
	setLanguage("en");
	assert.equal(t("article"), "article");
});
