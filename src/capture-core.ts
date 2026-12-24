import { TFile } from "obsidian";
import type BookmarkerPlugin from "./main";
import { fallbackMetadataFromUrl, fetchHtml, parseMetadata } from "./metadata";
import { sanitizeFileName, sanitizeFolderPath, writeBookmarkNote } from "./note-writer";
import { fetchScreenshot, resolveFaviconUrl } from "./image";
import { triggerWaybackSnapshot } from "./archive";
import { classifyBookmark } from "./classifier";
import { readTaxonomy } from "./taxonomy";
import { countSameDomain } from "./duplicates";
import { BookmarkDraft, ClassificationResult, PageMetadata, Taxonomy } from "./types";
import { isTimeoutError, withTimeout } from "./timeout";
import { isSafeRemoteUrl } from "./url-safety";
import { normalizeTags } from "./tags";

/** Canonical bookmark type values accepted by the API. */
export const BOOKMARK_TYPES = ["article", "video", "image", "document", "audio", "link"] as const;

/** Explicit values an API caller may override on top of the AI proposal. */
export interface CaptureOverrides {
	title?: string;
	name?: string;
	description?: string;
	tags?: string[];
	folder?: string;
	type?: string;
	favorite?: boolean;
}

export interface CaptureBudgets {
	fetchMs: number;
	classifyMs: number;
	screenshotMs: number;
	totalMs: number;
}

export const API_CAPTURE_BUDGETS: CaptureBudgets = {
	fetchMs: 20_000,
	classifyMs: 60_000,
	screenshotMs: 15_000,
	totalMs: 120_000,
};

export interface CaptureWarning {
	code: string;
	message: string;
}

export interface PrepareCaptureOptions {
	overrides?: CaptureOverrides;
	/** When set, every network step and the whole preparation phase are time-bounded. */
	budgets?: CaptureBudgets;
	/**
	 * UI capture path: when the page fetch fails (e.g. HTTP 403 from anti-bot
	 * sites or an offline network), continue with metadata derived from the URL
	 * and record a `fetch_failed` warning. Timeouts still throw.
	 */
	fallbackOnFetchError?: boolean;
}

export interface PrepareCaptureResult {
	draft: BookmarkDraft;
	taxonomy: Taxonomy;
	classification: ClassificationResult;
	imageCandidates: string[];
	domainCount: number;
	warnings: CaptureWarning[];
}

/** Thrown by API callers when preparation timed out (never writes a note). */
export class CaptureTimeoutError extends Error {
	readonly code = "timeout";
	constructor(message = "capture timed out") {
		super(message);
		this.name = "CaptureTimeoutError";
	}
}

/** Collapse control characters and whitespace so page/agent text stays single-line. */
export function sanitizeInlineText(value: string): string {
	let out = "";
	for (const ch of value) {
		const code = ch.charCodeAt(0);
		const control =
			code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029;
		out += control ? " " : ch;
	}
	return out.replace(/\s+/g, " ").trim();
}

function normalizeTagsDedup(tags: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const tag of normalizeTags(tags)) {
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	return out;
}

/**
 * Apply already-validated overrides to a proposed draft. Only keys present in
 * `overrides` change; when `title` is overridden without `name`, the proposed
 * file name follows the new title. Pure and shared by preview/capture.
 */
export function applyCaptureOverrides(
	draft: BookmarkDraft,
	overrides?: CaptureOverrides,
): BookmarkDraft {
	const out: BookmarkDraft = { ...draft, tags: [...draft.tags] };
	if (!overrides) return out;
	if (overrides.title !== undefined) {
		out.title = sanitizeInlineText(overrides.title);
		if (overrides.name === undefined) out.name = sanitizeFileName(out.title);
	}
	if (overrides.name !== undefined) out.name = sanitizeFileName(overrides.name);
	if (overrides.description !== undefined) {
		out.description = sanitizeInlineText(overrides.description);
	}
	if (overrides.tags !== undefined) out.tags = normalizeTagsDedup(overrides.tags);
	if (overrides.folder !== undefined) out.folder = sanitizeFolderPath(overrides.folder);
	if (overrides.type !== undefined) out.type = overrides.type;
	if (overrides.favorite !== undefined) out.favorite = overrides.favorite;
	return out;
}

function budgetWrap<T>(factory: () => Promise<T>, ms: number, what: string): Promise<T> {
	return withTimeout(factory(), ms).catch((error: unknown) => {
		if (isTimeoutError(error)) {
			throw new CaptureTimeoutError(`${what} timed out after ${ms}ms`);
		}
		throw error;
	});
}

