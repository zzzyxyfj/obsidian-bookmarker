import { App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml } from "obsidian";
import type { BookmarkItem } from "./bookmark-data";
import { findDuplicate } from "./duplicates";
import {
	serializeBackupJson,
	serializeCsv,
	serializeNetscapeHtml,
	type BackupFile,
	type BackupRecord,
} from "./export";
import { t } from "./i18n";
import { ensureFolder, sanitizeFileName, sanitizeFolderPath, uniqueName } from "./note-writer";
import type { BookmarkerSettings } from "./settings";
import { isHttpUrl } from "./url-safety";

export type ExportFormat = "json" | "csv" | "html";

export interface ExportResult {
	path: string;
	count: number;
}

export interface RestoreResult {
	restored: number;
	skipped: number;
	failed: number;
}

export const DEFAULT_EXPORT_FOLDER = "Bookmarker Exports";

/** Normalize the configured export folder, falling back to the vault-root default. */
export function resolveExportFolder(exportFolder: string | undefined): string {
	const resolved = normalizePath(sanitizeFolderPath((exportFolder ?? "").trim()));
	return resolved || DEFAULT_EXPORT_FOLDER;
}

function sortItemsByPath(items: BookmarkItem[]): BookmarkItem[] {
	return [...items].sort((a, b) => a.file.path.localeCompare(b.file.path));
}

/**
 * Read each bookmark note's raw frontmatter and body for a full-fidelity JSON
 * backup. Any unreadable or unparseable frontmatter fails the whole export so
 * fields are never silently dropped.
 */
export async function collectBackupRecords(
	app: App,
	items: BookmarkItem[],
): Promise<BackupRecord[]> {
	const records: BackupRecord[] = [];
	for (const item of sortItemsByPath(items)) {
		let content: string;
		try {
			content = await app.vault.read(item.file);
		} catch {
			throw new Error(t("Could not read bookmark: {path}", { path: item.file.path }));
		}
		const info = getFrontMatterInfo(content);
		if (!info.exists) {
			records.push({
				folder: item.folder,
				fileName: item.file.basename,
				frontmatter: {},
				body: content,
			});
			continue;
		}
		let parsed: unknown;
		try {
			parsed = parseYaml(info.frontmatter);
		} catch {
			throw new Error(t("Could not read bookmark: {path}", { path: item.file.path }));
		}
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			throw new Error(t("Could not read bookmark: {path}", { path: item.file.path }));
		}
		records.push({
			folder: item.folder,
			fileName: item.file.basename,
			frontmatter: parsed as Record<string, unknown>,
			body: content.slice(info.contentStart),
		});
	}
	return records;
}

function pad2(value: number): string {
	return String(value).padStart(2, "0");
}

function exportTimestamp(date: Date): string {
	return (
		`${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
		`-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
	);
}

/** Serialize bookmarks and write a new timestamped file inside the vault export folder. */
export async function exportBookmarksToVault(
	app: App,
	settings: BookmarkerSettings,
	items: BookmarkItem[],
	format: ExportFormat,
	pluginVersion?: string,
): Promise<ExportResult> {
	let content: string;
	if (format === "json") {
		const records = await collectBackupRecords(app, items);
		content = serializeBackupJson(records, {
			exportedAt: new Date().toISOString(),
			pluginVersion,
			rootFolder: normalizePath(settings.rootFolder),
		});
	} else if (format === "csv") {
		content = serializeCsv(items);
	} else {
		content = serializeNetscapeHtml(items);
	}

	const dir = resolveExportFolder(settings.exportFolder);
	await ensureFolder(app, dir);
	const base = `bookmarks-${exportTimestamp(new Date())}`;
	const name = uniqueName(app, dir, base, format);
	const path = normalizePath(`${dir}/${name}.${format}`);
	await app.vault.create(path, content);
	return { path, count: items.length };
}

function buildRestoredContent(record: BackupRecord): string {
	const frontmatter = stringifyYaml(record.frontmatter).replace(/\s+$/, "");
	if (!record.body) return `---\n${frontmatter}\n---\n`;
	return `---\n${frontmatter}\n---\n\n${record.body}`;
}

/**
 * Restore notes from a Bookmarker JSON backup: skip exact existing URLs, keep
 * original frontmatter + body, create folders, and number colliding file names.
 */
export async function restoreBookmarks(
	app: App,
	settings: BookmarkerSettings,
	backup: BackupFile,
	onProgress?: (done: number, total: number) => void,
): Promise<RestoreResult> {
	let restored = 0;
	let skipped = 0;
	let failed = 0;
	const root = normalizePath(settings.rootFolder);
	const total = backup.bookmarks.length;
	for (let i = 0; i < total; i++) {
		onProgress?.(i + 1, total);
		const record = backup.bookmarks[i];
		const rawUrl = record.frontmatter.url;
		const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
		if (!isHttpUrl(url)) {
			failed++;
			continue;
		}
		const existing = findDuplicate(app, settings.rootFolder, url);
		if (existing?.exact) {
			skipped++;
			continue;
		}
		const safeFolder = sanitizeFolderPath(record.folder ?? "");
		const targetDir = safeFolder ? normalizePath(`${root}/${safeFolder}`) : root;
		const title =
			typeof record.frontmatter.title === "string" ? record.frontmatter.title : "";
		const desiredName = record.fileName || title || "Bookmark";
		try {
			await ensureFolder(app, targetDir);
			const name = uniqueName(app, targetDir, sanitizeFileName(desiredName));
			const path = normalizePath(`${targetDir}/${name}.md`);
			await app.vault.create(path, buildRestoredContent(record));
			restored++;
		} catch (error) {
			failed++;
			const path = normalizePath(`${targetDir}/${sanitizeFileName(desiredName)}.md`);
			console.warn(`[bookmarker] restore failed for ${path}:`, error);
		}
	}
	return { restored, skipped, failed };
}
