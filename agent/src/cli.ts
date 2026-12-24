import fs from "node:fs";
import { AgentApiError, AgentClient } from "./client.js";
import { loadConfig } from "./config.js";
import { JobView, isTerminalJob, jobSummaryCounts, waitForJob } from "./jobs.js";
import { HttpJobBody, PayloadLimitError, splitJobBodies } from "./submit.js";
import {
	formatToolError,
	toolCancelJob,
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

class CliUsageError extends Error {}

interface ParsedArgs {
	positionals: string[];
	flags: Map<string, string | boolean | string[]>;
}

function parseArgv(argv: string[]): ParsedArgs {
	const positionals: string[] = [];
	const flags = new Map<string, string | boolean | string[]>();
	const repeatable = new Set(["file", "tag"]);
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (!arg.startsWith("--")) {
			positionals.push(arg);
			continue;
		}
		const eq = arg.indexOf("=");
		const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
		let value: string | boolean;
		if (eq !== -1) value = arg.slice(eq + 1);
		else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) value = argv[++i];
		else value = true;
		if (repeatable.has(name)) {
			const prev = (flags.get(name) as string[] | undefined) ?? [];
			prev.push(String(value));
			flags.set(name, prev);
		} else {
			flags.set(name, value);
		}
	}
	return { positionals, flags };
}

function flagBool(flags: ParsedArgs["flags"], name: string): boolean {
	return flags.get(name) === true;
}

function flagStr(flags: ParsedArgs["flags"], name: string): string | undefined {
	const v = flags.get(name);
	return typeof v === "string" ? v : undefined;
}

function flagInt(flags: ParsedArgs["flags"], name: string): number | undefined {
	const raw = flagStr(flags, name);
	if (raw === undefined) return undefined;
	const n = Number(raw);
	if (!Number.isFinite(n)) throw new CliUsageError(`--${name} must be a number`);
	return n;
}

function flagList(flags: ParsedArgs["flags"], name: string): string[] | undefined {
	const v = flags.get(name);
	if (v === undefined) return undefined;
	if (Array.isArray(v)) return v;
	return typeof v === "string" ? [v] : [];
}

function readUrlFile(path: string): string[] {
	let text: string;
	try {
		text = fs.readFileSync(path, "utf8");
	} catch (error) {
		throw new CliUsageError(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
	}
	return text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith("#"));
}

function addTotals(totals: Record<string, number>, view: JobView): void {
	const c = jobSummaryCounts(view);
	totals.jobs = (totals.jobs ?? 0) + 1;
	for (const k of Object.keys(c)) totals[k] = (totals[k] ?? 0) + c[k];
}

