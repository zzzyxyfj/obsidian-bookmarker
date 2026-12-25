import { App, TFile } from "obsidian";
import type BookmarkerPlugin from "./main";
import type { BookmarkerSettings } from "./settings";
import { coverValue, isImageFile, parseWikilink } from "./cover";
import {
	cleanupEmptyTrashFolders,
	loadTrashItems,
	moveNoteToTrash,
} from "./trash";

/**
 * Bookmark deletion moves notes into the plugin's own `_trash` folder (preserving
 * their relative folder for restore); downloaded covers stay in `_assets` while a
 * note sits in Trash so restoring it keeps its cover. Covers are reclaimed only
 * when notes are permanently removed from Trash.
 *
 * Every path that deletes a bookmark note goes through `trashBookmarks` (soft
 * delete) or `permanentlyDeleteTrashBookmarks` / `emptyBookmarkerTrash`.
 */

export interface TrashResult {
	/** Notes moved to Trash, in call order (their `file.path` is now the trash path). */
	trashed: TFile[];
	/** Notes whose move threw; already logged. */
	failed: number;
	/** Always 0: covers are kept until a Trash item is permanently deleted. */
	coversRemoved: number;
	/** Original vault paths moved to Trash. */
	trashedPaths: string[];
	/** Vault paths whose move failed. */
	failedPaths: string[];
	/** Always empty: covers are kept until a Trash item is permanently deleted. */
	coversRemovedPaths: string[];
}

export interface PermanentDeleteResult {
	deleted: number;
	deletedPaths: string[];
	failed: number;
	failedPaths: string[];
	coversRemoved: number;
	coversRemovedPaths: string[];
}

/**
 * Covers that would be reclaimed if `notes` were trashed: downloaded by this
 * plugin AND not referenced by any note outside `notes`. Shared by deletion
 * previews and `trashBookmarks` so preview and apply agree.
 */
export function planDeletionCovers(
	app: App,
	settings: BookmarkerSettings,
	notes: TFile[],
): TFile[] {
	const removed = new Set(notes.map((note) => note.path));
	const covers = new Map<string, TFile>();
	for (const note of notes) {
		const asset = coverAsset(app, note);
		if (asset && isDownloadedAsset(asset.path, settings)) covers.set(asset.path, asset);
	}
	const out: TFile[] = [];
	for (const asset of covers.values()) {
		if (!isReferenced(app, asset, removed)) out.push(asset);
	}
	return out;
}

/** The vault image a bookmark note uses as its cover. Null for a remote cover or none. */
export function coverAsset(app: App, note: TFile): TFile | null {
	const fm = app.metadataCache.getFileCache(note)?.frontmatter;
	if (!fm) return null;
	const linkpath = parseWikilink(coverValue(fm.image));
	if (!linkpath) return null;
	const file = app.metadataCache.getFirstLinkpathDest(linkpath, note.path);
	return file instanceof TFile && isImageFile(file) ? file : null;
}

/**
 * Soft-delete notes into the plugin's Trash folder. Covers are intentionally NOT
 * swept here so restoring a note keeps its cover; the Trash view handles permanent
 * deletion via `permanentlyDeleteTrashBookmarks`/`emptyBookmarkerTrash`.
 * Never throws: a failure on one note is counted and the rest proceed.
 */
export async function trashBookmarks(
	plugin: BookmarkerPlugin,
	notes: TFile[],
): Promise<TrashResult> {
	const { app, settings } = plugin;
	const trashed: TFile[] = [];
	const trashedPaths: string[] = [];
	const failedPaths: string[] = [];
	for (const note of notes) {
		const oldPath = note.path;
		try {
			await moveNoteToTrash(app, settings.rootFolder, note);
			trashed.push(note);
			trashedPaths.push(oldPath);
		} catch (error) {
			failedPaths.push(oldPath);
			console.warn(`[bookmarker] move to Trash failed for ${oldPath}:`, error);
		}
	}
	return {
		trashed,
		failed: failedPaths.length,
		coversRemoved: 0,
		trashedPaths,
		failedPaths,
		coversRemovedPaths: [],
	};
}

