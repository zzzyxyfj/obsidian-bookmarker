import { ApiError } from "./types";
import { CaptureOverrides, BOOKMARK_TYPES, sanitizeInlineText } from "../capture-core";
import { sanitizeFileName, sanitizeFolderPath } from "../note-writer";
import { isHttpUrl, isSafeRemoteUrl } from "../url-safety";
import type { BookmarkerSettings } from "../settings";
import { normalizeUrl } from "../duplicates";

export const MAX_URL_LENGTH = 4096;
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 64;
export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_NAME_LENGTH = 100;
export const MAX_IMPORT_ITEMS = 2000;
export const MAX_UPDATE_CHANGES = 200;
export const MAX_DELETE_PATHS = 200;
export const MAX_GET_PATHS = 100;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireObject(value: unknown, where = "request"): Record<string, unknown> {
	if (!isRecord(value)) {
		throw new ApiError("invalid_request", `${where} must be a JSON object`);
	}
	return value;
}

export function assertAllowedKeys(
	value: Record<string, unknown>,
	allowed: readonly string[],
	where: string,
): void {
	const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
	if (unknown.length > 0) {
		throw new ApiError(
			"invalid_request",
			`unknown field(s) in ${where}: ${unknown.join(", ")}`,
			400,
			{ unknown },
		);
	}
}

/** Require an integer within [min, max]. */
export function intInRange(
	value: unknown,
	name: string,
	min: number,
	max: number,
	fallback?: number,
): number {
	if (value === undefined) {
		if (fallback !== undefined) return fallback;
		throw new ApiError("invalid_request", `${name} is required`);
	}
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		throw new ApiError("invalid_request", `${name} must be an integer between ${min} and ${max}`, 400, {
			field: name,
		});
	}
	return value;
}

/** Parse a numeric query-string value with the same range rules. */
export function queryIntInRange(
	raw: string | undefined,
	name: string,
	min: number,
	max: number,
	fallback: number,
): number {
	if (raw === undefined || raw === "") return fallback;
	if (!/^-?\d+$/.test(raw)) {
		throw new ApiError("invalid_request", `${name} must be an integer between ${min} and ${max}`, 400, {
			field: name,
		});
	}
	return intInRange(Number(raw), name, min, max);
}

export function validateTagName(raw: unknown, field = "tag"): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_field", `${field} must be a string`, 400, { field });
	}
	const tag = raw.replace(/^#/, "").trim();
	if (!tag) throw new ApiError("invalid_field", `${field} must not be empty`, 400, { field });
	if (tag.length > MAX_TAG_LENGTH) {
		throw new ApiError("invalid_field", `${field} is longer than ${MAX_TAG_LENGTH} characters`, 400, {
			field,
		});
	}
	if (/[\s,#]/.test(tag)) {
		throw new ApiError("invalid_field", `${field} must not contain whitespace, commas or #`, 400, {
			field,
		});
	}
	return tag;
}

/** Validate + dedupe (case-insensitive) a tag list for overrides / patch replace. */
export function validateTagList(raw: unknown, field = "tags"): string[] {
	if (!Array.isArray(raw)) {
		throw new ApiError("invalid_field", `${field} must be an array of strings`, 400, { field });
	}
	if (raw.length > MAX_TAGS * 2) {
		throw new ApiError("invalid_field", `${field} has too many entries`, 400, { field });
	}
	const seen = new Set<string>();
	const out: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== "string") {
			throw new ApiError("invalid_field", `${field} entries must be strings`, 400, { field });
		}
		const cleaned = entry.replace(/^#/, "").trim();
		if (!cleaned) continue;
		if (cleaned.length > MAX_TAG_LENGTH) {
			throw new ApiError("invalid_field", `tag in ${field} is longer than ${MAX_TAG_LENGTH} characters`, 400, {
				field,
			});
		}
		if (/[\s,]/.test(cleaned)) {
			throw new ApiError("invalid_field", `tag in ${field} must not contain whitespace or commas`, 400, {
				field,
			});
		}
		const key = cleaned.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(cleaned);
	}
	if (out.length > MAX_TAGS) {
		throw new ApiError("invalid_field", `at most ${MAX_TAGS} tags are allowed`, 400, { field });
	}
	return out;
}

