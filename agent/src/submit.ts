export const MAX_JOB_ITEMS = 2000;
/** Leave headroom below the server's 2 MiB body cap for JSON-encoding differences. */
export const MAX_JOB_BYTES = 1_800_000;

export interface CaptureJobItemInput {
	url: string;
	overrides?: Record<string, unknown>;
}

export type McpCaptureItem = string | CaptureJobItemInput;

export interface JobRequestInput {
	mode?: "capture" | "preview";
	onDuplicate?: "skip" | "allow";
	overrides?: Record<string, unknown>;
	items: McpCaptureItem[];
}

export interface HttpJobBody {
	mode: "capture" | "preview";
	onDuplicate: "skip" | "allow";
	overrides?: Record<string, unknown>;
	items: CaptureJobItemInput[];
}

export class PayloadLimitError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PayloadLimitError";
	}
}

export function normalizeItems(items: McpCaptureItem[]): CaptureJobItemInput[] {
	return items.map((item) =>
		typeof item === "string"
			? { url: item }
			: item.overrides
				? { url: item.url, overrides: item.overrides }
				: { url: item.url },
	);
}

function bodyBytes(body: HttpJobBody): number {
	return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

/**
 * Split a logical capture request into HTTP job bodies that each satisfy
 * 1..2000 items and <= ~1.8 MiB serialized size. Shared by CLI (auto-split)
 * and MCP (which rejects >1 chunk with an actionable error).
 */
export function splitJobBodies(input: JobRequestInput): HttpJobBody[] {
	const mode = input.mode ?? "capture";
	const onDuplicate = input.onDuplicate ?? "skip";
	const items = normalizeItems(input.items);
	if (items.length === 0) {
		throw new PayloadLimitError("At least one URL is required.");
	}
	const chunks: HttpJobBody[] = [];
	let current: CaptureJobItemInput[] = [];
	const makeBody = (chunk: CaptureJobItemInput[]): HttpJobBody => {
		const body: HttpJobBody = { mode, onDuplicate, items: chunk };
		if (input.overrides && Object.keys(input.overrides).length > 0) {
			body.overrides = input.overrides;
		}
		return body;
	};
	const flush = () => {
		if (current.length === 0) return;
		chunks.push(makeBody(current));
		current = [];
	};
	for (const item of items) {
		const candidate = [...current, item];
		const fits =
			candidate.length <= MAX_JOB_ITEMS && bodyBytes(makeBody(candidate)) <= MAX_JOB_BYTES;
		if (fits) {
			current = candidate;
			continue;
		}
		if (current.length === 0) {
			throw new PayloadLimitError(
				`This item alone exceeds the job size limit (~1.8 MiB). Shorten its overrides or remove large fields.`,
			);
		}
		flush();
		if (bodyBytes(makeBody([item])) > MAX_JOB_BYTES) {
			throw new PayloadLimitError(
				`An item exceeds the job size limit (~1.8 MiB). Shorten its overrides or remove large fields.`,
			);
		}
		current = [item];
	}
	flush();
	return chunks;
}

/** MCP tools accept at most one job per call (<=2000 items and <=~1.8 MiB). */
export function singleJobBody(input: JobRequestInput): HttpJobBody {
	const chunks = splitJobBodies(input);
	if (chunks.length > 1) {
		throw new PayloadLimitError(
			`Too many URLs for one job (max ${MAX_JOB_ITEMS} items and about 1.8 MiB per request). Split the URLs into multiple capture_bookmarks calls.`,
		);
	}
	return chunks[0];
}
