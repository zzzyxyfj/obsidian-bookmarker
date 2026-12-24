import { test } from "node:test";
import * as assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { AgentApiServer } from "../src/api/server";
import type { AgentApiService } from "../src/api/service";
import { generateAgentToken } from "../src/secrets";

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const port = (srv.address() as AddressInfo).port;
			srv.close(() => resolve(port));
		});
	});
}

void test("AgentApiServer: real node:http round-trip, token rotation and long-poll abort", async () => {
	const g = globalThis as unknown as { window?: unknown };
	if (typeof g.window === "undefined") g.window = globalThis;
	let abortObserved = false;
	const fakeService = {
		getStatus: () => ({ ok: true }),
		getJob: async (_id: string, _q: unknown, signal?: AbortSignal) => {
			await new Promise<void>((resolve) => {
				signal?.addEventListener("abort", () => {
					abortObserved = true;
					resolve();
				});
			});
			return { job: { jobId: "job_x" } };
		},
	} as unknown as AgentApiService;
	const port = await freePort();
	const token1 = generateAgentToken();
	const srv = new AgentApiServer(fakeService, { loadHttp: () => http as never });
	await srv.start(port, token1);
	try {
		const base = `http://127.0.0.1:${port}`;
		const ok = await fetch(`${base}/v1/status`, { headers: { Authorization: `Bearer ${token1}` } });
		assert.equal(ok.status, 200);
		assert.equal((await ok.json()).data.ok, true);
		const bad = await fetch(`${base}/v1/status`, { headers: { Authorization: "Bearer wrong" } });
		assert.equal(bad.status, 401);
		const localhost = await fetch(`http://localhost:${port}/v1/status`, {
			headers: { Authorization: `Bearer ${token1}` },
		});
		assert.equal(localhost.status, 200);
		// Token rotation takes effect immediately.
		const token2 = generateAgentToken();
		srv.setToken(token2);
		const oldToken = await fetch(`${base}/v1/status`, { headers: { Authorization: `Bearer ${token1}` } });
		assert.equal(oldToken.status, 401);
		// Client disconnect aborts a waiting handler.
		const controller = new AbortController();
		const pending = fetch(`${base}/v1/jobs/job_x?waitMs=60000`, {
			headers: { Authorization: `Bearer ${token2}` },
			signal: controller.signal,
		}).catch(() => undefined);
		await new Promise((r) => setTimeout(r, 80));
		controller.abort();
		await pending;
		for (let i = 0; i < 100 && !abortObserved; i++) await new Promise((r) => setTimeout(r, 20));
		assert.equal(abortObserved, true);
	} finally {
		await srv.stop();
	}
});
