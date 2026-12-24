/** Upper bound on searchable text stored per bookmark (characters). */
export const MAX_INDEXED_CHARS = 100_000;

/** Remove plugin-generated ```embed fenced blocks, leaving ordinary code blocks intact. */
function stripEmbedBlocks(markdown: string): string {
	const lines = markdown.split(/\r?\n/);
	const kept: string[] = [];
	let inEmbed = false;
	for (const line of lines) {
		if (inEmbed) {
			if (/^\s*```\s*$/.test(line)) inEmbed = false;
			continue;
		}
		if (/^\s*```embed\b/i.test(line)) {
			inEmbed = true;
			continue;
		}
		kept.push(line);
	}
	return kept.join("\n");
}

/**
 * Turn a note body (frontmatter already removed) into lowercase plain text suitable
 * for substring matching: embed blocks are dropped, whitespace is collapsed, and the
 * result is truncated to {@link MAX_INDEXED_CHARS}.
 */
export function extractSearchableBody(markdownBody: string): string {
	if (!markdownBody) return "";
	const text = stripEmbedBlocks(markdownBody)
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
	return text.slice(0, MAX_INDEXED_CHARS);
}

/** In-memory full-text index: vault path -> lowercased searchable note body. */
export class FullTextIndex {
	private readonly entries = new Map<string, string>();

	/** Index a note body (frontmatter already removed); empty text removes the entry. */
	update(path: string, markdownBody: string): void {
		this.setText(path, extractSearchableBody(markdownBody));
	}

	/** Store already-extracted searchable text (used when merging a freshly built index). */
	setText(path: string, searchableText: string): void {
		if (searchableText) this.entries.set(path, searchableText);
		else this.entries.delete(path);
	}

	remove(path: string): void {
		this.entries.delete(path);
	}

	/** Move the indexed text for `oldPath` to `newPath`, overwriting any existing target. */
	rename(oldPath: string, newPath: string): void {
		if (oldPath === newPath) return;
		const text = this.entries.get(oldPath);
		if (text === undefined) return;
		this.entries.delete(oldPath);
		this.entries.set(newPath, text);
	}

	get(path: string): string {
		return this.entries.get(path) ?? "";
	}

	clear(): void {
		this.entries.clear();
	}

	size(): number {
		return this.entries.size;
	}
}