const INTERNAL_FOLDER = "_assets";
const TRASH_FOLDER = "_trash";

/** Validate a relative destination folder against root/internal folders. "" = root. */
export function validateFolder(raw: unknown, settings: BookmarkerSettings): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_field", "folder must be a string", 400, { field: "folder" });
	}
	const cleanedInput = raw.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
	if (!cleanedInput) return "";
	const segments = cleanedInput.split("/");
	for (const seg of segments) {
		if (!seg || seg === "." || seg === "..") {
			throw new ApiError("invalid_field", `invalid folder path: ${raw}`, 400, { field: "folder" });
		}
	}
	const sanitized = sanitizeFolderPath(cleanedInput);
	if (sanitized !== cleanedInput) {
		throw new ApiError("invalid_field", `folder contains unsupported characters: ${raw}`, 400, {
			field: "folder",
		});
	}
	const broken = sanitizeFolderPath(settings.brokenFolderName || "_broken");
	if (
		sanitized === INTERNAL_FOLDER ||
		sanitized.startsWith(`${INTERNAL_FOLDER}/`) ||
		sanitized === TRASH_FOLDER ||
		sanitized.startsWith(`${TRASH_FOLDER}/`) ||
		(broken && (sanitized === broken || sanitized.startsWith(`${broken}/`)))
	) {
		throw new ApiError("invalid_field", `folder is managed internally and cannot be a destination: ${raw}`, 400, {
			field: "folder",
		});
	}
	return sanitized;
}

export function validateTitle(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_field", "title must be a string", 400, { field: "title" });
	}
	const clean = sanitizeInlineText(raw);
	if (!clean) throw new ApiError("invalid_field", "title must not be empty", 400, { field: "title" });
	if (clean.length > MAX_TITLE_LENGTH) {
		throw new ApiError("invalid_field", `title is longer than ${MAX_TITLE_LENGTH} characters`, 400, {
			field: "title",
		});
	}
	return clean;
}

export function validateDescription(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_field", "description must be a string", 400, {
			field: "description",
		});
	}
	const clean = sanitizeInlineText(raw);
	if (clean.length > MAX_DESCRIPTION_LENGTH) {
		throw new ApiError("invalid_field", `description is longer than ${MAX_DESCRIPTION_LENGTH} characters`, 400, {
			field: "description",
		});
	}
	return clean;
}

export function validateName(raw: unknown): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_field", "name must be a string", 400, { field: "name" });
	}
	const trimmed = raw.trim();
	if (!trimmed) throw new ApiError("invalid_field", "name must not be empty", 400, { field: "name" });
	return sanitizeFileName(trimmed).slice(0, MAX_NAME_LENGTH).trim() || "Bookmark";
}

export function validateType(raw: unknown): string {
	if (typeof raw !== "string" || !(BOOKMARK_TYPES as readonly string[]).includes(raw)) {
		throw new ApiError(
			"invalid_field",
			`type must be one of: ${BOOKMARK_TYPES.join(", ")}`,
			400,
			{ field: "type" },
		);
	}
	return raw;
}

/** Validate a target URL; when private targets are disabled, literal private hosts are refused. */
export function validateTargetUrl(raw: unknown, allowPrivate: boolean): string {
	if (typeof raw !== "string") {
		throw new ApiError("invalid_url", "url must be a string", 400, { field: "url" });
	}
	const url = raw.trim();
	if (!url || url.length > MAX_URL_LENGTH) {
		throw new ApiError("invalid_url", `url must be 1-${MAX_URL_LENGTH} characters`, 400, { field: "url" });
	}
	if (!isHttpUrl(url)) {
		throw new ApiError("invalid_url", "url must be a valid http(s) URL", 400, { field: "url" });
	}
	if (!allowPrivate && !isSafeRemoteUrl(url)) {
		throw new ApiError(
			"private_target_not_allowed",
			"private/loopback target URLs are disabled by Bookmarker's Agent API settings",
			400,
			{ field: "url" },
		);
	}
	return url;
}

