import { Platform } from "obsidian";
import { isHttpUrl } from "./url-safety";

/**
 * Open HTTP(S) URLs in the operating system's default browser. Obsidian's
 * `window.open()` hands the URL to Obsidian's built-in Web Viewer when that core
 * plugin is enabled, so desktop uses Electron's `shell.openExternal` (loaded
 * lazily via window.require to stay mobile-safe) and mobile falls back to
 * `window.open()`.
 */

interface ElectronShellLike {
	openExternal(url: string): Promise<void> | void;
}

interface ElectronLike {
	shell?: ElectronShellLike;
	remote?: { shell?: ElectronShellLike };
}

interface WindowWithRequire {
	require?: (id: string) => unknown;
}

function resolveElectronShell(): ElectronShellLike | null {
	if (!Platform.isDesktopApp) return null;
	try {
		const req = (window as unknown as WindowWithRequire).require;
		if (typeof req !== "function") return null;
		const electron = req("electron") as ElectronLike | null | undefined;
		if (electron?.shell && typeof electron.shell.openExternal === "function") {
			return electron.shell;
		}
		if (
			electron?.remote?.shell &&
			typeof electron.remote.shell.openExternal === "function"
		) {
			return electron.remote.shell;
		}
	} catch {
		// Fall back to window.open below.
	}
	return null;
}

/** Open an HTTP(S) URL in the default browser; returns false for invalid URLs. */
export function openExternalUrl(url: string): boolean {
	if (!isHttpUrl(url)) return false;
	const shell = resolveElectronShell();
	if (shell) {
		try {
			const result = shell.openExternal(url);
			if (result) {
				void result.catch(() => {
					window.open(url, "_blank");
				});
			}
			return true;
		} catch {
			// Fall through to window.open.
		}
	}
	window.open(url, "_blank");
	return true;
}
