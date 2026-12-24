import { test } from "node:test";
import * as assert from "node:assert/strict";
import type { App } from "obsidian";
import {
	hydrateRuntimeSecrets,
	migrateLegacySecrets,
	persistedSettings,
	readSecret,
	SECRET_IDS,
	writeSecret,
} from "../src/secrets";
import { BookmarkerSettings, DEFAULT_SETTINGS } from "../src/settings";

function fakeApp(initial: Record<string, string> = {}) {
	const store = new Map<string, string>(Object.entries(initial));
	const secretStorage = {
		setSecret(id: string, value: string) {
			store.set(id, value);
		},
		getSecret(id: string) {
			return store.get(id) ?? null;
		},
		listSecrets() {
			return [...store.keys()];
		},
	};
	return { app: { secretStorage } as unknown as App, store };
}

function settings(overrides: Partial<BookmarkerSettings> = {}): BookmarkerSettings {
	return { ...DEFAULT_SETTINGS, ...overrides };
}

void test("readSecret/writeSecret round-trip through Obsidian's Keychain", () => {
	const { app } = fakeApp();
	assert.equal(readSecret(app, ""), "");
	assert.equal(readSecret(app, "missing-id"), "");
	assert.equal(writeSecret(app, "bookmarker-test", "secret-value"), true);
	assert.equal(readSecret(app, "bookmarker-test"), "secret-value");
});

void test("migrateLegacySecrets moves plaintext keys into the Keychain and strips them from data", () => {
	const data: Record<string, unknown> = {
		classifierMode: "claude",
		anthropicApiKey: "sk-ant-legacy",
		openaiApiKey: "sk-openai-legacy",
		raindropToken: "rd-legacy",
	};
	const { app, store } = fakeApp();
	assert.deepEqual(migrateLegacySecrets(app, data), { changed: true, moved: 3 });

	assert.equal("anthropicApiKey" in data, false);
	assert.equal("openaiApiKey" in data, false);
	assert.equal("raindropToken" in data, false);
	assert.equal(data.classifierMode, "claude");

	assert.equal(data.anthropicSecretId, SECRET_IDS.anthropicApiKey);
	assert.equal(data.openaiSecretId, SECRET_IDS.openaiApiKey);
	assert.equal(data.raindropSecretId, SECRET_IDS.raindropToken);
	assert.equal(store.get(SECRET_IDS.anthropicApiKey), "sk-ant-legacy");
	assert.equal(store.get(SECRET_IDS.openaiApiKey), "sk-openai-legacy");
	assert.equal(store.get(SECRET_IDS.raindropToken), "rd-legacy");

	// Nothing left to migrate on the next load.
	assert.deepEqual(migrateLegacySecrets(app, data), { changed: false, moved: 0 });
});

void test("migrateLegacySecrets keeps an already-linked secret ID and handles empty legacy fields", () => {
	const { app, store } = fakeApp();
	const data: Record<string, unknown> = {
		anthropicApiKey: "sk-new",
		anthropicSecretId: "my-custom-keychain-id",
	};
	assert.deepEqual(migrateLegacySecrets(app, data), { changed: true, moved: 1 });
	assert.equal(data.anthropicSecretId, "my-custom-keychain-id");
	assert.equal(store.get("my-custom-keychain-id"), "sk-new");

	const empty: Record<string, unknown> = {
		anthropicApiKey: "",
		openaiApiKey: "   ",
		raindropToken: "",
	};
	assert.deepEqual(migrateLegacySecrets(app, empty), { changed: true, moved: 0 });
	assert.deepEqual(Object.keys(empty), []);
	assert.deepEqual(migrateLegacySecrets(app, null), { changed: false, moved: 0 });
});

void test("migrateLegacySecrets leaves plaintext untouched when the Keychain is unavailable", () => {
	const app = {} as unknown as App;
	const data: Record<string, unknown> = { anthropicApiKey: "sk-keep" };
	assert.deepEqual(migrateLegacySecrets(app, data), { changed: false, moved: 0 });
	assert.equal(data.anthropicApiKey, "sk-keep");
});

void test("hydrateRuntimeSecrets loads values from the linked Keychain entries", () => {
	const { app } = fakeApp({
		"id-anthropic": "sk-ant",
		"id-openai": "sk-openai",
		"id-raindrop": "rd",
	});
	const s = settings({
		anthropicSecretId: "id-anthropic",
		openaiSecretId: "id-openai",
		raindropSecretId: "id-raindrop",
		anthropicApiKey: "stale",
		openaiApiKey: "",
		raindropToken: "",
	});
	hydrateRuntimeSecrets(app, s);
	assert.equal(s.anthropicApiKey, "sk-ant");
	assert.equal(s.openaiApiKey, "sk-openai");
	assert.equal(s.raindropToken, "rd");

	const missing = settings({ anthropicSecretId: "missing", anthropicApiKey: "stale" });
	hydrateRuntimeSecrets(app, missing);
	assert.equal(missing.anthropicApiKey, "");
});

void test("persistedSettings strips runtime secrets and keeps only Keychain IDs", () => {
	const s = settings({
		anthropicApiKey: "sk-ant",
		openaiApiKey: "sk-openai",
		raindropToken: "rd",
		anthropicSecretId: "id-anthropic",
		openaiSecretId: "id-openai",
		raindropSecretId: "id-raindrop",
	});
	const persisted = persistedSettings(s);
	assert.equal("anthropicApiKey" in persisted, false);
	assert.equal("openaiApiKey" in persisted, false);
	assert.equal("raindropToken" in persisted, false);
	assert.equal(persisted.anthropicSecretId, "id-anthropic");
	assert.equal(persisted.openaiSecretId, "id-openai");
	assert.equal(persisted.raindropSecretId, "id-raindrop");
	// The live settings object keeps its runtime values.
	assert.equal(s.anthropicApiKey, "sk-ant");
});
