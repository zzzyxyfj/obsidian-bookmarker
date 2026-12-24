import type { AgentApiService } from "./service";
import { AgentRequestHandler, createAgentRequestHandler } from "./handler";
import { HandlerResponse } from "./types";
import { verifyBearerToken } from "../secrets";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

// Minimal structural types for the lazily-loaded Node `http` module. Using
// `import type` keeps every Node module out of the plugin bundle.
type NodeRequest = {
	method?: string;
	url?: string;
	headers: Record<string, string | string[] | undefined>;
	on(event: string, listener: (...args: unknown[]) => void): void;
	destroy(): void;
};
type NodeResponse = {
	writableEnded?: boolean;
	writeHead(status: number, headers: Record<string, string>): void;
	end(body?: string): void;
	on(event: string, listener: (...args: unknown[]) => void): void;
};
type NodeServer = {
	listen(port: number, host: string, cb: () => void): void;
	close(cb?: () => void): void;
	on(event: string, listener: (...args: unknown[]) => void): void;
	closeAllConnections?: () => void;
	closeIdleConnections?: () => void;
	address(): unknown;
};
type HttpModule = {
	createServer(handler: (req: NodeRequest, res: NodeResponse) => void): NodeServer;
};

export type HttpLoader = () => HttpModule;

interface ActiveWaiter {
	abort: () => void;
}

function defaultLoadHttp(): HttpModule {
	const req = (window as unknown as { require?: (id: string) => unknown }).require;
	if (!req) throw new Error("Node http module is not available in this environment");
	return req("http") as HttpModule;
}

/** Escape hatch for tests/dev: nothing here runs on mobile. */

/**
 * Desktop-only localhost HTTP adapter. The Node `http` module is loaded lazily
 * inside start() through window.require; nothing here runs on mobile.
 */
export class AgentApiServer {
	private server: NodeServer | null = null;
	private token = "";
	private _port = 27125;
	private handler: AgentRequestHandler | null = null;
	private readonly waiters = new Set<ActiveWaiter>();
	private readonly loadHttp: HttpLoader;
	private started = false;

	constructor(
		private readonly service: AgentApiService,
		options: { loadHttp?: HttpLoader } = {},
	) {
		this.loadHttp = options.loadHttp ?? defaultLoadHttp;
	}

	get port(): number {
		return this._port;
	}

	get running(): boolean {
		return this.started;
	}

	async start(port: number, token: string): Promise<void> {
		if (this.server) await this.stop();
		const http = this.loadHttp();
		this._port = port;
		this.token = token;
		this.handler = createAgentRequestHandler(this.service, {
			verifyHost: (host) =>
				host === `127.0.0.1:${port}` || host === `localhost:${port}`,
			verifyToken: (authorization) => verifyBearerToken(authorization, this.token),
		});
		const server = http.createServer((req, res) => {
			void this.onRequest(req, res);
		});
		this.server = server;
		await new Promise<void>((resolve, reject) => {
			const onError = (error: unknown) => {
				reject(error instanceof Error ? error : new Error(String(error)));
			};
			server.on("error", onError);
			server.listen(port, "127.0.0.1", () => {
				this.started = true;
				resolve();
			});
		});
	}

	async stop(): Promise<void> {
		this.started = false;
		for (const w of [...this.waiters]) w.abort();
		this.waiters.clear();
		const server = this.server;
		this.server = null;
		if (!server) return;
		await new Promise<void>((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				resolve();
			};
			try {
				server.close(finish);
				server.closeAllConnections?.();
				server.closeIdleConnections?.();
			} catch {
				finish();
			}
			window.setTimeout(finish, 500);
		});
	}

	setToken(token: string): void {
		this.token = token;
	}

	address(): unknown {
		return this.server?.address() ?? null;
	}

	private send(res: NodeResponse, response: HandlerResponse): void {
		if (res.writableEnded) return;
		res.writeHead(response.status, response.headers);
		res.end(response.body);
	}

	private async onRequest(req: NodeRequest, res: NodeResponse): Promise<void> {
		const controller = new AbortController();
		const waiter: ActiveWaiter = { abort: () => controller.abort() };
		this.waiters.add(waiter);
		const cleanup = () => {
			this.waiters.delete(waiter);
		};
		res.on("close", () => {
			if (!res.writableEnded) {
				controller.abort();
				cleanup();
			}
		});
		try {
			const method = (req.method ?? "GET").toUpperCase();
			let path = "/";
			let query: Record<string, string | undefined> = {};
			try {
				const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
				path = parsed.pathname;
				const q: Record<string, string | undefined> = {};
				parsed.searchParams.forEach((value, key) => {
					q[key] = value;
				});
				query = q;
			} catch {
				this.send(res, {
					status: 400,
					headers: { "Content-Type": "application/json; charset=utf-8" },
					body: JSON.stringify({
						ok: false,
						error: { code: "invalid_request", message: "malformed request URL" },
					}),
				});
				return;
			}
			// Read the body with a hard byte cap for POST requests.
			let body = "";
			if (method === "POST") {
				const chunks: Uint8Array[] = [];
				let total = 0;
				let tooLarge = false;
				const ended = await new Promise<boolean>((resolve) => {
					req.on("data", (chunk: unknown) => {
						if (tooLarge) return;
						const buf =
							chunk instanceof Uint8Array
								? chunk
								: new TextEncoder().encode(String(chunk));
						total += buf.byteLength;
						if (total > MAX_BODY_BYTES) {
							tooLarge = true;
							resolve(false);
							return;
						}
						chunks.push(buf);
					});
					req.on("end", () => resolve(true));
					req.on("error", () => resolve(false));
				});
				if (!ended) {
					if (tooLarge) {
						this.send(res, {
							status: 413,
							headers: {
								"Content-Type": "application/json; charset=utf-8",
								"Cache-Control": "no-store",
							},
							body: JSON.stringify({
								ok: false,
								error: {
									code: "payload_too_large",
									message: "request body exceeds 2 MiB",
									details: { hint: "split the work into multiple smaller jobs" },
								},
							}),
						});
						req.destroy();
					}
					return;
				}
				const merged = new Uint8Array(total);
				let offset = 0;
				for (const part of chunks) {
					merged.set(part, offset);
					offset += part.length;
				}
				body = new TextDecoder("utf-8").decode(merged);
			}
			if (!this.handler) {
				this.send(res, {
					status: 503,
					headers: { "Content-Type": "application/json; charset=utf-8" },
					body: JSON.stringify({
						ok: false,
						error: { code: "internal_error", message: "server is not ready" },
					}),
				});
				return;
			}
			const response = await this.handler({
				method,
				path,
				query,
				headers: req.headers,
				body: method === "POST" ? body : undefined,
				signal: controller.signal,
			});
			this.send(res, response);
		} catch (error) {
			if (!controller.signal.aborted) {
				const message = error instanceof Error ? error.message : "internal error";
				console.error("[bookmarker] agent HTTP error:", message);
				try {
					this.send(res, {
						status: 500,
						headers: {
							"Content-Type": "application/json; charset=utf-8",
							"Cache-Control": "no-store",
						},
						body: JSON.stringify({
							ok: false,
							error: { code: "internal_error", message: "internal server error" },
						}),
					});
				} catch {
					// socket already gone
				}
			}
		} finally {
			cleanup();
		}
	}
}