async function run(argv: string[]): Promise<number> {
	const { positionals, flags } = parseArgv(argv);
	const json = flagBool(flags, "json");
	const command = positionals.shift();
	if (!command || command === "help" || flagBool(flags, "help")) {
		console.log(
			[
				"bookmarker-agent <command> [options]",
				"",
				"Commands:",
				"  status | taxonomy",
				"  list [--folder F] [--tag T]... [--query Q] [--hidden] [--limit N] [--offset N]",
				"  get <path...>",
				"  preview <url>",
				"  capture <url...> [--file urls.txt] [--folder F] [--tag T]... [--title T] [--preview] [--wait-ms N] [--no-wait]",
				"  update <plan.json> [--apply]",
				"  rename-tag <old> <new> [--apply]",
				"  delete-tag <tag> [--apply]",
				"  delete <path...> [--apply]",
				"  jobs [--limit N]",
				"  job <jobId> [--wait-ms N] [--filter F] [--offset N] [--limit N]",
				"  cancel-job <jobId>",
				"",
				"Env: BOOKMARKER_API_URL (default http://127.0.0.1:27125), BOOKMARKER_API_TOKEN (required).",
				"All commands accept --json. Token is never accepted as a command-line flag.",
			].join("\n"),
		);
		return 0;
	}
	const client = new AgentClient(loadConfig());

	const emit = (data: unknown, human: () => void) => {
		if (json) console.log(JSON.stringify(data, null, 2));
		else human();
	};

	switch (command) {
		case "status": {
			const data = (await toolStatus(client)) as Record<string, unknown>;
			emit(data, () => {
				const cl = data.classifier as { mode?: string; model?: string } | undefined;
				console.log(
					`Bookmarker ${data.pluginVersion} · root ${data.rootFolder} · ${data.bookmarkCount} bookmarks · classifier ${cl?.mode}/${cl?.model} · active job ${data.activeJob ? "yes" : "no"} · queued ${data.queuedJobs}`,
				);
			});
			return 0;
		}
		case "taxonomy": {
			const data = (await toolGetTaxonomy(client)) as {
				folders?: Array<{ path: string; count: number }>;
				tags?: Array<{ name: string; count: number }>;
			};
			emit(data, () => {
				console.log("Folders:");
				for (const f of data.folders ?? []) console.log(`  ${f.path || "(root)"} — ${f.count}`);
				console.log("Tags:");
				for (const t of data.tags ?? []) console.log(`  #${t.name} — ${t.count}`);
			});
			return 0;
		}
		case "list": {
			const args: Record<string, unknown> = {};
			const folder = flagStr(flags, "folder");
			if (folder !== undefined) args.folder = folder;
			const tags = flagList(flags, "tag") ?? (flagStr(flags, "tags")?.split(",") ?? undefined);
			if (tags) args.tags = tags;
			const query = flagStr(flags, "query");
			if (query !== undefined) args.query = query;
			if (flagBool(flags, "hidden")) args.hidden = true;
			if (flagBool(flags, "favorite")) args.favorite = true;
			if (flagBool(flags, "broken")) args.broken = true;
			const type = flagStr(flags, "type");
			if (type) args.type = type;
			const domain = flagStr(flags, "domain");
			if (domain) args.domain = domain;
			const limit = flagInt(flags, "limit");
			if (limit !== undefined) args.limit = limit;
			const offset = flagInt(flags, "offset");
			if (offset !== undefined) args.offset = offset;
			const data = (await toolListBookmarks(client, args)) as {
				total: number;
				items: Array<Record<string, unknown>>;
			};
			emit(data, () => {
				console.log(`${data.total} matching bookmark(s), showing ${data.items.length}:`);
				for (const it of data.items) {
					console.log(`  ${it.path}  [${it.folder || "root"}]  ${it.title}`);
				}
			});
			return 0;
		}
		case "get": {
			if (positionals.length === 0) throw new CliUsageError("get needs at least one path");
			const data = await toolGetBookmarks(client, { paths: positionals, body: true });
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return 0;
		}
		case "preview": {
			const url = positionals[0];
			if (!url) throw new CliUsageError("preview needs a URL");
			const data = await toolPreviewCapture(client, { url });
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return 0;
		}
		case "capture": {
			let urls = [...positionals];
			for (const file of flagList(flags, "file") ?? []) urls.push(...readUrlFile(file));
			if (urls.length === 0) throw new CliUsageError("capture needs URLs or --file urls.txt");
			const overrides: Record<string, unknown> = {};
			const folder = flagStr(flags, "folder");
			if (folder !== undefined) overrides.folder = folder;
			const title = flagStr(flags, "title");
			if (title !== undefined) overrides.title = title;
			const tags = flagList(flags, "tag");
			if (tags) overrides.tags = tags;
			const mode = flagBool(flags, "preview") ? "preview" : "capture";
			const waitMs = flagBool(flags, "no-wait") ? 0 : (flagInt(flags, "wait-ms") ?? 25000);
			if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 120000) {
				throw new CliUsageError("--wait-ms must be an integer between 0 and 120000");
			}
			let bodies: HttpJobBody[];
			try {
				bodies = splitJobBodies({
					mode,
					overrides,
					items: urls,
				});
			} catch (error) {
				if (error instanceof PayloadLimitError) throw new CliUsageError(error.message);
				throw error;
			}
			const results: Array<Record<string, unknown>> = [];
			const totals: Record<string, number> = {};
			let hadProblem = false;
			const deadline = Date.now() + waitMs;
			for (let i = 0; i < bodies.length; i++) {
				const body = bodies[i];
				const initial = await client.post<JobView>(
					"/v1/capture/jobs",
					{ ...body, waitMs: 0 },
					{ waitMs: 0 },
				);
				const remaining = flagBool(flags, "no-wait")
					? 0
					: Math.max(0, Math.min(120000, deadline - Date.now() || (bodies.length === 1 ? waitMs : 0)));
				let view: JobView;
				if (remaining > 0) {
					view = await waitForJob(client, initial.job.jobId, {
						waitMs: bodies.length === i + 1 && bodies.length > 1 ? Math.max(remaining, 25000) : remaining,
						initial,
						onProgress: (v) => {
							const p = v.job.progress;
							process.stderr.write(
								`[${p.completed}/${p.total}] saved ${p.saved}, duplicates ${p.duplicates}, failed ${p.failed} — ${v.job.status} (job ${v.job.jobId})\n`,
							);
						},
					});
				} else {
					view = initial;
				}
				addTotals(totals, view);
				const problemView = await client.get<JobView>(`/v1/jobs/${encodeURIComponent(view.job.jobId)}`, {
					query: { filter: "problems", limit: 100, waitMs: 0 },
					waitMs: 0,
				});
				if (!isTerminalJob(view) || view.job.progress.failed > 0 || view.job.status === "cancelled") {
					hadProblem = true;
				}
				results.push({
					jobId: view.job.jobId,
					status: view.job.status,
					summary: jobSummaryCounts(view),
					problems: problemView.items.slice(0, 50),
				});
			}
			const output = { totals, jobs: results };
			emit(output, () => {
				console.log(
					`Done: ${totals.total ?? 0} item(s) across ${totals.jobs ?? 0} job(s) — saved ${totals.saved ?? 0}, previewed ${totals.previewed ?? 0}, duplicates ${totals.duplicates ?? 0}, failed ${totals.failed ?? 0}, cancelled ${totals.cancelled ?? 0}`,
				);
				for (const job of results) {
					console.log(`  job ${job.jobId}: ${job.status}`);
					for (const p of (job.problems as Array<Record<string, unknown>>) ?? []) {
						const err = p.error as { code?: string; message?: string } | undefined;
						console.log(
							`    #${p.index} ${p.status} ${p.url}${err ? ` (${err.code}: ${err.message})` : ""}`,
						);
					}
				}
			});
			return hadProblem ? 1 : 0;
		}
		case "update": {
			const file = positionals[0];
			if (!file) throw new CliUsageError("update needs a JSON plan file");
			let parsed: unknown;
			try {
				parsed = JSON.parse(fs.readFileSync(file, "utf8"));
			} catch (error) {
				throw new CliUsageError(`Cannot read JSON plan ${file}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const changes = Array.isArray(parsed)
				? parsed
				: parsed && typeof parsed === "object" && Array.isArray((parsed as { changes?: unknown }).changes)
					? (parsed as { changes: unknown[] }).changes
					: null;
			if (!changes) throw new CliUsageError("plan must be a changes array or { changes: [...] }");
			const data = (await toolUpdateBookmarks(client, {
				changes,
				apply: flagBool(flags, "apply"),
			})) as { apply?: boolean; items?: Array<Record<string, unknown>>; summary?: Record<string, number> };
			const failed = data.items?.some((it) => it.ok === false) ?? false;
			emit(data, () => {
				console.log(
					`${data.apply ? "Applied" : "Preview"} — ${JSON.stringify(data.summary ?? {})}`,
				);
				for (const it of data.items ?? []) {
					console.log(
						it.ok
							? `  ${it.status}: ${it.path}${it.newPath && it.newPath !== it.path ? ` → ${it.newPath}` : ""}`
							: `  invalid: ${it.path} (${(it.error as { message?: string })?.message ?? "error"})`,
					);
				}
			});
			return failed ? 1 : 0;
		}
		case "rename-tag":
		case "delete-tag": {
			const apply = flagBool(flags, "apply");
			let data: Record<string, unknown>;
			if (command === "rename-tag") {
				const [oldTag, newTag] = positionals;
				if (!oldTag || !newTag) throw new CliUsageError("rename-tag needs <old> <new>");
				data = (await toolRenameTag(client, { oldTag, newTag, apply })) as Record<string, unknown>;
			} else {
				const [tag] = positionals;
				if (!tag) throw new CliUsageError("delete-tag needs <tag>");
				data = (await toolDeleteTag(client, { tag, apply })) as Record<string, unknown>;
			}
			const failed = Array.isArray(data.items) && data.items.some((it) => (it as { ok?: boolean }).ok === false);
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return failed ? 1 : 0;
		}
		case "delete": {
			if (positionals.length === 0) throw new CliUsageError("delete needs at least one path");
			const data = (await toolDeleteBookmarks(client, {
				paths: positionals,
				apply: flagBool(flags, "apply"),
			})) as Record<string, unknown>;
			const failed = Array.isArray(data.failed) && data.failed.length > 0;
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return failed ? 1 : 0;
		}
		case "jobs": {
			const data = await toolListJobs(client, { limit: flagInt(flags, "limit") });
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return 0;
		}
		case "job": {
			const jobId = positionals[0];
			if (!jobId) throw new CliUsageError("job needs a jobId");
			const waitMs = flagInt(flags, "wait-ms") ?? 0;
			const view = await toolGetJob(
				client,
				{
					jobId,
					waitMs,
					filter: flagStr(flags, "filter"),
					offset: flagInt(flags, "offset"),
					limit: flagInt(flags, "limit"),
				},
				(v) => {
					if (waitMs > 0) {
						const p = v.job.progress;
						process.stderr.write(`[${p.completed}/${p.total}] ${v.job.status}\n`);
					}
				},
			);
			const failed = view.job.progress.failed > 0 || view.job.status === "cancelled" || view.job.status === "failed";
			emit(view, () => console.log(JSON.stringify(view, null, 2)));
			return failed ? 1 : 0;
		}
		case "cancel-job": {
			const jobId = positionals[0];
			if (!jobId) throw new CliUsageError("cancel-job needs a jobId");
			const data = await toolCancelJob(client, { jobId });
			emit(data, () => console.log(JSON.stringify(data, null, 2)));
			return 0;
		}
		default:
			throw new CliUsageError(`Unknown command: ${command}. Run "bookmarker-agent help".`);
	}
}

async function main(): Promise<void> {
	try {
		const code = await run(process.argv.slice(2));
		process.exitCode = code;
	} catch (error) {
		if (error instanceof CliUsageError) {
			process.stderr.write(`Usage/config error: ${error.message}\n`);
			process.exitCode = 2;
		} else if (error instanceof PayloadLimitError) {
			process.stderr.write(`Input too large: ${error.message}\n`);
			process.exitCode = 2;
		} else if (error instanceof AgentApiError) {
			process.stderr.write(`${formatToolError(error)}\n`);
			process.exitCode = (error.status === 400 || error.status === 415 || error.status === 413) ? 2 : 3;
		} else {
			process.stderr.write(`${formatToolError(error)}\n`);
			process.exitCode = 3;
		}
	}
}

void main();
