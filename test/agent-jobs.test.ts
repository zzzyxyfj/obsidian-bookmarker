import { test } from "node:test";
import * as assert from "node:assert/strict";

// Plugin code uses browser `window` timers/crypto; expose them under Node tests.
const g = globalThis as unknown as { window?: unknown };
if (typeof g.window === "undefined") g.window = globalThis;

import { CaptureJobManager, JobItemOutcome } from "../src/api/jobs";
import { CaptureJob } from "../src/api/types";

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

const flush = () => new Promise((r) => setTimeout(r, 5));

void test("JobManager: FIFO batch jobs, interactive job jumps between batch items", async () => {
	let n = 0;
	const gates = new Map<string, ReturnType<typeof deferred<JobItemOutcome>>>();
	const order: string[] = [];
	const mgr = new CaptureJobManager({
		idGen: () => `job_${++n}`,
		runItem: async (item) => {
			order.push(item.url);
			if (item.url.startsWith("s")) {
				return { status: "saved", result: { path: `_bookmarks/${item.url}.md` } };
			}
			const gate = deferred<JobItemOutcome>();
			gates.set(item.url, gate);
			return gate.promise;
		},
	});
	const release = async (url: string) => {
		for (let i = 0; i < 100 && !gates.has(url); i++) await flush();
		const gate = gates.get(url);
		assert.ok(gate, `expected ${url} to be running`);
		gate!.resolve({ status: "saved", result: { path: `_bookmarks/${url}.md` } });
		await flush();
	};
	const batchA = mgr.createJob({
		mode: "capture",
		onDuplicate: "skip",
		items: [{ url: "a1" }, { url: "a2" }, { url: "a3" }],
	});
	const batchB = mgr.createJob({
		mode: "capture",
		onDuplicate: "skip",
		items: [{ url: "b1" }, { url: "b2" }],
	});
	await flush();
	assert.deepEqual(order, ["a1"]);
	const single = mgr.createJob({ mode: "capture", onDuplicate: "skip", items: [{ url: "s1" }] });
	assert.equal(single.lane, "interactive");
	assert.equal(batchA.lane, "batch");
	await release("a1");
	await mgr.waitForTerminal(single.jobId, 500);
	assert.equal(single.status, "completed");
	assert.deepEqual(order, ["a1", "s1", "a2"]);
	await release("a2");
	await release("a3");
	assert.equal(mgr.getJob(batchA.jobId)?.status, "completed");
	await release("b1");
	await release("b2");
	await mgr.waitForTerminal(batchB.jobId, 500);
	assert.equal(mgr.getJob(batchB.jobId)?.status, "completed");
	assert.deepEqual(order, ["a1", "s1", "a2", "a3", "b1", "b2"]);
	mgr.shutdown();
});

void test("JobManager: pre-failed items, filters, terminal slimming and retention", async () => {
	let n = 0;
	const mgr = new CaptureJobManager({
		idGen: () => `job_${++n}`,
		maxFinished: 2,
		runItem: async (item, job) => {
			if (job.kind === "preview") {
				return {
					status: "previewed",
					result: {
						url: item.url,
						draft: { title: "T", folder: "Tech", tags: ["a"], imageUrl: "x" },
						classification: { confidence: 0.9 },
						imageCandidates: ["img"],
					},
				};
			}
			if (item.url.includes("fail")) return { status: "failed", error: { code: "fetch_failed", message: "404" } };
			if (item.url.includes("dup")) {
				return {
					status: "duplicate",
					result: { match: "exact", existingPath: "_bookmarks/a.md", existingTitle: "A", inBatch: true },
				};
			}
			return { status: "saved", result: { path: `_bookmarks/${item.index}.md`, title: "T", url: item.url } };
		},
	});
	const job = mgr.createJob({
		mode: "capture",
		onDuplicate: "skip",
		items: [
			{ url: "https://ok/1" },
			{ url: "https://bad", error: { code: "invalid_url", message: "bad" } },
			{ url: "https://ok/fail" },
			{ url: "https://ok/dup" },
		],
	});
	await mgr.waitForTerminal(job.jobId, 1000);
	const done = mgr.getJob(job.jobId) as CaptureJob;
	assert.equal(done.status, "completed_with_errors");
	const pr = mgr.progress(done);
	assert.equal(pr.saved, 1);
	assert.equal(pr.duplicates, 1);
	assert.equal(pr.failed, 2);
	assert.equal(pr.completed, 4);
	assert.equal(pr.percent, 100);
	const failedView = mgr.view(done, { filter: "failed", offset: 0, limit: 10 });
	assert.equal(failedView.items.length, 2);
	const problems = mgr.view(done, { filter: "problems", offset: 0, limit: 10 });
	assert.equal(problems.itemsPage.matching, 3);
	const dup = done.items.find((it) => it.status === "duplicate");
	assert.equal(dup?.result?.inBatch, true);

	// Preview jobs >25 items get slimmed; small preview jobs keep the draft.
	const bigPreview = mgr.createJob({
		mode: "preview",
		onDuplicate: "skip",
		items: Array.from({ length: 26 }, (_, i) => ({ url: `https://p/${i}` })),
	});
	await mgr.waitForTerminal(bigPreview.jobId, 2000);
	const bigDone = mgr.getJob(bigPreview.jobId) as CaptureJob;
	assert.equal(bigDone.items[0].result?.draft, undefined);
	assert.equal(bigDone.items[0].result?.folder, "Tech");
	const smallPreview = mgr.createJob({
		mode: "preview",
		onDuplicate: "skip",
		items: [{ url: "https://p/small" }],
	});
	await mgr.waitForTerminal(smallPreview.jobId, 1000);
	assert.ok((mgr.getJob(smallPreview.jobId)?.items[0].result?.draft as Record<string, unknown>)?.title);

	// Retention: only 2 finished jobs remain.
	assert.equal(mgr.getJob(job.jobId), null);
	assert.ok(mgr.listJobs(10).length <= 2);
	mgr.shutdown();
});

