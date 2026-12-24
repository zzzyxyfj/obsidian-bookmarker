import { test } from "node:test";
import * as assert from "node:assert/strict";
import { AgentServiceLike, createAgentRequestHandler } from "../src/api/handler";

function fakeService(overrides: Partial<AgentServiceLike> = {}): AgentServiceLike {
	return {
		getStatus: () => ({ apiVersion: 1 }),
		getTaxonomy: () => ({ folders: [], tags: [] }),
		listBookmarks: async () => ({ total: 0, items: [] }),
		getBookmarks: async () => ({ results: [] }),
		previewCapture: async () => ({ url: "https://example.com" }),
		submitCapture: async () => ({ jobId: "job_1", status: "saved" }),
		createCaptureJob: async () => ({ job: { jobId: "job_1" }, items: [], itemsPage: {} }),
		getJob: async (jobId, query) => ({ job: { jobId, waitMs: query.waitMs } }),
		listJobs: () => ({ jobs: [] }),
		cancelJob: (jobId) => ({ jobId, status: "cancelling" }),
		updateBookmarks: async () => ({ apply: false, items: [] }),
		renameTag: async () => ({ apply: false }),
		deleteTag: async () => ({ apply: false }),
		deleteBookmarks: async () => ({ apply: false }),
		...overrides,
	};
}

const validAuth = { authorization: "Bearer good", host: "127.0.0.1:27125" };
const verifyHost = (h: string | undefined) => h === "127.0.0.1:27125" || h === "localhost:27125";
const verifyToken = (a: string | undefined) => a === "Bearer good";

function handler(service: AgentServiceLike = fakeService()) {
	return createAgentRequestHandler(service, { verifyHost, verifyToken });
}

void test("handler rejects bad Host, Origin, token, content-type, malformed and huge bodies", async () => {
	const h = handler();
	const status = async (req: Parameters<typeof h>[0]) => (await h(req)).status;

	assert.equal(await status({ method: "GET", path: "/v1/status", headers: { ...validAuth, host: "evil.test:27125" } }), 403);
	assert.equal(await status({ method: "GET", path: "/v1/status", headers: { ...validAuth, origin: "https://evil.test" } }), 403);
	assert.equal(await status({ method: "GET", path: "/v1/status", headers: { host: "127.0.0.1:27125" } }), 401);
	assert.equal(await status({ method: "GET", path: "/v1/status", headers: { ...validAuth, host: "localhost:27125" } }), 200);
	assert.equal(await status({ method: "GET", path: "/v1/nope", headers: validAuth }), 404);
	const wrongMethod = await h({ method: "POST", path: "/v1/status", headers: validAuth });
	assert.equal(wrongMethod.status, 405);
	assert.equal(wrongMethod.headers.Allow, "GET");

	const post = (body: string, headers: Record<string, string> = {}) =>
		h({
			method: "POST",
			path: "/v1/bookmarks/list",
			headers: { ...validAuth, ...headers },
			body,
		});
	assert.equal((await post("{}", { "content-type": "text/plain" })).status, 415);
	assert.equal((await post("{bad", { "content-type": "application/json" })).status, 400);
	assert.equal((await post("{}", { "content-type": "application/json" })).status, 200);
	const huge = await post("x".repeat(2 * 1024 * 1024 + 1), { "content-type": "application/json" });
	assert.equal(huge.status, 413);
	assert.equal(JSON.parse(huge.body).error.code, "payload_too_large");
	const unauth = await h({ method: "GET", path: "/v1/status", headers: { host: "127.0.0.1:27125" } });
	assert.equal(unauth.headers["Cache-Control"], "no-store");
	assert.equal(unauth.headers["Access-Control-Allow-Origin"], undefined);
	assert.equal(unauth.headers["WWW-Authenticate"], "Bearer");
});

void test("handler routes jobs and maps ApiError status/codes", async () => {
	let seen: Record<string, unknown> | null = null;
	const h = handler(
		fakeService({
			getJob: async (jobId, query, signal) => {
				seen = { jobId, query, aborted: signal?.aborted ?? false };
				return { job: { jobId } };
			},
			listBookmarks: async (raw) => {
				if ((raw as { bad?: boolean }).bad) {
					const { ApiError } = await import("../src/api/types");
					throw new ApiError("invalid_field", "bad field", 400, { field: "bad" });
				}
				return { total: 0, items: [] };
			},
		}),
	);
	const res = await h({
		method: "GET",
		path: "/v1/jobs/job%2Fwith%20space",
		query: { filter: "problems", waitMs: "25000", limit: "10" },
		headers: validAuth,
	});
	assert.equal(res.status, 200);
	assert.deepEqual(seen, {
		jobId: "job/with space",
		query: { filter: "problems", waitMs: "25000", limit: "10" },
		aborted: false,
	});
	const err = await h({
		method: "POST",
		path: "/v1/bookmarks/list",
		headers: { ...validAuth, "content-type": "application/json" },
		body: JSON.stringify({ bad: true }),
	});
	assert.equal(err.status, 400);
	assert.equal(JSON.parse(err.body).error.code, "invalid_field");
	assert.equal(JSON.parse(err.body).error.details.field, "bad");

	const cancel = await h({
		method: "POST",
		path: "/v1/jobs/job_1/cancel",
		headers: { ...validAuth, "content-type": "application/json" },
		body: "{}",
	});
	assert.equal(cancel.status, 200);
	assert.equal(JSON.parse(cancel.body).data.status, "cancelling");
});
