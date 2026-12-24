import { AgentConfig, loadConfig } from "./config.js";

export class AgentApiError extends Error {
	constructor(
		public readonly status: number,
		public readonly code: string,
		message: string,
		public readonly details?: unknown,
	) {
		super(message);
		this.name = "AgentApiError";
	}
}

export interface RequestOptions {
	query?: Record<string, string | number | undefined>;
	body?: unknown;
	/** When set, the HTTP timeout becomes max(30000, waitMs + 15000). */
	waitMs?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) {
		const cause = (error as { cause?: unknown }).cause;
		if (cause instanceof Error) return `${error.message}: ${cause.message}`;
		return error.message;
	}
	return String(error);
}

export class AgentClient {
	constructor(private readonly config: AgentConfig = loadConfig()) {}

	get apiUrl(): string {
		return this.config.apiUrl;
	}

	private readableNetworkError(error: unknown): AgentApiError {
		const msg = errorMessage(error);
		const lower = msg.toLowerCase();
		if (
			lower.includes("econnrefused") ||
			lower.includes("fetch failed") ||
			lower.includes("connect") ||
			lower.includes("socket")
		) {
			return new AgentApiError(
				0,
				"unreachable",
				`Cannot reach Bookmarker's Agent API at ${this.config.apiUrl}. Make sure Obsidian is running and "Enable local Agent API" is switched on (${msg}).`,
			);
		}
		if (lower.includes("abort") || lower.includes("timeout") || lower.includes("timed out")) {
			return new AgentApiError(
				0,
				"timeout",
				`Request to Bookmarker timed out (${msg}). For long jobs use waitMs: 0 and poll with get_job.`,
			);
		}
		return new AgentApiError(0, "network_error", `Bookmarker request failed: ${msg}`);
	}

	async request<T = unknown>(method: "GET" | "POST", path: string, options: RequestOptions = {}): Promise<T> {
		if (!this.config.token) {
			throw new AgentApiError(
				401,
				"missing_token",
				"BOOKMARKER_API_TOKEN is not set. Copy the MCP config from Bookmarker's settings (Agent API section) and restart the MCP server.",
			);
		}
		const url = new URL(this.config.apiUrl + path);
		if (options.query) {
			for (const [k, v] of Object.entries(options.query)) {
				if (v !== undefined) url.searchParams.set(k, String(v));
			}
		}
		const timeoutMs =
			options.timeoutMs ??
			(options.waitMs !== undefined
				? Math.max(30000, options.waitMs + 15000)
				: this.config.timeoutMs);
		const controller = new AbortController();
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, timeoutMs);
		const onExternalAbort = () => controller.abort();
		options.signal?.addEventListener("abort", onExternalAbort, { once: true });
		const headers: Record<string, string> = {
			Authorization: `Bearer ${this.config.token}`,
			Accept: "application/json",
		};
		let body: string | undefined;
		if (method === "POST") {
			headers["Content-Type"] = "application/json";
			body = JSON.stringify(options.body ?? {});
		}
		try {
			let response: Response;
			try {
				response = await fetch(url, {
					method,
					headers,
					body,
					signal: controller.signal,
				});
			} catch (error) {
				if (timedOut) {
					throw new AgentApiError(
						0,
						"timeout",
						`Request to Bookmarker timed out after ${timeoutMs}ms. For long jobs use waitMs: 0 and poll with get_job.`,
					);
				}
				if (options.signal?.aborted) {
					throw new AgentApiError(0, "aborted", "Request was cancelled.");
				}
				throw this.readableNetworkError(error);
			}
			let text = "";
			try {
				text = await response.text();
			} catch {
				text = "";
			}
			let json: unknown;
			try {
				json = text ? JSON.parse(text) : null;
			} catch {
				throw new AgentApiError(
					response.status,
					"invalid_response",
					`Bookmarker returned non-JSON response (HTTP ${response.status}).`,
				);
			}
			if (!response.ok) {
				const err = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
				const code = err?.code || `http_${response.status}`;
				let message = err?.message || `Bookmarker API error (HTTP ${response.status})`;
				if (response.status === 401) {
					message =
						"Bookmarker rejected the token (401). If you rotated the token, copy the MCP config again, update the env and restart the MCP server. " +
						message;
				} else if (response.status === 413) {
					message +=
						" Split the URLs into smaller jobs (max 2000 items and about 1.8 MiB per request).";
				} else if (response.status === 403) {
					message =
						"Bookmarker refused the request (403). Check BOOKMARKER_API_URL uses http://127.0.0.1 or localhost with the configured port. " +
						message;
				}
				throw new AgentApiError(response.status, code, message, err?.details);
			}
			const envelope = json as { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null;
			if (!envelope || envelope.ok !== true) {
				const code = envelope?.error?.code || "invalid_response";
				const message = envelope?.error?.message || "Bookmarker returned an unexpected response envelope.";
				throw new AgentApiError(response.status, code, message);
			}
			return envelope.data as T;
		} finally {
			clearTimeout(timer);
			options.signal?.removeEventListener("abort", onExternalAbort);
		}
	}

	get<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
		return this.request<T>("GET", path, options);
	}

	post<T = unknown>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
		return this.request<T>("POST", path, { ...options, body });
	}
}
