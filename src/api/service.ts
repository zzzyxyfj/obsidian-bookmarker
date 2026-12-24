import {
	App,
	getFrontMatterInfo,
	Notice,
	normalizePath,
	parseYaml,
	TFile,
} from "obsidian";
import type BookmarkerPlugin from "../main";
import { t } from "../i18n";
import {
	API_CAPTURE_BUDGETS,
	CaptureOverrides,
	CaptureTimeoutError,
	commitCaptureDraft,
	prepareCapture,
	sanitizeInlineText,
} from "../capture-core";
import { loadBookmarks, BookmarkItem } from "../bookmark-data";
import { readTaxonomy } from "../taxonomy";
import { sanitizeFileName, sanitizeFolderPath, ensureFolder } from "../note-writer";
import { normalizeTags } from "../tags";
import { transformTagList } from "../tag-ops";
import {
	coverAsset,
	planDeletionCovers,
	trashBookmarks,
} from "../cover-gc";
import { isTimeoutError } from "../timeout";
import { normalizeUrl } from "../duplicates";
import { DuplicateIndex, buildDuplicateIndex } from "./duplicate-index";
import { CaptureJobManager, JobItemOutcome } from "./jobs";
import {
	ApiError,
	ApiErrorShape,
	BookmarkSummary,
	CaptureJob,
	CaptureJobItem,
	JobKind,
	JobView,
	PreviewData,
	PreparedJobItemInput,
} from "./types";
import {
	CurrentBookmarkFields,
	assertAllowedKeys,
	mergeCaptureOverrides,
	normalizedPathKey,
	planUpdate,
	queryIntInRange,
	requireObject,
	validateCaptureOverrides,
	validateFolder,
	validateName,
	validateOnDuplicate,
	validatePatch,
	validateTagList,
	validateTagName,
	validateTargetUrl,
	validateTitle,
	validateType,
	isRecord,
	MAX_DELETE_PATHS,
	MAX_GET_PATHS,
	MAX_IMPORT_ITEMS,
	MAX_UPDATE_CHANGES,
} from "./validate";

const TERMINAL_JOBS = new Set([
	"completed",
	"completed_with_errors",
	"cancelled",
	"failed",
]);
const JOB_FILTERS = new Set([
	"all",
	"problems",
	"pending",
	"saved",
	"previewed",
	"duplicates",
	"failed",
	"cancelled",
]);

function errShape(error: unknown): ApiErrorShape {
	if (error instanceof ApiError) {
		return { code: error.code, message: error.message };
	}
	if (isTimeoutError(error) || error instanceof CaptureTimeoutError) {
		const message = error instanceof Error ? error.message : "timeout";
		return { code: "timeout", message: message || "timeout" };
	}
	return {
		code: "internal_error",
		message: error instanceof Error ? error.message : String(error),
	};
}

function isTerminal(job: CaptureJob): boolean {
	return TERMINAL_JOBS.has(job.status);
}

function nextAction(jobId: string, status: string): string | undefined {
	if (TERMINAL_JOBS.has(status)) return undefined;
	return `Job is still running. Call get_job with jobId "${jobId}" and waitMs: 25000 until status is completed, completed_with_errors, cancelled, or failed.`;
}

function relFolderOf(file: TFile, rootFolder: string): string {
	const root = normalizePath(rootFolder);
	const prefix = `${root}/`;
	const parent = file.parent?.path ?? "";
	return parent.startsWith(prefix) ? parent.slice(prefix.length) : "";
}

function dedupeTags(tags: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const tag of tags) {
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	return out;
}

function summaryFromLoaded(item: BookmarkItem): BookmarkSummary {
	return {
		path: item.file.path,
		title: item.title,
		url: item.url,
		domain: item.domain,
		type: item.type,
		folder: item.folder,
		tags: normalizeTags(item.tags),
		favorite: item.favorite,
		broken: item.broken,
		hidden: item.hidden,
		created: item.created,
		modified: new Date(item.modified).toISOString(),
		description: item.description,
	};
}

function fieldsFromNote(
	file: TFile,
	fm: Record<string, unknown>,
	rootFolder: string,
): CurrentBookmarkFields {
	return {
		name: file.basename,
		title: typeof fm.title === "string" && fm.title.trim() ? fm.title : file.basename,
		description: typeof fm.description === "string" ? fm.description : "",
		tags: dedupeTags(normalizeTags(fm.tags)),
		folder: relFolderOf(file, rootFolder),
		type: typeof fm.type === "string" && fm.type ? fm.type : "link",
		favorite: fm.favorite === true,
		hidden: fm.hidden === true,
		broken: fm.broken === true,
	};
}

function overrideKeys(overrides?: CaptureOverrides): string[] {
	if (!overrides) return [];
	return Object.keys(overrides).filter(
		(k) => (overrides as Record<string, unknown>)[k] !== undefined,
	);
}

export class AgentApiService {
	private readonly app: App;
	private readonly plugin: BookmarkerPlugin;
	private readonly jobs: CaptureJobManager;
	private duplicateIndex: DuplicateIndex | null = null;
	private indexDirty = true;
	private indexBuilding: Promise<void> | null = null;
	private suppressEvents = 0;

	constructor(plugin: BookmarkerPlugin) {
		this.plugin = plugin;
		this.app = plugin.app;
		this.jobs = new CaptureJobManager({
			runItem: (item, job) => this.runCaptureItem(item, job),
			onJobStart: (job) => {
				if (job.lane === "batch") {
					new Notice(
						t("Bookmarker: Agent task started ({count} URLs)…", {
							count: job.items.length,
						}),
					);
				}
			},
			onJobEnd: (job) => {
				if (job.lane === "batch") {
					new Notice(
						t("Bookmarker: Agent task finished ({status}).", {
							status: job.status,
						}),
					);
				}
			},
		});
		this.registerVaultEvents();
	}

