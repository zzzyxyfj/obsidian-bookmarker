import {
	ApiError,
	CaptureJob,
	CaptureJobItem,
	CaptureJobOptions,
	JobItemPublic,
	JobItemStatus,
	JobKind,
	JobLane,
	JobProgress,
	JobStatus,
	JobSummary,
	JobView,
	PreparedJobItemInput,
} from "./types";

export interface JobItemOutcome {
	status: JobItemStatus;
	result?: Record<string, unknown>;
	error?: { code: string; message: string };
}

export type JobItemRunner = (
	item: CaptureJobItem,
	job: CaptureJob,
) => Promise<JobItemOutcome>;

export interface JobManagerOptions {
	runItem: JobItemRunner;
	now?: () => Date;
	idGen?: () => string;
	maxFinished?: number;
	onJobStart?: (job: CaptureJob) => void;
	onJobEnd?: (job: CaptureJob) => void;
}

export interface JobCreateRequest {
	mode: JobKind;
	onDuplicate: "skip" | "allow";
	items: PreparedJobItemInput[];
}

export interface JobQuery {
	filter: string;
	offset: number;
	limit: number;
}

const TERMINAL: ReadonlySet<JobStatus> = new Set([
	"completed",
	"completed_with_errors",
	"cancelled",
	"failed",
]);

export function isTerminalStatus(status: JobStatus): boolean {
	return TERMINAL.has(status);
}

function defaultId(): string {
	let hex = "";
	const c = typeof window !== "undefined" ? window.crypto : undefined;
	if (c?.getRandomValues) {
		const bytes = new Uint8Array(8);
		c.getRandomValues(bytes);
		hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	} else {
		hex = Math.random().toString(16).slice(2, 10).padEnd(8, "0");
		hex += Date.now().toString(16).slice(-8);
	}
	return `job_${hex.slice(0, 16)}`;
}

function clonePublicResult(job: CaptureJob, item: CaptureJobItem): Record<string, unknown> | undefined {
	if (!item.result) return undefined;
	if (job.status === "cancelled" || !isTerminalStatus(job.status)) {
		// Still running/terminal slimming is handled at finalize; while running expose full compact result.
		return { ...item.result };
	}
	if (item.status === "previewed") {
		const r = item.result;
		const draft = (r.draft ?? {}) as Record<string, unknown>;
		const cls = (r.classification ?? {}) as Record<string, unknown>;
		const out: Record<string, unknown> = {
			title: draft.title,
			folder: draft.folder,
			tags: draft.tags,
			confidence: cls.confidence,
		};
		if (r.duplicate) out.duplicate = r.duplicate;
		if (r.warnings) out.warnings = r.warnings;
		return out;
	}
	return { ...item.result };
}

function slimResult(job: CaptureJob, item: CaptureJobItem): Record<string, unknown> | undefined {
	if (!item.result) return undefined;
	const r = item.result;
	if (item.status === "saved") {
		return {
			path: r.path,
			title: r.title,
			url: r.url,
			folder: r.folder,
			tags: r.tags,
			duplicateOf: r.duplicateOf ?? null,
			warnings: r.warnings ?? [],
		};
	}
	if (item.status === "duplicate") {
		return {
			match: r.match,
			existingPath: r.existingPath,
			existingTitle: r.existingTitle,
			inBatch: r.inBatch === true,
		};
	}
	if (item.status === "previewed") {
		const r2 = item.result;
		const draft = (r2?.draft ?? {}) as Record<string, unknown>;
		const cls = (r2?.classification ?? {}) as Record<string, unknown>;
		const out: Record<string, unknown> = {
			folder: draft.folder,
			tags: draft.tags,
			confidence: cls.confidence,
		};
		if (r2?.duplicate) out.duplicate = r2.duplicate;
		return out;
	}
	return undefined;
}

export class CaptureJobManager {
	private readonly jobs = new Map<string, CaptureJob>();
	private readonly order: string[] = [];
	private readonly interactiveQueue: string[] = [];
	private readonly batchQueue: string[] = [];
	private readonly finishedOrder: string[] = [];
	private currentBatchId: string | null = null;
	private activeJobId: string | null = null;
	private seq = 0;
	private running = false;
	private stopped = false;
	private readonly waiters = new Map<string, Set<() => void>>();
	private readonly now: () => Date;
	private readonly idGen: () => string;
	private readonly maxFinished: number;
	private readonly runItem: JobItemRunner;
	private readonly onJobStart?: (job: CaptureJob) => void;
	private readonly onJobEnd?: (job: CaptureJob) => void;

