/**
 * Desktop-only helper that registers Bookmarker with locally installed MCP
 * clients through their own CLIs. Node modules are loaded lazily via
 * window.require inside functions, so importing this module stays mobile-safe.
 */

export type AgentClientKind = "opencode" | "claude";

export interface AgentClientEndpoint {
	scriptPath: string;
	apiUrl: string;
	token: string;
}

export interface ClientDetection {
	kind: AgentClientKind;
	name: string;
	cliFound: boolean;
	configured: boolean;
	statusLine: string;
}

interface ChildProcessModule {
	execFile(
		file: string,
		args: string[],
		options: { timeout?: number; windowsHide?: boolean },
		callback: (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string) => void,
	): void;
}
interface FsModule {
	existsSync(path: string): boolean;
	readdirSync(path: string, options: { withFileTypes: true }): Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
	statSync(path: string): { isDirectory(): boolean; isFile(): boolean; mtimeMs: number };
}
interface PathModule {
	join(...parts: string[]): string;
}
interface OsModule {
	homedir(): string;
	platform(): string;
}
interface WindowWithNode {
	require?: (id: string) => unknown;
	process?: { env?: Record<string, string | undefined> };
}

function nodeRequire<T>(id: string): T {
	const w = window as unknown as WindowWithNode;
	if (typeof w.require !== "function") throw new Error("Node modules are not available in this environment");
	return w.require(id) as T;
}

function envVars(): Record<string, string | undefined> {
	return (window as unknown as WindowWithNode).process?.env ?? {};
}

function shellQuoteWin(value: string): string {
	// Windows paths/tokens/URLs here never contain quotes; still escape defensively.
	return `"${value.replace(/"/g, '\\"')}"`;
}

interface CommandResult {
	code: number;
	stdout: string;
	stderr: string;
}

function runExecutable(exe: string, args: string[], platform: string): Promise<CommandResult> {
	return new Promise((resolve) => {
		let cp: ChildProcessModule;
		try {
			cp = nodeRequire<ChildProcessModule>("child_process");
		} catch (error) {
			resolve({ code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
			return;
		}
		const options = { timeout: 20000, windowsHide: true };
		const callback = (error: (Error & { code?: number | string }) | null, stdout: string, stderr: string): void => {
			const out = typeof stdout === "string" ? stdout : String(stdout ?? "");
			const err = typeof stderr === "string" ? stderr : String(stderr ?? "");
			let code = 0;
			if (error) {
				code = typeof error.code === "number" ? error.code : 1;
				if (code === 0) code = 1;
			}
			resolve({ code, stdout: out, stderr: err });
		};
		if (platform === "win32" && /\.(cmd|bat)$/i.test(exe)) {
			try {
				const comspec = envVars().ComSpec || "cmd.exe";
				const line = [shellQuoteWin(exe), ...args.map(shellQuoteWin)].join(" ");
				cp.execFile(comspec, ["/d", "/s", "/c", line], options, callback);
			} catch (error) {
				resolve({ code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
			}
			return;
		}
		try {
			cp.execFile(exe, args, options, callback);
		} catch (error) {
			resolve({ code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) });
		}
	});
}

function findNewestExecutable(
	fs: FsModule,
	path: PathModule,
	dir: string,
	match: (name: string) => boolean,
	depth = 0,
): string | null {
	if (depth > 5) return null;
	if (!fs.existsSync(dir)) return null;
	let entries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return null;
	}
	let best: { path: string; mtime: number } | null = null;
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			const nested = findNewestExecutable(fs, path, full, match, depth + 1);
			if (nested) {
				try {
					const mtime = fs.statSync(nested).mtimeMs;
					if (!best || mtime > best.mtime) best = { path: nested, mtime };
				} catch {
					// ignore racing files
				}
			}
		} else if (entry.isFile() && match(entry.name)) {
			try {
				const mtime = fs.statSync(full).mtimeMs;
				if (!best || mtime > best.mtime) best = { path: full, mtime };
			} catch {
				// ignore
			}
		}
	}
	return best?.path ?? null;
}

async function resolveOnPath(
	name: string,
	platform: string,
	extraCandidates: string[],
	fs: FsModule,
	path: PathModule,
): Promise<string | null> {
	for (const candidate of extraCandidates) {
		if (candidate && fs.existsSync(candidate)) return candidate;
	}
	try {
		const onWindows = platform === "win32";
		const finder = onWindows ? "where.exe" : "which";
		const result = await runExecutable(finder, [name], platform);
		if (result.code === 0) {
			const first = result.stdout
				.split(/\r?\n/)
				.map((l) => l.trim())
				.find((l) => l.length > 0);
			if (first && fs.existsSync(first)) return first;
		}
	} catch {
		// fall through
	}
	return null;
}

async function findOpenCodeCli(): Promise<string | null> {
	const fs = nodeRequire<FsModule>("fs");
	const path = nodeRequire<PathModule>("path");
	const os = nodeRequire<OsModule>("os");
	const platform = os.platform();
	const home = os.homedir();
	const env = envVars();
	if (platform === "win32") {
		const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
		const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
		const direct = [
			path.join(local, "Programs", "ai.opencode.desktop", "opencode-cli.exe"),
			path.join(local, "Programs", "ai.opencode.desktop", "resources", "opencode-cli.exe"),
		];
		for (const p of direct) if (fs.existsSync(p)) return p;
		const staged = [
			findNewestExecutable(fs, path, path.join(roaming, "ai.opencode.desktop", "cli"), (n) => /^opencode-cli\.exe$/i.test(n)),
			findNewestExecutable(fs, path, path.join(roaming, "rune-opencode.stable", "cli"), (n) => /^opencode-cli\.exe$/i.test(n)),
		];
		for (const p of staged) if (p) return p;
		return resolveOnPath("opencode", platform, [
			path.join(roaming, "npm", "opencode.cmd"),
			path.join(home, ".local", "bin", "opencode.cmd"),
		], fs, path);
	}
	return resolveOnPath("opencode", platform, [
		path.join(home, ".local", "bin", "opencode"),
		"/opt/homebrew/bin/opencode",
		"/usr/local/bin/opencode",
	], fs, path);
}

