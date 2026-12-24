/**
 * Pure builders for the portable MCP connection info and the client presets
 * offered in settings. MCP has no single universal config file format: most
 * clients accept the `mcpServers` shape, OpenCode V2 uses `mcp.servers`, and
 * every stdio client can consume the raw { command, args, env } descriptor.
 */
export interface BridgeEndpoint {
	scriptPath: string;
	apiUrl: string;
	token: string;
}

export function buildStdioDescriptor(endpoint: BridgeEndpoint): Record<string, unknown> {
	return {
		command: "node",
		args: [endpoint.scriptPath],
		env: {
			BOOKMARKER_API_URL: endpoint.apiUrl,
			BOOKMARKER_API_TOKEN: endpoint.token,
		},
	};
}

/** Portable JSON: what every stdio MCP client ultimately needs to spawn the bridge. */
export function buildStdioConfig(endpoint: BridgeEndpoint): string {
	return JSON.stringify(buildStdioDescriptor(endpoint), null, 2);
}

/** Shape used by Claude Desktop, Claude Code (.mcp.json), Cursor, Cline, Windsurf, etc. */
export function buildMcpServersConfig(endpoint: BridgeEndpoint): string {
	return JSON.stringify(
		{ mcpServers: { bookmarker: buildStdioDescriptor(endpoint) } },
		null,
		2,
	);
}

/** Current OpenCode documentation (V2 config): `mcp.servers` with command array + environment. */
export function buildOpenCodeConfig(endpoint: BridgeEndpoint): string {
	return JSON.stringify(
		{
			$schema: "https://opencode.ai/config.json",
			mcp: {
				servers: {
					bookmarker: {
						type: "local",
						command: ["node", endpoint.scriptPath],
						environment: {
							BOOKMARKER_API_URL: endpoint.apiUrl,
							BOOKMARKER_API_TOKEN: endpoint.token,
						},
					},
				},
			},
		},
		null,
		2,
	);
}

function quoteArg(value: string): string {
	return `"${value.replace(/"/g, '\\"')}"`;
}

/** One-line Claude Code CLI setup using the documented `claude mcp add ... -- <cmd>` syntax. */
export function buildClaudeCliCommand(endpoint: BridgeEndpoint): string {
	return [
		"claude mcp add",
		`--env BOOKMARKER_API_URL=${endpoint.apiUrl}`,
		`--env BOOKMARKER_API_TOKEN=${endpoint.token}`,
		"--transport stdio bookmarker --",
		"node",
		quoteArg(endpoint.scriptPath),
	].join(" ");
}

export type AgentConfigKind = "stdio" | "mcpServers" | "opencode" | "claudeCli";

export function buildAgentConfigText(kind: AgentConfigKind, endpoint: BridgeEndpoint): string {
	switch (kind) {
		case "stdio":
			return buildStdioConfig(endpoint);
		case "mcpServers":
			return buildMcpServersConfig(endpoint);
		case "opencode":
			return buildOpenCodeConfig(endpoint);
		case "claudeCli":
			return buildClaudeCliCommand(endpoint);
	}
}
