import { test } from "node:test";
import * as assert from "node:assert/strict";
import type { App } from "obsidian";
import {
	ensureAgentToken,
	generateAgentToken,
	hydrateRuntimeSecrets,
	migrateLegacySecrets,
	persistedSettings,
	readAgentToken,
	readSecret,
	rotateAgentToken,
	SECRET_IDS,
	verifyBearerToken,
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

void test("Agent token: generate/ensure/rotate use the Keychain with read-back verification", () => {
	const g = globalThis as unknown as { window?: unknown };
	if (typeof g.window === "undefined") g.window = globalThis;
	const token1 = generateAgentToken();
	const token2 = generateAgentToken();
	assert.match(token1, /^[0-9a-f]{64}$/);
	assert.notEqual(token1, token2);

	const { app, store } = fakeApp();
	const first = ensureAgentToken(app);
	assert.ok(first.token);
	assert.equal(store.get(SECRET_IDS.agentApiToken), first.token);
	assert.equal(readAgentToken(app), first.token);
	// Second call returns the existing token without rotating it.
	assert.equal(ensureAgentToken(app).token, first.token);
	const rotated = rotateAgentToken(app);
	assert.ok(rotated.token && rotated.token !== first.token);
	assert.equal(store.get(SECRET_IDS.agentApiToken), rotated.token);

	// Unavailable Keychain: never returns a token or plaintext fallback.
	const unavailable = ensureAgentToken({} as unknown as App);
	assert.equal(unavailable.token, null);
	assert.ok(unavailable.error);
	// A Keychain that does not return what was written also fails verification.
	let written = false;
	const broken = {
		secretStorage: {
			setSecret() {
				written = true;
			},
			getSecret: () => (written ? "different" : null),
			listSecrets: () => [],
		},
	} as unknown as App;
	assert.equal(ensureAgentToken(broken).token, null);
});

void test("verifyBearerToken is case-insensitive on the scheme and rejects wrong tokens", () => {
	const token = "a".repeat(64);
	assert.equal(verifyBearerToken(`Bearer ${token}`, token), true);
	assert.equal(verifyBearerToken(`bearer ${token}`, token), true);
	assert.equal(verifyBearerToken(`Bearer ${"b".repeat(64)}`, token), false);
	assert.equal(verifyBearerToken("Basic abc", token), false);
	assert.equal(verifyBearerToken(undefined, token), false);
	assert.equal(verifyBearerToken(`Bearer ${token}`, ""), false);
});