void test("JobManager: cancel queued job immediately, cancel running job stops before next item", async () => {
	let n = 0;
	const gate = deferred<JobItemOutcome>();
	const seen: string[] = [];
	const mgr = new CaptureJobManager({
		idGen: () => `job_${++n}`,
		runItem: async (item) => {
			seen.push(item.url);
			if (item.url === "first") return gate.promise;
			return { status: "saved", result: { path: `_bookmarks/${item.url}.md` } };
		},
	});
	const job = mgr.createJob({
		mode: "capture",
		onDuplicate: "skip",
		items: [{ url: "first" }, { url: "second" }, { url: "third" }],
	});
	await flush();
	const cancel1 = mgr.cancel(job.jobId);
	assert.equal(cancel1.status, "cancelling");
	// Cancel while first item is blocked; after it finishes, remaining items are cancelled.
	gate.resolve({ status: "saved", result: { path: "_bookmarks/first.md" } });
	await mgr.waitForTerminal(job.jobId, 1000);
	const done = mgr.getJob(job.jobId) as CaptureJob;
	assert.equal(done.status, "cancelled");
	assert.deepEqual(seen, ["first"]);
	assert.deepEqual(
		done.items.map((i) => i.status),
		["saved", "cancelled", "cancelled"],
	);
	const pr2 = mgr.progress(done);
	assert.equal(pr2.saved, 1);
	assert.equal(pr2.cancelled, 2);
	// Queued job cancels instantly without running.
	const gate2 = deferred<JobItemOutcome>();
	const mgr2 = new CaptureJobManager({
		idGen: () => `job_${++n}`,
		runItem: async () => gate2.promise,
	});
	const a = mgr2.createJob({ mode: "capture", onDuplicate: "skip", items: [{ url: "a" }] });
	const b = mgr2.createJob({ mode: "capture", onDuplicate: "skip", items: [{ url: "b" }] });
	assert.equal(mgr2.cancel(b.jobId).status, "cancelled");
	gate2.resolve({ status: "saved", result: { path: "_bookmarks/a.md" } });
	await mgr2.waitForTerminal(a.jobId, 1000);
	assert.equal(mgr2.getJob(a.jobId)?.status, "completed");
	assert.equal(mgr2.getJob(b.jobId)?.status, "cancelled");
	mgr.shutdown();
	mgr2.shutdown();
});

void test("JobManager: waitForChange resolves early on progress, timeout, and abort", async () => {
	let n = 0;
	const gate = deferred<JobItemOutcome>();
	const mgr = new CaptureJobManager({
		idGen: () => `job_${++n}`,
		runItem: async () => gate.promise,
	});
	const job = mgr.createJob({ mode: "capture", onDuplicate: "skip", items: [{ url: "slow" }] });
	const wait = mgr.waitForChange(job.jobId, 5000);
	const t0 = Date.now();
	gate.resolve({ status: "saved", result: { path: "_bookmarks/slow.md" } });
	await wait;
	assert.ok(Date.now() - t0 < 1000, "waitForChange should resolve on terminal without waiting 5s");

	const gate2 = deferred<JobItemOutcome>();
	const mgr2 = new CaptureJobManager({ runItem: async () => gate2.promise });
	const j2 = mgr2.createJob({ mode: "capture", onDuplicate: "skip", items: [{ url: "x" }] });
	const controller = new AbortController();
	const wait2 = mgr2.waitForChange(j2.jobId, 5000, controller.signal);
	controller.abort();
	await wait2;
	gate2.resolve({ status: "saved", result: {} });
	mgr.shutdown();
	mgr2.shutdown();
});
