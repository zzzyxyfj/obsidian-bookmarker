import { App, getFrontMatterInfo, normalizePath, parseYaml } from "obsidian";
import type { BookmarkerSettings } from "../settings";
import { normalizeUrl } from "../duplicates";
import { isInTrash } from "../trash";

export interface DuplicateHit {
	path: string;
	match: "exact" | "normalized";
}

function sortedFirst(set: Set<string> | undefined): string | null {
	if (!set || set.size === 0) return null;
	let first: string | null = null;
	for (const p of set) {
		if (first === null || p < first) first = p;
	}
	return first;
}

/**
 * In-memory duplicate lookup: raw URL -> paths and normalized URL -> paths.
 * Seeded by directly reading bookmark files (never trusting metadataCache's
 * async index), then updated incrementally by every API write. Each key keeps
 * a set so deleting one of several historical duplicates never drops the rest.
 */
export class DuplicateIndex {
	private readonly raw = new Map<string, Set<string>>();
	private readonly normalized = new Map<string, Set<string>>();
	private readonly pathKeys = new Map<string, { raw: string; normalized: string }>();

	private static addTo(map: Map<string, Set<string>>, key: string, path: string): void {
		let set = map.get(key);
		if (!set) {
			set = new Set();
			map.set(key, set);
		}
		set.add(path);
	}

	private static removeFrom(map: Map<string, Set<string>>, key: string, path: string): void {
		const set = map.get(key);
		if (!set) return;
		set.delete(path);
		if (set.size === 0) map.delete(key);
	}

	register(url: string, path: string): void {
		const rawKey = url.trim();
		if (!rawKey || !path) return;
		// Re-registering the same path drops its previous keys first.
		if (this.pathKeys.has(path)) this.removePath(path);
		const normKey = normalizeUrl(rawKey);
		DuplicateIndex.addTo(this.raw, rawKey, path);
		DuplicateIndex.addTo(this.normalized, normKey, path);
		this.pathKeys.set(path, { raw: rawKey, normalized: normKey });
	}

	removePath(path: string): void {
		const keys = this.pathKeys.get(path);
		if (!keys) return;
		DuplicateIndex.removeFrom(this.raw, keys.raw, path);
		DuplicateIndex.removeFrom(this.normalized, keys.normalized, path);
		this.pathKeys.delete(path);
	}

	movePath(oldPath: string, newPath: string): void {
		if (oldPath === newPath) return;
		const keys = this.pathKeys.get(oldPath);
		if (!keys) return;
		DuplicateIndex.removeFrom(this.raw, keys.raw, oldPath);
		DuplicateIndex.removeFrom(this.normalized, keys.normalized, oldPath);
		this.pathKeys.delete(oldPath);
		DuplicateIndex.addTo(this.raw, keys.raw, newPath);
		DuplicateIndex.addTo(this.normalized, keys.normalized, newPath);
		this.pathKeys.set(newPath, keys);
	}

	lookupExact(url: string): DuplicateHit | null {
		const path = sortedFirst(this.raw.get(url.trim()));
		return path ? { path, match: "exact" } : null;
	}

	lookupAny(url: string): DuplicateHit | null {
		const exactPath = sortedFirst(this.raw.get(url.trim()));
		if (exactPath) return { path: exactPath, match: "exact" };
		const normPath = sortedFirst(this.normalized.get(normalizeUrl(url)));
		return normPath ? { path: normPath, match: "normalized" } : null;
	}

	get size(): number {
		return this.pathKeys.size;
	}
}

/** Build an index by directly reading every Bookmarker note under the root folder. */
export async function buildDuplicateIndex(
	app: App,
	settings: BookmarkerSettings,
): Promise<DuplicateIndex> {
	const index = new DuplicateIndex();
	const root = normalizePath(settings.rootFolder);
	const prefix = `${root}/`;
	const files = app.vault
		.getMarkdownFiles()
		.filter((f) => f.path.startsWith(prefix) && !isInTrash(f.path, settings.rootFolder))
		.sort((a, b) => a.path.localeCompare(b.path));
	for (const file of files) {
		try {
			const content = await app.vault.cachedRead(file);
			const info = getFrontMatterInfo(content);
			if (!info.exists) continue;
			const fm = parseYaml(info.frontmatter) as Record<string, unknown> | null;
			if (!fm || typeof fm !== "object" || fm.source !== "obsidian-bookmarker") continue;
			const url = typeof fm.url === "string" ? fm.url : "";
			if (url.trim()) index.register(url, file.path);
		} catch {
			// Unreadable/malformed note: skip; it cannot be a duplicate target we can edit.
		}
	}
	return index;
}
