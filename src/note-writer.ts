import { App, normalizePath, stringifyYaml, TFile, TFolder } from "obsidian";
import { BookmarkerSettings } from "./settings";
import { BookmarkDraft } from "./types";
import { isSafeRemoteUrl } from "./url-safety";
import { proxiedImage } from "./image";
import { parseWikilink, toWikilink } from "./cover";
import { t } from "./i18n";
import { formatHighlightBlock, formatLocalDate } from "./reading";

// Standard Open Graph image ratio (1200x630). Supplied to the link-embed card so
// the obsidian-link-embed plugin renders without re-fetching image dimensions.
const DEFAULT_ASPECT_RATIO = 1.91;

/**
 * Write a bookmark note from the final (user-confirmed) draft. A remote preview image
 * is rendered as an obsidian-link-embed card referencing the external URL; a vault
 * image is rendered as a native embed. Returns the vault path of the created note.
 */
export async function writeBookmarkNote(
	app: App,
	settings: BookmarkerSettings,
	draft: BookmarkDraft,
): Promise<string> {
	const root = normalizePath(settings.rootFolder);
	const safeFolder = sanitizeFolderPath(draft.folder);
	const targetDir = safeFolder ? normalizePath(`${root}/${safeFolder}`) : root;
	await ensureFolder(app, targetDir);

	const name = uniqueName(app, targetDir, draft.name || draft.title);
	const notePath = normalizePath(`${targetDir}/${name}.md`);
	await app.vault.create(notePath, buildNote(draft, settings));
	return notePath;
}

