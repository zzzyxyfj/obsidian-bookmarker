import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as obsidian from "obsidian";
import {
	ANTHROPIC_COMPATIBLE_PRESETS,
	anthropicBaseUrl,
	buildOpenAIRequestBody,
	classifyBookmark,
	extractModelIds,
	extractOpenAIText,
	fetchAvailableModels,
	normalizeAnthropicBaseUrl,
	normalizeOpenAIBaseUrl,
	OPENAI_COMPATIBLE_PRESETS,
	openAIBaseUrl,
	openAIHeaders,
	OpenAICompatibleClassifier,
	sessionHeadersFor,
	testClassifierConnection,
	testOpenAIConnection,
} from "../src/classifier";
import { BookmarkerSettings, DEFAULT_SETTINGS } from "../src/settings";
import { BookmarkInput, Taxonomy } from "../src/types";

interface RequestLike {
	url?: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
}

type MockResponse = { status: number; json?: unknown; text?: string };

interface ObsidianTestHooks {
	__setRequestUrlImpl: (fn: (req: RequestLike) => Promise<MockResponse>) => void;
	__resetRequestUrlImpl: () => void;
}

const hooks = obsidian as unknown as ObsidianTestHooks;

const INPUT: BookmarkInput = {
	url: "https://example.com/ai-tools",
	domain: "example.com",
	title: "AI tools",
	description: "A list of AI tools",
	excerpt: "Some excerpt",
};

const TAXONOMY: Taxonomy = { tags: ["ai"], folders: ["Tech", "Tech/AI"] };

function settings(overrides: Partial<BookmarkerSettings> = {}): BookmarkerSettings {
	return { ...DEFAULT_SETTINGS, ...overrides };
}

void test("normalizes OpenAI-compatible base URLs (slashes and pasted endpoint suffixes)", () => {
	assert.equal(
		normalizeOpenAIBaseUrl(" https://api.deepseek.com/v1/ "),
		"https://api.deepseek.com/v1",
	);
	assert.equal(
		normalizeOpenAIBaseUrl("https://openrouter.ai/api/v1/chat/completions"),
		"https://openrouter.ai/api/v1",
	);
	assert.equal(normalizeOpenAIBaseUrl("https://x.test/v1/models"), "https://x.test/v1");
	assert.equal(normalizeOpenAIBaseUrl("http://localhost:11434/v1/"), "http://localhost:11434/v1");
	assert.equal(normalizeOpenAIBaseUrl("   "), "");
	assert.equal(openAIBaseUrl({ openaiBaseUrl: "https://api.example.com/v1/" }), "https://api.example.com/v1");
});

void test("normalizes Anthropic base URLs and falls back to the official endpoint", () => {
	assert.equal(normalizeAnthropicBaseUrl(""), "");
	assert.equal(normalizeAnthropicBaseUrl("https://api.anthropic.com/v1"), "https://api.anthropic.com");
	assert.equal(
		normalizeAnthropicBaseUrl("https://api.deepseek.com/anthropic/v1/messages/"),
		"https://api.deepseek.com/anthropic",
	);
	assert.equal(anthropicBaseUrl({ claudeBaseUrl: "" }), "https://api.anthropic.com");
	assert.equal(anthropicBaseUrl({ claudeBaseUrl: "https://openrouter.ai/api/" }), "https://openrouter.ai/api");
});

void test("OpenAI auth header is omitted without a key (local servers) and sent as Bearer otherwise", () => {
	assert.equal(openAIHeaders("").Authorization, undefined);
	assert.equal(openAIHeaders("   ").Authorization, undefined);
	assert.equal(openAIHeaders("sk-123").Authorization, "Bearer sk-123");
	assert.equal(openAIHeaders("sk-123")["Content-Type"], "application/json");
});

void test("builds an OpenAI-compatible chat request with system + user messages", () => {
	const body = buildOpenAIRequestBody(
		"deepseek-flash",
		INPUT,
		TAXONOMY,
		settings({ maxTags: 4, allowNewTags: true, allowNewFolders: false }),
	);
	assert.equal(body.model, "deepseek-flash");
	assert.equal(body.stream, false);
	assert.equal("max_tokens" in body, false);
	const messages = body.messages as Array<{ role: string; content: string }>;
	assert.equal(messages.length, 2);
	assert.equal(messages[0].role, "system");
	assert.match(messages[0].content, /up to 4 topic tags/);
	assert.match(messages[0].content, /Existing tags: ai/);
	assert.equal(messages[1].role, "user");
	assert.match(messages[1].content, /URL: https:\/\/example\.com\/ai-tools/);
	assert.match(messages[1].content, /Title: AI tools/);
});

