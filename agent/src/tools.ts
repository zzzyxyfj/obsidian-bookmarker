import { z } from "zod";
import { AgentClient, AgentApiError } from "./client.js";
import {
	JobItemPublic,
	JobView,
	isTerminalJob,
	jobSummaryCounts,
	waitForJob,
} from "./jobs.js";
import { PayloadLimitError, singleJobBody } from "./submit.js";

export const captureOverridesSchema = z
	.object({
		title: z.string().optional(),
		name: z.string().optional(),
		description: z.string().optional(),
		tags: z.array(z.string()).optional(),
		folder: z.string().optional(),
		type: z.enum(["article", "video", "image", "document", "audio", "link"]).optional(),
		favorite: z.boolean().optional(),
	})
	.strict();

export const captureItemSchema = z.union([
	z.string(),
	z
		.object({
			url: z.string(),
			overrides: captureOverridesSchema.optional(),
		})
		.strict(),
]);

export const bookmarkPatchSchema = z
	.object({
		title: z.string().optional(),
		description: z.string().optional(),
		tags: z.array(z.string()).optional(),
		addTags: z.array(z.string()).optional(),
		removeTags: z.array(z.string()).optional(),
		folder: z.string().optional(),
		type: z.enum(["article", "video", "image", "document", "audio", "link"]).optional(),
		favorite: z.boolean().optional(),
		hidden: z.boolean().optional(),
		broken: z.boolean().optional(),
		name: z.string().optional(),
	})
	.strict();

export const captureBookmarksInput = {
	items: z.array(captureItemSchema).min(1).max(2000),
	overrides: captureOverridesSchema.optional(),
	onDuplicate: z.enum(["skip", "allow"]).optional(),
	mode: z.enum(["capture", "preview"]).optional(),
	waitMs: z.number().int().min(0).max(120000).optional(),
};

export const getJobInput = {
	jobId: z.string().min(1),
	waitMs: z.number().int().min(0).max(120000).optional(),
	filter: z
		.enum(["all", "problems", "pending", "saved", "previewed", "duplicates", "failed", "cancelled"])
		.optional(),
	offset: z.number().int().min(0).optional(),
	limit: z.number().int().min(1).max(200).optional(),
};

export type ProgressFn = (view: JobView) => void;

function nextActionFor(jobId: string): string {
	return `Call get_job with jobId "${jobId}" and waitMs: 25000 (or waitMs: 0 to return immediately) until status is completed, completed_with_errors, cancelled, or failed. To list saved paths use filter "saved".`;
}

function isProblem(item: JobItemPublic): boolean {
	return item.status === "failed" || item.status === "duplicate" || item.status === "cancelled";
}

export async function toolStatus(client: AgentClient): Promise<unknown> {
	return client.get("/v1/status");
}

export async function toolGetTaxonomy(client: AgentClient): Promise<unknown> {
	return client.get("/v1/taxonomy");
}

export async function toolListBookmarks(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/bookmarks/list", args);
}

export async function toolGetBookmarks(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/bookmarks/get", args);
}

export async function toolPreviewCapture(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/capture/preview", args);
}

export async function toolCaptureBookmark(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	const waitMs = typeof args.waitMs === "number" ? args.waitMs : 25000;
	return client.post("/v1/capture", args, { waitMs });
}

export async function toolCaptureBookmarks(
	client: AgentClient,
	args: {
		items: Array<string | { url: string; overrides?: Record<string, unknown> }>;
		overrides?: Record<string, unknown>;
		onDuplicate?: "skip" | "allow";
		mode?: "capture" | "preview";
		waitMs?: number;
	},
	onProgress?: ProgressFn,
	signal?: AbortSignal,
): Promise<Record<string, unknown>> {
	const body = singleJobBody({
		mode: args.mode,
		onDuplicate: args.onDuplicate,
		overrides: args.overrides,
		items: args.items,
	});
	const waitMs = args.waitMs ?? 25000;
	// Submit without blocking so the bridge owns the wait and progress cadence.
	const initial = await client.post<JobView>(
		"/v1/capture/jobs",
		{ ...body, waitMs: 0 },
		{ waitMs: 0, signal },
	);
	const view = await waitForJob(client, initial.job.jobId, {
		waitMs,
		initial,
		filter: "all",
		offset: 0,
		limit: 50,
		signal,
		onProgress: (v) => onProgress?.(v),
	});
	return compactJobResult(client, view, waitMs);
}

async function compactJobResult(
	client: AgentClient,
	view: JobView,
	waitMs: number,
): Promise<Record<string, unknown>> {
	const jobId = view.job.jobId;
	const total = view.job.progress.total;
	const summary = jobSummaryCounts(view);
	if (isTerminalJob(view) && total <= 25) {
		return {
			jobId,
			status: view.job.status,
			summary,
			items: view.items,
		};
	}
	const probView = await client.get<JobView>(`/v1/jobs/${encodeURIComponent(jobId)}`, {
		query: { filter: "problems", offset: 0, limit: 25, waitMs: 0 },
		waitMs: 0,
	});
	const problems = probView.items.slice(0, 25);
	if (isTerminalJob(view)) {
		return {
			jobId,
			status: view.job.status,
			summary,
			problems,
			itemsOmitted: true,
			nextAction:
				'Job finished. Use get_job with filter "saved", "failed", "duplicates", "cancelled", "previewed" or "all" plus offset/limit (max 200 per page) for full item details.',
		};
	}
	void waitMs;
	return {
		jobId,
		status: view.job.status,
		progress: view.job.progress,
		summary,
		problems,
		nextAction: nextActionFor(jobId),
	};
}

export async function toolGetJob(
	client: AgentClient,
	args: {
		jobId: string;
		waitMs?: number;
		filter?: string;
		offset?: number;
		limit?: number;
	},
	onProgress?: ProgressFn,
	signal?: AbortSignal,
): Promise<JobView> {
	const waitMs = args.waitMs ?? 0;
	const baseQuery = {
		filter: args.filter,
		offset: args.offset,
		limit: args.limit,
	};
	let view: JobView;
	if (waitMs > 0) {
		view = await waitForJob(client, args.jobId, {
			waitMs,
			initial: undefined,
			...baseQuery,
			signal,
			onProgress,
		});
	} else {
		view = await client.get<JobView>(`/v1/jobs/${encodeURIComponent(args.jobId)}`, {
			query: { ...baseQuery, waitMs: 0 },
			waitMs: 0,
			signal,
		});
	}
	if (!isTerminalJob(view)) {
		view.nextAction = view.nextAction ?? nextActionFor(args.jobId);
	}
	return view;
}

export async function toolListJobs(client: AgentClient, args: { limit?: number }): Promise<unknown> {
	return client.get("/v1/jobs", { query: { limit: args.limit } });
}

export async function toolCancelJob(client: AgentClient, args: { jobId: string }): Promise<unknown> {
	return client.post(`/v1/jobs/${encodeURIComponent(args.jobId)}/cancel`, {});
}

export async function toolUpdateBookmarks(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/bookmarks/update", args);
}

export async function toolRenameTag(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/tags/rename", args);
}

export async function toolDeleteTag(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/tags/delete", args);
}

export async function toolDeleteBookmarks(client: AgentClient, args: Record<string, unknown>): Promise<unknown> {
	return client.post("/v1/bookmarks/delete", args);
}

export function formatToolError(error: unknown): string {
	if (error instanceof AgentApiError) {
		return `Bookmarker API error [${error.code}] (HTTP ${error.status}): ${error.message}`;
	}
	if (error instanceof PayloadLimitError) return error.message;
	if (error instanceof Error) return error.message;
	return String(error);
}
