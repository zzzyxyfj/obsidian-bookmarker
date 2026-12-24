import { Notice, requestUrl } from "obsidian";
import { BookmarkerSettings } from "./settings";
import {
	BookmarkInput,
	Classifier,
	ClassificationResult,
	Taxonomy,
} from "./types";
import { t } from "./i18n";
import { isTimeoutError, withTimeout } from "./timeout";

export const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_TOKENS = 256;
// Anthropic only caches blocks above a model-dependent minimum; guard with a
// conservative character threshold so we never send an uncacheable cache_control.
const MIN_CACHEABLE_CHARS = 2048;

export interface ConnectionTestResult {
	ok: boolean;
	detail: string;
}

export interface ModelListResult {
	ok: boolean;
	models: string[];
	/** Error detail when ok is false. */
	detail: string;
}

/** A common OpenAI-compatible provider. Presets only pre-fill the base URL. */
export interface ProviderPreset {
	id: string;
	/** Brand / descriptive label, passed through t() so it can be localized. */
	label: string;
	baseUrl: string;
}

/** Quick-fill presets for popular OpenAI-compatible providers. */
export const OPENAI_COMPATIBLE_PRESETS: readonly ProviderPreset[] = [
	{ id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
	{ id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
	{ id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
	{ id: "siliconflow", label: "SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1" },
	{ id: "moonshot", label: "Moonshot (Kimi)", baseUrl: "https://api.moonshot.cn/v1" },
	{ id: "zhipu", label: "Zhipu (GLM)", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
	{
		id: "dashscope",
		label: "Alibaba DashScope (Qwen)",
		baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
	},
	{ id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
	{
		id: "opencode",
		label: "OpenCode",
		baseUrl: "https://opencode.ai/inference/openai/v1",
	},
	{
		id: "opencode-go",
		label: "OpenCode Go",
		baseUrl: "https://opencode.ai/inference/go/openai/v1",
	},
	{
		id: "commandcode",
		label: "Command Code",
		baseUrl: "https://api.commandcode.ai/provider/v1",
	},
	{ id: "ollama", label: "Ollama (local)", baseUrl: "http://localhost:11434/v1" },
	{ id: "lmstudio", label: "LM Studio (local)", baseUrl: "http://localhost:1234/v1" },
];

/** Quick-fill presets for Anthropic Messages-compatible endpoints (Claude mode custom base URL). */
export const ANTHROPIC_COMPATIBLE_PRESETS: readonly ProviderPreset[] = [
	{ id: "anthropic", label: "Anthropic (official)", baseUrl: "" },
	{ id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/anthropic" },
	{ id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api" },
	{
		id: "opencode",
		label: "OpenCode",
		baseUrl: "https://opencode.ai/inference/anthropic",
	},
	{
		id: "opencode-go",
		label: "OpenCode Go",
		baseUrl: "https://opencode.ai/inference/go/anthropic",
	},
	{
		id: "commandcode",
		label: "Command Code",
		baseUrl: "https://api.commandcode.ai/provider",
	},
];

// --- URL normalization & headers -------------------------------------------

/**
 * Normalize an OpenAI-compatible base URL: trim whitespace, drop trailing
 * slashes, and strip a pasted endpoint suffix (`/chat/completions` or `/models`)
 * so users can paste whichever form their provider's docs show.
 */
export function normalizeOpenAIBaseUrl(raw: string): string {
	let url = raw.trim().replace(/\/+$/, "");
	url = url.replace(/\/chat\/completions$/i, "");
	url = url.replace(/\/models$/i, "");
	return url.replace(/\/+$/, "");
}

/**
 * Normalize an Anthropic base URL: trim whitespace, drop trailing slashes, and
 * strip a pasted `/v1`, `/v1/messages`, or `/v1/models` suffix. The messages
 * endpoint is always `${base}/v1/messages`.
 */
export function normalizeAnthropicBaseUrl(raw: string): string {
	let url = raw.trim().replace(/\/+$/, "");
	url = url.replace(/\/v1\/messages$/i, "");
	url = url.replace(/\/v1\/models$/i, "");
	url = url.replace(/\/v1$/i, "");
	return url.replace(/\/+$/, "");
}

/** Effective Anthropic API base (official, unless a compatible endpoint is configured). */
export function anthropicBaseUrl(
	settings: Pick<BookmarkerSettings, "claudeBaseUrl">,
): string {
	return normalizeAnthropicBaseUrl(settings.claudeBaseUrl ?? "") || ANTHROPIC_DEFAULT_BASE_URL;
}

/** Effective OpenAI-compatible base URL, or "" when not configured. */
export function openAIBaseUrl(
	settings: Pick<BookmarkerSettings, "openaiBaseUrl">,
): string {
	return normalizeOpenAIBaseUrl(settings.openaiBaseUrl ?? "");
}

function anthropicHeaders(apiKey: string): Record<string, string> {
	return {
		"x-api-key": apiKey.trim(),
		"anthropic-version": ANTHROPIC_VERSION,
		"content-type": "application/json",
		// Defensive against 403/CORS-style rejections (brief §6a).
		"anthropic-dangerous-direct-browser-access": "true",
	};
}

/** Headers for an OpenAI-compatible request. The auth header is omitted when no key is set (local servers). */
export function openAIHeaders(apiKey: string): Record<string, string> {
	const headers: Record<string, string> = { "Content-Type": "application/json" };
	const key = apiKey.trim();
	if (key) headers.Authorization = `Bearer ${key}`;
	return headers;
}

function newSessionId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `bookmarker-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Session-affinity headers required or recommended by specific gateways:
 * - Command Code requires `CommandCode-Session-Id` on inference requests.
 * - OpenCode Console (especially the Go plan) asks for `x-opencode-session`.
 * Each request here is a self-contained one-turn conversation, so a fresh ID
 * per request is valid. Other hosts get no extra headers.
 */
export function sessionHeadersFor(url: string): Record<string, string> {
	let host = "";
	try {
		host = new URL(url).hostname.toLowerCase();
	} catch {
		return {};
	}
	if (host === "api.commandcode.ai") return { "CommandCode-Session-Id": newSessionId() };
	if (host === "opencode.ai") return { "x-opencode-session": newSessionId() };
	return {};
}

type ProviderSettings = Pick<
	BookmarkerSettings,
	| "classifierMode"
	| "anthropicApiKey"
	| "claudeBaseUrl"
	| "model"
	| "openaiBaseUrl"
	| "openaiApiKey"
	| "openaiModel"
>;

/** True when the selected AI provider has enough configuration to be called. */
export function hasProviderConfig(settings: ProviderSettings): boolean {
	if (settings.classifierMode === "claude") {
		return Boolean(settings.anthropicApiKey.trim() && settings.model.trim());
	}
	if (settings.classifierMode === "openai") {
		return Boolean(openAIBaseUrl(settings) && settings.openaiModel.trim());
	}
	return false;
}

/**
 * Run the active classifier with graceful degradation: the configured AI
 * provider (Claude or any OpenAI-compatible API) when set up, falling back to
 * the heuristic on any error, and to an empty proposal if even that throws. The
 * result is always post-processed against the taxonomy and settings (tag/folder
 * intersection, maxTags clamp).
 */
/** Optional behaviour switches for {@link classifyBookmark} (used by the headless
 * Agent API; existing callers pass nothing and keep the old Notice+fallback behaviour). */
export interface ClassifyOptions {
	/** Called when an AI provider fails fast and we fall back to the offline heuristic. */
	onFallback?: (info: { mode: "claude" | "openai"; error: string }) => void;
	/** If set, an AI call that does not settle in time throws TimeoutError instead of falling back. */
	timeoutMs?: number;
}

function classifierCall<T>(promise: Promise<T>, timeoutMs?: number): Promise<T> {
	if (!timeoutMs || timeoutMs <= 0) return promise;
	return withTimeout(promise, timeoutMs);
}

export async function classifyBookmark(
	settings: BookmarkerSettings,
	input: BookmarkInput,
	taxonomy: Taxonomy,
	options?: ClassifyOptions,
): Promise<ClassificationResult> {
	if (settings.classifierMode === "claude" && hasProviderConfig(settings)) {
		try {
			const raw = await classifierCall(
				new ClaudeClassifier(settings).classifyRaw(input, taxonomy),
				options?.timeoutMs,
			);
			return postProcess(raw, taxonomy, settings);
		} catch (error) {
			if (isTimeoutError(error)) throw error;
			// Surface the degradation so a misconfigured key isn't silently ignored.
			if (options?.onFallback) {
				options.onFallback({
					mode: "claude",
					error: error instanceof Error ? error.message : String(error),
				});
			} else {
				new Notice(t("Bookmarker: Claude classifier failed, using the offline heuristic."));
			}
		}
	} else if (settings.classifierMode === "openai" && hasProviderConfig(settings)) {
		try {
			const raw = await classifierCall(
				new OpenAICompatibleClassifier(settings).classifyRaw(input, taxonomy),
				options?.timeoutMs,
			);
			return postProcess(raw, taxonomy, settings);
		} catch (error) {
			if (isTimeoutError(error)) throw error;
			// Surface the degradation so a misconfigured endpoint/model isn't silently ignored.
			if (options?.onFallback) {
				options.onFallback({
					mode: "openai",
					error: error instanceof Error ? error.message : String(error),
				});
			} else {
				new Notice(t("Bookmarker: AI classifier failed, using the offline heuristic."));
			}
		}
	}
	try {
		const raw = new HeuristicClassifier().classifyRaw(input, taxonomy, settings.maxTags);
		return postProcess(raw, taxonomy, settings);
	} catch {
		return emptyResult();
	}
}

// --- Connection tests -------------------------------------------------------

/** Live check that the configured Claude key, base URL, and model can reach the API. */
export async function testClaudeConnection(
	settings: BookmarkerSettings,
): Promise<ConnectionTestResult> {
	if (!settings.anthropicApiKey.trim()) {
		return { ok: false, detail: t("no API key set") };
	}
	const model = settings.model.trim();
	if (!model) {
		return { ok: false, detail: t("no model set") };
	}
	try {
		const url = `${anthropicBaseUrl(settings)}/v1/messages`;
		const response = await requestUrl({
			url,
			method: "POST",
			throw: false,
			headers: { ...anthropicHeaders(settings.anthropicApiKey), ...sessionHeadersFor(url) },
			body: JSON.stringify({
				model,
				max_tokens: 1,
				messages: [{ role: "user", content: "ping" }],
			}),
		});
		if (response.status >= 200 && response.status < 300) {
			// Ensure the endpoint really answered with a Messages response, not an HTML page.
			extractText(response.json);
			return { ok: true, detail: t("model {model}", { model }) };
		}
		return { ok: false, detail: responseErrorDetail(response) };
	} catch (error) {
		return { ok: false, detail: errorMessage(error) };
	}
}

/** Live check that the configured OpenAI-compatible endpoint, key, and model work. */
export async function testOpenAIConnection(
	settings: BookmarkerSettings,
): Promise<ConnectionTestResult> {
	const base = openAIBaseUrl(settings);
	if (!base) {
		return { ok: false, detail: t("no API base URL set") };
	}
	const model = settings.openaiModel.trim();
	if (!model) {
		return { ok: false, detail: t("no model set") };
	}
	try {
		const url = `${base}/chat/completions`;
		const response = await requestUrl({
			url,
			method: "POST",
			throw: false,
			headers: { ...openAIHeaders(settings.openaiApiKey), ...sessionHeadersFor(url) },
			body: JSON.stringify({
				model,
				messages: [{ role: "user", content: "ping" }],
				stream: false,
			}),
		});
		if (response.status >= 200 && response.status < 300) {
			// Ensure the endpoint really answered with a chat completion, not an HTML page.
			extractOpenAIText(response.json);
			return { ok: true, detail: t("model {model}", { model }) };
		}
		return { ok: false, detail: responseErrorDetail(response) };
	} catch (error) {
		return { ok: false, detail: errorMessage(error) };
	}
}

/** Test the currently selected AI provider (Claude or OpenAI-compatible). */
export async function testClassifierConnection(
	settings: BookmarkerSettings,
): Promise<ConnectionTestResult> {
	if (settings.classifierMode === "openai") return testOpenAIConnection(settings);
	return testClaudeConnection(settings);
}

// --- Model listing ----------------------------------------------------------

/** Fetch the model IDs offered by the selected provider (best effort; for the picker). */
export async function fetchAvailableModels(
	settings: BookmarkerSettings,
): Promise<ModelListResult> {
	if (settings.classifierMode === "openai") return fetchOpenAIModels(settings);
	return fetchClaudeModels(settings);
}

async function fetchClaudeModels(settings: BookmarkerSettings): Promise<ModelListResult> {
	if (!settings.anthropicApiKey.trim()) {
		return { ok: false, models: [], detail: t("no API key set") };
	}
	try {
		const response = await requestUrl({
			url: `${anthropicBaseUrl(settings)}/v1/models?limit=1000`,
			method: "GET",
			throw: false,
			headers: anthropicHeaders(settings.anthropicApiKey),
		});
		if (response.status < 200 || response.status >= 300) {
			return { ok: false, models: [], detail: responseErrorDetail(response) };
		}
		return { ok: true, models: extractModelIds(response.json, false, "/messages"), detail: "" };
	} catch (error) {
		return { ok: false, models: [], detail: errorMessage(error) };
	}
}

async function fetchOpenAIModels(settings: BookmarkerSettings): Promise<ModelListResult> {
	const base = openAIBaseUrl(settings);
	if (!base) {
		return { ok: false, models: [], detail: t("no API base URL set") };
	}
	try {
		const response = await requestUrl({
			url: `${base}/models`,
			method: "GET",
			throw: false,
			headers: openAIHeaders(settings.openaiApiKey),
		});
		if (response.status < 200 || response.status >= 300) {
			return { ok: false, models: [], detail: responseErrorDetail(response) };
		}
		return {
			ok: true,
			models: extractModelIds(response.json, true, "/chat/completions"),
			detail: "",
		};
	} catch (error) {
		return { ok: false, models: [], detail: errorMessage(error) };
	}
}

// --- Provider transports -----------------------------------------------------

function buildUserPrompt(input: BookmarkInput): string {
	return (
		`URL: ${input.url}\n` +
		`Title: ${input.title}\n` +
		`Description: ${input.description}\n` +
		`Excerpt: ${input.excerpt}`
	);
}

/** Shape returned by the engines before post-processing. */
interface RawProposal {
	tags: string[];
	folder: string;
	confidence: number;
}

/** Anthropic Messages API transport (official Claude or any Anthropic-compatible endpoint). */
export class ClaudeClassifier implements Classifier {
	constructor(private readonly settings: BookmarkerSettings) {}

	async classify(input: BookmarkInput, taxonomy: Taxonomy): Promise<ClassificationResult> {
		return postProcess(await this.classifyRaw(input, taxonomy), taxonomy, this.settings);
	}

	async classifyRaw(input: BookmarkInput, taxonomy: Taxonomy): Promise<RawProposal> {
		const system = buildSystemPrompt(
			taxonomy,
			this.settings.maxTags,
			this.settings.allowNewTags,
			this.settings.allowNewFolders,
		);
		const user = buildUserPrompt(input);
		const url = `${anthropicBaseUrl(this.settings)}/v1/messages`;

		const response = await requestUrl({
			url,
			method: "POST",
			throw: false,
			headers: { ...anthropicHeaders(this.settings.anthropicApiKey), ...sessionHeadersFor(url) },
			body: JSON.stringify({
				model: this.settings.model.trim(),
				max_tokens: MAX_TOKENS,
				system:
					system.length >= MIN_CACHEABLE_CHARS
						? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }]
						: system,
				messages: [{ role: "user", content: user }],
			}),
		});

		if (response.status < 200 || response.status >= 300) {
			throw new Error(`classifier API error (HTTP ${response.status})`);
		}

		const text = extractText(response.json);
		return parseProposal(text);
	}
}

/**
 * Any OpenAI-compatible Chat Completions API: OpenAI, DeepSeek, OpenRouter,
 * SiliconFlow, Moonshot/Kimi, Zhipu/GLM, DashScope/Qwen, Groq, Ollama, LM Studio,
 * one-api/new-api gateways, and so on.
 */
export class OpenAICompatibleClassifier implements Classifier {
	constructor(private readonly settings: BookmarkerSettings) {}

	async classify(input: BookmarkInput, taxonomy: Taxonomy): Promise<ClassificationResult> {
		return postProcess(await this.classifyRaw(input, taxonomy), taxonomy, this.settings);
	}

	async classifyRaw(input: BookmarkInput, taxonomy: Taxonomy): Promise<RawProposal> {
		const base = openAIBaseUrl(this.settings);
		if (!base) throw new Error("missing OpenAI-compatible base URL");
		const model = this.settings.openaiModel.trim();
		if (!model) throw new Error("missing model");
		const url = `${base}/chat/completions`;

		const response = await requestUrl({
			url,
			method: "POST",
			throw: false,
			headers: { ...openAIHeaders(this.settings.openaiApiKey), ...sessionHeadersFor(url) },
			body: JSON.stringify(buildOpenAIRequestBody(model, input, taxonomy, this.settings)),
		});

		if (response.status < 200 || response.status >= 300) {
			throw new Error(`classifier API error (HTTP ${response.status})`);
		}

		const text = extractOpenAIText(response.json);
		return parseProposal(text);
	}
}

/**
 * Request body for an OpenAI-compatible chat completion. Pure so tests can check
 * the wire format without a network call. `max_tokens`/`temperature` are
 * deliberately omitted: reasoning models reject or mishandle them, and providers
 * disagree on defaults.
 */
export function buildOpenAIRequestBody(
	model: string,
	input: BookmarkInput,
	taxonomy: Taxonomy,
	settings: Pick<BookmarkerSettings, "maxTags" | "allowNewTags" | "allowNewFolders">,
): Record<string, unknown> {
	return {
		model,
		messages: [
			{
				role: "system",
				content: buildSystemPrompt(
					taxonomy,
					settings.maxTags,
					settings.allowNewTags,
					settings.allowNewFolders,
				),
			},
			{ role: "user", content: buildUserPrompt(input) },
		],
		stream: false,
	};
}

export class HeuristicClassifier implements Classifier {
	async classify(input: BookmarkInput, taxonomy: Taxonomy): Promise<ClassificationResult> {
		// maxTags is applied in post-processing; pass a generous cap here.
		return postProcess(this.classifyRaw(input, taxonomy, 10), taxonomy, {
			allowNewTags: false,
			allowNewFolders: true,
			maxTags: 10,
		});
	}

	classifyRaw(input: BookmarkInput, taxonomy: Taxonomy, maxTags: number): RawProposal {
		const tokens = tokenize(`${input.title} ${input.description} ${input.excerpt}`);
		const counts = new Map<string, number>();
		for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);

		const tags = rankByOverlap(taxonomy.tags, counts).slice(0, maxTags);
		const folders = rankByOverlap(taxonomy.folders, counts);
		const topFolder = folders[0];

		const total = tokens.length || 1;
		const topFolderToken = topFolder ? tokenize(topFolder)[0] : undefined;
		const confidence = topFolder
			? Math.min(1, (counts.get(topFolderToken ?? "") ?? 0) / total + 0.2)
			: 0;

		return { tags, folder: topFolder ?? "", confidence };
	}
}

// --- Response parsing --------------------------------------------------------

/** Pull the assistant text out of an Anthropic messages response. */
function extractText(json: unknown): string {
	if (
		json &&
		typeof json === "object" &&
		"content" in json &&
		Array.isArray((json as { content: unknown[] }).content)
	) {
		const blocks = (json as { content: Array<{ type?: string; text?: string }> }).content;
		const textBlock = blocks.find((b) => b.type === "text" && typeof b.text === "string");
		if (textBlock?.text) return textBlock.text;
	}
	throw new Error("classifier returned an unexpected response shape");
}

/**
 * Pull the assistant text out of an OpenAI-compatible chat completion response.
 * Handles string content and array-of-parts content; ignores reasoning fields.
 */
export function extractOpenAIText(json: unknown): string {
	if (json && typeof json === "object" && Array.isArray((json as { choices?: unknown }).choices)) {
		const choices = (json as { choices: unknown[] }).choices;
		const first = choices[0];
		if (first && typeof first === "object") {
			const message = (first as { message?: unknown }).message;
			if (message && typeof message === "object") {
				const content = (message as { content?: unknown }).content;
				if (typeof content === "string" && content.trim()) return content;
				if (Array.isArray(content)) {
					const text = content
						.map((part) => {
							if (typeof part === "string") return part;
							if (part && typeof part === "object") {
								const p = part as { text?: unknown; content?: unknown };
								if (typeof p.text === "string") return p.text;
								if (typeof p.content === "string") return p.content;
							}
							return "";
						})
						.join("");
					if (text.trim()) return text;
				}
			}
			// Legacy completions shape.
			const legacy = (first as { text?: unknown }).text;
			if (typeof legacy === "string" && legacy.trim()) return legacy;
		}
	}
	throw new Error("classifier returned an unexpected response shape");
}

/** Model entry types that are never chat models and should stay out of the picker. */
const NON_CHAT_MODEL_TYPES = new Set([
	"embedding",
	"embeddings",
	"image",
	"images",
	"video",
	"videos",
	"transcription",
	"speech",
	"tts",
	"audio",
	"moderation",
	"rerank",
	"decision",
	"systemone",
]);

/**
 * Pull model IDs out of an OpenAI-compatible `/models` response, an Anthropic
 * `/v1/models` response, or common gateway variants. Order is preserved unless
 * `sort` is true. When entries advertise capabilities, non-chat models are
 * skipped, and when `requiredEndpoint` is given (e.g. "/chat/completions" or
 * "/messages"), entries whose `supported_endpoints` list excludes it are
 * skipped too (Command Code uses that field).
 */
export function extractModelIds(
	json: unknown,
	sort = false,
	requiredEndpoint?: string,
): string[] {
	const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
	let entries: unknown[] = [];
	if (Array.isArray(json)) entries = json as unknown[];
	else if (record && Array.isArray(record.data)) entries = record.data as unknown[];
	else if (record && Array.isArray(record.models)) entries = record.models as unknown[];

	const out: string[] = [];
	const seen = new Set<string>();
	for (const entry of entries) {
		let id = "";
		if (typeof entry === "string") {
			id = entry;
		} else if (entry && typeof entry === "object") {
			const e = entry as {
				id?: unknown;
				name?: unknown;
				model?: unknown;
				type?: unknown;
				supported_endpoints?: unknown;
			};
			if (requiredEndpoint && Array.isArray(e.supported_endpoints)) {
				const endpoints = e.supported_endpoints as unknown[];
				if (!endpoints.includes(requiredEndpoint)) continue;
			}
			if (typeof e.type === "string" && NON_CHAT_MODEL_TYPES.has(e.type.toLowerCase())) {
				continue;
			}
			if (typeof e.id === "string") id = e.id;
			else if (typeof e.name === "string") id = e.name;
			else if (typeof e.model === "string") id = e.model;
		}
		id = id.trim();
		if (id && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	if (sort) out.sort((a, b) => a.localeCompare(b));
	return out;
}

function extractErrorMessage(json: unknown): string {
	if (json && typeof json === "object") {
		const record = json as { error?: unknown; message?: unknown };
		const err = record.error;
		if (typeof err === "string") return err;
		if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
			return (err as { message: string }).message;
		}
		if (typeof record.message === "string") return record.message;
	}
	return "";
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** "HTTP 401: invalid key"-style detail from an error response, tolerating non-JSON bodies. */
function responseErrorDetail(response: { status: number; json: unknown }): string {
	let json: unknown = null;
	try {
		json = response.json;
	} catch {
		json = null;
	}
	const apiMsg = extractErrorMessage(json);
	return `HTTP ${response.status}${apiMsg ? `: ${apiMsg}` : ""}`;
}

/** Defensive JSON parse: strip accidental fences/prose around the object. */
function parseProposal(text: string): RawProposal {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start === -1 || end === -1 || end < start) {
		throw new Error("classifier did not return JSON");
	}
	const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
	return {
		tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
		folder: typeof parsed.folder === "string" ? parsed.folder : "",
		confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0,
	};
}

// --- Prompt -------------------------------------------------------------------

function buildSystemPrompt(
	taxonomy: Taxonomy,
	maxTags: number,
	allowNewTags: boolean,
	allowNewFolders: boolean,
): string {
	const tagList = taxonomy.tags.join(", ") || "(none yet)";
	const folderList = taxonomy.folders.join(", ") || "(none yet)";

	const tagRule = allowNewTags
		? "Reuse an existing tag only when it is genuinely about the same topic. If none truly fits, propose a precise NEW tag instead of stretching a loosely related one."
		: "Use ONLY tags from the existing list. If none is genuinely relevant, return an empty tags array. Never force a weakly related tag.";
	const folderRule = allowNewFolders
		? "Choose an existing folder ONLY when the page is genuinely about that folder's topic. A loose thematic link (e.g. both mention AI) is not enough. When no existing folder is a clear topical match, propose a concise NEW folder named for the page's actual subject (set isNewFolder true)."
		: "Choose an existing folder ONLY when the page is genuinely about that folder's topic. A loose thematic link is not enough. When none clearly matches, leave folder empty (it goes to the root).";

	return [
		"You are a bookmark classifier for an Obsidian vault. Given a web page's metadata,",
		`propose (1) up to ${maxTags} topic tags and (2) the single best destination folder.`,
		"Guidelines:",
		"- Tags describe the page's TOPIC or SUBJECT MATTER, never the action of buying or",
		'  visiting. For an online store page, tag the kind of product (e.g. "ebooks",',
		'  "kindle", "libri"), not "shopping", "spesa", or "groceries".',
		"- The excerpt may include site navigation, menus, and category labels. Judge the",
		"  topic from the title, description, and main content, not from stray menu words.",
		"- The existing tags/folders are a vocabulary to reuse ONLY when relevant. Never",
		"  pick one just because it is the only option available; an irrelevant tag or",
		"  folder is worse than a precise new one.",
		`- ${tagRule}`,
		`- ${folderRule}`,
		"- Write any new tag or folder name in the same language as the page content.",
		"- Output STRICT minified JSON, no prose, no markdown fences:",
		'  {"tags":[...],"folder":"...","isNewFolder":bool,"newTags":[...],"confidence":0..1}',
		"Example. Page about an online Kindle ebook store, existing tags: spesa.",
		'Correct: {"tags":["ebook","kindle","libri"],"folder":"Libri","isNewFolder":true,',
		'"newTags":["ebook","kindle","libri"],"confidence":0.8}. Wrong: using "spesa" — the',
		"page is about ebooks, not groceries.",
		"Example. Page about an Obsidian plugin, existing folders: formazione, API keys.",
		'Correct: a new folder like "Obsidian" or "Plugins" (isNewFolder true). Wrong:',
		'reusing "formazione" just because the plugin mentions AI; that is a loose link.',
		`Existing tags: ${tagList}`,
		`Existing folders (relative to root): ${folderList}`,
	].join("\n");
}

function postProcess(
	raw: RawProposal,
	taxonomy: Taxonomy,
	settings: Pick<BookmarkerSettings, "allowNewTags" | "allowNewFolders" | "maxTags">,
): ClassificationResult {
	const existingTags = new Set(taxonomy.tags.map((t) => t.toLowerCase()));
	let tags = dedupe(raw.tags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean));
	if (!settings.allowNewTags) {
		tags = tags.filter((t) => existingTags.has(t.toLowerCase()));
	}
	tags = tags.slice(0, settings.maxTags);

	let folder = raw.folder.trim().replace(/^\/+|\/+$/g, "");
	const folderExists = taxonomy.folders.some((f) => f.toLowerCase() === folder.toLowerCase());
	let isNewFolder = folder !== "" && !folderExists;
	if (isNewFolder && !settings.allowNewFolders) {
		folder = ""; // fall back to root
		isNewFolder = false;
	}

	const newTags = tags.filter((t) => !existingTags.has(t.toLowerCase()));
	const confidence = clamp(raw.confidence, 0, 1);
	return { tags, folder, isNewFolder, newTags, confidence };
}

function emptyResult(): ClassificationResult {
	return { tags: [], folder: "", isNewFolder: false, newTags: [], confidence: 0 };
}

const STOPWORDS = new Set([
	"the", "a", "an", "and", "or", "but", "of", "to", "in", "on", "for", "with",
	"is", "are", "was", "were", "be", "as", "at", "by", "from", "that", "this",
	"it", "its", "you", "your", "we", "our", "they", "their", "how", "what",
	"why", "when", "which", "who", "will", "can", "about", "into", "over",
]);

function tokenize(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/** Score each candidate name by how many of its word-parts appear in the page tokens. */
function rankByOverlap(candidates: string[], counts: Map<string, number>): string[] {
	const scored = candidates
		.map((name) => {
			const parts = tokenize(name);
			const score = parts.reduce((sum, p) => sum + (counts.get(p) ?? 0), 0);
			return { name, score };
		})
		.filter((c) => c.score > 0)
		.sort((a, b) => b.score - a.score);
	return scored.map((c) => c.name);
}

function dedupe(values: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const v of values) {
		const key = v.toLowerCase();
		if (!seen.has(key)) {
			seen.add(key);
			out.push(v);
		}
	}
	return out;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}
