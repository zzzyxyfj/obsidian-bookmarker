/** Reject with a TimeoutError if `promise` does not settle within `ms`; otherwise
 * pass its result through. Clears the timer on either outcome. The underlying
 * promise is not cancelled — callers must make sure it has no write side effects. */
export class TimeoutError extends Error {
	constructor(message = "timeout") {
		super(message);
		this.name = "TimeoutError";
	}
}

export function isTimeoutError(error: unknown): boolean {
	return error instanceof TimeoutError || (error instanceof Error && error.name === "TimeoutError");
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = window.setTimeout(() => reject(new TimeoutError()), Math.max(1, ms));
		promise.then(
			(value) => {
				window.clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				window.clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});
}