void test("extracts assistant text from OpenAI-compatible responses", () => {
	assert.equal(
		extractOpenAIText({
			choices: [{ message: { role: "assistant", content: '{"tags":["ai"]}' } }],
		}),
		'{"tags":["ai"]}',
	);
	assert.equal(
		extractOpenAIText({
			choices: [
				{ message: { content: [{ type: "text", text: "hello " }, { type: "text", text: "world" }] } },
			],
		}),
		"hello world",
	);
	assert.equal(
		extractOpenAIText({
			choices: [{ message: { content: "answer", reasoning_content: "thinking" } }],
		}),
		"answer",
	);
	assert.equal(extractOpenAIText({ choices: [{ text: "legacy" }] }), "legacy");
	assert.throws(() => extractOpenAIText({ choices: [] }));
	assert.throws(() => extractOpenAIText({ choices: [{ message: { content: "" } }] }));
	assert.throws(() => extractOpenAIText({ error: { message: "nope" } }));
	assert.throws(() => extractOpenAIText(null));
});

void test("extracts model ids from OpenAI, Anthropic, and gateway response shapes", () => {
	assert.deepEqual(extractModelIds({ data: [{ id: "b" }, { id: "a" }, { id: "b" }] }), ["b", "a"]);
	assert.deepEqual(extractModelIds({ data: [{ id: "b" }, { id: "a" }] }, true), ["a", "b"]);
	assert.deepEqual(
		extractModelIds({ data: [{ id: "claude-x", display_name: "Claude X" }] }),
		["claude-x"],
	);
	assert.deepEqual(extractModelIds({ models: [{ name: "llama3:8b" }] }), ["llama3:8b"]);
	assert.deepEqual(extractModelIds(["m1", "m2", "m1"]), ["m1", "m2"]);
	assert.deepEqual(extractModelIds({ data: ["m"] }), ["m"]);
	assert.deepEqual(extractModelIds({ data: [] }), []);
	assert.deepEqual(extractModelIds({ unexpected: true }), []);
});