/** Filesystem-safe relative folder path: drop ".."/"." segments and illegal chars. */
export function sanitizeFolderPath(folder: string): string {
	return folder
		.split(/[/\\]+/)
		.map((seg) => seg.replace(/[\\/:*?"<>|]/g, "").trim())
		.filter((seg) => seg && seg !== "." && seg !== "..")
		.join("/");
}

/** Create a folder and any missing parents, tolerating folders that already exist. */
export async function ensureFolder(app: App, path: string): Promise<void> {
	let current = "";
	for (const part of path.split("/")) {
		current = current ? `${current}/${part}` : part;
		const existing = app.vault.getAbstractFileByPath(current);
		if (existing instanceof TFolder) continue;
		if (existing) {
			throw new Error(
				t("a file already exists where a folder is expected: {path}", { path: current }),
			);
		}
		try {
			await app.vault.createFolder(current);
		} catch (error) {
			// Another writer (API task / manual capture) may have created it between
			// the lookup and the create call. Re-check before failing.
			const now = app.vault.getAbstractFileByPath(current);
			if (now instanceof TFolder) continue;
			throw error;
		}
	}
}

/** Readable, filesystem-safe file name, deduped against the folder with " 1", " 2". */
export function uniqueName(app: App, dir: string, name: string, ext = "md"): string {
	const base = sanitizeFileName(name);
	let candidate = base;
	let n = 1;
	while (app.vault.getAbstractFileByPath(normalizePath(`${dir}/${candidate}.${ext}`))) {
		candidate = `${base} ${n++}`;
	}
	return candidate;
}

/** Strip characters Obsidian/filesystems reject, keep it readable. */
export function sanitizeFileName(name: string): string {
	let out = "";
	for (const ch of name) {
		const code = ch.charCodeAt(0);
		const illegal = '\\/:*?"<>|'.includes(ch);
		const control = code <= 0x1f || code === 0x7f;
		out += illegal || control ? " " : ch;
	}
	out = out.replace(/\s+/g, " ").trim().slice(0, 100).trim();
	return out || "Bookmark";
}

function buildNote(draft: BookmarkDraft, settings: BookmarkerSettings): string {
	const title = sanitizeText(draft.title) || draft.domain || "Bookmark";
	const description = sanitizeText(draft.description);
	// A vault cover is a wikilink and is stored verbatim; a remote one keeps the
	// SSRF check plus the proxy wrapper.
	const localCover = draft.imageUrl ? parseWikilink(draft.imageUrl) : null;
	const safeImage =
		!localCover && draft.imageUrl && isSafeRemoteUrl(draft.imageUrl) ? draft.imageUrl : "";
	const remoteImage = safeImage ? proxiedImage(safeImage, settings.useImageProxy) : "";
	const image = localCover ? toWikilink(localCover) : remoteImage;
	const favicon =
		draft.faviconUrl && isSafeRemoteUrl(draft.faviconUrl) ? draft.faviconUrl : "";

	const frontmatter = stringifyYaml({
		url: draft.url,
		title,
		description,
		created: draft.created || new Date().toISOString(),
		domain: draft.domain,
		type: draft.type,
		favorite: draft.favorite,
		tags: draft.tags,
		image,
		favicon,
		archive: "",
		source: "obsidian-bookmarker",
	}).replace(/\s+$/, "");

	const body: string[] = [`# ${title}`, ""];
	if (localCover) {
		// Local cover: a native embed. The link-embed card gets no `image` key — it
		// cannot render a vault resource path — but still shows title/description.
		body.push(`![[${localCover}]]`, "");
		const card = stringifyYaml({
			title,
			description,
			url: draft.url,
			favicon,
			aspectRatio: DEFAULT_ASPECT_RATIO,
		}).replace(/\s+$/, "");
		body.push("```embed", card, "```", "");
	} else if (remoteImage) {
		// obsidian-link-embed card: renders the image by URL (no local file).
		const card = stringifyYaml({
			title,
			image: remoteImage,
			description,
			url: draft.url,
			favicon,
			aspectRatio: DEFAULT_ASPECT_RATIO,
		}).replace(/\s+$/, "");
		body.push("```embed", card, "```", "");
	} else if (description) {
		body.push(description, "");
	}
	// Fallback link, useful even without the link-embed plugin installed.
	body.push(`[${draft.domain}](${draft.url})`, "");

	return `---\n${frontmatter}\n---\n\n${body.join("\n")}`;
}

/** Collapse control chars and whitespace so page text can't break note structure. */
function sanitizeText(value: string): string {
	let out = "";
	for (const ch of value) {
		const code = ch.charCodeAt(0);
		// Replace C0 controls (incl. CR/LF/tab), DEL, and line/paragraph separators.
		const isControl =
			code <= 0x1f || code === 0x7f || code === 0x2028 || code === 0x2029;
		out += isControl ? " " : ch;
	}
	return out.replace(/\s+/g, " ").trim();
}

/** Insert `blockLines` at the end of a "## <sectionTitle>" section (or append the section). */
function insertIntoSection(
	data: string,
	sectionTitle: string,
	blockLines: string[],
	separateEntries: boolean,
): string {
	const lines = data.split("\n");
	const headingRe = new RegExp(`^##\\s+${sectionTitle}\\s*$`);
	const sectionIdx = lines.findIndex((l) => headingRe.test(l));
	if (sectionIdx === -1) {
		while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
		lines.push("", `## ${sectionTitle}`, ...blockLines);
		return lines.join("\n") + "\n";
	}
	// Insert before the next heading after the section, or at the section's end.
	let insertAt = lines.length;
	for (let i = sectionIdx + 1; i < lines.length; i++) {
		if (/^#{1,6}\s/.test(lines[i])) {
			insertAt = i;
			break;
		}
	}
	while (insertAt > sectionIdx + 1 && lines[insertAt - 1].trim() === "") insertAt--;
	const insert = [...blockLines];
	if (separateEntries) {
		const hasContent = lines.slice(sectionIdx + 1, insertAt).some((l) => l.trim() !== "");
		if (hasContent) insert.unshift("");
		if (insertAt < lines.length) insert.push("");
	}
	lines.splice(insertAt, 0, ...insert);
	return lines.join("\n");
}

/** Append a dated bullet under a "## Notes" section in a bookmark's body. */
export async function appendNote(app: App, file: TFile, text: string): Promise<void> {
	const clean = text.replace(/\s+/g, " ").trim();
	if (!clean) return;
	const date = new Date().toISOString().slice(0, 10);
	const line = `- [${date}] ${clean}`;
	await app.vault.process(file, (data) =>
		insertIntoSection(data, "Notes", [line], false),
	);
}

/** Append a dated quote callout under a "## Highlights" section in a bookmark's body. */
export async function appendHighlight(app: App, file: TFile, text: string): Promise<void> {
	const block = formatHighlightBlock(text, formatLocalDate());
	if (!block) return;
	await app.vault.process(file, (data) =>
		insertIntoSection(data, "Highlights", block.split("\n"), true),
	);
}
