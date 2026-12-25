import { App, normalizePath, TFile, TFolder } from "obsidian";
import { coverValue } from "./cover";
import { ensureFolder, uniqueName } from "./note-writer";
import type { BookmarkerSettings } from "./settings";

/** Internal folder under the bookmark root that holds deleted bookmarks until restored/emptied. */
export const TRASH_FOLDER_NAME = "_trash";

/** Absolute vault path of the Bookmarker trash folder. */
export function trashFolderPath(rootFolder: string): string {
	return normalizePath(`${normalizePath(rootFolder)}/${TRASH_FOLDER_NAME}`);
}

/** True when `path` is the trash folder itself or any file/folder inside it. */
export function isInTrash(path: string, rootFolder: string): boolean {
	const trash = trashFolderPath(rootFolder);
	return path === trash || path.startsWith(`${trash}/`);
}

/** Path relative to the trash folder, or null when not inside it. */
export function trashRelativePath(path: string, rootFolder: string): string | null {
	const prefix = `${trashFolderPath(rootFolder)}/`;
	return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

/** Original folder (relative to the bookmark root) encoded by a trashed note path. */
export function originalFolderFromTrashPath(path: string, rootFolder: string): string {
	const rel = trashRelativePath(path, rootFolder);
	if (!rel) return "";
	const slash = rel.lastIndexOf("/");
	return slash === -1 ? "" : rel.slice(0, slash);
}

/** One deleted bookmark shown in the Trash view. */
export interface TrashItem {
	file: TFile;
	title: string;
	url: string;
	domain: string;
	image: string;
	type: string;
	/** Folder (relative to the bookmark root) the bookmark is restored into. */
	originalFolder: string;
}

/** Scan the trash folder for deleted bookmark notes (newest first when mtimes differ). */
export function loadTrashItems(app: App, settings: BookmarkerSettings): TrashItem[] {
	const prefix = `${trashFolderPath(settings.rootFolder)}/`;
	const out: TrashItem[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (!file.path.startsWith(prefix)) continue;
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm || fm.source !== "obsidian-bookmarker") continue;
		const rel = file.path.slice(prefix.length);
		const slash = rel.lastIndexOf("/");
		out.push({
			file,
			title:
				settings.useFileNameAsTitle
					? file.basename
					: typeof fm.title === "string" && fm.title.trim()
						? fm.title
						: file.basename,
			url: typeof fm.url === "string" ? fm.url : "",
			domain: typeof fm.domain === "string" ? fm.domain : "",
			image: coverValue(fm.image),
			type: typeof fm.type === "string" ? fm.type : "link",
			originalFolder: slash === -1 ? "" : rel.slice(0, slash),
		});
	}
	out.sort((a, b) => {
		const mt = (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0);
		if (mt !== 0) return mt;
		return a.file.path.localeCompare(b.file.path);
	});
	return out;
}

/**
 * Move a bookmark note into the trash folder, preserving its original relative
 * folder so restore can put it back. Returns the new (trash) path. Name collisions
 * inside the trash get a " 1"/" 2" suffix; the original note is no longer at its
 * old path.
 */
export async function moveNoteToTrash(
	app: App,
	rootFolder: string,
	note: TFile,
): Promise<string> {
	const root = normalizePath(rootFolder);
	const rel = note.path.startsWith(`${root}/`)
		? note.path.slice(root.length + 1)
		: note.name;
	const target = normalizePath(`${trashFolderPath(root)}/${rel}`);
	const targetDir = target.slice(0, target.lastIndexOf("/"));
	await ensureFolder(app, targetDir);
	const base = uniqueName(app, targetDir, note.basename, note.extension || "md");
	const dest = normalizePath(`${targetDir}/${base}.${note.extension || "md"}`);
	await app.fileManager.renameFile(note, dest);
	return dest;
}

/**
 * Restore a trashed note to its original relative folder under the bookmark root.
 * Missing folders are recreated; a name collision in the destination gets a suffix.
 */
export async function restoreTrashNote(
	app: App,
	rootFolder: string,
	file: TFile,
): Promise<string> {
	const root = normalizePath(rootFolder);
	const rel = trashRelativePath(file.path, root);
	if (!rel) throw new Error("not in Bookmarker Trash");
	const slash = rel.lastIndexOf("/");
	const folder = slash === -1 ? "" : rel.slice(0, slash);
	const targetDir = folder ? normalizePath(`${root}/${folder}`) : root;
	await ensureFolder(app, targetDir);
	const base = uniqueName(app, targetDir, file.basename, file.extension || "md");
	const dest = normalizePath(`${targetDir}/${base}.${file.extension || "md"}`);
	await app.fileManager.renameFile(file, dest);
	await cleanupEmptyTrashFolders(app, rootFolder);
	return dest;
}

/**
 * Best-effort removal of empty folders inside the trash folder (including the
 * trash folder itself). Only empty folders are deleted; files are never touched.
 */
export async function cleanupEmptyTrashFolders(app: App, rootFolder: string): Promise<void> {
	const trashPath = trashFolderPath(rootFolder);
	const trash = app.vault.getAbstractFileByPath(trashPath);
	if (!(trash instanceof TFolder)) return;
	const prune = async (folder: TFolder): Promise<boolean> => {
		let empty = true;
		for (const child of [...folder.children]) {
			if (child instanceof TFolder) {
				const childEmpty = await prune(child);
				if (!childEmpty) empty = false;
			} else {
				empty = false;
			}
		}
		if (!empty) return false;
		try {
			// eslint-disable-next-line obsidianmd/prefer-file-manager-trash-file -- empty internal trash folders are removed without system trash
			await app.vault.delete(folder);
			return true;
		} catch {
			return false;
		}
	};
	await prune(trash);
}
