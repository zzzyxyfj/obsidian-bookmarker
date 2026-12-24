import { AgentClient } from "./client.js";

export interface JobItemPublic {
	index: number;
	url: string;
	status: string;
	result?: Record<string, unknown>;
	error?: { code: string; message: string };
	startedAt?: string;
	finishedAt?: string;
	durationMs?: number;
}

export interface JobProgress {
	total: number;
	completed: number;
	running: number;
	pending: number;
	saved: number;
	previewed: number;
	duplicates: number;
	failed: number;
	cancelled: number;
	percent: number;
	current: { index: number; url: string } | null;
}

export interface JobSummary {
	jobId: string;
	kind: string;
	lane: string;
	status: string;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	options: { mode: string; onDuplicate: string };
	progress: JobProgress;
}

export interface JobView {
	job: JobSummary;
	items: JobItemPublic[];
	itemsPage: { matching: number; offset: number; limit: number; returned: number };
	nextAction?: string;
}

export const TERMINAL_STATUSES = new Set(["completed", "completed_with_errors", "cancelled", "failed"]);

export function isTerminalJob(view: JobView): boolean {
	return TERMINAL_STATUSES.has(view.job.status);
}

export interface WaitForJobOptions {
	waitMs: number;
	filter?: string;
	offset?: number;
	limit?: number;
	initial?: JobView;
	signal?: AbortSignal;
	onProgress?: (view: JobView) => void;
}

export function jobSummaryCounts(view: JobView): Record<string, number> {
	const p = view.job.progress;
	return {
		total: p.total,
		saved: p.saved,
		previewed: p.previewed,
		duplicates: p.duplicates,
		failed: p.failed,
		cancelled: p.cancelled,
	};
}

/**
 * Poll a job using server-side long-poll slices (<= 5s each) until it reaches
 * a terminal state or the total waitMs budget is spent. Calls onProgress when
 * the job's completed count or status changes.
 */
export async function waitForJob(
	client: AgentClient,
	jobId: string,
	options: WaitForJobOptions,
): Promise<JobView> {
	const deadline = Date.now() + Math.max(0, options.waitMs);
	const queryBase = {
		filter: options.filter,
		offset: options.offset,
		limit: options.limit,
	};
	let view: JobView;
	if (options.initial) {
		view = options.initial;
	} else {
		view = await client.get<JobView>(`/v1/jobs/${encodeURIComponent(jobId)}`, {
			query: { ...queryBase, waitMs: 0 },
			waitMs: 0,
			signal: options.signal,
		});
	}
	let lastKey = `${view.job.status}:${view.job.progress.completed}:${view.job.progress.current?.index ?? -1}`;
	options.onProgress?.(view);
	while (!isTerminalJob(view)) {
		const remaining = deadline - Date.now();
		if (remaining <= 0 || options.signal?.aborted) break;
		const wait = Math.min(5000, remaining);
		view = await client.get<JobView>(`/v1/jobs/${encodeURIComponent(jobId)}`, {
			query: { ...queryBase, waitMs: wait },
			waitMs: wait,
			signal: options.signal,
		});
		const key = `${view.job.status}:${view.job.progress.completed}:${view.job.progress.current?.index ?? -1}`;
		if (key !== lastKey) {
			lastKey = key;
			options.onProgress?.(view);
		}
	}
	return view;
}