	constructor(options: JobManagerOptions) {
		this.runItem = options.runItem;
		this.now = options.now ?? (() => new Date());
		this.idGen = options.idGen ?? defaultId;
		this.maxFinished = options.maxFinished ?? 20;
		this.onJobStart = options.onJobStart;
		this.onJobEnd = options.onJobEnd;
	}

	createJob(request: JobCreateRequest): CaptureJob {
		if (this.stopped) throw new ApiError("internal_error", "job manager is shut down", 500);
		const jobId = this.idGen();
		const nowIso = this.now().toISOString();
		const options: CaptureJobOptions = { mode: request.mode, onDuplicate: request.onDuplicate };
		const items: CaptureJobItem[] = request.items.map((raw, index) => {
			const item: CaptureJobItem = {
				index,
				url: raw.url,
				status: raw.error ? "failed" : "pending",
				overrides: raw.overrides,
			};
			if (raw.error) {
				item.error = raw.error;
				item.finishedAt = nowIso;
				item.durationMs = 0;
			}
			return item;
		});
		const lane: JobLane = items.length === 1 ? "interactive" : "batch";
		const job: CaptureJob = {
			jobId,
			seq: ++this.seq,
			kind: request.mode,
			lane,
			status: "queued",
			createdAt: nowIso,
			startedAt: null,
			finishedAt: null,
			options,
			items,
			cancelRequested: false,
			savedPaths: new Set<string>(),
			startedNotified: false,
		};
		this.jobs.set(jobId, job);
		this.order.push(jobId);
		if (lane === "interactive") this.interactiveQueue.push(jobId);
		else this.batchQueue.push(jobId);
		void this.pump();
		return job;
	}

	getJob(jobId: string): CaptureJob | null {
		return this.jobs.get(jobId) ?? null;
	}

	requireJob(jobId: string): CaptureJob {
		const job = this.jobs.get(jobId);
		if (!job) throw new ApiError("job_not_found", `job not found: ${jobId}`, 404);
		return job;
	}

	getActiveJobId(): string | null {
		return this.activeJobId;
	}

	getQueuedCount(): number {
		let n = this.interactiveQueue.length + this.batchQueue.length;
		if (this.currentBatchId && this.activeJobId !== this.currentBatchId) n++;
		return n;
	}

	get activeBatchId(): string | null {
		return this.currentBatchId;
	}

	progress(job: CaptureJob): JobProgress {
		let saved = 0;
		let previewed = 0;
		let duplicates = 0;
		let failed = 0;
		let cancelled = 0;
		let running = 0;
		let current: { index: number; url: string } | null = null;
		for (const item of job.items) {
			switch (item.status) {
				case "saved":
					saved++;
					break;
				case "previewed":
					previewed++;
					break;
				case "duplicate":
					duplicates++;
					break;
				case "failed":
					failed++;
					break;
				case "cancelled":
					cancelled++;
					break;
				case "running":
					running++;
					current = { index: item.index, url: item.url };
					break;
				default:
					break;
			}
		}
		const total = job.items.length;
		const completed = saved + previewed + duplicates + failed + cancelled;
		return {
			total,
			completed,
			running,
			pending: Math.max(0, total - completed - running),
			saved,
			previewed,
			duplicates,
			failed,
			cancelled,
			percent: total ? Math.floor((completed / total) * 100) : 100,
			current,
		};
	}

	summary(job: CaptureJob): JobSummary {
		return {
			jobId: job.jobId,
			kind: job.kind,
			lane: job.lane,
			status: job.status,
			createdAt: job.createdAt,
			startedAt: job.startedAt,
			finishedAt: job.finishedAt,
			options: { ...job.options },
			progress: this.progress(job),
		};
	}

	publicItem(job: CaptureJob, item: CaptureJobItem): JobItemPublic {
		const out: JobItemPublic = { index: item.index, url: item.url, status: item.status };
		const result = clonePublicResult(job, item);
		if (result) out.result = result;
		if (item.error) out.error = { ...item.error };
		if (item.startedAt) out.startedAt = item.startedAt;
		if (item.finishedAt) out.finishedAt = item.finishedAt;
		if (item.durationMs !== undefined) out.durationMs = item.durationMs;
		return out;
	}

	private matchFilter(item: CaptureJobItem, filter: string): boolean {
		switch (filter) {
			case "all":
				return true;
			case "problems":
				return item.status === "failed" || item.status === "duplicate" || item.status === "cancelled";
			case "pending":
				return item.status === "pending" || item.status === "running";
			case "saved":
				return item.status === "saved";
			case "previewed":
				return item.status === "previewed";
			case "duplicates":
				return item.status === "duplicate";
			case "failed":
				return item.status === "failed";
			case "cancelled":
				return item.status === "cancelled";
			default:
				return true;
		}
	}

