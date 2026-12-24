import { normalizePath, TFolder } from "obsidian";
import { isInternalFolder } from "./taxonomy";

/**
 * Return the "maximal empty subtrees" under the bookmark root (never the root
 * itself), ordered shallow-to-deep.
 * - A folder is empty only when its entire subtree contains no regular file
 *   (TFile, bookmark note or otherwise).
 * - Folder paths matching internalFolders (or descendants) are never returned
 *   and count as content so their parent is not treated as empty either.
 * - When A and A/B are both empty only A is returned, since deleting A removes B.
 */
export function findEmptyCategoryFolders(
	rootFolder: TFolder,
	rootPath: string,
	internalFolders: string[],
): TFolder[] {
	const root = normalizePath(rootPath);
	const internal = internalFolders.map((path) => normalizePath(path));
	const out: TFolder[] = [];

	const scan = (folder: TFolder, isRoot: boolean): boolean => {
		if (!isRoot && isInternalFolder(normalizePath(folder.path), internal)) {
			return false;
		}
		const before = out.length;
		let hasContent = false;
		for (const child of folder.children) {
			if (child instanceof TFolder) {
				if (!scan(child, false)) hasContent = true;
			} else {
				// Any non-folder entry (TFile and equivalents) makes this branch non-empty.
				hasContent = true;
			}
		}
		const empty = !hasContent;
		if (empty && !isRoot) {
			// Drop already-collected descendants: deleting this folder removes them too.
			out.length = before;
			out.push(folder);
		}
		return empty;
	};

	scan(rootFolder, true);

	const depth = (folder: TFolder): number => {
		const path = normalizePath(folder.path);
		if (path === root) return 0;
		return path.slice(root.length + 1).split("/").length;
	};
	const index = new Map<TFolder, number>();
	out.forEach((folder, i) => index.set(folder, i));
	out.sort((a, b) => depth(a) - depth(b) || (index.get(a) ?? 0) - (index.get(b) ?? 0));
	return out;
}
