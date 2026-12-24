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

/**
 * UI capture pipeline: validate/check duplicate → prepare (headless core) →
 * optional ReviewModal → write note under the shared write lock → open it.
 * The browser-extension protocol, ribbon button and mobile share-sheet path
 * all keep this interactive behaviour.
 */
export async function captureBookmark(
	plugin: BookmarkerPlugin,
	url: string,
): Promise<void> {
	const { app, settings } = plugin;

	const duplicate = settings.warnOnDuplicate
		? findDuplicate(app, settings.rootFolder, url)
		: null;
	// Identical URL: never duplicate — open the existing note and stop.
	if (duplicate?.exact) {
		new Notice(t("Already bookmarked: {name}", { name: duplicate.file.basename }));
		await app.workspace.getLeaf(false).openFile(duplicate.file);
		return;
	}

	const progress = new Notice(t("Bookmarking {url}…", { url }), 0);
	try {
		const prepared = await prepareCapture(plugin, url);
		progress.hide();

		const domainCount =
			settings.warnOnSameDomain && settings.warnOnSameDomain
				? prepared.domainCount
				: 0;

		// A normalized-only duplicate forces the review window so the user can decide,
		// even when "Always review" is off.
		const finalDraft =
			settings.alwaysReview || duplicate
				? await reviewDraft(
						plugin,
						prepared,
						duplicate?.file ?? null,
						domainCount,
					)
				: prepared.draft;
		if (!finalDraft) return; // cancelled in the review modal

		const { path: notePath, file } = await plugin.runWriteExclusive(() =>
			commitCaptureDraft(plugin, finalDraft, { wayback: "direct" }),
		);
		new Notice(t("Bookmark saved: {path}", { path: notePath }));

		if (file) {
			await app.workspace.getLeaf(false).openFile(file);
		}
	} catch (error) {
		progress.hide();
		const message = error instanceof Error ? error.message : String(error);
		new Notice(t("Bookmark failed: {message}", { message }));
	}
}

function reviewDraft(
	plugin: BookmarkerPlugin,
	prepared: PrepareCaptureResult,
	duplicate: TFile | null,
	domainCount: number,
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
				onOpenDomain: () => void plugin.openBoard({ domain: prepared.draft.domain }),
				tagStats: collectTagStats(loadBookmarks(plugin.app, plugin.settings)),
			},
			resolve,
		).open();
	});
}
