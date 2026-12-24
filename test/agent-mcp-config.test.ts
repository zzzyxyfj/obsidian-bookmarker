import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
	buildAgentConfigText,
	buildClaudeCliCommand,
	buildMcpServersConfig,
	buildOpenCodeConfig,
	buildStdioConfig,
	type BridgeEndpoint,
} from "../src/api/mcp-config";

const endpoint: BridgeEndpoint = {
	scriptPath: "D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs",
	apiUrl: "http://127.0.0.1:27125",
	token: "abc123",
};

void test("stdio descriptor is portable command/args/env", () => {
	const obj = JSON.parse(buildStdioConfig(endpoint)) as {
		command: string;
		args: string[];
		env: Record<string, string>;
	};
	assert.equal(obj.command, "node");
	assert.deepEqual(obj.args, [endpoint.scriptPath]);
	assert.equal(obj.env.BOOKMARKER_API_URL, endpoint.apiUrl);
	assert.equal(obj.env.BOOKMARKER_API_TOKEN, "abc123");
});

void test("mcpServers shape uses command string + args + env (not OpenCode's shape)", () => {
	const obj = JSON.parse(buildMcpServersConfig(endpoint)) as {
		mcpServers: {
			bookmarker: { command: string; args: string[]; env: Record<string, string>; type?: string };
		};
	};
	const server = obj.mcpServers.bookmarker;
	assert.equal(server.command, "node");
	assert.deepEqual(server.args, [endpoint.scriptPath]);
	assert.equal(server.env.BOOKMARKER_API_TOKEN, "abc123");
	assert.equal(server.type, undefined);
});

void test("OpenCode config matches current mcp.servers shape", () => {
	const obj = JSON.parse(buildOpenCodeConfig(endpoint)) as {
		mcp: {
			servers: {
				bookmarker: { type: string; command: string[]; environment: Record<string, string> };
			};
		};
	};
	const server = obj.mcp.servers.bookmarker;
	assert.equal(server.type, "local");
	assert.deepEqual(server.command, ["node", endpoint.scriptPath]);
	assert.equal(server.environment.BOOKMARKER_API_URL, endpoint.apiUrl);
	assert.equal(server.environment.BOOKMARKER_API_TOKEN, "abc123");
});

void test("Claude Code command uses --env/--transport/-- separator and quotes the script path", () => {
	const cmd = buildClaudeCliCommand(endpoint);
	assert.match(cmd, /^claude mcp add --env BOOKMARKER_API_URL=http:\/\/127\.0\.0\.1:27125 /);
	assert.match(cmd, /--env BOOKMARKER_API_TOKEN=abc123 --transport stdio bookmarker -- node "D:\\vault\\\.obsidian\\plugins\\bookmarker\\agent\\mcp\.mjs"$/);
	assert.equal(buildAgentConfigText("claudeCli", endpoint), cmd);
});
