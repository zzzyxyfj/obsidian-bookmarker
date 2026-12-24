/**
 * Best-effort serial pacing for Wayback Save Page Now triggers from API
 * capture jobs. Never blocks capture writes; overflows are dropped silently.
 */
export class WaybackPacer {
	private queue: string[] = [];
	private timer: number | null = null;
	private lastFire = 0;

	constructor(
		private readonly fire: (url: string) => void,
		private readonly intervalMs = 10_000,
		private readonly maxQueue = 100,
	) {}

	enqueue(url: string): void {
		if (this.queue.length >= this.maxQueue) return;
		this.queue.push(url);
		this.pump();
	}

	clear(): void {
		this.queue = [];
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private pump(): void {
		if (this.timer !== null || this.queue.length === 0) return;
		const wait = Math.max(0, this.lastFire + this.intervalMs - Date.now());
		this.timer = window.setTimeout(() => {
			this.timer = null;
			const next = this.queue.shift();
			if (next !== undefined) {
				this.lastFire = Date.now();
				try {
					this.fire(next);
				} catch {
					// best effort
				}
			}
			this.pump();
		}, wait);
	}
}
