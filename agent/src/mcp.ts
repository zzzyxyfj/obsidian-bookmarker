import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { AgentClient } from "./client.js";
import { JobView } from "./jobs.js";
import {
	bookmarkPatchSchema,
	captureBookmarksInput,
	captureOverridesSchema,
	formatToolError,
	getJobInput,
	toolCancelJob,
	toolCaptureBookmark,
	toolCaptureBookmarks,
	toolDeleteBookmarks,
	toolDeleteTag,
	toolGetBookmarks,
	toolGetJob,
	toolGetTaxonomy,
	toolListBookmarks,
	toolListJobs,
	toolPreviewCapture,
	toolRenameTag,
	toolStatus,
	toolUpdateBookmarks,
} from "./tools.js";

const VERSION = "0.3.0";

const INSTRUCTIONS = [
	"These tools control the Bookmarker plugin running inside the user's Obsidian vault on this machine.",
	"Start with status and get_taxonomy; reuse existing folders and tags when organizing.",
	"For a batch of URLs, call capture_bookmarks once (up to 2000 items, single strings or {url, overrides}). It waits briefly; if the result is still running, follow nextAction and call get_job with the same jobId and waitMs 25000. Do not resubmit the same URLs.",
	"list_bookmarks may lag a few seconds behind disk (Obsidian metadata cache); trust the paths returned by capture results or use get_bookmarks for fresh reads.",
	"update_bookmarks, rename_tag, delete_tag and delete_bookmarks default to dry-run: inspect the preview, then call again with apply:true. delete_bookmarks moves notes into Bookmarker's Trash (restorable from the board's Trash view).",
	"Single-item capture_bookmark jobs jump ahead of batch items between items. If a job call was interrupted, list_jobs / get_job can recover it.",
	"Never invent vault paths; use paths returned by the tools.",
].join("\n");

export interface ToolResult {
	[key: string]: unknown;
	content: Array<{ type: "text"; text: string }>;
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
}

function success(data: unknown): ToolResult {
	const obj = (data && typeof data === "object" ? data : { value: data }) as Record<string, unknown>;
	return {
		content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
		structuredContent: obj,
	};
}

function failure(error: unknown): ToolResult {
	return {
		isError: true,
		content: [{ type: "text", text: formatToolError(error) }],
	};
}

function progressReporter(extra: unknown): ((view: JobView) => void) | undefined {
	const ex = extra as {
		_meta?: { progressToken?: string | number };
		sendNotification?: (notification: unknown) => Promise<void>;
	};
	const token = ex?._meta?.progressToken;
	if (token === undefined || typeof ex.sendNotification !== "function") return undefined;
	let lastSent = 0;
	let lastKey = "";
	return (view: JobView) => {
		const p = view.job.progress;
		const key = `${view.job.status}:${p.completed}:${p.current?.index ?? -1}`;
		if (key === lastKey) return;
		const now = Date.now();
		const terminal = ["completed", "completed_with_errors", "cancelled", "failed"].includes(view.job.status);
		if (!terminal && now - lastSent < 450) return;
		lastKey = key;
		lastSent = now;
		const message = `${p.completed}/${p.total} done (saved ${p.saved}, duplicates ${p.duplicates}, failed ${p.failed}) · ${view.job.status}`;
		void ex
			.sendNotification?.({
				method: "notifications/progress",
				params: { progressToken: token, progress: p.completed, total: p.total, message },
			})
			.catch(() => undefined);
	};
}

