import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
	buildClaudeAddArgs,
	buildOpencodeAddArgs,
	findBookmarkerLine,
	sanitizeCliOutput,
} from "../src/api/client-setup";

const endpoint = {
	scriptPath: "D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs",
	apiUrl: "http://127.0.0.1:27125",
	token: "tok123",
};

void test("OpenCode add args use global mcp add with --env and -- separator", () => {
	const args = buildOpencodeAddArgs(endpoint);
	assert.deepEqual(args.slice(0, 4), ["mcp", "add", "--global", "--env"]);
	assert.deepEqual(args.slice(4, 6), ["BOOKMARKER_API_URL=http://127.0.0.1:27125", "--env"]);
	assert.ok(args.includes("BOOKMARKER_API_TOKEN=tok123"));
	const sep = args.indexOf("--");
	assert.deepEqual(args.slice(sep), ["--", "node", endpoint.scriptPath]);
});

void test("Claude add args target user scope with stdio transport", () => {
	const args = buildClaudeAddArgs(endpoint);
	assert.deepEqual(args.slice(0, 5), ["mcp", "add", "--scope", "user", "--env"]);
	assert.ok(args.includes("--transport"));
	assert.ok(args.includes("stdio"));
	const sep = args.indexOf("--");
	assert.deepEqual(args.slice(sep), ["--", "node", endpoint.scriptPath]);
});

void test("mcp list parsing strips ANSI and CLI output masks the token", () => {
	const out = "\u001b[32m✓\u001b[0m bookmarker   connected\nother   pending\n";
	assert.equal(findBookmarkerLine(out), "✓ bookmarker connected");
	assert.equal(findBookmarkerLine("No MCP servers configured"), null);
	assert.equal(sanitizeCliOutput("added tok123 at C:\\cfg", "tok123"), "added *** at C:\\cfg");
});
