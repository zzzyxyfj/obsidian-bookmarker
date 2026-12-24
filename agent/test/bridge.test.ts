import { test } from "node:test";
import * as assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AgentClient, AgentApiError } from "../src/client.js";
import { singleJobBody, splitJobBodies, PayloadLimitError } from "../src/submit.js";

void test("submit: splits by item count and byte size, MCP singleJobBody rejects overflow", () => {
	const twoK = Array.from({ length: 2001 }, (_, i) => `https://example.com/${i}`);
	const chunks = splitJobBodies({ items: twoK });
	assert.equal(chunks.length, 2);
	assert.equal(chunks[0].items.length, 2000);
	assert.equal(chunks[1].items.length, 1);
	assert.throws(() => singleJobBody({ items: twoK }), PayloadLimitError);

	const sized = splitJobBodies({
		items: Array.from({ length: 1500 }, (_, i) => ({
			url: `https://example.com/${i}`,
			overrides: { description: "x".repeat(1500) },
		})),
	});
	assert.ok(sized.length > 1);
	assert.equal(sized.reduce((n, c) => n + c.items.length, 0), 1500);
	assert.ok(sized.every((c) => new TextEncoder().encode(JSON.stringify(c)).byteLength <= 1_800_000));
	assert.throws(
		() => splitJobBodies({ items: [{ url: "https://example.com/1", overrides: { description: "y".repeat(2_000_000) } }] }),
		PayloadLimitError,
	);
});

void test("client maps connection errors and 401 to actionable messages", async () => {
	const missingToken = new AgentClient({ apiUrl: "http://127.0.0.1:1", token: "", timeoutMs: 1000 });
	await assert.rejects(
		() => missingToken.get("/v1/status"),
		(err: unknown) => err instanceof AgentApiError && err.code === "missing_token",
	);

	const refused = new AgentClient({ apiUrl: "http://127.0.0.1:1", token: "t", timeoutMs: 1000 });
	await assert.rejects(
		() => refused.get("/v1/status"),
		(err: unknown) => err instanceof AgentApiError && /Obsidian is running/.test(err.message),
	);
});

void test("MCP stdio server exposes 14 tools and runs capture_bookmarks via a fake HTTP API", async () => {
	let calls: string[] = [];
	const server = http.createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		calls.push(`${req.method} ${url.pathname}${url.search}`);
		assert.equal(req.headers.authorization, "Bearer testtoken");
		const send = (data: unknown) => {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, data }));
		};
		if (req.method === "GET" && url.pathname === "/v1/status") {
			send({ apiVersion: 1, pluginVersion: "0.3.0", bookmarkCount: 3 });
			return;
		}
		if (req.method === "POST" && url.pathname === "/v1/capture/jobs") {
			send({
				job: {
					jobId: "job_test",
					kind: "capture",
					lane: "interactive",
					status: "queued",
					createdAt: "2026-12-24T00:00:00.000Z",
					startedAt: null,
					finishedAt: null,
					options: { mode: "capture", onDuplicate: "skip" },
					progress: {
						total: 1, completed: 0, running: 0, pending: 1, saved: 0, previewed: 0,
						duplicates: 0, failed: 0, cancelled: 0, percent: 0, current: null,
					},
				},
				items: [{ index: 0, url: "https://example.com/a", status: "pending" }],
				itemsPage: { matching: 1, offset: 0, limit: 50, returned: 1 },
			});
			return;
		}
		if (req.method === "GET" && url.pathname === "/v1/jobs/job_test") {
			send({
				job: {
					jobId: "job_test",
					kind: "capture",
					lane: "interactive",
					status: "completed",
					createdAt: "2026-12-24T00:00:00.000Z",
					startedAt: "2026-12-24T00:00:00.000Z",
					finishedAt: "2026-12-24T00:00:01.000Z",
					options: { mode: "capture", onDuplicate: "skip" },
					progress: {
						total: 1, completed: 1, running: 0, pending: 0, saved: 1, previewed: 0,
						duplicates: 0, failed: 0, cancelled: 0, percent: 100, current: null,
					},
				},
				items: [{ index: 0, url: "https://example.com/a", status: "saved", result: { path: "_bookmarks/a.md" } }],
				itemsPage: { matching: 1, offset: 0, limit: 50, returned: 1 },
			});
			return;
		}
		res.writeHead(404, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: false, error: { code: "not_found", message: "nope" } }));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const apiUrl = `http://127.0.0.1:${address.port}`;
	const __dirname = path.dirname(fileURLToPath(import.meta.url));
	// When bundled, this test lives in agent/test-dist/test/bridge.test.js; the server is agent/dist/mcp.mjs.
	const mcpPath = path.resolve(__dirname, "../../dist/mcp.mjs");
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
	env.BOOKMARKER_API_URL = apiUrl;
	env.BOOKMARKER_API_TOKEN = "testtoken";
	env.BOOKMARKER_API_TIMEOUT_MS = "10000";
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [mcpPath],
		env,
		stderr: "pipe",
	});
	const client = new Client({ name: "bridge-test", version: "0.0.0" });
	try {
		await client.connect(transport);
		const tools = await client.listTools();
		assert.equal(tools.tools.length, 14);
		const toolNames = tools.tools.map((t) => t.name).sort();
		for (const name of ["capture_bookmark", "capture_bookmarks", "get_job", "list_jobs", "cancel_job", "update_bookmarks"]) {
			assert.ok(toolNames.includes(name), `missing tool ${name}`);
		}
		const status = await client.callTool({ name: "status", arguments: {} });
		assert.notEqual(status.isError, true);
		const statusText = (status.content as Array<{ text?: string }>)[0]?.text ?? "";
		assert.equal(JSON.parse(statusText).bookmarkCount, 3);

		const captured = await client.callTool({
			name: "capture_bookmarks",
			arguments: { items: ["https://example.com/a"], waitMs: 1000 },
		});
		assert.notEqual(captured.isError, true);
		const data = JSON.parse((captured.content as Array<{ text?: string }>)[0]?.text ?? "{}");
		assert.equal(data.jobId, "job_test");
		assert.equal(data.status, "completed");
		assert.equal(data.items[0].status, "saved");
		assert.ok(calls.includes("GET /v1/jobs/job_test?filter=all&offset=0&limit=50&waitMs=1000"));
	} finally {
		await client.close().catch(() => undefined);
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
