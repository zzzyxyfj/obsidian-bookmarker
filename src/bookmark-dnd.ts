/**
 * Pure helpers for dragging bookmark cards/list rows onto tree categories.
 * Kept free of DOM/Obsidian imports so they can be unit-tested under Node.
 */

/** Custom MIME type carried by an in-app bookmark drag. */
export const BOOKMARK_DRAG_MIME = "application/x-bookmarker-bookmarks";

/**
 * Which bookmark paths should move when a drag starts on `sourcePath`?
 * Dragging any member of a multi-selection moves the whole selection;
 * dragging an unselected item moves only that one item.
 */
export function dragBookmarkPaths(sourcePath: string, selected: Iterable<string>): string[] {
	if (!sourcePath) return [];
	const paths: string[] = [];
	let includesSource = false;
	for (const path of selected) {
		if (!path) continue;
		if (path === sourcePath) includesSource = true;
		paths.push(path);
	}
	return includesSource ? paths : [sourcePath];
}
