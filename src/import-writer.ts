import { App, normalizePath, TFile } from "obsidian";
import { BookmarkerSettings } from "./settings";
import { ImportItem } from "./import";
import { findDuplicate } from "./duplicates";
import { detectType } from "./metadata";
import {
	ensureFolder,
	sanitizeFileName,
	sanitizeFolderPath,
	uniqueName,
	writeBookmarkNote,
} from "./note-writer";
import { isSafeRemoteUrl } from "./url-safety";
import { BookmarkDraft } from "./types";

export interface ImportResult {
	imported: number;
	/** Existing notes moved out of a flattened leaf folder into their nested path. */
	moved: number;
	skipped: number;
	failed: number;
}

export interface ImportOptions {
	/**
	 * Repair notes created by the old Raindrop importer, which dropped collection
	 * hierarchy and filed child collections as top-level leaf folders.
	 */
	refileFlattened?: boolean;
}

/**
 * Old Raindrop imports ignored collection parents, so a nested collection like
 * "Office/Video" ended up directly in a top-level "Video" folder. Return the
 * desired nested path only when the current folder is exactly that flattened
 * leaf; any other folder layout is treated as intentional and left alone.
 */
export function refileTargetForFlattened(
	currentFolder: string,
	desiredFolder: string,
): string | null {
	const desired = desiredFolder.trim().replace(/^\/+|\/+$/g, "");
	const current = currentFolder.trim().replace(/^\/+|\/+$/g, "");
	if (!desired || desired === current) return null;
	const slash = desired.lastIndexOf("/");
	if (slash === -1) return null;
	const leaf = desired.slice(slash + 1);
	return current === leaf ? desired : null;
}

/**
 * Write a batch of imported items as bookmark notes. Lightweight: no page fetch
 * or classifier call, it trusts the source's metadata (Raindrop cover, tags,
 * folder). Skips items whose exact URL is already bookmarked, optionally
 * re-filing notes that the old Raindrop importer left in a flattened folder.
 */
export async function importBookmarks(
	app: App,
	settings: BookmarkerSettings,
	items: ImportItem[],
	onProgress: (done: number, total: number) => void,
	options: ImportOptions = {},
): Promise<ImportResult> {
	let imported = 0;
	let moved = 0;
	let skipped = 0;
	let failed = 0;
	const root = normalizePath(settings.rootFolder);
	const prefix = `${root}/`;
	for (let i = 0; i < items.length; i++) {
		onProgress(i + 1, items.length);
		const item = items[i];
		const existing = findDuplicate(app, settings.rootFolder, item.url);
		if (existing?.exact) {
			const currentParent = existing.file.parent?.path ?? "";
			const currentFolder = currentParent.startsWith(prefix)
				? currentParent.slice(prefix.length)
				: "";
			const target = options.refileFlattened
				? refileTargetForFlattened(currentFolder, item.folder ?? "")
				: null;
			if (!target) {
				skipped++;
				continue;
			}
			try {
				await moveNoteToFolder(app, settings, existing.file, target);
				moved++;
			} catch (error) {
				failed++;
				console.warn(`[bookmarker] re-file failed for ${item.url}:`, error);
			}
			continue;
		}
		try {
			await writeBookmarkNote(app, settings, toDraft(item));
			imported++;
		} catch (error) {
			failed++;
			console.warn(`[bookmarker] import failed for ${item.url}:`, error);
		}
	}
	return { imported, moved, skipped, failed };
}

async function moveNoteToFolder(
	app: App,
	settings: BookmarkerSettings,
	file: TFile,
	folder: string,
): Promise<void> {
	const targetDir = normalizePath(
		`${normalizePath(settings.rootFolder)}/${sanitizeFolderPath(folder)}`,
	);
	await ensureFolder(app, targetDir);
	const name = uniqueName(app, targetDir, file.basename);
	const targetPath = normalizePath(`${targetDir}/${name}.md`);
	if (targetPath === file.path) return;
	await app.fileManager.renameFile(file, targetPath);
}

function toDraft(item: ImportItem): BookmarkDraft {
	const cover = item.cover && isSafeRemoteUrl(item.cover) ? item.cover : null;
	return {
		url: item.url,
		name: sanitizeFileName(item.title),
		title: item.title,
		description: item.description ?? "",
		tags: item.tags,
		folder: item.folder ?? "",
		imageUrl: cover,
		faviconUrl: null,
		domain: hostname(item.url),
		type: item.type || detectType(item.url, ""),
		favorite: item.favorite ?? false,
		created: safeIso(item.created),
	};
}

function hostname(url: string): string {
	try {
		return new URL(url).hostname;
	} catch {
		return "";
	}
}

/** Keep `created` only if it parses to a real date; otherwise let the writer use now. */
function safeIso(value: string | undefined): string | undefined {
	if (!value) return undefined;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}
