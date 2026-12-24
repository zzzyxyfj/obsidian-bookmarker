import type { CategoryNode } from "./bookmark-data";

export type CategoryDropPlacement = "before" | "after" | "inside";

/**
 * Clean a stored manual category order: trim whitespace, normalize slashes,
 * drop empty/dot segments, dedupe preserving first appearance. Non-arrays
 * (older or hand-edited data.json) become an empty order.
 */
export function normalizeCategoryOrder(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const value of raw) {
		if (typeof value !== "string") continue;
		const segments = value
			.trim()
			.replace(/\\/g, "/")
			.split("/")
			.map((segment) => segment.trim())
			.filter((segment) => segment !== "" && segment !== "." && segment !== "..");
		if (segments.length === 0) continue;
		const path = segments.join("/");
		if (seen.has(path)) continue;
		seen.add(path);
		out.push(path);
	}
	return out;
}

/** Parent full path; top-level categories return "". */
export function categoryParent(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? "" : path.slice(0, slash);
}

/** Last path segment of a category. */
export function categoryLeaf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash === -1 ? path : path.slice(slash + 1);
}

/** True when `path` is `ancestor` or sits inside its subtree. */
export function isCategoryWithin(path: string, ancestor: string): boolean {
	if (!ancestor) return false;
	return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** Remap a path: exact oldPrefix -> newPrefix, oldPrefix/... keeps its suffix. */
export function remapCategoryPath(path: string, oldPrefix: string, newPrefix: string): string {
	if (!oldPrefix) return path;
	if (path === oldPrefix) return newPrefix;
	if (path.startsWith(`${oldPrefix}/`)) {
		return newPrefix + path.slice(oldPrefix.length);
	}
	return path;
}

/** Batch-remap an order array and normalize (dedupe). */
export function remapCategoryOrder(
	order: string[],
	oldPrefix: string,
	newPrefix: string,
): string[] {
	return normalizeCategoryOrder(order.map((path) => remapCategoryPath(path, oldPrefix, newPrefix)));
}

/** Remove a category branch (the path itself and its descendants), normalized. */
export function removeCategoryBranchFromOrder(order: string[], removedPrefix: string): string[] {
	return normalizeCategoryOrder(order.filter((path) => !isCategoryWithin(path, removedPrefix)));
}

/**
 * Move `movedPath` before/after sibling `targetPath` and return the new order.
 * `siblingPaths` is every named sibling under the same parent in display order.
 * Does not mutate its inputs; unrelated paths leave the normalized order as-is.
 */
export function reorderCategorySiblings(
	order: string[],
	siblingPaths: string[],
	movedPath: string,
	targetPath: string,
	placement: "before" | "after",
): string[] {
	const normalized = normalizeCategoryOrder(order);
	if (movedPath === targetPath) return normalized;
	if (!siblingPaths.includes(movedPath) || !siblingPaths.includes(targetPath)) {
		return normalized;
	}
	const siblings = siblingPaths.filter((path) => path !== movedPath);
	const targetIndex = siblings.indexOf(targetPath);
	if (targetIndex === -1) return normalized;
	const insertAt = placement === "before" ? targetIndex : targetIndex + 1;
	siblings.splice(insertAt, 0, movedPath);

	const siblingSet = new Set(siblingPaths);
	const rest = normalized.filter((path) => !siblingSet.has(path));
	return normalizeCategoryOrder([...rest, ...siblings]);
}

/** Destination parent for a drop: inside -> targetPath; before/after -> target's parent. */
export function dropDestinationParent(
	sourcePath: string,
	targetPath: string,
	placement: CategoryDropPlacement,
): string {
	void sourcePath;
	return placement === "inside" ? targetPath : categoryParent(targetPath);
}

/** Whether dropping source relative to target is structurally legal. */
export function canDropCategory(
	sourcePath: string,
	targetPath: string,
	placement: CategoryDropPlacement,
): boolean {
	if (!sourcePath || !targetPath) return false;
	if (sourcePath === targetPath) return false;
	const destParent = dropDestinationParent(sourcePath, targetPath, placement);
	// Reject dropping inside/under the source itself, including before/after a descendant.
	if (isCategoryWithin(destParent, sourcePath)) return false;
	return true;
}

/**
 * Sort each level of a category tree in place according to `order`.
 * "- Uncategorized" always stays last; specified siblings come first in order,
 * the rest follow alphabetically; every level is sorted recursively.
 */
export function sortCategoryTreeByOrder(tree: CategoryNode[], order: string[]): void {
	const rank = new Map<string, number>();
	for (let i = 0; i < order.length; i++) {
		if (!rank.has(order[i])) rank.set(order[i], i);
	}
	const sortTree = (list: CategoryNode[]): void => {
		list.sort((a, b) => {
			if (a.path === "" && b.path === "") return 0;
			if (a.path === "") return 1;
			if (b.path === "") return -1;
			const ra = rank.get(a.path);
			const rb = rank.get(b.path);
			if (ra !== undefined && rb !== undefined) return ra - rb;
			if (ra !== undefined) return -1;
			if (rb !== undefined) return 1;
			return a.name.localeCompare(b.name);
		});
		for (const node of list) sortTree(node.children);
	};
	sortTree(tree);
}