	view(job: CaptureJob, query: JobQuery, nextAction?: string): JobView {
		const matching = job.items.filter((it) => this.matchFilter(it, query.filter));
		const slice = matching.slice(query.offset, query.offset + query.limit);
		const out: JobView = {
			job: this.summary(job),
			items: slice.map((it) => this.publicItem(job, it)),
			itemsPage: {
				matching: matching.length,
				offset: query.offset,
				limit: query.limit,
				returned: slice.length,
			},
		};
		if (nextAction && !isTerminalStatus(job.status)) out.nextAction = nextAction;
		return out;
	}

	listJobs(limit: number): JobSummary[] {
		const out: JobSummary[] = [];
		for (let i = this.order.length - 1; i >= 0 && out.length < limit; i--) {
			const job = this.jobs.get(this.order[i]);
			if (job) out.push(this.summary(job));
		}
		return out;
	}

	cancel(jobId: string): JobSummary {
		const job = this.requireJob(jobId);
		if (isTerminalStatus(job.status)) return this.summary(job);
		job.cancelRequested = true;
		// Not yet started (queued in a lane queue): cancel immediately.
		if (job.status === "queued" && this.activeJobId !== jobId) {
			if (job.lane === "interactive") this.removeFrom(this.interactiveQueue, jobId);
			else if (this.currentBatchId === jobId) this.currentBatchId = null;
			else this.removeFrom(this.batchQueue, jobId);
			this.finalize(job);
			return this.summary(job);
		}
		job.status = "cancelling";
		this.notify(job.jobId);
		return this.summary(job);
	}

	shutdown(): void {
		this.stopped = true;
		this.interactiveQueue.length = 0;
		this.batchQueue.length = 0;
		for (const set of this.waiters.values()) {
			for (const resolve of [...set]) resolve();
		}
		this.waiters.clear();
	}

	/** Resolves on the next progress/status change, terminal state, timeout, or abort. */
	waitForChange(jobId: string, waitMs: number, signal?: AbortSignal): Promise<void> {
		if (waitMs <= 0 || signal?.aborted) return Promise.resolve();
		const job = this.jobs.get(jobId);
		if (!job || isTerminalStatus(job.status)) return Promise.resolve();
		return new Promise<void>((resolve) => {
			let done = false;
			let timer: number | null = null;
			const finish = () => {
				if (done) return;
				done = true;
				if (timer !== null) window.clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				const set = this.waiters.get(jobId);
				if (set) {
					set.delete(finish);
					if (set.size === 0) this.waiters.delete(jobId);
				}
				resolve();
			};
			const onAbort = () => finish();
			let set = this.waiters.get(jobId);
			if (!set) {
				set = new Set();
				this.waiters.set(jobId, set);
			}
			set.add(finish);
			timer = window.setTimeout(finish, waitMs);
			signal?.addEventListener("abort", onAbort, { once: true });
		});
	}

	/** Wait until the job reaches a terminal state or the total wait elapses/aborts. */
	async waitForTerminal(jobId: string, waitMs: number, signal?: AbortSignal): Promise<void> {
		const deadline = Date.now() + Math.max(0, waitMs);
		while (!this.stopped && !signal?.aborted) {
			const job = this.jobs.get(jobId);
			if (!job || isTerminalStatus(job.status)) return;
			const remaining = deadline - Date.now();
			if (remaining <= 0) return;
			await this.waitForChange(jobId, remaining, signal);
		}
	}

	private removeFrom(queue: string[], id: string): void {
		const idx = queue.indexOf(id);
		if (idx !== -1) queue.splice(idx, 1);
	}

	private notify(jobId: string): void {
		const set = this.waiters.get(jobId);
		if (!set) return;
		const copy = [...set];
		this.waiters.delete(jobId);
		for (const resolve of copy) resolve();
	}

	private nextWork(): { job: CaptureJob; item: CaptureJobItem | null } | null {
		// interactive lane first (one item per job)
		while (this.interactiveQueue.length > 0) {
			const id = this.interactiveQueue.shift() as string;
			const job = this.jobs.get(id);
			if (!job) continue;
			if (isTerminalStatus(job.status)) continue;
			if (job.cancelRequested) {
				this.finalize(job);
				continue;
			}
			const item = job.items.find((it) => it.status === "pending") ?? null;
			return { job, item };
		}
		if (!this.currentBatchId) {
			while (this.batchQueue.length > 0) {
				const id = this.batchQueue.shift() as string;
				const job = this.jobs.get(id);
				if (!job) continue;
				if (isTerminalStatus(job.status)) continue;
				this.currentBatchId = id;
				break;
			}
		}
		if (!this.currentBatchId) return null;
		const job = this.jobs.get(this.currentBatchId);
		if (!job) {
			this.currentBatchId = null;
			return this.nextWork();
		}
		if (job.cancelRequested) {
			this.currentBatchId = null;
			this.finalize(job);
			return this.nextWork();
		}
		const item = job.items.find((it) => it.status === "pending") ?? null;
		if (!item) {
			this.currentBatchId = null;
			this.finalize(job);
			return this.nextWork();
		}
		return { job, item };
	}

