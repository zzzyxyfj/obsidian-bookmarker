import { App } from "obsidian";
import type { BookmarkerSettings } from "./settings";

/**
 * Secure secret storage for API keys and tokens.
 *
 * Obsidian 1.11.4+ ships an app-level Keychain (`app.secretStorage` +
 * `SecretComponent`), backed by Electron `safeStorage` (Windows DPAPI, macOS
 * Keychain, Linux libsecret/kwallet) on desktop and the platform keystore on
 * mobile (the same design used by official Obsidian plugin examples and the
 * community "Obsidian Keychain" pattern). The plugin's data.json only stores the
 * ID of the selected secret; values never touch the vault, so syncing
 * `.obsidian` no longer syncs API keys.
 */

/** Default Keychain IDs used when migrating keys that used to live in data.json. */
export const SECRET_IDS = {
	anthropicApiKey: "bookmarker-anthropic-api-key",
	openaiApiKey: "bookmarker-openai-api-key",
	raindropToken: "bookmarker-raindrop-token",
	agentApiToken: "bookmarker-agent-api-token",
} as const;

/** Result of trying to create/rotate the Agent API bearer token. Never contains a plaintext fallback. */
export interface AgentTokenResult {
	token: string | null;
	error?: string;
}

/** 32 random bytes as 64 lowercase hex characters, using the renderer's Web Crypto. */
export function generateAgentToken(): string {
	const bytes = new Uint8Array(32);
	const c = typeof window !== "undefined" ? window.crypto : undefined;
	if (!c?.getRandomValues) throw new Error("Web Crypto getRandomValues is unavailable");
	c.getRandomValues(bytes);
	let out = "";
	for (const b of bytes) out += b.toString(16).padStart(2, "0");
	return out;
}

export function readAgentToken(app: App): string {
	return readSecret(app, SECRET_IDS.agentApiToken);
}

function storeVerifiedAgentToken(app: App, token: string): AgentTokenResult {
	if (!app.secretStorage) {
		return { token: null, error: "Obsidian Keychain (secretStorage) is not available" };
	}
	try {
		app.secretStorage.setSecret(SECRET_IDS.agentApiToken, token);
	} catch (error) {
		return {
			token: null,
			error: `could not write to Obsidian Keychain: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	if (readAgentToken(app) !== token) {
		return { token: null, error: "Obsidian Keychain did not return the stored token on verification" };
	}
	return { token };
}

/** Return the stored Agent token, generating and writing one if absent (with read-back verification). */
export function ensureAgentToken(app: App): AgentTokenResult {
	const existing = readAgentToken(app);
	if (existing) return { token: existing };
	if (!app.secretStorage) {
		return { token: null, error: "Obsidian Keychain (secretStorage) is not available" };
	}
	let token: string;
	try {
		token = generateAgentToken();
	} catch (error) {
		return { token: null, error: error instanceof Error ? error.message : String(error) };
	}
	return storeVerifiedAgentToken(app, token);
}

/** Replace the stored Agent token; old tokens stop validating immediately. */
export function rotateAgentToken(app: App): AgentTokenResult {
	if (!app.secretStorage) {
		return { token: null, error: "Obsidian Keychain (secretStorage) is not available" };
	}
	let token: string;
	try {
		token = generateAgentToken();
	} catch (error) {
		return { token: null, error: error instanceof Error ? error.message : String(error) };
	}
	return storeVerifiedAgentToken(app, token);
}

/** Fixed-length constant-time comparison (tokens are fixed-length random hex). */
export function constantTimeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/** True when `authorization` is exactly `Bearer <token>` (scheme case-insensitive). */
export function verifyBearerToken(authorization: string | undefined, token: string): boolean {
	if (!authorization || !token) return false;
	const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
	if (!match) return false;
	return constantTimeEqual(match[1].trim(), token);
}

interface SecretFieldSpec {
	legacyField: "anthropicApiKey" | "openaiApiKey" | "raindropToken";
	idField: "anthropicSecretId" | "openaiSecretId" | "raindropSecretId";
	defaultId: string;
}

const SECRET_FIELDS: readonly SecretFieldSpec[] = [
	{
		legacyField: "anthropicApiKey",
		idField: "anthropicSecretId",
		defaultId: SECRET_IDS.anthropicApiKey,
	},
	{
		legacyField: "openaiApiKey",
		idField: "openaiSecretId",
		defaultId: SECRET_IDS.openaiApiKey,
	},
	{
		legacyField: "raindropToken",
		idField: "raindropSecretId",
		defaultId: SECRET_IDS.raindropToken,
	},
];

/** Read a secret value from Obsidian's Keychain. Missing IDs and unavailable storage yield "". */
export function readSecret(app: App, id: string | null | undefined): string {
	if (!id) return "";
	try {
		return app.secretStorage?.getSecret(id) ?? "";
	} catch {
		return "";
	}
}

/** Store a secret in Obsidian's Keychain. Returns false when secret storage is unavailable. */
export function writeSecret(app: App, id: string, value: string): boolean {
	try {
		if (!app.secretStorage) return false;
		app.secretStorage.setSecret(id, value);
		return true;
	} catch (error) {
		console.error("[bookmarker] could not store a secret in the Obsidian Keychain", error);
		return false;
	}
}

export interface SecretMigrationResult {
	/** True when `data` changed and needs to be saved again. */
	changed: boolean;
	/** Number of plaintext secrets actually moved into the Keychain. */
	moved: number;
}

/**
 * Move legacy plaintext secrets from saved settings into the Keychain and drop
 * the plaintext fields from `data`. Mutates `data` in place. A secret whose
 * migration fails (no Keychain available) is left untouched rather than lost.
 */
export function migrateLegacySecrets(
	app: App,
	data: Record<string, unknown> | null | undefined,
): SecretMigrationResult {
	if (!data) return { changed: false, moved: 0 };
	let changed = false;
	let moved = 0;
	for (const field of SECRET_FIELDS) {
		const hasLegacy = Object.prototype.hasOwnProperty.call(data, field.legacyField);
		const rawLegacy = data[field.legacyField];
		const legacy = typeof rawLegacy === "string" ? rawLegacy.trim() : "";
		if (legacy) {
			const storedId = typeof data[field.idField] === "string" ? (data[field.idField] as string) : "";
			const id = storedId || field.defaultId;
			if (writeSecret(app, id, legacy)) {
				data[field.idField] = id;
				delete data[field.legacyField];
				changed = true;
				moved++;
			}
		} else if (hasLegacy) {
			delete data[field.legacyField];
			changed = true;
		}
	}
	return { changed, moved };
}

/** Fill the runtime-only secret values on `settings` from the Keychain. */
export function hydrateRuntimeSecrets(
	app: App,
	settings: Pick<
		BookmarkerSettings,
		| "anthropicSecretId"
		| "openaiSecretId"
		| "raindropSecretId"
		| "anthropicApiKey"
		| "openaiApiKey"
		| "raindropToken"
	>,
): void {
	settings.anthropicApiKey = readSecret(app, settings.anthropicSecretId);
	settings.openaiApiKey = readSecret(app, settings.openaiSecretId);
	settings.raindropToken = readSecret(app, settings.raindropSecretId);
}

/**
 * Copy of the settings safe to write to data.json: strips the runtime-only
 * secret values so plaintext keys never reach disk.
 */
export function persistedSettings(settings: BookmarkerSettings): Record<string, unknown> {
	const copy: Record<string, unknown> = { ...settings };
	delete copy.anthropicApiKey;
	delete copy.openaiApiKey;
	delete copy.raindropToken;
	return copy;
}
