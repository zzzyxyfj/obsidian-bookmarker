import { App, normalizePath, TFile } from "obsidian";
import type { BookmarkerSettings } from "./settings";
import { isInTrash } from "./trash";
import { sortCategoryTreeByOrder } from "./category-ops";
import { coverValue } from "./cover";
import { normalizeTags } from "./tags";
import { type ReadingStatus, normalizeReadingStatus } from "./reading";

/**
 * One bookmark note, as read from frontmatter. Shared by the board (`bookmark-view`)
 * and the top bar (`bookmark-bar`) so both see the same set from the same scan.
 */
export interface BookmarkItem {
	file: TFile;
	title: string;
	url: string;
	/** Remote image URL, or a `[[vault image]]` wikilink for a local cover. */
	image: string;
	/** Remote favicon URL, or "" when the page declared none. */
	favicon: string;
	tags: string[];
	domain: string;
	folder: string;
	created: string;
	/** File modification time (ms epoch), for the "Modified" sort. */
	modified: number;
	type: string;
	favorite: boolean;
	broken: boolean;
	hidden: boolean;
	description: string;
	readingStatus: ReadingStatus;
	reminderAt: string;
	/** Lowercased searchable note body text, filled asynchronously by BookmarkView. */
	bodyText?: string;
}

/** True when a path is the root folder or sits under it. */
export function isUnderRoot(path: string, rootFolder: string): boolean {
	const root = normalizePath(rootFolder);
	return path === root || path.startsWith(`${root}/`);
}

/** Scan the vault for bookmark notes under the root folder, newest first. */
export function loadBookmarks(app: App, settings: BookmarkerSettings): BookmarkItem[] {
	const root = normalizePath(settings.rootFolder);
	const prefix = `${root}/`;
	const items: BookmarkItem[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (file.path !== root && !file.path.startsWith(prefix)) continue;
		if (isInTrash(file.path, settings.rootFolder)) continue;
		const fm = app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm || fm.source !== "obsidian-bookmarker") continue;
		const parent = file.parent?.path ?? "";
		items.push({
			file,
			title: settings.useFileNameAsTitle ? file.basename : asString(fm.title) || file.basename,
			url: asString(fm.url),
			image: coverValue(fm.image),
			favicon: asString(fm.favicon),
			tags: normalizeTags(fm.tags),
			domain: asString(fm.domain),
			folder: parent.startsWith(prefix) ? parent.slice(prefix.length) : "",
			created: asString(fm.created),
			modified: file.stat.mtime,
			type: asString(fm.type) || "link",
			favorite: fm.favorite === true,
			broken: fm.broken === true,
			hidden: fm.hidden === true,
			description: asString(fm.description),
			readingStatus: normalizeReadingStatus(fm.readingStatus),
			reminderAt: asString(fm.reminderAt),
		});
	}
	items.sort((a, b) => b.created.localeCompare(a.created));
	return items;
}

/** One node of the nested category tree built from bookmark folders. */
export interface CategoryNode {
	/** Folder path relative to the bookmark root; "" = Uncategorized. */
	path: string;
	/** Display label for this level (last path segment; "" = Uncategorized). */
	name: string;
	children: CategoryNode[];
	/** Bookmarks filed directly in this folder. */
	directCount: number;
	/** Bookmarks in this folder and all of its descendants. */
	totalCount: number;
}

/** True when `folder` is `category` itself or sits inside a nested subfolder of it. */
export function isInCategory(folder: string, category: string): boolean {
	if (category === "") return folder === "";
	return folder === category || folder.startsWith(`${category}/`);
}

/**
 * Build the category tree from bookmark folder paths. Each path prefix becomes
 * a parent node (e.g. "Office/Video" lives under "Office"), so categories can be
 * browsed hierarchically instead of as one flat list. Root-level bookmarks form
 * the trailing Uncategorized ("") node.
 */
export function buildCategoryTree(
	items: BookmarkItem[],
	extraFolders: string[] = [],
	order: string[] = [],
): CategoryNode[] {
	const nodes = new Map<string, CategoryNode>();
	const ensure = (path: string, name: string): CategoryNode => {
		let node = nodes.get(path);
		if (!node) {
			node = { path, name, children: [], directCount: 0, totalCount: 0 };
			nodes.set(path, node);
		}
		return node;
	};

	for (const item of items) {
		const segments = item.folder.split("/").filter(Boolean);
		if (segments.length === 0) {
			const root = ensure("", "");
			root.directCount++;
			root.totalCount++;
			continue;
		}
		let prefix = "";
		let node: CategoryNode | null = null;
		for (const segment of segments) {
			prefix = prefix ? `${prefix}/${segment}` : segment;
			node = ensure(prefix, segment);
			node.totalCount++;
		}
		if (node) node.directCount++;
	}

	// Keep empty user-created categories (e.g. "Create nested collection") visible
	// in the tree with zero counts until a bookmark is filed into them.
	for (const folder of extraFolders) {
		const segments = folder.split("/").filter(Boolean);
		let prefix = "";
		for (const segment of segments) {
			prefix = prefix ? `${prefix}/${segment}` : segment;
			ensure(prefix, segment);
		}
	}

	const roots: CategoryNode[] = [];
	for (const node of nodes.values()) {
		if (!node.path) continue;
		const slash = node.path.lastIndexOf("/");
		const parent = slash === -1 ? undefined : nodes.get(node.path.slice(0, slash));
		if (parent) parent.children.push(node);
		else roots.push(node);
	}
	sortCategoryTreeByOrder(roots, order);
	const uncategorized = nodes.get("");
	if (uncategorized) roots.push(uncategorized);
	return roots;
}

/** Find a node by its full folder path in a tree from `buildCategoryTree`. */
export function findCategoryNode(tree: CategoryNode[], path: string): CategoryNode | null {
	for (const node of tree) {
		if (node.path === path) return node;
		if (
			node.path &&
			path.startsWith(`${node.path}/`)
		) {
			const nested = findCategoryNode(node.children, path);
			if (nested) return nested;
		}
	}
	return null;
}

/** Return the paths of every tree node that has children (for Expand all). */
export function collectExpandableCategoryPaths(tree: CategoryNode[]): string[] {
	const out: string[] = [];
	const walk = (nodes: CategoryNode[]): void => {
		for (const node of nodes) {
			if (node.path !== "" && node.children.length > 0) out.push(node.path);
			walk(node.children);
		}
	};
	walk(tree);
	return out;
}

export function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}