	private async pump(): Promise<void> {
		if (this.running || this.stopped) return;
		this.running = true;
		try {
			while (!this.stopped) {
				const work = this.nextWork();
				if (!work) break;
				const { job, item } = work;
				const isInteractive = job.lane === "interactive";
				if (job.startedAt === null) job.startedAt = this.now().toISOString();
				if (job.status === "queued" || job.status === "cancelling") {
					job.status = job.cancelRequested ? "cancelling" : "running";
				}
				if (!job.startedNotified) {
					job.startedNotified = true;
					try {
						this.onJobStart?.(job);
					} catch {
						// UI callback failures never break the queue.
					}
				}
				if (item) {
					this.activeJobId = job.jobId;
					item.status = "running";
					item.startedAt = this.now().toISOString();
					this.notify(job.jobId);
					const startedMs = Date.now();
					let outcome: JobItemOutcome;
					try {
						outcome = await this.runItem(item, job);
					} catch (error) {
						outcome = {
							status: "failed",
							error: {
								code: "internal_error",
								message: error instanceof Error ? error.message : String(error),
							},
						};
					}
					const finished = this.now();
					item.status = outcome.status;
					item.result = outcome.result;
					item.error = outcome.error;
					item.finishedAt = finished.toISOString();
					item.durationMs = Date.now() - startedMs;
					item.overrides = undefined;
					if (outcome.status === "saved" && typeof outcome.result?.path === "string") {
						job.savedPaths.add(outcome.result.path);
					}
					this.activeJobId = null;
					this.notify(job.jobId);
				}
				if (isInteractive) {
					// Single-item job is done (or had only pre-failed items).
					if (job.cancelRequested) job.status = "cancelling";
					this.finalize(job);
				} else if (job.cancelRequested) {
					if (this.currentBatchId === job.jobId) this.currentBatchId = null;
					this.finalize(job);
				}
			}
		} catch (error) {
			// Defensive: never leave the queue stuck if an unexpected error escapes.
			console.error("[bookmarker] agent job pump error", error instanceof Error ? error.message : error);
		} finally {
			this.running = false;
			if (!this.stopped) {
				// If work was enqueued while finishing, pick it up.
				const pending =
					this.interactiveQueue.length > 0 ||
					this.batchQueue.length > 0 ||
					this.currentBatchId !== null;
				if (pending) void this.pump();
			}
		}
	}

	private finalize(job: CaptureJob): void {
		if (isTerminalStatus(job.status)) return;
		const finishedIso = this.now().toISOString();
		const cancelled = job.cancelRequested;
		for (const item of job.items) {
			if (item.status === "pending" || item.status === "running") {
				item.status = "cancelled";
				item.finishedAt = finishedIso;
				item.durationMs = 0;
			}
		}
		if (job.finishedAt === null) job.finishedAt = finishedIso;
		let hasFailed = false;
		for (const item of job.items) if (item.status === "failed") hasFailed = true;
		job.status = cancelled ? "cancelled" : hasFailed ? "completed_with_errors" : "completed";
		// Slim result payloads on terminal to keep retained jobs small. Small preview jobs keep
		// their full drafts so capture_bookmarks(mode:"preview") can return all items for <=25.
		const keepPreviewDrafts = job.kind === "preview" && job.items.length <= 25;
		for (const item of job.items) {
			if (keepPreviewDrafts && item.status === "previewed") {
				// keep the full preview payload; just drop internal-only fields (already absent).
			} else {
				item.result = slimResult(job, item);
			}
			item.overrides = undefined;
		}
		if (this.currentBatchId === job.jobId) this.currentBatchId = null;
		this.notify(job.jobId);
		if (job.startedNotified) {
			try {
				this.onJobEnd?.(job);
			} catch {
				// ignore UI callback failures
			}
		}
		this.finishedOrder.push(job.jobId);
		while (this.finishedOrder.length > this.maxFinished) {
			const evict = this.finishedOrder.shift() as string;
			this.jobs.delete(evict);
			this.removeFrom(this.order, evict);
		}
	}
}