void test("OpenAI-compatible classifier posts to /chat/completions and parses the proposal", async () => {
	let captured: RequestLike | null = null;
	hooks.__setRequestUrlImpl(async (req) => {
		captured = req;
		return {
			status: 200,
			json: {
				choices: [
					{
						message: {
							content:
								'```json\n{"tags":["ai","tools"],"folder":"Tech/AI","isNewFolder":false,"newTags":[],"confidence":0.9}\n```',
						},
					},
				],
			},
		};
	});
	try {
		const cfg = settings({
			classifierMode: "openai",
			openaiBaseUrl: "https://api.example.com/v1/",
			openaiApiKey: "sk-test",
			openaiModel: "test-model",
			allowNewTags: true,
			allowNewFolders: true,
			maxTags: 5,
		});
		const raw = await new OpenAICompatibleClassifier(cfg).classifyRaw(INPUT, TAXONOMY);
		assert.ok(captured);
		const req = captured as RequestLike;
		assert.equal(req.url, "https://api.example.com/v1/chat/completions");
		assert.equal(req.method, "POST");
		assert.equal(req.headers?.Authorization, "Bearer sk-test");
		const body = JSON.parse(req.body ?? "{}") as { model: string; messages: unknown[] };
		assert.equal(body.model, "test-model");
		assert.equal(body.messages.length, 2);
		assert.deepEqual(raw.tags, ["ai", "tools"]);
		assert.equal(raw.folder, "Tech/AI");
		assert.equal(raw.confidence, 0.9);
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("OpenAI-compatible classifier sends no auth header for keyless local servers", async () => {
	let captured: RequestLike | null = null;
	hooks.__setRequestUrlImpl(async (req) => {
		captured = req;
		return {
			status: 200,
			json: { choices: [{ message: { content: '{"tags":[],"folder":"","confidence":0.1}' } }] },
		};
	});
	try {
		const cfg = settings({
			classifierMode: "openai",
			openaiBaseUrl: "http://localhost:11434/v1",
			openaiApiKey: "",
			openaiModel: "llama3.2",
		});
		await new OpenAICompatibleClassifier(cfg).classifyRaw(INPUT, TAXONOMY);
		assert.ok(captured);
		const req = captured as RequestLike;
		assert.equal(req.url, "http://localhost:11434/v1/chat/completions");
		assert.equal(req.headers?.Authorization, undefined);
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("classifyBookmark falls back to the heuristic when the provider call fails", async () => {
	hooks.__setRequestUrlImpl(async () => {
		throw new Error("network down");
	});
	try {
		const cfg = settings({
			classifierMode: "openai",
			openaiBaseUrl: "https://api.example.com/v1",
			openaiModel: "test-model",
			allowNewTags: true,
			maxTags: 5,
		});
		const result = await classifyBookmark(cfg, INPUT, { tags: ["tools"], folders: ["Tech"] });
		assert.deepEqual(result.tags, ["tools"]);
		assert.equal(result.folder, "");
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("testOpenAIConnection validates config, reports success, and surfaces API errors", async () => {
	const missingBase = await testOpenAIConnection(
		settings({ classifierMode: "openai", openaiBaseUrl: "", openaiModel: "m" }),
	);
	assert.deepEqual(missingBase, { ok: false, detail: "no API base URL set" });

	const missingModel = await testOpenAIConnection(
		settings({ classifierMode: "openai", openaiBaseUrl: "https://api.example.com/v1", openaiModel: "" }),
	);
	assert.deepEqual(missingModel, { ok: false, detail: "no model set" });

	let captured: RequestLike | null = null;
	hooks.__setRequestUrlImpl(async (req) => {
		captured = req;
		return { status: 200, json: { choices: [{ message: { content: "pong" } }] } };
	});
	try {
		const ok = await testOpenAIConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.example.com/v1",
				openaiApiKey: "sk-test",
				openaiModel: "test-model",
			}),
		);
		assert.deepEqual(ok, { ok: true, detail: "model test-model" });
		assert.equal((captured as RequestLike | null)?.url, "https://api.example.com/v1/chat/completions");
	} finally {
		hooks.__resetRequestUrlImpl();
	}

	hooks.__setRequestUrlImpl(async () => ({
		status: 401,
		json: { error: { message: "invalid api key" } },
	}));
	try {
		const badKey = await testOpenAIConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.example.com/v1",
				openaiApiKey: "wrong",
				openaiModel: "test-model",
			}),
		);
		assert.deepEqual(badKey, { ok: false, detail: "HTTP 401: invalid api key" });
	} finally {
		hooks.__resetRequestUrlImpl();
	}

	// Non-JSON error body (e.g. an HTML gateway error page) must not crash the check.
	hooks.__setRequestUrlImpl(async () => ({
		status: 502,
		get json(): unknown {
			throw new Error("not json");
		},
	}));
	try {
		const gateway = await testOpenAIConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.example.com/v1",
				openaiModel: "test-model",
			}),
		);
		assert.deepEqual(gateway, { ok: false, detail: "HTTP 502" });
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("testClassifierConnection dispatches by provider (OpenAI-compatible by default check)", async () => {
	hooks.__setRequestUrlImpl(async () => ({
		status: 200,
		json: { choices: [{ message: { content: "pong" } }] },
	}));
	try {
		const result = await testClassifierConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.example.com/v1",
				openaiModel: "test-model",
			}),
		);
		assert.equal(result.ok, true);
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("fetchAvailableModels lists OpenAI-compatible models via GET /models", async () => {
	let captured: RequestLike | null = null;
	hooks.__setRequestUrlImpl(async (req) => {
		captured = req;
		return { status: 200, json: { data: [{ id: "z-model" }, { id: "a-model" }] } };
	});
	try {
		const result = await fetchAvailableModels(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.example.com/v1/",
				openaiApiKey: "sk-test",
			}),
		);
		assert.deepEqual(result, { ok: true, models: ["a-model", "z-model"], detail: "" });
		const req = captured as RequestLike | null;
		assert.equal(req?.url, "https://api.example.com/v1/models");
		assert.equal(req?.method, "GET");
		assert.equal(req?.headers?.Authorization, "Bearer sk-test");
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("fetchAvailableModels lists Anthropic models via GET /v1/models", async () => {
	let captured: RequestLike | null = null;
	hooks.__setRequestUrlImpl(async (req) => {
		captured = req;
		return {
			status: 200,
			json: { data: [{ id: "claude-newest" }, { id: "claude-older" }] },
		};
	});
	try {
		const result = await fetchAvailableModels(
			settings({ classifierMode: "claude", anthropicApiKey: "sk-ant-test" }),
		);
		assert.equal(result.ok, true);
		assert.deepEqual(result.models, ["claude-newest", "claude-older"]);
		const req = captured as RequestLike | null;
		assert.equal(req?.url, "https://api.anthropic.com/v1/models?limit=1000");
		assert.equal(req?.method, "GET");
		assert.equal(req?.headers?.["x-api-key"], "sk-ant-test");
		assert.ok(req?.headers?.["anthropic-version"]);
	} finally {
		hooks.__resetRequestUrlImpl();
	}

	const noKey = await fetchAvailableModels(settings({ classifierMode: "claude", anthropicApiKey: "" }));
	assert.deepEqual(noKey, { ok: false, models: [], detail: "no API key set" });
});

void test("fetchAvailableModels surfaces HTTP errors from /models", async () => {
	hooks.__setRequestUrlImpl(async () => ({
		status: 404,
		json: { error: { message: "model list not found" } },
	}));
	try {
		const result = await fetchAvailableModels(
			settings({ classifierMode: "openai", openaiBaseUrl: "https://api.example.com/v1" }),
		);
		assert.deepEqual(result, {
			ok: false,
			models: [],
			detail: "HTTP 404: model list not found",
		});
	} finally {
		hooks.__resetRequestUrlImpl();
	}
});

void test("presets include OpenCode, OpenCode Go, and Command Code with correct base URLs", () => {
	const openai = Object.fromEntries(OPENAI_COMPATIBLE_PRESETS.map((p) => [p.id, p.baseUrl]));
	assert.equal(openai.opencode, "https://opencode.ai/inference/openai/v1");
	assert.equal(openai["opencode-go"], "https://opencode.ai/inference/go/openai/v1");
	assert.equal(openai.commandcode, "https://api.commandcode.ai/provider/v1");
	assert.equal(
		`${openai.commandcode}/chat/completions`,
		"https://api.commandcode.ai/provider/v1/chat/completions",
	);

	const anthropic = Object.fromEntries(ANTHROPIC_COMPATIBLE_PRESETS.map((p) => [p.id, p.baseUrl]));
	assert.equal(anthropic.anthropic, "");
	assert.equal(anthropic.opencode, "https://opencode.ai/inference/anthropic");
	assert.equal(anthropic["opencode-go"], "https://opencode.ai/inference/go/anthropic");
	assert.equal(anthropic.commandcode, "https://api.commandcode.ai/provider");
	assert.equal(
		`${normalizeAnthropicBaseUrl(anthropic.commandcode)}/v1/messages`,
		"https://api.commandcode.ai/provider/v1/messages",
	);
});

void test("adds gateway session headers only for Command Code and OpenCode hosts", () => {
	const cc = sessionHeadersFor("https://api.commandcode.ai/provider/v1/chat/completions");
	assert.ok((cc["CommandCode-Session-Id"] ?? "").length > 0);
	assert.equal(cc["x-opencode-session"], undefined);

	const oc = sessionHeadersFor("https://opencode.ai/inference/openai/v1/chat/completions");
	assert.ok((oc["x-opencode-session"] ?? "").length > 0);
	assert.equal(oc["CommandCode-Session-Id"], undefined);

	const ocGo = sessionHeadersFor("https://opencode.ai/inference/go/anthropic/v1/messages");
	assert.ok((ocGo["x-opencode-session"] ?? "").length > 0);

	assert.deepEqual(sessionHeadersFor("https://api.openai.com/v1/chat/completions"), {});
	assert.deepEqual(sessionHeadersFor("not a url"), {});
	const a = sessionHeadersFor("https://api.commandcode.ai/provider/v1/chat/completions");
	const b = sessionHeadersFor("https://api.commandcode.ai/provider/v1/chat/completions");
	assert.notEqual(a["CommandCode-Session-Id"], b["CommandCode-Session-Id"]);
});

void test("extractModelIds filters by supported_endpoints and non-chat types", () => {
	const json = {
		data: [
			{ id: "claude-x", supported_endpoints: ["/messages"] },
			{ id: "deepseek/chat", supported_endpoints: ["/chat/completions", "/messages"] },
			{ id: "gpt", supported_endpoints: ["/chat/completions", "/responses"] },
			{ id: "plain-model" },
			{ id: "img", type: "image" },
			{ id: "chatty", type: "chat" },
			{ id: "embed-model", type: "embedding" },
		],
	};
	assert.deepEqual(extractModelIds(json, false, "/messages"), [
		"claude-x",
		"deepseek/chat",
		"plain-model",
		"chatty",
	]);
	assert.deepEqual(extractModelIds(json, false, "/chat/completions"), [
		"deepseek/chat",
		"gpt",
		"plain-model",
		"chatty",
	]);
	assert.deepEqual(extractModelIds(json), [
		"claude-x",
		"deepseek/chat",
		"gpt",
		"plain-model",
		"chatty",
	]);
});

void test("OpenAI-compatible requests to Command Code and OpenCode include session headers", async () => {
	const seen: RequestLike[] = [];
	hooks.__setRequestUrlImpl(async (req) => {
		seen.push(req);
		return { status: 200, json: { choices: [{ message: { content: "pong" } }] } };
	});
	try {
		await testOpenAIConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://api.commandcode.ai/provider/v1",
				openaiApiKey: "user_test",
				openaiModel: "deepseek/deepseek-v4-flash",
			}),
		);
		await testOpenAIConnection(
			settings({
				classifierMode: "openai",
				openaiBaseUrl: "https://opencode.ai/inference/openai/v1",
				openaiApiKey: "oc_sk_test",
				openaiModel: "gpt-6-sol",
			}),
		);
	} finally {
		hooks.__resetRequestUrlImpl();
	}
	assert.equal(seen[0].url, "https://api.commandcode.ai/provider/v1/chat/completions");
	assert.equal(seen[0].headers?.Authorization, "Bearer user_test");
	assert.ok((seen[0].headers?.["CommandCode-Session-Id"] ?? "").length > 0);
	assert.equal(seen[1].url, "https://opencode.ai/inference/openai/v1/chat/completions");
	assert.ok((seen[1].headers?.["x-opencode-session"] ?? "").length > 0);
});

void test("Claude mode with a custom Anthropic-compatible base URL builds the right endpoints and headers", async () => {
	const seen: RequestLike[] = [];
	hooks.__setRequestUrlImpl(async (req) => {
		seen.push(req);
		if (req.method === "GET") {
			return {
				status: 200,
				json: {
					data: [
						{ id: "claude-sonnet-5-6", supported_endpoints: ["/messages"] },
						{ id: "gpt-6-astra", supported_endpoints: ["/chat/completions"] },
					],
				},
			};
		}
		return {
			status: 200,
			json: { content: [{ type: "text", text: '{"tags":[],"folder":"","confidence":0}' }] },
		};
	});
	try {
		const cfg = settings({
			classifierMode: "claude",
			anthropicApiKey: "user_test",
			claudeBaseUrl: "https://api.commandcode.ai/provider",
			model: "claude-sonnet-5-6",
		});
		const test = await testClassifierConnection(cfg);
		assert.equal(test.ok, true);
		const models = await fetchAvailableModels(cfg);
		assert.deepEqual(models.models, ["claude-sonnet-5-6"]);
	} finally {
		hooks.__resetRequestUrlImpl();
	}
	assert.equal(seen[0].url, "https://api.commandcode.ai/provider/v1/messages");
	assert.equal(seen[0].headers?.["x-api-key"], "user_test");
	assert.ok((seen[0].headers?.["CommandCode-Session-Id"] ?? "").length > 0);
	assert.equal(seen[1].url, "https://api.commandcode.ai/provider/v1/models?limit=1000");
});
