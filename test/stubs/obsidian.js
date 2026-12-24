// Minimal test-only stand-in for the real Obsidian runtime.
//
// The "obsidian" npm dependency is a *types-only* package (package.json has
// `"main": ""`): it has no actual runtime implementation for Node to load, since
// the real implementation is injected by the Obsidian app itself when the plugin
// runs there. That means source files can't be imported directly under plain Node
// without something standing in for it.
//
// This stub is loaded in place of "obsidian" only for `npm test` (see the "test"
// script in package.json, which points NODE_PATH at this directory). It exists
// solely so modules that transitively `import ... from "obsidian"` can load and
// run their pure logic; it is not a behavioral reimplementation of the Obsidian
// API and nothing here should be treated as evidence of real Obsidian behavior.
"use strict";

function normalizePath(path) {
	let p = String(path).replace(/\\/g, "/");
	p = p.replace(/\/+/g, "/");
	p = p.replace(/^\/+/, "");
	p = p.replace(/\/+$/, "");
	return p;
}

class TAbstractFile {
	constructor() {
		this.path = "";
	}
}
class TFile extends TAbstractFile {}
class TFolder extends TAbstractFile {
	constructor() {
		super();
		this.children = [];
	}
}
class App {}
class Notice {
	setMessage() {}
	hide() {}
}
class Component {
	addChild() {}
	removeChild() {}
	register() {}
}
class Plugin extends Component {}
class ItemView extends Component {}
class Modal extends Component {
	constructor() {
		super();
		this.contentEl = {};
	}
	open() {}
	close() {}
}
class FuzzySuggestModal extends Modal {}
class Menu extends Component {}
class Setting {
	setName() {
		return this;
	}
	setDesc() {
		return this;
	}
	addText() {
		return this;
	}
	addButton() {
		return this;
	}
	addToggle() {
		return this;
	}
	addDropdown() {
		return this;
	}
}
class PluginSettingTab {}
class TextComponent {}
class ButtonComponent {}
class SecretComponent {
	constructor(app, containerEl) {
		this.app = app;
		this.containerEl = containerEl;
	}
	setValue() {
		return this;
	}
	onChange() {
		return this;
	}
}
class WorkspaceLeaf {}

function debounce(fn) {
	return fn;
}
async function defaultRequestUrlImpl() {
	throw new Error("requestUrl stub: not implemented for tests");
}
let requestUrlImpl = defaultRequestUrlImpl;
async function requestUrl(...args) {
	return requestUrlImpl(...args);
}
/** Test-only hook: install a mock implementation of requestUrl. */
function __setRequestUrlImpl(fn) {
	requestUrlImpl = fn;
}
/** Test-only hook: restore requestUrl's default (throwing) implementation. */
function __resetRequestUrlImpl() {
	requestUrlImpl = defaultRequestUrlImpl;
}
function setIcon() {}
function stringifyYaml(value) {
	return JSON.stringify(value);
}
function getFrontMatterInfo(content) {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(String(content));
	if (!match) {
		return { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
	}
	return {
		exists: true,
		frontmatter: match[1],
		from: 4,
		to: 4 + match[1].length,
		contentStart: match[0].length,
	};
}
function parseYaml(text) {
	// Test-only minimal parser: supports JSON frontmatter (stringifyYaml stub emits JSON)
	// and simple "key: value" lines for fixtures.
	try {
		return JSON.parse(String(text));
	} catch {
		const out = {};
		for (const line of String(text).split(/\r?\n/)) {
			const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
			if (m) out[m[1]] = m[2];
		}
		return out;
	}
}
const Platform = {
	isDesktopApp: true,
	isMobile: false,
	isDesktop: true,
	isMacOS: false,
	isWin: true,
	isLinux: false,
};

module.exports = {
	normalizePath,
	TAbstractFile,
	TFile,
	TFolder,
	App,
	Notice,
	Component,
	Plugin,
	ItemView,
	Modal,
	FuzzySuggestModal,
	Menu,
	Setting,
	PluginSettingTab,
	TextComponent,
	ButtonComponent,
	SecretComponent,
	WorkspaceLeaf,
	debounce,
	requestUrl,
	__setRequestUrlImpl,
	__resetRequestUrlImpl,
	setIcon,
	stringifyYaml,
	getFrontMatterInfo,
	parseYaml,
	Platform,
};
