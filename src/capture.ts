import { Notice, TFile } from "obsidian";
import type BookmarkerPlugin from "./main";
import { assetsFolder } from "./cover";
import { ReviewModal } from "./review-modal";
import { findDuplicate } from "./duplicates";
import { BookmarkDraft } from "./types";
import { t } from "./i18n";
import { loadBookmarks } from "./bookmark-data";
import { collectTagStats } from "./tag-suggest";
import {
	commitCaptureDraft,
	prepareCapture,
	PrepareCaptureResult,
} from "./capture-core";

export interface CaptureBookmarkOptions {
	/** Destination subfolder under the bookmark root ("" = Uncategorized). Omit to use the classifier's proposal. */
	folder?: string;
	/** Open the saved note after writing. Defaults to true. */
	openNote?: boolean;
}

/**
 * UI capture pipeline: validate/check duplicate → prepare (headless core) →
 * optional ReviewModal → write note under the shared write lock → open it.
 * The browser-extension protocol, ribbon button and mobile share-sheet path
 * all keep this interactive behaviour. Resolves true when a bookmark was saved.
 */
export async function captureBookmark(
	plugin: BookmarkerPlugin,
	url: string,
	options: CaptureBookmarkOptions = {},
): Promise<boolean> {
	const { app, settings } = plugin;

	const duplicate = settings.warnOnDuplicate
		? findDuplicate(app, settings.rootFolder, url)
		: null;
	// Identical URL: never duplicate — open the existing note and stop.
	if (duplicate?.exact) {
		new Notice(t("Already bookmarked: {name}", { name: duplicate.file.basename }));
		if (options.openNote !== false) {
			await app.workspace.getLeaf(false).openFile(duplicate.file);
		}
		return false;
	}

	const progress = new Notice(t("Bookmarking {url}…", { url }), 0);
	try {
		const prepared = await prepareCapture(plugin, url, {
			...(options.folder !== undefined ? { overrides: { folder: options.folder } } : {}),
			fallbackOnFetchError: true,
		});
		progress.hide();

		const domainCount =
			settings.warnOnSameDomain && settings.warnOnSameDomain
				? prepared.domainCount
				: 0;
		const fetchWarning = prepared.warnings.find((w) => w.code === "fetch_failed");
		const reviewWarning = fetchWarning
			? t(
					"Page metadata unavailable: {reason}. Fields were filled from the URL; edit as needed.",
					{ reason: fetchWarning.message },
				)
			: undefined;

		// A normalized-only duplicate forces the review window so the user can decide,
		// even when "Always review" is off.
		const finalDraft =
			settings.alwaysReview || duplicate
				? await reviewDraft(
						plugin,
						prepared,
						duplicate?.file ?? null,
						domainCount,
						reviewWarning,
					)
				: prepared.draft;
		if (!finalDraft) return false; // cancelled in the review modal

		const { path: notePath, file } = await plugin.runWriteExclusive(() =>
			commitCaptureDraft(plugin, finalDraft, { wayback: "direct" }),
		);
		new Notice(t("Bookmark saved: {path}", { path: notePath }));
		if (fetchWarning) {
			new Notice(
				t(
					"Saved with URL-based info because page metadata was unavailable: {reason}. Use “Refresh card” later to retry.",
					{ reason: fetchWarning.message },
				),
			);
		}

		if (options.openNote !== false && file) {
			await app.workspace.getLeaf(false).openFile(file);
		}
		return true;
	} catch (error) {
		progress.hide();
		const message = error instanceof Error ? error.message : String(error);
		new Notice(t("Bookmark failed: {message}", { message }));
		return false;
	}
}

function reviewDraft(
	plugin: BookmarkerPlugin,
	prepared: PrepareCaptureResult,
	duplicate: TFile | null,
	domainCount: number,
	warning?: string,
): Promise<BookmarkDraft | null> {
	return new Promise((resolve) => {
		new ReviewModal(
			plugin.app,
			{
				draft: prepared.draft,
				taxonomy: prepared.taxonomy,
				confidence: prepared.classification.confidence,
				allowNewFolders: plugin.settings.allowNewFolders,
				imageCandidates: prepared.imageCandidates,
				assetsFolder: assetsFolder(plugin.settings.rootFolder),
				duplicatePath: duplicate?.path,
				domain: prepared.draft.domain,
				domainCount,
				warning,
				onOpenDomain: () => void plugin.openBoard({ domain: prepared.draft.domain }),
				tagStats: collectTagStats(loadBookmarks(plugin.app, plugin.settings)),
			},
			resolve,
		).open();
	});
}