	private get settings() {
		return this.plugin.settings;
	}

	private registerVaultEvents(): void {
		const vault = this.app?.vault;
		if (typeof this.plugin.registerEvent !== "function" || typeof vault?.on !== "function") {
			return;
		}
		this.plugin.registerEvent(
			vault.on("create", (file) => this.onVaultPathChanged(file?.path)),
		);
		this.plugin.registerEvent(
			vault.on("delete", (file) => this.onVaultPathChanged(file?.path)),
		);
		this.plugin.registerEvent(
			vault.on("rename", (file, oldPath) => {
				this.onVaultPathChanged(file?.path);
				this.onVaultPathChanged(oldPath);
			}),
		);
	}

	private isUnderRoot(path: string | undefined): boolean {
		if (!path) return false;
		const root = normalizePath(this.settings.rootFolder);
		const prefix = `${root}/`;
		return path.startsWith(prefix);
	}

	private onVaultPathChanged(path: string | undefined): void {
		if (this.suppressEvents > 0) return;
		if (!this.isUnderRoot(path)) return;
		this.indexDirty = true;
	}

	private async withSuppressedEvents<T>(fn: () => Promise<T>): Promise<T> {
		this.suppressEvents++;
		try {
			return await fn();
		} finally {
			this.suppressEvents--;
		}
	}

	/** Rebuild the duplicate index directly from files when it is missing or marked dirty. */
	async ensureIndex(): Promise<DuplicateIndex> {
		for (;;) {
			if (this.duplicateIndex && !this.indexDirty) return this.duplicateIndex;
			if (this.indexBuilding) {
				await this.indexBuilding;
				continue;
			}
			this.indexBuilding = (async () => {
				const built = await buildDuplicateIndex(this.app, this.settings);
				this.duplicateIndex = built;
				this.indexDirty = false;
			})();
			try {
				await this.indexBuilding;
			} finally {
				this.indexBuilding = null;
			}
			// If an external event arrived during the build, loop and rebuild once more.
		}
	}

	private async indexIfReady(): Promise<DuplicateIndex | null> {
		return this.duplicateIndex && !this.indexDirty ? this.duplicateIndex : null;
	}