const OVERRIDE_KEYS = [
	"title",
	"name",
	"description",
	"tags",
	"folder",
	"type",
	"favorite",
] as const;

export function validateCaptureOverrides(
	raw: unknown,
	settings: BookmarkerSettings,
): CaptureOverrides {
	if (raw === undefined || raw === null) return {};
	const obj = requireObject(raw, "overrides");
	const unknown = Object.keys(obj).filter((k) => !(OVERRIDE_KEYS as readonly string[]).includes(k));
	if (unknown.length > 0) {
		throw new ApiError("invalid_field", `unknown override field(s): ${unknown.join(", ")}`, 400, {
			unknown,
		});
	}
	const out: CaptureOverrides = {};
	if (obj.title !== undefined) out.title = validateTitle(obj.title);
	if (obj.name !== undefined) out.name = validateName(obj.name);
	if (obj.description !== undefined) out.description = validateDescription(obj.description);
	if (obj.tags !== undefined) out.tags = validateTagList(obj.tags, "overrides.tags");
	if (obj.folder !== undefined) out.folder = validateFolder(obj.folder, settings);
	if (obj.type !== undefined) out.type = validateType(obj.type);
	if (obj.favorite !== undefined) {
		if (typeof obj.favorite !== "boolean") {
			throw new ApiError("invalid_field", "favorite must be a boolean", 400, { field: "favorite" });
		}
		out.favorite = obj.favorite;
	}
	return out;
}

/** Merge validated overrides: fields present on `item` replace those on `base`. */
export function mergeCaptureOverrides(
	base: CaptureOverrides | undefined,
	item: CaptureOverrides | undefined,
): CaptureOverrides | undefined {
	if (!base && !item) return undefined;
	const out: CaptureOverrides = { ...(base ?? {}) };
	if (item) {
		for (const key of OVERRIDE_KEYS) {
			if (item[key] !== undefined) {
				(out as Record<string, unknown>)[key] = item[key];
			}
		}
	}
	return out;
}

export function validateOnDuplicate(raw: unknown): "skip" | "allow" {
	if (raw === undefined) return "skip";
	if (raw === "skip" || raw === "allow") return raw;
	throw new ApiError("invalid_request", 'onDuplicate must be "skip" or "allow"');
}

// --- update_bookmarks -------------------------------------------------------

export interface CurrentBookmarkFields {
	title: string;
	description: string;
	tags: string[];
	folder: string;
	type: string;
	favorite: boolean;
	hidden: boolean;
	broken: boolean;
	name: string;
}

export interface NormalizedPatch {
	title?: string;
	description?: string;
	tags?: string[];
	addTags?: string[];
	removeTags?: string[];
	folder?: string;
	type?: string;
	favorite?: boolean;
	hidden?: boolean;
	broken?: boolean;
	name?: string;
}

export interface PlannedUpdate {
	next: CurrentBookmarkFields;
	changes: Record<string, { from: unknown; to: unknown }>;
}

const PATCH_KEYS = [
	"title",
	"description",
	"tags",
	"addTags",
	"removeTags",
	"folder",
	"type",
	"favorite",
	"hidden",
	"broken",
	"name",
] as const;