/**
 * Headless preparation phase: fetch → parse metadata → read taxonomy → classify
 * (AI or heuristic) → screenshot fallback → draft → overrides. Never writes a
 * file, never opens a modal, never shows a Notice.
 */
export async function prepareCapture(
	plugin: BookmarkerPlugin,
	url: string,
	options: PrepareCaptureOptions = {},
): Promise<PrepareCaptureResult> {
	const { app, settings } = plugin;
	const budgets = options.budgets;
	const deadline = budgets ? Date.now() + budgets.totalMs : Infinity;
	const remaining = (cap: number): number => {
		if (!budgets) return 0;
		const left = deadline - Date.now();
		if (left <= 0) throw new CaptureTimeoutError("capture preparation exceeded its total budget");
		return Math.min(cap, left);
	};
	const warnings: CaptureWarning[] = [];

	let html: string | null = null;
	let fetchError: unknown = null;
	try {
		html = budgets
			? await budgetWrap(() => fetchHtml(url), remaining(budgets.fetchMs), "page fetch")
			: await fetchHtml(url);
	} catch (error) {
		if (
			!options.fallbackOnFetchError ||
			isTimeoutError(error) ||
			error instanceof CaptureTimeoutError
		) {
			throw error;
		}
		fetchError = error;
	}
	let metadata: PageMetadata;
	if (html !== null) {
		metadata = parseMetadata(html, url, settings.excerptLength);
	} else {
		const reason = fetchError instanceof Error ? fetchError.message : String(fetchError);
		warnings.push({ code: "fetch_failed", message: reason });
		metadata = fallbackMetadataFromUrl(url);
	}
	const taxonomy = readTaxonomy(app, settings.rootFolder, settings.brokenFolderName);
	const classification = await classifyBookmark(
		settings,
		{
			url,
			domain: metadata.domain,
			title: metadata.title,
			description: metadata.description,
			excerpt: metadata.excerpt,
		},
		taxonomy,
		budgets
			? {
					timeoutMs: remaining(budgets.classifyMs),
					onFallback: (info) =>
						warnings.push({
							code: "classifier_fallback",
							message: `${info.mode} classifier failed (${info.error}); used offline heuristic`,
						}),
				}
			: undefined,
	);

	const candidates = [...metadata.imageCandidates];
	if (candidates.length === 0 && settings.enableScreenshotFallback) {
		const shot = budgets
			? await budgetWrap(
					() => fetchScreenshot(url),
					remaining(budgets.screenshotMs),
					"screenshot fallback",
				)
			: await fetchScreenshot(url);
		if (shot && isSafeRemoteUrl(shot)) candidates.push(shot);
	}

	const draft: BookmarkDraft = {
		url,
		name: sanitizeFileName(metadata.title),
		title: metadata.title,
		description: metadata.description,
		tags: classification.tags,
		folder: classification.folder,
		imageUrl: candidates[0] ?? null,
		faviconUrl: resolveFaviconUrl(
			metadata.faviconUrl,
			metadata.domain,
			settings.enableFaviconFallback,
		),
		domain: metadata.domain,
		type: metadata.type,
		favorite: false,
	};

	const finalDraft = applyCaptureOverrides(draft, options.overrides);
	const domainCount = countSameDomain(app, settings.rootFolder, metadata.domain);

	return {
		draft: finalDraft,
		taxonomy,
		classification,
		imageCandidates: candidates,
		domainCount,
		warnings,
	};
}

export interface CommitCaptureOptions {
	/** "direct" keeps the existing fire-and-forget trigger; "paced" is used by API tasks. */
	wayback?: "direct" | "paced";
}

/**
 * Write a prepared draft. Callers are responsible for holding the plugin write
 * lock (`plugin.runWriteExclusive`). No Notice, no modal, no auto-open.
 */
export async function commitCaptureDraft(
	plugin: BookmarkerPlugin,
	draft: BookmarkDraft,
	options: CommitCaptureOptions = {},
): Promise<{ path: string; file: TFile | null }> {
	const notePath = await writeBookmarkNote(plugin.app, plugin.settings, draft);
	if (plugin.settings.enableWaybackArchive) {
		if (options.wayback === "paced") plugin.waybackPacer?.enqueue(draft.url);
		else triggerWaybackSnapshot(draft.url);
	}
	const file = plugin.app.vault.getAbstractFileByPath(notePath);
	return { path: notePath, file: file instanceof TFile ? file : null };
}