async function findClaudeCli(): Promise<string | null> {
	const fs = nodeRequire<FsModule>("fs");
	const path = nodeRequire<PathModule>("path");
	const os = nodeRequire<OsModule>("os");
	const platform = os.platform();
	const home = os.homedir();
	const env = envVars();
	if (platform === "win32") {
		const roaming = env.APPDATA || path.join(home, "AppData", "Roaming");
		return resolveOnPath("claude", platform, [
			path.join(home, ".local", "bin", "claude.exe"),
			path.join(home, ".local", "bin", "claude.cmd"),
			path.join(roaming, "npm", "claude.cmd"),
		], fs, path);
	}
	return resolveOnPath("claude", platform, [
		path.join(home, ".local", "bin", "claude"),
		path.join(home, ".claude", "local", "claude"),
		"/opt/homebrew/bin/claude",
		"/usr/local/bin/claude",
	], fs, path);
}

async function findClientCli(kind: AgentClientKind): Promise<{ exe: string | null; platform: string }> {
	const os = nodeRequire<OsModule>("os");
	const platform = os.platform();
	const exe = kind === "opencode" ? await findOpenCodeCli() : await findClaudeCli();
	return { exe, platform };
}

/** Arguments for `opencode mcp add` (global config, current V2 CLI). */
export function buildOpencodeAddArgs(endpoint: AgentClientEndpoint): string[] {
	return [
		"mcp",
		"add",
		"--global",
		"--env",
		`BOOKMARKER_API_URL=${endpoint.apiUrl}`,
		"--env",
		`BOOKMARKER_API_TOKEN=${endpoint.token}`,
		"bookmarker",
		"--",
		"node",
		endpoint.scriptPath,
	];
}

/** Arguments for `claude mcp add` (user scope, stdio transport). */
export function buildClaudeAddArgs(endpoint: AgentClientEndpoint): string[] {
	return [
		"mcp",
		"add",
		"--scope",
		"user",
		"--env",
		`BOOKMARKER_API_URL=${endpoint.apiUrl}`,
		"--env",
		`BOOKMARKER_API_TOKEN=${endpoint.token}`,
		"--transport",
		"stdio",
		"bookmarker",
		"--",
		"node",
		endpoint.scriptPath,
	];
}

const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

function stripAnsi(value: string): string {
	return value.replace(ANSI_ESCAPE, "");
}

/** Find the line describing Bookmarker in `mcp list` output. */
export function findBookmarkerLine(output: string): string | null {
	for (const raw of output.split(/\r?\n/)) {
		const line = stripAnsi(raw).trim();
		if (/\bbookmarker\b/i.test(line)) return line.replace(/\s+/g, " ");
	}
	return null;
}

/** Strip the bearer token from any CLI output before showing it in the UI. */
export function sanitizeCliOutput(output: string, token: string): string {
	let clean = output;
	if (token) clean = clean.split(token).join("***");
	return stripAnsi(clean).trim();
}

function pickText(result: CommandResult): string {
	return `${result.stdout}\n${result.stderr}`.trim();
}

export async function detectClient(
	kind: AgentClientKind,
	_endpoint?: AgentClientEndpoint,
): Promise<ClientDetection> {
	const name = kind === "opencode" ? "OpenCode" : "Claude Code";
	try {
		const { exe, platform } = await findClientCli(kind);
		if (!exe) return { kind, name, cliFound: false, configured: false, statusLine: "" };
		const result = await runExecutable(exe, ["mcp", "list"], platform);
		const line = findBookmarkerLine(`${result.stdout}\n${result.stderr}`) ?? "";
		return { kind, name, cliFound: true, configured: line.length > 0, statusLine: line };
	} catch {
		return { kind, name, cliFound: false, configured: false, statusLine: "" };
	}
}

export async function addBookmarkerToClient(
	kind: AgentClientKind,
	endpoint: AgentClientEndpoint,
): Promise<{ ok: boolean; message: string }> {
	const name = kind === "opencode" ? "OpenCode" : "Claude Code";
	try {
		const { exe, platform } = await findClientCli(kind);
		if (!exe) {
			return {
				ok: false,
				message: `${name} CLI was not found on this machine. Use the manual configuration instead.`,
			};
		}
		const args = kind === "opencode" ? buildOpencodeAddArgs(endpoint) : buildClaudeAddArgs(endpoint);
		const result = await runExecutable(exe, args, platform);
		const text = sanitizeCliOutput(pickText(result), endpoint.token);
		if (result.code !== 0) {
			return {
				ok: false,
				message: `${name} rejected the configuration (exit ${result.code})${text ? `: ${text}` : ""}`,
			};
		}
		return {
			ok: true,
			message: text ? text.split(/\r?\n/).slice(0, 2).join(" · ") : `Added Bookmarker to ${name}.`,
		};
	} catch (error) {
		return {
			ok: false,
			message: error instanceof Error ? error.message : String(error),
		};
	}
}
