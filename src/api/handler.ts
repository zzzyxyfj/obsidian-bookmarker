import { ApiError, HandlerRequest, HandlerResponse } from "./types";
import { isRecord } from "./validate";

const MAX_BODY_CHARS = 2 * 1024 * 1024;

export interface AgentHandlerOptions {
	verifyHost(host: string | undefined): boolean;
	verifyToken(authorization: string | undefined): boolean;
}

export type AgentRequestHandler = (req: HandlerRequest) => Promise<HandlerResponse>;

interface Route {
	method: "GET" | "POST";
	pattern: RegExp;
	allow: string[];
	run: (
		service: AgentServiceLike,
		req: HandlerRequest,
		params: Record<string, string>,
		body: unknown,
	) => unknown;
}

/** The subset of AgentApiService the HTTP layer needs (kept structural for tests). */
export interface AgentServiceLike {
	getStatus(): unknown;
	getTaxonomy(): unknown;
	listBookmarks(raw: unknown): Promise<unknown>;
	getBookmarks(raw: unknown): Promise<unknown>;
	previewCapture(raw: unknown): Promise<unknown>;
	submitCapture(raw: unknown, signal?: AbortSignal): Promise<unknown>;
	createCaptureJob(raw: unknown, signal?: AbortSignal): Promise<unknown>;
	getJob(
		jobId: string,
		query: Record<string, string | undefined>,
		signal?: AbortSignal,
	): Promise<unknown>;
	listJobs(query: Record<string, string | undefined>): unknown;
	cancelJob(jobId: string): unknown;
	updateBookmarks(raw: unknown): Promise<unknown>;
	renameTag(raw: unknown): Promise<unknown>;
	deleteTag(raw: unknown): Promise<unknown>;
	deleteBookmarks(raw: unknown): Promise<unknown>;
}

