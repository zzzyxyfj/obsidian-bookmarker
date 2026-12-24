export interface AgentConfig {
	apiUrl: string;
	token: string;
	timeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
	const apiUrl = (env.BOOKMARKER_API_URL || "http://127.0.0.1:27125").replace(/\/+$/, "");
	const token = (env.BOOKMARKER_API_TOKEN || "").trim();
	const timeoutRaw = Number(env.BOOKMARKER_API_TIMEOUT_MS || "300000");
	const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 300000;
	return { apiUrl, token, timeoutMs };
}