	private titleForPath(path: string): string {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (typeof fm?.title === "string" && fm.title.trim()) return fm.title;
			return file.basename;
		}
		return path.split("/").pop()?.replace(/\.md$/i, "") ?? path;
	}

	private async readBookmarkNote(
		rawPath: string,
	): Promise<{ file: TFile; frontmatter: Record<string, unknown>; body: string }> {
		if (typeof rawPath !== "string") {
			throw new ApiError("invalid_path", "path must be a string");
		}
		const trimmed = rawPath.trim();
		if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("\\")) {
			throw new ApiError("invalid_path", `invalid bookmark path: ${rawPath}`);
		}
		const path = normalizedPathKey(trimmed);
		if (path.split("/").some((seg) => seg === ".." || seg === ".") || !path.endsWith(".md")) {
			throw new ApiError("invalid_path", `invalid bookmark path: ${rawPath}`);
		}
		const root = normalizePath(this.settings.rootFolder);
		if (!path.startsWith(`${root}/`)) {
			throw new ApiError("invalid_path", `path is outside the bookmark root: ${rawPath}`);
		}
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			throw new ApiError("not_found", `bookmark note not found: ${path}`, 404);
		}
		if (file.extension.toLowerCase() !== "md") {
			throw new ApiError("invalid_path", `not a markdown note: ${path}`);
		}
		const content = await this.app.vault.read(file);
		const info = getFrontMatterInfo(content);
		if (!info.exists) throw new ApiError("not_bookmark", `note has no Bookmarker frontmatter: ${path}`);
		let fm: unknown;
		try {
			fm = parseYaml(info.frontmatter);
		} catch {
			throw new ApiError("not_bookmark", `note frontmatter could not be parsed: ${path}`);
		}
		if (!isRecord(fm) || fm.source !== "obsidian-bookmarker") {
			throw new ApiError("not_bookmark", `note is not a Bookmarker bookmark: ${path}`);
		}
		return { file, frontmatter: fm, body: content.slice(info.contentStart) };
	}

	private async scanBookmarkNotes(): Promise<
		Array<{ file: TFile; frontmatter: Record<string, unknown> }>
	> {
		const root = normalizePath(this.settings.rootFolder);
		const prefix = `${root}/`;
		const files = this.app.vault
			.getMarkdownFiles()
			.filter((f) => f.path.startsWith(prefix))
			.sort((a, b) => a.path.localeCompare(b.path));
		const out: Array<{ file: TFile; frontmatter: Record<string, unknown> }> = [];
		for (const file of files) {
			try {
				const content = await this.app.vault.read(file);
				const info = getFrontMatterInfo(content);
				if (!info.exists) continue;
				const fm = parseYaml(info.frontmatter) as unknown;
				if (isRecord(fm) && fm.source === "obsidian-bookmarker") {
					out.push({ file, frontmatter: fm });
				}
			} catch {
				// Skip unreadable notes; they cannot participate in tag edits.
			}
		}
		return out;
	}

	private audit(operation: string, details: Record<string, unknown>): void {
		try {
			console.warn("[bookmarker] agent audit", operation, JSON.stringify(details));
		} catch {
			// logging must never break an operation
		}
	}

	// --- status & reads ------------------------------------------------------

	getStatus(): Record<string, unknown> {
		const mode = this.settings.classifierMode;
		const model =
			mode === "claude"
				? this.settings.model || "claude"
				: mode === "openai"
					? this.settings.openaiModel || ""
					: "heuristic";
		const activeId = this.jobs.getActiveJobId();
		const active = activeId ? this.jobs.getJob(activeId) : null;
		const bookmarks = loadBookmarks(this.app, this.settings);
		return {
			apiVersion: 1,
			pluginVersion: this.plugin.manifest.version,
			rootFolder: this.settings.rootFolder,
			bookmarkCount: bookmarks.length,
			classifier: { mode, model },
			activeJob: active
				? {
						jobId: active.jobId,
						lane: active.lane,
						kind: active.kind,
						status: active.status,
						progress: this.jobs.progress(active),
					}
				: null,
			queuedJobs: this.jobs.getQueuedCount(),
			capabilities: {
				allowPrivateTargets: this.settings.agentApiAllowPrivateTargets !== false,
				previewCapture: true,
			},
		};
	}

	getTaxonomy(): Record<string, unknown> {
		const bookmarks = loadBookmarks(this.app, this.settings);
		const taxonomy = readTaxonomy(
			this.app,
			this.settings.rootFolder,
			this.settings.brokenFolderName,
		);
		const folderCounts = new Map<string, number>();
		folderCounts.set("", 0);
		for (const folder of taxonomy.folders) folderCounts.set(folder, 0);
		for (const bm of bookmarks) {
			folderCounts.set(bm.folder, (folderCounts.get(bm.folder) ?? 0) + 1);
		}
		const folders = [...folderCounts.entries()]
			.map(([path, count]) => ({ path, count }))
			.sort((a, b) => Number(a.path === "") - Number(b.path === "") || a.path.localeCompare(b.path));

		const tagCounts = new Map<string, Map<string, number>>();
		for (const bm of bookmarks) {
			for (const tag of normalizeTags(bm.tags)) {
				const key = tag.toLowerCase();
				let variants = tagCounts.get(key);
				if (!variants) {
					variants = new Map();
					tagCounts.set(key, variants);
				}
				variants.set(tag, (variants.get(tag) ?? 0) + 1);
			}
		}
		const tags = [...tagCounts.values()]
			.map((variants) => {
				let best = "";
				let bestCount = -1;
				let total = 0;
				for (const [name, count] of variants) {
					total += count;
					if (count > bestCount || (count === bestCount && name < best)) {
						best = name;
						bestCount = count;
					}
				}
				return { name: best, count: total };
			})
			.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
		return { folders, tags, bookmarkCount: bookmarks.length };
	}

	async listBookmarks(raw: unknown): Promise<Record<string, unknown>> {
		const obj = requireObject(raw);
		assertAllowedKeys(
			obj,
			[
				"folder",
				"tags",
				"tagMatch",
				"domain",
				"type",
				"favorite",
				"broken",
				"hidden",
				"includeHidden",
				"query",
				"sort",
				"order",
				"limit",
				"offset",
			],
			"list request",
		);
		const limit = obj.limit === undefined ? 50 : Number(obj.limit);
		if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
			throw new ApiError("invalid_request", "limit must be an integer between 1 and 500");
		}
		const offset = obj.offset === undefined ? 0 : Number(obj.offset);
		if (!Number.isInteger(offset) || offset < 0) {
			throw new ApiError("invalid_request", "offset must be an integer >= 0");
		}
		const folder = obj.folder === undefined ? undefined : validateFolder(obj.folder, this.settings);
		const tagsFilter =
			obj.tags === undefined ? undefined : validateTagList(obj.tags, "tags").map((t) => t.toLowerCase());
		const tagMatch = obj.tagMatch === "all" ? "all" : "any";
		if (obj.tagMatch !== undefined && obj.tagMatch !== "any" && obj.tagMatch !== "all") {
			throw new ApiError("invalid_request", 'tagMatch must be "any" or "all"');
		}
		for (const key of ["favorite", "broken", "hidden", "includeHidden"] as const) {
			if (obj[key] !== undefined && typeof obj[key] !== "boolean") {
				throw new ApiError("invalid_request", `${key} must be a boolean`);
			}
		}
		if (obj.type !== undefined && typeof obj.type !== "string") {
			throw new ApiError("invalid_request", "type must be a string");
		}
		if (obj.domain !== undefined && typeof obj.domain !== "string") {
			throw new ApiError("invalid_request", "domain must be a string");
		}
		if (obj.query !== undefined && typeof obj.query !== "string") {
			throw new ApiError("invalid_request", "query must be a string");
		}
		const includeHidden = obj.includeHidden === true;
		const hidden = obj.hidden as boolean | undefined;
		const domain = typeof obj.domain === "string" ? obj.domain.trim().toLowerCase().replace(/^www\./, "") : undefined;
		const type = typeof obj.type === "string" ? obj.type : undefined;
		const q = typeof obj.query === "string" ? obj.query.trim().toLowerCase() : "";
		const sort = obj.sort === undefined ? "created" : obj.sort;
		if (!["created", "modified", "title", "path"].includes(sort as string)) {
			throw new ApiError("invalid_request", "sort must be created, modified, title or path");
		}
		const order = obj.order === undefined ? (sort === "created" || sort === "modified" ? "desc" : "asc") : obj.order;
		if (order !== "asc" && order !== "desc") {
			throw new ApiError("invalid_request", 'order must be "asc" or "desc"');
		}

		const all = loadBookmarks(this.app, this.settings).map(summaryFromLoaded);
		const filtered = all.filter((bm) => {
			if (hidden !== undefined) {
				if (bm.hidden !== hidden) return false;
			} else if (!includeHidden && bm.hidden) {
				return false;
			}
			if (folder !== undefined && bm.folder !== folder) return false;
			if (tagsFilter && tagsFilter.length > 0) {
				const own = new Set(bm.tags.map((t) => t.toLowerCase()));
				const ok = tagMatch === "all" ? tagsFilter.every((t) => own.has(t)) : tagsFilter.some((t) => own.has(t));
				if (!ok) return false;
			}
			if (domain !== undefined && bm.domain.toLowerCase().replace(/^www\./, "") !== domain) return false;
			if (type !== undefined && bm.type !== type) return false;
			if (typeof obj.favorite === "boolean" && bm.favorite !== obj.favorite) return false;
			if (typeof obj.broken === "boolean" && bm.broken !== obj.broken) return false;
			if (q) {
				const hay = [bm.title, bm.description, bm.url, bm.domain, bm.folder, ...bm.tags]
					.join("\n")
					.toLowerCase();
				if (!hay.includes(q)) return false;
			}
			return true;
		});
		const dir = order === "asc" ? 1 : -1;
		filtered.sort((a, b) => {
			let cmp = 0;
			if (sort === "modified") cmp = a.modified.localeCompare(b.modified);
			else if (sort === "title") cmp = a.title.localeCompare(b.title);
			else if (sort === "path") cmp = a.path.localeCompare(b.path);
			else cmp = a.created.localeCompare(b.created);
			cmp *= dir;
			if (cmp !== 0) return cmp;
			return a.path.localeCompare(b.path);
		});
		const items = filtered.slice(offset, offset + limit);
		return { total: filtered.length, count: items.length, offset, items };
	}

	async getBookmarks(raw: unknown): Promise<Record<string, unknown>> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["paths", "body", "bodyMaxChars"], "get request");
		if (!Array.isArray(obj.paths) || obj.paths.length < 1 || obj.paths.length > MAX_GET_PATHS) {
			throw new ApiError("invalid_request", `paths must contain 1-${MAX_GET_PATHS} entries`);
		}
		const bodyWanted = obj.body !== false;
		if (obj.body !== undefined && typeof obj.body !== "boolean") {
			throw new ApiError("invalid_request", "body must be a boolean");
		}
		let maxChars = 4000;
		if (obj.bodyMaxChars !== undefined) {
			if (
				typeof obj.bodyMaxChars !== "number" ||
				!Number.isInteger(obj.bodyMaxChars) ||
				obj.bodyMaxChars < 0 ||
				obj.bodyMaxChars > 20000
			) {
				throw new ApiError("invalid_request", "bodyMaxChars must be an integer between 0 and 20000");
			}
			maxChars = obj.bodyMaxChars;
		}
		const results: Array<Record<string, unknown>> = [];
		for (const rawPath of obj.paths) {
			const pathLabel = typeof rawPath === "string" ? rawPath : String(rawPath ?? "");
			try {
				const note = await this.readBookmarkNote(rawPath as string);
				const entry: Record<string, unknown> = {
					path: note.file.path,
					ok: true,
					frontmatter: note.frontmatter,
				};
				if (bodyWanted) {
					const chars = Array.from(note.body);
					const truncated = chars.length > maxChars;
					entry.body = truncated ? chars.slice(0, maxChars).join("") : note.body;
					entry.bodyTruncated = truncated;
				}
				results.push(entry);
			} catch (error) {
				results.push({ path: pathLabel, ok: false, error: errShape(error) });
			}
		}
		return { results };
	}

	// --- capture -------------------------------------------------------------

	private duplicatePreview(hit: { path: string; match: "exact" | "normalized" }): {
		match: "exact" | "normalized";
		path: string;
		title: string;
	} {
		return { match: hit.match, path: hit.path, title: this.titleForPath(hit.path) };
	}

	async previewCapture(raw: unknown): Promise<PreviewData> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["url", "overrides"], "preview request");
		const url = validateTargetUrl(
			obj.url,
			this.settings.agentApiAllowPrivateTargets !== false,
		);
		const overrides = validateCaptureOverrides(obj.overrides, this.settings);
		const index = await this.ensureIndex();
		const exact = index.lookupExact(url);
		if (exact) {
			return {
				url,
				duplicate: this.duplicatePreview(exact),
				draft: null,
				warnings: [],
			};
		}
		let prepared;
		try {
			prepared = await prepareCapture(this.plugin, url, {
				overrides,
				budgets: API_CAPTURE_BUDGETS,
			});
		} catch (error) {
			if (isTimeoutError(error) || error instanceof CaptureTimeoutError) {
				const message = error instanceof Error ? error.message : "preview timed out";
				throw new ApiError("timeout", message || "preview timed out", 504);
			}
			throw new ApiError(
				"fetch_failed",
				error instanceof Error ? error.message : String(error),
				502,
			);
		}
		// Re-read lookup (index may have been updated while we fetched).
		const any = (await this.indexIfReady())?.lookupAny(url) ?? null;
		const duplicate = any ? this.duplicatePreview(any) : null;
		return {
			url,
			duplicate,
			draft: { ...prepared.draft },
			classification: {
				confidence: prepared.classification.confidence,
				newTags: prepared.classification.newTags,
				isNewFolder: prepared.classification.isNewFolder,
				overriddenFields: overrideKeys(overrides),
			},
			sameDomainCount: prepared.domainCount,
			imageCandidates: prepared.imageCandidates,
			warnings: prepared.warnings,
		};
	}

	private prepareSingleCapture(raw: unknown): {
		url: string;
		overrides: CaptureOverrides;
		onDuplicate: "skip" | "allow";
		waitMs: number;
	} {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["url", "overrides", "onDuplicate", "waitMs"], "capture request");
		const url = validateTargetUrl(
			obj.url,
			this.settings.agentApiAllowPrivateTargets !== false,
		);
		const overrides = validateCaptureOverrides(obj.overrides, this.settings);
		const onDuplicate = validateOnDuplicate(obj.onDuplicate);
		const waitMs =
			obj.waitMs === undefined
				? 25000
				: Number.isInteger(obj.waitMs) && (obj.waitMs as number) >= 0 && (obj.waitMs as number) <= 120000
					? (obj.waitMs as number)
					: (() => {
							throw new ApiError("invalid_request", "waitMs must be an integer between 0 and 120000");
						})();
		return { url, overrides, onDuplicate, waitMs };
	}

	async submitCapture(raw: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
		const req = this.prepareSingleCapture(raw);
		const job = this.jobs.createJob({
			mode: "capture",
			onDuplicate: req.onDuplicate,
			items: [{ url: req.url, overrides: req.overrides }],
		});
		await this.jobs.waitForTerminal(job.jobId, req.waitMs, signal);
		const current = this.jobs.getJob(job.jobId);
		if (!current) throw new ApiError("job_not_found", `job not found: ${job.jobId}`, 404);
		if (isTerminal(current)) {
			const item = current.items[0];
			if (item.status === "saved" && item.result) {
				return { ...item.result, status: "saved", jobId: current.jobId };
			}
			if (item.status === "duplicate" && item.result) {
				const r = item.result;
				return {
					jobId: current.jobId,
					status: "duplicate",
					match: r.match,
					existingPath: r.existingPath,
					existingTitle: r.existingTitle,
				};
			}
			if (item.status === "cancelled") return { jobId: current.jobId, status: "cancelled" };
			return {
				jobId: current.jobId,
				status: "failed",
				error: item.error ?? { code: "internal_error", message: "capture failed" },
			};
		}
		return {
			jobId: current.jobId,
			status: current.status,
			progress: this.jobs.progress(current),
			nextAction: nextAction(current.jobId, current.status),
		};
	}

	private duplicateOutcome(
		job: CaptureJob,
		match: "exact" | "normalized",
		existingPath: string,
	): JobItemOutcome {
		return {
			status: "duplicate",
			result: {
				match,
				existingPath,
				existingTitle: this.titleForPath(existingPath),
				inBatch: job.savedPaths.has(existingPath),
			},
		};
	}

	private async runCaptureItem(item: CaptureJobItem, job: CaptureJob): Promise<JobItemOutcome> {
		const kind = job.kind;
		const onDuplicate = job.options.onDuplicate;
		try {
			const index = await this.ensureIndex();
			if (job.cancelRequested) return { status: "cancelled" };
			const exact = index.lookupExact(item.url);
			if (exact) return this.duplicateOutcome(job, "exact", exact.path);
			const preAny = index.lookupAny(item.url);
			if (kind === "capture" && preAny && onDuplicate !== "allow") {
				return this.duplicateOutcome(job, preAny.match, preAny.path);
			}
			const prepared = await prepareCapture(this.plugin, item.url, {
				overrides: item.overrides,
				budgets: API_CAPTURE_BUDGETS,
			});
			if (kind === "preview") {
				const any = (await this.indexIfReady())?.lookupAny(item.url) ?? null;
				return {
					status: "previewed",
					result: {
						url: item.url,
						duplicate: any
							? { match: any.match, path: any.path, title: this.titleForPath(any.path) }
							: null,
						draft: { ...prepared.draft },
						classification: {
							confidence: prepared.classification.confidence,
							newTags: prepared.classification.newTags,
							isNewFolder: prepared.classification.isNewFolder,
							overriddenFields: overrideKeys(item.overrides),
						},
						sameDomainCount: prepared.domainCount,
						imageCandidates: prepared.imageCandidates,
						warnings: prepared.warnings,
					},
				};
			}
			if (job.cancelRequested) return { status: "cancelled" };

			const committed = await this.plugin.runWriteExclusive(async (): Promise<JobItemOutcome> => {
				if (job.cancelRequested) return { status: "cancelled" };
				const idx = await this.ensureIndex();
				const ex = idx.lookupExact(item.url);
				if (ex) return this.duplicateOutcome(job, "exact", ex.path);
				const norm = idx.lookupAny(item.url);
				if (norm && norm.match === "normalized" && onDuplicate !== "allow") {
					return this.duplicateOutcome(job, "normalized", norm.path);
				}
				const saved = await this.withSuppressedEvents(() =>
					commitCaptureDraft(this.plugin, prepared.draft, { wayback: "paced" }),
				);
				idx.register(item.url, saved.path);
				return {
					status: "saved",
					result: {
						status: "saved",
						jobId: job.jobId,
						path: saved.path,
						title: prepared.draft.title,
						url: item.url,
						folder: prepared.draft.folder,
						tags: prepared.draft.tags,
						duplicateOf: norm && norm.match === "normalized" ? norm.path : null,
						warnings: prepared.warnings,
					},
				};
			});
			return committed;
		} catch (error) {
			if (isTimeoutError(error) || error instanceof CaptureTimeoutError) {
				const message = error instanceof Error ? error.message : "timeout";
				return { status: "failed", error: { code: "timeout", message: message || "timeout" } };
			}
			if (error instanceof ApiError) {
				return { status: "failed", error: { code: error.code, message: error.message } };
			}
			return { status: "failed", error: errShape(error) };
		}
	}

	async createCaptureJob(raw: unknown, signal?: AbortSignal): Promise<JobView> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["mode", "onDuplicate", "overrides", "items", "waitMs"], "job request");
		const mode: JobKind = obj.mode === undefined ? "capture" : obj.mode === "capture" || obj.mode === "preview" ? obj.mode : (() => {
			throw new ApiError("invalid_request", 'mode must be "capture" or "preview"');
		})();
		const onDuplicate = validateOnDuplicate(obj.onDuplicate);
		const shared = validateCaptureOverrides(obj.overrides, this.settings);
		if (!Array.isArray(obj.items) || obj.items.length < 1 || obj.items.length > MAX_IMPORT_ITEMS) {
			throw new ApiError("invalid_request", `items must contain 1-${MAX_IMPORT_ITEMS} entries`);
		}
		const waitMs = obj.waitMs === undefined ? 25000 : obj.waitMs;
		if (!Number.isInteger(waitMs) || (waitMs as number) < 0 || (waitMs as number) > 120000) {
			throw new ApiError("invalid_request", "waitMs must be an integer between 0 and 120000");
		}
		const allowPrivate = this.settings.agentApiAllowPrivateTargets !== false;
		const prepared: PreparedJobItemInput[] = [];
		for (const entry of obj.items) {
			if (!isRecord(entry)) {
				prepared.push({ url: "", error: { code: "invalid_field", message: "item must be an object" } });
				continue;
			}
			const rawUrl = typeof entry.url === "string" ? entry.url : "";
			try {
				assertAllowedKeys(entry, ["url", "overrides"], "item");
				const url = validateTargetUrl(entry.url, allowPrivate);
				const itemOverrides = validateCaptureOverrides(entry.overrides, this.settings);
				prepared.push({ url, overrides: mergeCaptureOverrides(shared, itemOverrides) });
			} catch (error) {
				prepared.push({ url: rawUrl, error: errShape(error) });
			}
		}
		const job = this.jobs.createJob({ mode, onDuplicate, items: prepared });
		await this.jobs.waitForTerminal(job.jobId, waitMs as number, signal);
		return this.buildJobView(job.jobId, { filter: "all", offset: 0, limit: 50 });
	}

	private parseJobQuery(query: Record<string, string | undefined>, waitAllowed = true): {
		filter: string;
		offset: number;
		limit: number;
		waitMs: number;
	} {
		for (const key of Object.keys(query)) {
			if (!["filter", "offset", "limit", ...(waitAllowed ? ["waitMs"] : [])].includes(key)) {
				throw new ApiError("invalid_request", `unknown query parameter: ${key}`);
			}
		}
		const filter = query.filter || "all";
		if (!JOB_FILTERS.has(filter)) {
			throw new ApiError("invalid_request", `unknown job filter: ${filter}`);
		}
		return {
			filter,
			offset: queryIntInRange(query.offset, "offset", 0, 1_000_000_000, 0),
			limit: queryIntInRange(query.limit, "limit", 1, 200, 50),
			waitMs: queryIntInRange(query.waitMs, "waitMs", 0, 120000, 0),
		};
	}

	private buildJobView(
		jobId: string,
		query: { filter: string; offset: number; limit: number },
	): JobView {
		const job = this.jobs.requireJob(jobId);
		const view = this.jobs.view(job, query, nextAction(jobId, job.status));
		return view;
	}

	async getJob(
		jobId: string,
		rawQuery: Record<string, string | undefined>,
		signal?: AbortSignal,
	): Promise<JobView> {
		const query = this.parseJobQuery(rawQuery);
		this.jobs.requireJob(jobId);
		if (query.waitMs > 0) {
			await this.jobs.waitForChange(jobId, query.waitMs, signal);
		}
		return this.buildJobView(jobId, query);
	}

	listJobs(rawQuery: Record<string, string | undefined>): Record<string, unknown> {
		for (const key of Object.keys(rawQuery)) {
			if (key !== "limit") throw new ApiError("invalid_request", `unknown query parameter: ${key}`);
		}
		const limit = queryIntInRange(rawQuery.limit, "limit", 1, 50, 20);
		return { jobs: this.jobs.listJobs(limit) };
	}

	cancelJob(jobId: string): Record<string, unknown> {
		return { ...this.jobs.cancel(jobId) };
	}

	// --- update / tags / delete ---------------------------------------------

	private async computeTargetPath(
		file: TFile,
		folder: string,
		name: string,
	): Promise<{ path: string; dir: string }> {
		const root = normalizePath(this.settings.rootFolder);
		const rel = sanitizeFolderPath(folder);
		const dir = rel ? normalizePath(`${root}/${rel}`) : root;
		const base = sanitizeFileName(name).slice(0, 100).trim() || "Bookmark";
		let candidate = base;
		let n = 1;
		for (;;) {
			const target = normalizePath(`${dir}/${candidate}.md`);
			if (target === file.path || !this.app.vault.getAbstractFileByPath(target)) {
				return { path: target, dir };
			}
			candidate = `${base} ${n++}`;
		}
	}

	async updateBookmarks(raw: unknown): Promise<Record<string, unknown>> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["apply", "changes"], "update request");
		const apply = obj.apply === true;
		if (obj.apply !== undefined && typeof obj.apply !== "boolean") {
			throw new ApiError("invalid_request", "apply must be a boolean");
		}
		if (!Array.isArray(obj.changes) || obj.changes.length < 1 || obj.changes.length > MAX_UPDATE_CHANGES) {
			throw new ApiError("invalid_request", `changes must contain 1-${MAX_UPDATE_CHANGES} entries`);
		}
		const seenPaths = new Set<string>();
		const preparedChanges: Array<{
			rawPath: string;
			expectedModified?: number;
			patchRaw: unknown;
			expectedModifiedValid: boolean;
		}> = [];
		for (const change of obj.changes) {
			if (!isRecord(change) || typeof change.path !== "string") {
				throw new ApiError("invalid_request", "each change needs a string path");
			}
			assertAllowedKeys(change, ["path", "expectedModified", "patch"], "change");
			const key = normalizedPathKey(change.path);
			if (seenPaths.has(key)) {
				throw new ApiError("invalid_request", `duplicate path in changes: ${change.path}`);
			}
			seenPaths.add(key);
			let expectedModified: number | undefined;
			let expectedModifiedValid = true;
			if (change.expectedModified !== undefined) {
				if (typeof change.expectedModified !== "string") {
					expectedModifiedValid = false;
				} else {
					const t = Date.parse(change.expectedModified);
					if (!Number.isFinite(t)) expectedModifiedValid = false;
					else expectedModified = t;
				}
			}
			preparedChanges.push({
				rawPath: change.path,
				expectedModified,
				patchRaw: change.patch,
				expectedModifiedValid,
			});
		}

		const run = async (): Promise<Record<string, unknown>> => {
			const results: Array<Record<string, unknown>> = [];
			let succeeded = 0;
			let failed = 0;
			let unchanged = 0;
			for (const change of preparedChanges) {
				try {
					if (!change.expectedModifiedValid) {
						throw new ApiError("invalid_field", "expectedModified must be an ISO 8601 timestamp");
					}
					const note = await this.readBookmarkNote(change.rawPath);
					if (apply && change.expectedModified !== undefined) {
						if (note.file.stat.mtime > change.expectedModified) {
							throw new ApiError(
								"conflict",
								`file was modified after expectedModified: ${note.file.path}`,
								409,
							);
						}
					}
					const patch = validatePatch(change.patchRaw, this.settings);
					const previous = fieldsFromNote(note.file, note.frontmatter, this.settings.rootFolder);
					const planned = planUpdate(previous, patch);
					const nextFolder = planned.next.folder;
					const nextName = planned.next.name;
					const target =
						patch.folder !== undefined || patch.name !== undefined
							? await this.computeTargetPath(note.file, nextFolder, nextName)
							: { path: note.file.path, dir: note.file.parent?.path ?? "" };
					const hasChanges = Object.keys(planned.changes).length > 0;
					const pathChanges = target.path !== note.file.path;
					if (!hasChanges && !pathChanges) {
						unchanged++;
						results.push({
							ok: true,
							status: "unchanged",
							path: note.file.path,
							modified: new Date(note.file.stat.mtime).toISOString(),
							changes: {},
							newPath: note.file.path,
						});
						continue;
					}
					if (!apply) {
						results.push({
							ok: true,
							status: "valid",
							path: note.file.path,
							modified: new Date(note.file.stat.mtime).toISOString(),
							changes: planned.changes,
							newPath: target.path,
						});
						continue;
					}
					// Apply frontmatter changes only for keys present in patch.
					const fieldKeys: Array<keyof CurrentBookmarkFields> = [
						"title",
						"description",
						"tags",
						"type",
						"favorite",
						"hidden",
						"broken",
					];
					const changedFrontmatter = fieldKeys.filter((k) => k in planned.changes);
					if (changedFrontmatter.length > 0) {
						await this.app.fileManager.processFrontMatter(note.file, (fm: Record<string, unknown>) => {
							for (const key of changedFrontmatter) {
								fm[key] = planned.next[key];
							}
						});
					}
					let newPath = note.file.path;
					if (pathChanges) {
						await ensureFolder(this.app, target.dir);
						await this.withSuppressedEvents(async () => {
							await this.app.fileManager.renameFile(note.file, target.path);
						});
						this.duplicateIndex?.movePath(note.file.path, target.path);
						newPath = target.path;
					}
					succeeded++;
					results.push({
						ok: true,
						status: "applied",
						path: note.file.path,
						newPath,
						applied: planned.changes,
					});
				} catch (error) {
					failed++;
					results.push({
						ok: false,
						status: "invalid",
						path: change.rawPath,
						error: errShape(error),
					});
				}
			}
			if (apply) {
				this.audit("update.apply", { total: preparedChanges.length, succeeded, failed, unchanged });
			}
			return {
				apply,
				total: preparedChanges.length,
				items: results,
				summary: apply
					? { succeeded, failed, unchanged }
					: {
							valid: results.filter((r) => r.status === "valid").length,
							unchanged,
							invalid: failed,
						},
			};
		};
		if (apply) return this.plugin.runWriteExclusive(run);
		return run();
	}

	private async runTagChange(
		raw: unknown,
		mode: "rename" | "delete",
	): Promise<Record<string, unknown>> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, mode === "rename" ? ["oldTag", "newTag", "apply"] : ["tag", "apply"], `${mode} request`);
		const apply = obj.apply === true;
		if (obj.apply !== undefined && typeof obj.apply !== "boolean") {
			throw new ApiError("invalid_request", "apply must be a boolean");
		}
		const oldTag = validateTagName(mode === "rename" ? obj.oldTag : obj.tag, mode === "rename" ? "oldTag" : "tag");
		const newTag = mode === "rename" ? validateTagName(obj.newTag, "newTag") : null;
		const replacement = newTag;
		const oldLower = oldTag.toLowerCase();
		const newLower = replacement ? replacement.toLowerCase() : null;
		const notes = await this.scanBookmarkNotes();
		const allTagsLower = new Set<string>();
		for (const note of notes) {
			for (const tag of normalizeTags(note.frontmatter.tags)) allTagsLower.add(tag.toLowerCase());
		}
		const warnings: ApiErrorShape[] = [];
		if (mode === "rename" && newLower && newLower !== oldLower && allTagsLower.has(newLower)) {
			warnings.push({
				code: "merge",
				message: `Tag "${replacement}" already exists; renamed tags will merge into it.`,
			});
		}
		const affected: Array<{
			file: TFile;
			path: string;
			title: string;
			tagsFrom: string[];
			tagsTo: string[];
		}> = [];
		for (const note of notes) {
			const tags = dedupeTags(normalizeTags(note.frontmatter.tags));
			if (!tags.some((tag) => tag.toLowerCase() === oldLower)) continue;
			const tagsTo = transformsTagList(tags, oldTag, replacement);
			affected.push({
				file: note.file,
				path: note.file.path,
				title:
					typeof note.frontmatter.title === "string" && note.frontmatter.title.trim()
						? note.frontmatter.title
						: note.file.basename,
				tagsFrom: tags,
				tagsTo,
			});
		}

		const preview = (): Record<string, unknown> => {
			const base: Record<string, unknown> = {
				apply: false,
				[mode === "rename" ? "oldTag" : "tag"]: oldTag,
				...(mode === "rename" ? { newTag } : {}),
				count: affected.length,
				items: affected.map((a) => ({
					path: a.path,
					title: a.title,
					tagsFrom: a.tagsFrom,
					tagsTo: a.tagsTo,
				})),
				warnings,
			};
			return base;
		};
		if (!apply) return preview();

		return this.plugin.runWriteExclusive(async () => {
			const results: Array<Record<string, unknown>> = [];
			let changed = 0;
			for (const a of affected) {
				try {
					await this.app.fileManager.processFrontMatter(a.file, (fm: Record<string, unknown>) => {
						fm.tags = a.tagsTo;
					});
					changed++;
					results.push({ path: a.path, ok: true, tagsFrom: a.tagsFrom, tagsTo: a.tagsTo });
				} catch (error) {
					results.push({ path: a.path, ok: false, error: errShape(error) });
				}
			}
			this.audit(mode === "rename" ? "tag.rename.apply" : "tag.delete.apply", {
				tag: oldTag,
				...(newTag ? { newTag } : {}),
				changed,
				failed: affected.length - changed,
			});
			return {
				apply: true,
				...(mode === "rename" ? { oldTag, newTag } : { tag: oldTag }),
				changed,
				items: results,
				warnings,
			};
		});
	}

	async renameTag(raw: unknown): Promise<Record<string, unknown>> {
		return this.runTagChange(raw, "rename");
	}

	async deleteTag(raw: unknown): Promise<Record<string, unknown>> {
		return this.runTagChange(raw, "delete");
	}

	async deleteBookmarks(raw: unknown): Promise<Record<string, unknown>> {
		const obj = requireObject(raw);
		assertAllowedKeys(obj, ["paths", "apply"], "delete request");
		const apply = obj.apply === true;
		if (obj.apply !== undefined && typeof obj.apply !== "boolean") {
			throw new ApiError("invalid_request", "apply must be a boolean");
		}
		if (!Array.isArray(obj.paths) || obj.paths.length < 1 || obj.paths.length > MAX_DELETE_PATHS) {
			throw new ApiError("invalid_request", `paths must contain 1-${MAX_DELETE_PATHS} entries`);
		}
		const seen = new Set<string>();
		for (const p of obj.paths) {
			if (typeof p !== "string") throw new ApiError("invalid_request", "paths must be strings");
			const key = normalizedPathKey(p);
			if (seen.has(key)) throw new ApiError("invalid_request", `duplicate path: ${p}`);
			seen.add(key);
		}
		const rawPaths = obj.paths as string[];

		const preview = async (): Promise<Record<string, unknown>> => {
			const items: Array<Record<string, unknown>> = [];
			const valid: Array<{
				index: number;
				file: TFile;
				title: string;
				url: string;
				folder: string;
				cover: string | null;
			}> = [];
			for (let i = 0; i < rawPaths.length; i++) {
				try {
					const note = await this.readBookmarkNote(rawPaths[i]);
					const cover = coverAsset(this.app, note.file);
					valid.push({
						index: i,
						file: note.file,
						title: typeof note.frontmatter.title === "string" ? note.frontmatter.title : note.file.basename,
						url: typeof note.frontmatter.url === "string" ? note.frontmatter.url : "",
						folder: relFolderOf(note.file, this.settings.rootFolder),
						cover: cover?.path ?? null,
					});
				} catch (error) {
					items.push({ path: rawPaths[i], ok: false, error: errShape(error) });
				}
			}
			const covers = valid.length
				? planDeletionCovers(this.app, this.settings, valid.map((v) => v.file))
				: [];
			const coverSet = new Set(covers.map((c) => c.path));
			for (const v of valid) {
				items[v.index] = {
					path: v.file.path,
					ok: true,
					title: v.title,
					url: v.url,
					folder: v.folder,
					coversToRemove: v.cover && coverSet.has(v.cover) ? [v.cover] : [],
				};
			}
			const flat = items.filter(Boolean);
			return {
				apply: false,
				items: flat,
				summary: {
					valid: valid.length,
					invalid: flat.length - valid.length,
					coversToRemove: covers.length,
				},
			};
		};
		if (!apply) return preview();

		return this.plugin.runWriteExclusive(async () => {
			const validFiles: TFile[] = [];
			const validInfo = new Map<string, { title: string }>();
			const failed: Array<Record<string, unknown>> = [];
			for (const rawPath of rawPaths) {
				try {
					const note = await this.readBookmarkNote(rawPath);
					validFiles.push(note.file);
					validInfo.set(note.file.path, {
						title:
							typeof note.frontmatter.title === "string"
								? note.frontmatter.title
								: note.file.basename,
					});
				} catch (error) {
					failed.push({ path: rawPath, error: errShape(error) });
				}
			}
			if (validFiles.length === 0) {
				this.audit("delete.apply", { trashed: 0, failed: failed.length, coversRemoved: 0 });
				return { apply: true, trashed: [], failed, coversRemoved: [] };
			}
			const result = await this.withSuppressedEvents(() =>
				trashBookmarks(this.plugin, validFiles),
			);
			const idx = await this.indexIfReady();
			for (const p of result.trashedPaths) idx?.removePath(p);
			const failedSet = new Set(result.failedPaths);
			for (const p of result.failedPaths) {
				failed.push({
					path: p,
					error: { code: "trash_failed", message: "could not move note to trash" },
				});
			}
			const trashed = result.trashedPaths.map((p) => ({
				path: p,
				title: validInfo.get(p)?.title ?? "",
			}));
			void failedSet;
			this.audit("delete.apply", {
				trashed: trashed.length,
				failed: failed.length,
				coversRemoved: result.coversRemovedPaths.length,
			});
			return {
				apply: true,
				trashed,
				failed,
				coversRemoved: result.coversRemovedPaths,
			};
		});
	}

	shutdown(): void {
		this.jobs.shutdown();
	}
}

/** Local alias kept so the tag service logic can be unit-tested via tag-ops. */
function transformsTagList(tags: string[], oldTag: string, replacement: string | null): string[] {
	return transformTagList(tags, oldTag, replacement);
}

// Re-export helpers used by tests without pulling service internals.
export { validateName, validateType, validateTitle, sanitizeInlineText, normalizeUrl };