/**
 * Permanently remove notes already in the plugin's Trash (sent to Obsidian's
 * configured deleted-files location), then reclaim downloaded covers that no
 * remaining note references. Also prunes empty folders inside `_trash`.
 */
export async function permanentlyDeleteTrashBookmarks(
	plugin: BookmarkerPlugin,
	notes: TFile[],
): Promise<PermanentDeleteResult> {
	const { app, settings } = plugin;
	// Read covers before anything is removed — a deleted note's frontmatter is gone.
	const covers = new Map<string, TFile>();
	for (const note of notes) {
		const asset = coverAsset(app, note);
		if (asset && isDownloadedAsset(asset.path, settings)) covers.set(asset.path, asset);
	}

	const deletedPaths: string[] = [];
	const failedPaths: string[] = [];
	for (const note of notes) {
		const path = note.path;
		try {
			await app.fileManager.trashFile(note);
			deletedPaths.push(path);
		} catch (error) {
			failedPaths.push(path);
			console.warn(`[bookmarker] permanent delete failed for ${path}:`, error);
		}
	}

	const removed = new Set(deletedPaths);
	let coversRemoved = 0;
	const coversRemovedPaths: string[] = [];
	let registryChanged = false;
	for (const asset of covers.values()) {
		if (isReferenced(app, asset, removed)) continue;
		try {
			await app.fileManager.trashFile(asset);
			coversRemoved++;
			coversRemovedPaths.push(asset.path);
			const index = settings.downloadedAssets.indexOf(asset.path);
			if (index !== -1) {
				settings.downloadedAssets.splice(index, 1);
				registryChanged = true;
			}
		} catch (error) {
			console.warn(`[bookmarker] cover cleanup failed for ${asset.path}:`, error);
		}
	}
	if (registryChanged) await plugin.saveSettings();
	await cleanupEmptyTrashFolders(app, settings.rootFolder);

	return {
		deleted: deletedPaths.length,
		deletedPaths,
		failed: failedPaths.length,
		failedPaths,
		coversRemoved,
		coversRemovedPaths,
	};
}

/** Permanently delete every bookmark currently in the plugin's Trash. */
export async function emptyBookmarkerTrash(
	plugin: BookmarkerPlugin,
): Promise<PermanentDeleteResult> {
	const items = loadTrashItems(plugin.app, plugin.settings);
	return permanentlyDeleteTrashBookmarks(
		plugin,
		items.map((item) => item.file),
	);
}

/**
 * True only for a file this plugin itself downloaded, per the `downloadedAssets`
 * registry — never inferred from folder location. An image the user picked from
 * elsewhere in the vault (or placed manually, even under `_assets/`) is theirs and
 * outlives the bookmark.
 */
function isDownloadedAsset(path: string, settings: BookmarkerSettings): boolean {
	return new Set(settings.downloadedAssets).has(path);
}

/**
 * Whether anything still points at `asset` once `removed` are gone. Reads the
 * `image` frontmatter itself rather than trusting `frontmatterLinks` to be enabled,
 * and unions `resolvedLinks` so a body embed or an unrelated note counts too.
 */
function isReferenced(app: App, asset: TFile, removed: Set<string>): boolean {
	for (const [source, targets] of Object.entries(app.metadataCache.resolvedLinks)) {
		if (source === asset.path || removed.has(source)) continue;
		if (targets[asset.path]) return true;
	}

	for (const file of app.vault.getMarkdownFiles()) {
		if (removed.has(file.path)) continue;
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm) continue;
		const linkpath = parseWikilink(coverValue(fm.image));
		if (!linkpath) continue;
		if (app.metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path === asset.path) {
			return true;
		}
	}

	return false;
}
