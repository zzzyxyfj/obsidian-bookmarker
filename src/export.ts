import type { BookmarkItem } from "./bookmark-data";
import { t } from "./i18n";

export interface BackupRecord {
	folder: string;
	fileName: string;
	frontmatter: Record<string, unknown>;
	body: string;
}

export interface BackupFile {
	format: "bookmarker-backup";
	version: 1;
	exportedAt: string;
	pluginVersion?: string;
	rootFolder?: string;
	bookmarks: BackupRecord[];
}

const CSV_HEADER = [
	"url",
	"title",
	"tags",
	"folder",
	"created",
	"cover",
	"excerpt",
	"favorite",
	"type",
	"domain",
	"hidden",
	"broken",
	"readingStatus",
	"reminderAt",
] as const;

/** Escape a single CSV field per RFC 4180 (quote fields with , " CR LF). */
export function csvEscape(value: string): string {
	const text = String(value);
	if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
	return text;
}

/**
 * Raindrop-compatible CSV. The leading columns match what `parseImport` reads
 * (url,title,tags,folder,created,cover,excerpt,favorite); extra columns are
 * ignored by the existing CSV importer.
 */
export function serializeCsv(items: BookmarkItem[]): string {
	const lines: string[] = [CSV_HEADER.join(",")];
	for (const item of items) {
		const cover = /^https?:\/\//i.test(item.image) ? item.image : "";
		const row: string[] = [
			item.url,
			item.title,
			item.tags.join(","),
			item.folder,
			item.created,
			cover,
			item.description,
			item.favorite ? "true" : "false",
			item.type,
			item.domain,
			item.hidden ? "true" : "false",
			item.broken ? "true" : "false",
			item.readingStatus ?? "",
			item.reminderAt ?? "",
		];
		lines.push(row.map(csvEscape).join(","));
	}
	return `${lines.join("\n")}\n`;
}

/** Escape HTML text and double-quoted attribute values. */
export function htmlEscape(value: string): string {
	return String(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

interface FolderNode {
	name: string;
	children: Map<string, FolderNode>;
	items: BookmarkItem[];
}

function folderNode(name: string): FolderNode {
	return { name, children: new Map(), items: [] };
}

function encodeHref(url: string): string {
	try {
		return htmlEscape(encodeURI(url));
	} catch {
		return htmlEscape(url);
	}
}

function addDateSeconds(created: string): number | null {
	if (!created) return null;
	const ms = Date.parse(created);
	if (!Number.isFinite(ms)) return null;
	const seconds = Math.floor(ms / 1000);
	return seconds > 0 ? seconds : null;
}

/** Standard Netscape bookmark HTML with one nested <DL> folder per category path. */
export function serializeNetscapeHtml(items: BookmarkItem[]): string {
	const root = folderNode("");
	for (const item of items) {
		const segments = item.folder.split(/[/\\]+/).filter(Boolean);
		let node = root;
		for (const segment of segments) {
			let child = node.children.get(segment);
			if (!child) {
				child = folderNode(segment);
				node.children.set(segment, child);
			}
			node = child;
		}
		node.items.push(item);
	}

	const lines: string[] = [
		"<!DOCTYPE NETSCAPE-Bookmark-file-1>",
		"<!-- This is an automatically generated file. It will be read and overwritten. -->",
		'<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
		"<TITLE>Bookmarks</TITLE>",
		"<H1>Bookmarks</H1>",
		"<DL><p>",
	];

	const renderNode = (node: FolderNode, indent: string): void => {
		for (const child of node.children.values()) {
			lines.push(`${indent}<DT><H3>${htmlEscape(child.name)}</H3>`);
			lines.push(`${indent}<DL><p>`);
			renderNode(child, `${indent}  `);
			lines.push(`${indent}</DL><p>`);
		}
		for (const item of node.items) {
			let line = `${indent}<DT><A HREF="${encodeHref(item.url)}"`;
			const addDate = addDateSeconds(item.created);
			if (addDate !== null) line += ` ADD_DATE="${addDate}"`;
			if (item.tags.length > 0) {
				line += ` TAGS="${htmlEscape(item.tags.join(","))}"`;
			}
			line += `>${htmlEscape(item.title)}</A>`;
			lines.push(line);
			if (item.description) {
				lines.push(`${indent}<DD>${htmlEscape(item.description)}`);
			}
		}
	};
	renderNode(root, "  ");
	lines.push("</DL><p>");
	return `${lines.join("\n")}\n`;
}

export function serializeBackupJson(
	records: BackupRecord[],
	meta: { exportedAt: string; pluginVersion?: string; rootFolder?: string },
): string {
	const backup: BackupFile = {
		format: "bookmarker-backup",
		version: 1,
		exportedAt: meta.exportedAt,
		...(meta.pluginVersion !== undefined ? { pluginVersion: meta.pluginVersion } : {}),
		...(meta.rootFolder !== undefined ? { rootFolder: meta.rootFolder } : {}),
		bookmarks: records,
	};
	return `${JSON.stringify(backup, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidBackup(detail?: string): Error {
	const base = t("Invalid backup file.");
	return new Error(detail ? `${base} (${detail})` : base);
}

/** Parse and strictly validate a Bookmarker JSON backup. Throws on invalid data. */
export function parseBackupJson(text: string): BackupFile {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw invalidBackup();
	}
	if (!isRecord(raw) || raw.format !== "bookmarker-backup") throw invalidBackup();
	if (raw.version !== 1) {
		throw new Error(
			t("Unsupported backup version: {version}", { version: String(raw.version) }),
		);
	}
	if (!Array.isArray(raw.bookmarks)) throw invalidBackup("bookmarks");

	const bookmarks: BackupRecord[] = [];
	for (let i = 0; i < raw.bookmarks.length; i++) {
		const entry: unknown = raw.bookmarks[i];
		const where = `bookmarks[${i}]`;
		if (!isRecord(entry)) throw invalidBackup(where);
		if (entry.folder !== undefined && typeof entry.folder !== "string") {
			throw invalidBackup(`${where}.folder`);
		}
		const folder = typeof entry.folder === "string" ? entry.folder : "";
		if (!isRecord(entry.frontmatter)) throw invalidBackup(`${where}.frontmatter`);
		if (entry.body !== undefined && entry.body !== null && typeof entry.body !== "string") {
			throw invalidBackup(`${where}.body`);
		}
		const body = typeof entry.body === "string" ? entry.body : "";
		if (
			entry.fileName !== undefined &&
			entry.fileName !== null &&
			typeof entry.fileName !== "string"
		) {
			throw invalidBackup(`${where}.fileName`);
		}
		let fileName = typeof entry.fileName === "string" ? entry.fileName : "";
		if (!fileName.trim()) {
			const title = entry.frontmatter.title;
			fileName = typeof title === "string" && title.trim() ? title : "Bookmark";
		}
		bookmarks.push({
			folder,
			fileName,
			frontmatter: { ...entry.frontmatter },
			body,
		});
	}

	const backup: BackupFile = {
		format: "bookmarker-backup",
		version: 1,
		exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : "",
		...(typeof raw.pluginVersion === "string" ? { pluginVersion: raw.pluginVersion } : {}),
		...(typeof raw.rootFolder === "string" ? { rootFolder: raw.rootFolder } : {}),
		bookmarks,
	};
	return backup;
}
