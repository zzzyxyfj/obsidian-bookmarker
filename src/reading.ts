/** Reading status and highlight helpers. Pure logic, safe to unit test in Node. */

export type ReadingStatus = "unread" | "reading" | "done";
export const READING_STATUSES: readonly ReadingStatus[] = ["unread", "reading", "done"];

/** Only the three canonical statuses are accepted; missing/invalid values mean unread. */
export function normalizeReadingStatus(value: unknown): ReadingStatus {
	if (value === "unread" || value === "reading" || value === "done") return value;
	return "unread";
}

/** Format a Date as a local YYYY-MM-DD string. */
export function formatLocalDate(date: Date = new Date()): string {
	const year = String(date.getFullYear()).padStart(4, "0");
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** Strict YYYY-MM-DD check that also rejects dates the calendar does not have. */
export function isValidReminderDate(value: string): boolean {
	if (typeof value !== "string") return false;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const date = new Date(year, month - 1, day);
	return (
		date.getFullYear() === year &&
		date.getMonth() === month - 1 &&
		date.getDate() === day
	);
}

/** True when a valid reminder date is on or before today (local date by default). */
export function isReminderDue(reminderAt: string, today?: string): boolean {
	if (!isValidReminderDate(reminderAt)) return false;
	const todayStr = today ?? formatLocalDate();
	return reminderAt <= todayStr;
}

export const MAX_HIGHLIGHT_LENGTH = 4000;

function normalizeHighlightText(text: string): string {
	const rawLines = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim());
	while (rawLines.length > 0 && rawLines[0] === "") rawLines.shift();
	while (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") rawLines.pop();
	const lines: string[] = [];
	for (const line of rawLines) {
		if (line === "" && lines.length > 0 && lines[lines.length - 1] === "") continue;
		lines.push(line);
	}
	let result = lines.join("\n");
	if (result.length > MAX_HIGHLIGHT_LENGTH) {
		result = `${result.slice(0, MAX_HIGHLIGHT_LENGTH)}…`;
	}
	return result;
}

/**
 * Format a highlight as a dated Obsidian quote callout. Returns "" for empty text.
 * Blank lines inside the quote become a bare ">" so the callout stays contiguous.
 */
export function formatHighlightBlock(text: string, date: string = formatLocalDate()): string {
	const normalized = normalizeHighlightText(text);
	if (!normalized) return "";
	const quoted = normalized.split("\n").map((line) => (line === "" ? ">" : `> ${line}`));
	return [`> [!quote] ${date}`, ...quoted].join("\n");
}