/** Validate a patch object (strict keys, field rules, tag semantics). */
export function validatePatch(raw: unknown, settings: BookmarkerSettings): NormalizedPatch {
	const obj = requireObject(raw, "patch");
	const unknown = Object.keys(obj).filter((k) => !(PATCH_KEYS as readonly string[]).includes(k));
	if (unknown.length > 0) {
		throw new ApiError("invalid_field", `unknown patch field(s): ${unknown.join(", ")}`, 400, {
			unknown,
		});
	}
	if (Object.keys(obj).length === 0) {
		throw new ApiError("invalid_field", "patch must contain at least one field");
	}
	const hasReplace = obj.tags !== undefined;
	const hasAddRemove = obj.addTags !== undefined || obj.removeTags !== undefined;
	if (hasReplace && hasAddRemove) {
		throw new ApiError("invalid_field", "tags cannot be combined with addTags/removeTags", 400, {
			field: "tags",
		});
	}
	const patch: NormalizedPatch = {};
	if (obj.title !== undefined) patch.title = validateTitle(obj.title);
	if (obj.description !== undefined) patch.description = validateDescription(obj.description);
	if (hasReplace) patch.tags = validateTagList(obj.tags, "patch.tags");
	if (obj.addTags !== undefined) patch.addTags = validateTagList(obj.addTags, "patch.addTags");
	if (obj.removeTags !== undefined) patch.removeTags = validateTagList(obj.removeTags, "patch.removeTags");
	if (obj.folder !== undefined) patch.folder = validateFolder(obj.folder, settings);
	if (obj.type !== undefined) patch.type = validateType(obj.type);
	if (obj.name !== undefined) patch.name = validateName(obj.name);
	for (const key of ["favorite", "hidden", "broken"] as const) {
		if (obj[key] !== undefined) {
			if (typeof obj[key] !== "boolean") {
				throw new ApiError("invalid_field", `${key} must be a boolean`, 400, { field: key });
			}
			patch[key] = obj[key] as boolean;
		}
	}
	return patch;
}

function applyTagPatch(current: string[], patch: NormalizedPatch): string[] {
	if (patch.tags !== undefined) return [...patch.tags];
	const remove = new Set((patch.removeTags ?? []).map((t) => t.toLowerCase()));
	const seen = new Set<string>();
	const out: string[] = [];
	for (const tag of current) {
		const key = tag.toLowerCase();
		if (remove.has(key) || seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	for (const tag of patch.addTags ?? []) {
		const key = tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(tag);
	}
	if (out.length > MAX_TAGS) {
		throw new ApiError("invalid_field", `resulting tag list exceeds ${MAX_TAGS} tags`, 400, {
			field: "tags",
		});
	}
	return out;
}

/** Compute the next field values and a per-field diff. Pure. */
export function planUpdate(
	previous: CurrentBookmarkFields,
	patch: NormalizedPatch,
): PlannedUpdate {
	const next: CurrentBookmarkFields = {
		...previous,
		tags: [...previous.tags],
	};
	const changes: Record<string, { from: unknown; to: unknown }> = {};
	const set = <K extends keyof CurrentBookmarkFields>(key: K, value: CurrentBookmarkFields[K]) => {
		if (key === "tags") {
			const a = JSON.stringify(previous.tags.map((t) => t.toLowerCase()));
			const b = JSON.stringify((value as string[]).map((t) => t.toLowerCase()));
			if (a === b) return;
		} else if (previous[key] === value) {
			return;
		}
		next[key] = value;
		changes[key] = { from: previous[key], to: value };
	};
	if (patch.title !== undefined) set("title", patch.title);
	if (patch.description !== undefined) set("description", patch.description);
	if (patch.tags !== undefined || patch.addTags !== undefined || patch.removeTags !== undefined) {
		set("tags", applyTagPatch(previous.tags, patch));
	}
	if (patch.folder !== undefined) set("folder", patch.folder);
	if (patch.type !== undefined) set("type", patch.type);
	if (patch.favorite !== undefined) set("favorite", patch.favorite);
	if (patch.hidden !== undefined) set("hidden", patch.hidden);
	if (patch.broken !== undefined) set("broken", patch.broken);
	if (patch.name !== undefined) set("name", patch.name);
	return { next, changes };
}

/** Stable normalized key for duplicate path detection inside a batch. */
export function normalizedPathKey(path: string): string {
	return path.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
}

/** Helper re-exported for tests: normalized URL equality. */
export function sameNormalizedUrl(a: string, b: string): boolean {
	return normalizeUrl(a) === normalizeUrl(b);
}
