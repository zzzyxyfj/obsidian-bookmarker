import { CaptureOverrides, CaptureWarning } from "../capture-core";

/** Error with a stable machine code + HTTP status, thrown by the API service/validator. */
export class ApiError extends Error {
	constructor(
		public readonly code: string,
		message: string,
		public readonly status = 400,
		public readonly details?: unknown,
	) {
		super(message);
		this.name = "ApiError";
	}
}

export interface ApiErrorShape {
	code: string;
	message: string;
	details?: unknown;
}

export type JobLane = "interactive" | "batch";
export type JobKind = "capture" | "preview";
export type JobStatus =
	| "queued"
	| "running"
	| "cancelling"
	| "completed"
	| "completed_with_errors"
	| "cancelled"
	| "failed";
export type JobItemStatus =
	| "pending"
	| "running"
	| "saved"
	| "previewed"
	| "duplicate"
	| "failed"
	| "cancelled";

export interface JobDuplicate {
	match: "exact" | "normalized";
	existingPath: string;
	existingTitle: string;
	inBatch?: boolean;
}

export interface CaptureJobItem {
	index: number;
	url: string;
	status: JobItemStatus;
	/** Internal only: validated/merged overrides; never exposed by public views. */
	overrides?: CaptureOverrides;
	result?: Record<string, unknown>;
	error?: ApiErrorShape;
	startedAt?: string;
	finishedAt?: string;
	durationMs?: number;
}

export interface CaptureJobOptions {
	mode: JobKind;
	onDuplicate: "skip" | "allow";
}

export interface CaptureJob {
	jobId: string;
	seq: number;
	kind: JobKind;
	lane: JobLane;
	status: JobStatus;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	options: CaptureJobOptions;
	items: CaptureJobItem[];
	cancelRequested: boolean;
	/** Internal: paths saved by this job (used to mark duplicates as inBatch). */
	savedPaths: Set<string>;
	startedNotified: boolean;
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
	kind: JobKind;
	lane: JobLane;
	status: JobStatus;
	createdAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	options: CaptureJobOptions;
	progress: JobProgress;
}

export interface JobItemPublic {
	index: number;
	url: string;
	status: JobItemStatus;
	result?: Record<string, unknown>;
	error?: ApiErrorShape;
	startedAt?: string;
	finishedAt?: string;
	durationMs?: number;
}

export interface JobView {
	job: JobSummary;
	items: JobItemPublic[];
	itemsPage: { matching: number; offset: number; limit: number; returned: number };
	nextAction?: string;
}

export interface BookmarkSummary {
	path: string;
	title: string;
	url: string;
	domain: string;
	type: string;
	folder: string;
	tags: string[];
	favorite: boolean;
	broken: boolean;
	hidden: boolean;
	created: string;
	modified: string;
	description: string;
}

export interface CaptureOverridesInput {
	[key: string]: unknown;
}

export type PreviewData = {
	url: string;
	duplicate: { match: "exact" | "normalized"; path: string; title: string } | null;
	draft: Record<string, unknown> | null;
	classification?: {
		confidence: number;
		newTags: string[];
		isNewFolder: boolean;
		overriddenFields: string[];
	};
	sameDomainCount?: number;
	imageCandidates?: string[];
	warnings: CaptureWarning[];
};

export interface PreparedJobItemInput {
	url: string;
	overrides?: CaptureOverrides;
	error?: ApiErrorShape;
}

export type HandlerRequest = {
	method: string;
	path: string;
	query?: Record<string, string | undefined>;
	headers?: Record<string, string | string[] | undefined>;
	body?: string;
	signal?: AbortSignal;
};

export type HandlerResponse = {
	status: number;
	headers: Record<string, string>;
	body: string;
};