const ROUTES: Route[] = [
	{
		method: "GET",
		pattern: /^\/v1\/status$/,
		allow: ["GET"],
		run: (s) => s.getStatus(),
	},
	{
		method: "GET",
		pattern: /^\/v1\/taxonomy$/,
		allow: ["GET"],
		run: (s) => s.getTaxonomy(),
	},
	{
		method: "POST",
		pattern: /^\/v1\/bookmarks\/list$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.listBookmarks(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/bookmarks\/get$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.getBookmarks(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/capture\/preview$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.previewCapture(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/capture$/,
		allow: ["POST"],
		run: (s, req, _p, body) => s.submitCapture(body, req.signal),
	},
	{
		method: "POST",
		pattern: /^\/v1\/capture\/jobs$/,
		allow: ["POST"],
		run: (s, req, _p, body) => s.createCaptureJob(body, req.signal),
	},
	{
		method: "GET",
		pattern: /^\/v1\/jobs$/,
		allow: ["GET"],
		run: (s, req) => s.listJobs(req.query ?? {}),
	},
	{
		method: "GET",
		pattern: /^\/v1\/jobs\/([^/]+)$/,
		allow: ["GET"],
		run: (s, req, params) => s.getJob(params.id, req.query ?? {}, req.signal),
	},
	{
		method: "POST",
		pattern: /^\/v1\/jobs\/([^/]+)\/cancel$/,
		allow: ["POST"],
		run: (s, _r, params) => s.cancelJob(params.id),
	},
	{
		method: "POST",
		pattern: /^\/v1\/bookmarks\/update$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.updateBookmarks(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/tags\/rename$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.renameTag(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/tags\/delete$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.deleteTag(body),
	},
	{
		method: "POST",
		pattern: /^\/v1\/bookmarks\/delete$/,
		allow: ["POST"],
		run: (s, _r, _p, body) => s.deleteBookmarks(body),
	},
];

function baseHeaders(): Record<string, string> {
	return {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Content-Type-Options": "nosniff",
	};
}

export function jsonResponse(status: number, payload: unknown, extra?: Record<string, string>): HandlerResponse {
	return {
		status,
		headers: { ...baseHeaders(), ...(extra ?? {}) },
		body: JSON.stringify(payload),
	};
}

function errorResponse(
	status: number,
	code: string,
	message: string,
	details?: unknown,
	extra?: Record<string, string>,
): HandlerResponse {
	const error: Record<string, unknown> = { code, message };
	if (details !== undefined) error.details = details;
	return jsonResponse(status, { ok: false, error }, extra);
}

function headerValue(
	headers: Record<string, string | string[] | undefined> | undefined,
	name: string,
): string | undefined {
	if (!headers) return undefined;
	const target = name.toLowerCase();
	for (const key of Object.keys(headers)) {
		if (key.toLowerCase() === target) {
			const v = headers[key];
			return Array.isArray(v) ? v[0] : v;
		}
	}
	return undefined;
}

function statusForApiError(error: ApiError): number {
	if (error.status >= 400 && error.status <= 599) return error.status;
	return 400;
}

/**
 * Pure HTTP request handler: Host/Origin/auth checks, strict JSON body parsing,
 * routing and response envelopes. No Node imports; the Node HTTP adapter passes
 * plain request data and an AbortSignal when the client disconnects.
 */
export function createAgentRequestHandler(
	service: AgentServiceLike,
	options: AgentHandlerOptions,
): AgentRequestHandler {
	return async (req: HandlerRequest): Promise<HandlerResponse> => {
		try {
			const host = headerValue(req.headers, "host");
			if (!options.verifyHost(host)) {
				return errorResponse(403, "forbidden", "invalid Host header");
			}
			if (headerValue(req.headers, "origin") !== undefined) {
				return errorResponse(403, "forbidden", "cross-origin requests are not allowed");
			}
			if (!options.verifyToken(headerValue(req.headers, "authorization"))) {
				return errorResponse(
					401,
					"unauthorized",
					"missing or invalid bearer token",
					undefined,
					{ "WWW-Authenticate": "Bearer" },
				);
			}
			const method = req.method.toUpperCase();
			const path = req.path;
			const matchedPath = ROUTES.filter((r) => r.pattern.test(path));
			if (matchedPath.length === 0) {
				return errorResponse(404, "not_found", `unknown endpoint: ${method} ${path}`);
			}
			const route = matchedPath.find((r) => r.method === method);
			if (!route) {
				const allow = Array.from(new Set(matchedPath.flatMap((r) => r.allow))).join(", ");
				return errorResponse(
					405,
					"method_not_allowed",
					`${method} is not allowed for ${path}`,
					undefined,
					{ Allow: allow },
				);
			}
			let body: unknown = undefined;
			if (method === "POST") {
				const ct = (headerValue(req.headers, "content-type") ?? "").toLowerCase();
				if (!ct.startsWith("application/json")) {
					return errorResponse(415, "unsupported_media_type", "Content-Type must be application/json");
				}
				const raw = req.body ?? "";
				if (raw.length > MAX_BODY_CHARS) {
					return errorResponse(413, "payload_too_large", "request body exceeds 2 MiB", {
						hint: "split the work into multiple smaller jobs",
					});
				}
				try {
					body = raw.trim() === "" ? undefined : JSON.parse(raw);
				} catch {
					return errorResponse(400, "invalid_request", "request body is not valid JSON");
				}
				if (body === undefined) {
					return errorResponse(400, "invalid_request", "request body must be a JSON object");
				}
			}
			const match = route.pattern.exec(path) as RegExpExecArray;
			const params: Record<string, string> = {};
			if (match[1] !== undefined) {
				try {
					params.id = decodeURIComponent(match[1]);
				} catch {
					params.id = match[1];
				}
			}
			const data = await route.run(service, req, params, body);
			return jsonResponse(200, { ok: true, data });
		} catch (error) {
			if (error instanceof ApiError) {
				return errorResponse(statusForApiError(error), error.code, error.message, error.details);
			}
			const message = error instanceof Error ? error.message : "internal error";
			console.error("[bookmarker] agent API internal error:", message);
			return errorResponse(500, "internal_error", "internal server error");
		}
	};
}

/** Strict-ish body check used by tests and server-side helpers. */
export function parseJsonBody(raw: string): unknown {
	const value = JSON.parse(raw) as unknown;
	if (!isRecord(value)) throw new Error("body must be an object");
	return value;
}