export function createBookmarkerMcpServer(client: AgentClient = new AgentClient()): McpServer {
	const server = new McpServer(
		{ name: "bookmarker", version: VERSION },
		{ instructions: INSTRUCTIONS },
	);

	server.registerTool(
		"status",
		{
			description:
				"Show Bookmarker plugin status: version, root folder, bookmark count, model provider/model (no keys), active job and queued job count, capability flags.",
			annotations: { readOnlyHint: true },
		},
		async () => {
			try {
				return success(await toolStatus(client));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"get_taxonomy",
		{
			description:
				"List existing bookmark category folders and bookmark tags with counts, so you can organize inside the existing taxonomy.",
			annotations: { readOnlyHint: true },
		},
		async () => {
			try {
				return success(await toolGetTaxonomy(client));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"list_bookmarks",
		{
			description:
				"Filter and paginate bookmark summaries. Hidden bookmarks are excluded unless hidden/includeHidden is set. Results come from Obsidian's metadata cache and can lag a few seconds behind disk.",
			inputSchema: {
				folder: z.string().optional().describe('Relative category folder; "" for root.'),
				tags: z.array(z.string()).optional(),
				tagMatch: z.enum(["any", "all"]).optional(),
				domain: z.string().optional(),
				type: z.string().optional(),
				favorite: z.boolean().optional(),
				broken: z.boolean().optional(),
				hidden: z.boolean().optional(),
				includeHidden: z.boolean().optional(),
				query: z.string().optional(),
				sort: z.enum(["created", "modified", "title", "path"]).optional(),
				order: z.enum(["asc", "desc"]).optional(),
				limit: z.number().int().min(1).max(500).optional(),
				offset: z.number().int().min(0).optional(),
			},
			annotations: { readOnlyHint: true },
		},
		async (args) => {
			try {
				return success(await toolListBookmarks(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"get_bookmarks",
		{
			description:
				"Read 1-100 bookmark notes directly from disk: full frontmatter plus body (body defaults to at most 4000 chars; set bodyMaxChars up to 20000 or body:false). No metadata-cache lag.",
			inputSchema: {
				paths: z.array(z.string()).min(1).max(100),
				body: z.boolean().optional(),
				bodyMaxChars: z.number().int().min(0).max(20000).optional(),
			},
			annotations: { readOnlyHint: true },
		},
		async (args) => {
			try {
				return success(await toolGetBookmarks(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"preview_capture",
		{
			description:
				"Preview capturing one URL without writing: fetches the page, runs the configured AI classifier (or heuristic), returns the proposed draft, duplicate info and cover candidates. Does not queue a job; exact duplicates return without fetching.",
			inputSchema: {
				url: z.string(),
				overrides: captureOverridesSchema.optional(),
			},
			annotations: { readOnlyHint: true, openWorldHint: true },
		},
		async (args) => {
			try {
				return success(await toolPreviewCapture(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"capture_bookmark",
		{
			description:
				"Save one URL as a bookmark (interactive single-item job, prioritized between batch items). Waits up to waitMs (default 25000). If unfinished, returns { jobId, status: queued|running|cancelling, progress, nextAction }; continue with get_job. Exact duplicates are always skipped; onDuplicate:'allow' only allows normalized duplicates. No review modal or auto-open.",
			inputSchema: {
				url: z.string(),
				overrides: captureOverridesSchema.optional(),
				onDuplicate: z.enum(["skip", "allow"]).optional(),
				waitMs: z.number().int().min(0).max(120000).optional(),
			},
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
		},
		async (args) => {
			try {
				return success(await toolCaptureBookmark(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"capture_bookmarks",
		{
			description:
				"Batch capture or preview 1-2000 URLs as a background job. items may be URL strings or {url, overrides}; top-level overrides are defaults, per-item overrides replace fields. Waits up to waitMs (default 25000) and sends progress notifications. If still running, call get_job with the returned jobId until terminal. The job keeps running even if this call is interrupted. Each item triggers one page fetch and possibly one model call. Inputs over 2000 items or ~1.8 MiB are rejected; split them into multiple calls.",
			inputSchema: captureBookmarksInput,
			annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
		},
		async (args, extra: unknown) => {
			try {
				const ex = extra as { signal?: AbortSignal };
				const data = await toolCaptureBookmarks(
					client,
					args as Parameters<typeof toolCaptureBookmarks>[1],
					progressReporter(extra),
					ex?.signal,
				);
				return success(data);
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"get_job",
		{
			description:
				"Get a capture/preview job's status, progress and filtered items. waitMs > 0 long-polls (in 5s slices) until terminal or timeout. filter: all | problems (failed+duplicate+cancelled) | pending | saved | previewed | duplicates | failed | cancelled. limit max 200.",
			inputSchema: getJobInput,
			annotations: { readOnlyHint: true },
		},
		async (args, extra: unknown) => {
			try {
				const ex = extra as { signal?: AbortSignal };
				const view = await toolGetJob(
					client,
					args as Parameters<typeof toolGetJob>[1],
					progressReporter(extra),
					ex?.signal,
				);
				return success(view);
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"list_jobs",
		{
			description:
				"List recent capture jobs (summaries, newest first). Useful after an Agent/bridge restart to recover a jobId.",
			inputSchema: { limit: z.number().int().min(1).max(50).optional() },
			annotations: { readOnlyHint: true },
		},
		async (args) => {
			try {
				return success(await toolListJobs(client, args));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"cancel_job",
		{
			description:
				"Cancel a queued or running capture job. Queued jobs cancel immediately; a running item stops at the next safe point (immediately if waiting for the write lock, after the current local write, or at the preparation budget). Returns the job summary; poll get_job for the final state.",
			inputSchema: { jobId: z.string().min(1) },
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		async (args) => {
			try {
				return success(await toolCancelJob(client, args));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"update_bookmarks",
		{
			description:
				"Update 1-200 bookmark notes' frontmatter (title, description, tags/addTags/removeTags, folder, type, favorite, hidden, broken, name). Defaults to dry-run with a per-item diff and modified timestamp; call again with apply:true to write. Body text and custom frontmatter are never changed. Pass expectedModified from the preview to reject overwriting manual edits. Duplicate paths are rejected.",
			inputSchema: {
				apply: z.boolean().optional(),
				changes: z
					.array(
						z
							.object({
								path: z.string(),
								expectedModified: z.string().optional(),
								patch: bookmarkPatchSchema,
							})
							.strict(),
					)
					.min(1)
					.max(200),
			},
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		async (args) => {
			try {
				return success(await toolUpdateBookmarks(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"rename_tag",
		{
			description:
				"Rename a tag across all bookmark notes (case-insensitive; merges into an existing target tag). Defaults to a dry-run preview; pass apply:true to write.",
			inputSchema: {
				oldTag: z.string(),
				newTag: z.string(),
				apply: z.boolean().optional(),
			},
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		async (args) => {
			try {
				return success(await toolRenameTag(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"delete_tag",
		{
			description:
				"Remove a tag from every bookmark note. Defaults to a dry-run preview; pass apply:true to write.",
			inputSchema: {
				tag: z.string(),
				apply: z.boolean().optional(),
			},
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		async (args) => {
			try {
				return success(await toolDeleteTag(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	server.registerTool(
		"delete_bookmarks",
		{
			description:
				"Move 1-200 bookmark notes into Bookmarker's Trash (restorable from the board's Trash view; covers stay until Trash is emptied). Defaults to a dry-run preview; pass apply:true to delete.",
			inputSchema: {
				paths: z.array(z.string()).min(1).max(200),
				apply: z.boolean().optional(),
			},
			annotations: { readOnlyHint: false, destructiveHint: true },
		},
		async (args) => {
			try {
				return success(await toolDeleteBookmarks(client, args as Record<string, unknown>));
			} catch (error) {
				return failure(error);
			}
		},
	);

	return server;
}

async function main(): Promise<void> {
	const server = createBookmarkerMcpServer();
	const transport = new StdioServerTransport();
	await server.connect(transport);
	process.stderr.write("[bookmarker-agent] MCP server ready on stdio\n");
}

const isEntry = process.argv[1] && /mcp\.(mjs|js|ts)$/.test(process.argv[1]);
if (isEntry) {
	main().catch((error) => {
		process.stderr.write(`[bookmarker-agent] fatal: ${formatToolError(error)}\n`);
		process.exit(1);
	});
}
