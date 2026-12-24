import {
	App,
	ButtonComponent,
	Notice,
	PluginSettingTab,
	SecretComponent,
	Setting,
} from "obsidian";
import type BookmarkerPlugin from "./main";
import {
	ANTHROPIC_COMPATIBLE_PRESETS,
	fetchAvailableModels,
	normalizeAnthropicBaseUrl,
	normalizeOpenAIBaseUrl,
	OPENAI_COMPATIBLE_PRESETS,
	testClassifierConnection,
} from "./classifier";
import { readSecret } from "./secrets";
import { ModelSuggestModal } from "./model-suggest";
import { testRaindropToken } from "./raindrop";
import { hashPassword, SetPasswordModal } from "./password-modal";
import { setLanguage, t } from "./i18n";

export interface BookmarkerSettings {
	/** Interface language: "en" (English) or "zh" (Simplified Chinese). */
	language: "en" | "zh";
	/** Obsidian Keychain ID holding the Anthropic API key ("" = none linked). */
	anthropicSecretId: string;
	/** Obsidian Keychain ID holding the OpenAI-compatible API key ("" = none linked). */
	openaiSecretId: string;
	/** Obsidian Keychain ID holding the Raindrop API token ("" = none linked). */
	raindropSecretId: string;
	/** Runtime-only: hydrated from the Keychain on load; never written to data.json. */
	anthropicApiKey: string;
	/** Runtime-only: hydrated from the Keychain on load; never written to data.json. */
	openaiApiKey: string;
	/** Runtime-only: hydrated from the Keychain on load; never written to data.json. */
	raindropToken: string;
	/**
	 * Which AI engine proposes tags and folders: "claude" (Anthropic Messages API,
	 * official or compatible endpoint), "openai" (any OpenAI-compatible Chat
	 * Completions API), or "heuristic" (offline, no API key).
	 */
	classifierMode: "claude" | "openai" | "heuristic";
	/** Optional Anthropic-compatible base URL for Claude. "" = https://api.anthropic.com. */
	claudeBaseUrl: string;
	/** Base URL of an OpenAI-compatible API (e.g. https://api.deepseek.com/v1). */
	openaiBaseUrl: string;
	/** Model ID used with the OpenAI-compatible API. */
	openaiModel: string;
	/** Claude model ID (used when classifierMode is "claude"). */
	model: string;
	rootFolder: string;
	alwaysReview: boolean;
	useImageProxy: boolean;
	enableScreenshotFallback: boolean;
	enableFaviconFallback: boolean;
	enableWaybackArchive: boolean;
	allowNewTags: boolean;
	allowNewFolders: boolean;
	warnOnDuplicate: boolean;
	warnOnSameDomain: boolean;
	maxTags: number;
	excerptLength: number;
	organizeBatchCap: number;
	brokenFolderName: string;
	brokenDefaultRemediation: "wayback" | "move" | "mark";
	cardSize: "small" | "medium" | "large";
	/** Card ordering: by added date, modified date, or title ascending/descending. */
	sortMode: "added" | "modified" | "az" | "za";
	/** Show the file name (basename) as the card title instead of the frontmatter title. */
	useFileNameAsTitle: boolean;
	/** Per-category color + icon for the category landing tiles, keyed by folder name ("" = Uncategorized). */
	categoryStyles: Record<string, { color: string; icon: string }>;
	/** Show the browser-style bookmark bar above the workspace. Off = the bar is not in the DOM. */
	showBookmarkBar: boolean;
	/** How many starred bookmarks the bar shows before it stops, ahead of the category buttons. */
	bookmarkBarMaxFavorites: number;
	/** SHA-256 hex of the soft-lock password for the Hidden toggle ("" / null = no lock). Not encryption. */
	hiddenLockHash: string | null;
	/** Vault paths of cover images this plugin itself downloaded (via saveCoverToVault),
	 * the authoritative ownership record for cover-gc's cleanup — never a file the user
	 * picked from elsewhere in the vault or placed manually, even if it lives in _assets/. */
	downloadedAssets: string[];
}

export const DEFAULT_SETTINGS: BookmarkerSettings = {
	language: "en",
	anthropicSecretId: "",
	openaiSecretId: "",
	raindropSecretId: "",
	anthropicApiKey: "",
	openaiApiKey: "",
	raindropToken: "",
	classifierMode: "claude",
	claudeBaseUrl: "",
	openaiBaseUrl: "",
	openaiModel: "",
	model: "claude-haiku-4-5",
	rootFolder: "_bookmarks",
	alwaysReview: true,
	useImageProxy: true,
	enableScreenshotFallback: true,
	enableFaviconFallback: true,
	enableWaybackArchive: true,
	allowNewTags: true,
	allowNewFolders: true,
	warnOnDuplicate: true,
	warnOnSameDomain: true,
	maxTags: 5,
	excerptLength: 1500,
	organizeBatchCap: 50,
	brokenFolderName: "_broken",
	brokenDefaultRemediation: "mark",
	cardSize: "medium",
	sortMode: "added",
	useFileNameAsTitle: false,
	categoryStyles: {},
	showBookmarkBar: false,
	bookmarkBarMaxFavorites: 12,
	hiddenLockHash: null,
	downloadedAssets: [],
};

export class BookmarkerSettingTab extends PluginSettingTab {
	private readonly plugin: BookmarkerPlugin;

	constructor(app: App, plugin: BookmarkerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		this.render();
	}

	/** Draw the whole settings tab in the active language (also re-run on language change). */
	private render(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName(t("General")).setHeading();

		new Setting(containerEl)
			.setName(t("Language"))
			.setDesc(t("Language used by the plugin's interface."))
			.addDropdown((dropdown) =>
				dropdown
					.addOption("en", "English")
					.addOption("zh", "简体中文")
					.setValue(this.plugin.settings.language)
					.onChange(async (value) => {
						this.plugin.settings.language = value === "zh" ? "zh" : "en";
						setLanguage(this.plugin.settings.language);
						await this.plugin.saveSettings();
						this.plugin.refreshLanguage();
						this.render();
					}),
			);

		new Setting(containerEl).setName(t("Classification")).setHeading();

		new Setting(containerEl)
			.setName(t("Model provider"))
			.setDesc(
				t(
					"Choose how tags and folders are proposed: Claude, any OpenAI-compatible provider, or the offline heuristic.",
				),
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("claude", t("Claude (Anthropic API)"))
					.addOption("openai", t("OpenAI-compatible API (third-party)"))
					.addOption("heuristic", t("Heuristic (offline)"))
					.setValue(this.plugin.settings.classifierMode)
					.onChange(async (value) => {
						this.plugin.settings.classifierMode =
							value === "openai" || value === "heuristic" ? value : "claude";
						await this.plugin.saveSettings();
						this.render();
					}),
			);

		const provider = this.plugin.settings.classifierMode;
		if (provider === "claude") this.renderClaudeProvider(containerEl);
		else if (provider === "openai") this.renderOpenAIProvider(containerEl);

		new Setting(containerEl).setName(t("Vault layout")).setHeading();

		new Setting(containerEl)
			.setName(t("Root folder"))
			.setDesc(t("Bookmarks are written under this folder; categories are subfolders."))
			.addText((text) =>
				text
					.setValue(this.plugin.settings.rootFolder)
					.onChange(async (value) => {
						this.plugin.settings.rootFolder = value.trim() || "_bookmarks";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Always review before saving"))
			.setDesc(
				t(
					"Open a review window (edit title, tags, and destination folder) before writing the note. Turn off for a silent one-click save with the proposed values.",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.alwaysReview)
					.onChange(async (value) => {
						this.plugin.settings.alwaysReview = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName(t("Bookmark bar")).setHeading();

		new Setting(containerEl)
			.setName(t("Show the bookmark bar"))
			.setDesc(
				t(
					"A browser-style strip above the workspace: starred bookmarks as one-click buttons, then a dropdown per category. Toggle it from the ribbon icon or the 'Toggle bookmark bar' command (assign a hotkey to it).",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showBookmarkBar)
					.onChange(async (value) => {
						this.plugin.settings.showBookmarkBar = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Starred bookmarks on the bar"))
			.setDesc(
				t("How many starred bookmarks the bar shows before the category buttons."),
			)
			.addSlider((slider) =>
				slider
					.setLimits(4, 30, 1)
					.setValue(this.plugin.settings.bookmarkBarMaxFavorites)
					.onChange(async (value) => {
						this.plugin.settings.bookmarkBarMaxFavorites = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName(t("Preview")).setHeading();

		new Setting(containerEl)
			.setName(t("Preview card plugin"))
			.setDesc(
				t(
					"Image previews render as cards via the obsidian-link-embed community plugin. Install it to see the card; without it the note shows the raw embed block plus a fallback link.",
				),
			)
			.addButton((button) =>
				button
					.setButtonText(t("Install link-embed"))
					.setCta()
					.onClick(() => {
						window.open("obsidian://show-plugin?id=obsidian-link-embed");
					}),
			)
			.addButton((button) =>
				button.setButtonText("GitHub").onClick(() => {
					window.open("https://github.com/Seraphli/obsidian-link-embed");
				}),
			);

		new Setting(containerEl)
			.setName(t("Cache & privacy proxy"))
			.setDesc(
				t(
					"Serve preview images through wsrv.nl: caching, resizing, and it hides your IP from the origin site. Trade-off: wsrv.nl sees the image URLs.",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.useImageProxy)
					.onChange(async (value) => {
						this.plugin.settings.useImageProxy = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Screenshot fallback"))
			.setDesc(
				t(
					"When a page exposes no image, fetch a Microlink screenshot (synchronous, no placeholder). Free, ~50/day; may still fail on bot-protected sites like Amazon.",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableScreenshotFallback)
					.onChange(async (value) => {
						this.plugin.settings.enableScreenshotFallback = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName(t("Free service layers")).setHeading();

		new Setting(containerEl)
			.setName(t("Favicon fallback"))
			.setDesc(t("Use a favicon service when the page declares no favicon."))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableFaviconFallback)
					.onChange(async (value) => {
						this.plugin.settings.enableFaviconFallback = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Wayback archive"))
			.setDesc(t("Trigger a Wayback Machine snapshot in the background."))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableWaybackArchive)
					.onChange(async (value) => {
						this.plugin.settings.enableWaybackArchive = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName(t("Classification behavior")).setHeading();

		new Setting(containerEl)
			.setName(t("Allow new tags"))
			.setDesc(t("Let the classifier introduce tags not already in the vault."))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.allowNewTags)
					.onChange(async (value) => {
						this.plugin.settings.allowNewTags = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Allow new folders"))
			.setDesc(t("Let the classifier create a destination subfolder if none fits."))
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.allowNewFolders)
					.onChange(async (value) => {
						this.plugin.settings.allowNewFolders = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Warn on duplicate URL"))
			.setDesc(
				t(
					"Before saving, check if the URL is already bookmarked. In the review window you can open the existing note or save anyway.",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.warnOnDuplicate)
					.onChange(async (value) => {
						this.plugin.settings.warnOnDuplicate = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Notice on same domain"))
			.setDesc(
				t(
					"Show a discreet notice when you already have bookmarks from the same site (different page). No confirmation, just a heads-up with a link to see them.",
				),
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.warnOnSameDomain)
					.onChange(async (value) => {
						this.plugin.settings.warnOnSameDomain = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Max tags"))
			.setDesc(t("Maximum number of tags proposed per bookmark."))
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.maxTags))
					.onChange(async (value) => {
						const parsed = Number(value);
						if (Number.isFinite(parsed) && parsed > 0) {
							this.plugin.settings.maxTags = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl)
			.setName(t("Excerpt length"))
			.setDesc(t("Characters of page text sent to the classifier."))
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.excerptLength))
					.onChange(async (value) => {
						const parsed = Number(value);
						if (Number.isFinite(parsed) && parsed > 0) {
							this.plugin.settings.excerptLength = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl).setName(t("Organize")).setHeading();

		new Setting(containerEl)
			.setName(t("Batch cap"))
			.setDesc(
				t(
					"Maximum bookmarks processed per run of the AI organize commands (bulk re-tag, suggest folder moves). Bounds API cost; re-run to continue.",
				),
			)
			.addText((text) =>
				text
					.setValue(String(this.plugin.settings.organizeBatchCap))
					.onChange(async (value) => {
						const parsed = Number(value);
						if (Number.isFinite(parsed) && parsed > 0) {
							this.plugin.settings.organizeBatchCap = Math.floor(parsed);
							await this.plugin.saveSettings();
						}
					}),
			);

		new Setting(containerEl)
			.setName(t("Broken-link folder"))
			.setDesc(
				t(
					"Subfolder under the root where 'move' remediation relocates dead-link notes.",
				),
			)
			.addText((text) =>
				text
					.setValue(this.plugin.settings.brokenFolderName)
					.onChange(async (value) => {
						this.plugin.settings.brokenFolderName = value.trim() || "_broken";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName(t("Default broken-link remediation"))
			.setDesc(
				t("Preselected action for each dead link in the cleanup review window."),
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("mark", t("Mark (frontmatter + #broken tag)"))
					.addOption("move", t("Move to broken-link folder"))
					.addOption("wayback", t("Swap in Wayback snapshot"))
					.setValue(this.plugin.settings.brokenDefaultRemediation)
					.onChange(async (value) => {
						this.plugin.settings.brokenDefaultRemediation =
							value as "wayback" | "move" | "mark";
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).setName(t("Import")).setHeading();

		const raindropSetting = new Setting(containerEl)
			.setName(t("Raindrop API token"))
			.setDesc(
				t(
					"For the 'Import from Raindrop' command. Create a test token at raindrop.io: Settings, Integrations, For Developers, then a new app. Stored in Obsidian's Keychain, not in data.json.",
				),
			);
		this.addSecretComponent(raindropSetting, this.plugin.settings.raindropSecretId, (id, value) => {
			this.plugin.settings.raindropSecretId = id;
			this.plugin.settings.raindropToken = value;
		});
		raindropSetting.addButton((button) =>
			button
				.setButtonText(t("Test"))
				.setTooltip(t("Check that the saved Raindrop token is valid"))
				.onClick(async () => {
					button.setButtonText(t("Testing…")).setDisabled(true);
					const result = await testRaindropToken(this.plugin.settings.raindropToken);
					new Notice(
						result.ok
							? t("Bookmarker: Raindrop OK ({detail}).", { detail: result.detail })
							: t("Bookmarker: Raindrop failed ({detail}).", { detail: result.detail }),
					);
					button.setButtonText(t("Test")).setDisabled(false);
				}),
		);

		new Setting(containerEl).setName(t("Hidden cards")).setHeading();

		const lockSection = containerEl.createDiv();
		const renderLockSection = (): void => {
			lockSection.empty();
			if (this.plugin.settings.hiddenLockHash) {
				new Setting(lockSection)
					.setName(t("Password"))
					.setDesc(
						t(
							"A password is set; the Hidden toggle asks for it before revealing hidden cards. Soft lock only, not encryption: the notes stay readable as Markdown files in your vault.",
						),
					)
					.addButton((button) =>
						button
							.setButtonText(t("Change"))
							.onClick(() => this.promptSetPassword(renderLockSection)),
					)
					.addButton((button) =>
						button.setButtonText(t("Remove")).onClick(() => {
							this.plugin.settings.hiddenLockHash = null;
							void this.plugin.saveSettings();
							renderLockSection();
						}),
					);
			} else {
				new Setting(lockSection)
					.setName(t("Password"))
					.setDesc(
						t(
							"Optional: require a password before the Hidden toggle reveals hidden cards. Soft lock only, not encryption: the notes stay readable as Markdown files in your vault.",
						),
					)
					.addButton((button) =>
						button
							.setButtonText(t("Set password"))
							.setCta()
							.onClick(() => this.promptSetPassword(renderLockSection)),
					);
			}
		};
		renderLockSection();
	}

	/** Claude (Anthropic Messages API, official or an Anthropic-compatible endpoint). */
	private renderClaudeProvider(containerEl: HTMLElement): void {
		const keySetting = new Setting(containerEl)
			.setName(t("Anthropic API key"))
			.setDesc(
				t("Used by the Claude classifier. Stored in Obsidian's Keychain, not in data.json."),
			);
		this.addSecretComponent(keySetting, this.plugin.settings.anthropicSecretId, (id, value) => {
			this.plugin.settings.anthropicSecretId = id;
			this.plugin.settings.anthropicApiKey = value;
		});

		let baseUrlInput: HTMLInputElement | null = null;
		const base = normalizeAnthropicBaseUrl(this.plugin.settings.claudeBaseUrl ?? "");
		const activePreset =
			ANTHROPIC_COMPATIBLE_PRESETS.find(
				(p) => normalizeAnthropicBaseUrl(p.baseUrl) === base,
			)?.id ?? "custom";

		new Setting(containerEl)
			.setName(t("Quick fill from a provider"))
			.setDesc(
				t(
					"Pick a provider to prefill the API base URL below. Choose 'Custom provider' to enter any other OpenAI-compatible or Anthropic-compatible endpoint yourself.",
				),
			)
			.addDropdown((dropdown) => {
				for (const preset of ANTHROPIC_COMPATIBLE_PRESETS) {
					dropdown.addOption(preset.id, t(preset.label));
				}
				dropdown.addOption("custom", t("Custom provider"));
				dropdown.setValue(activePreset);
				dropdown.onChange(async (value) => {
					const preset = ANTHROPIC_COMPATIBLE_PRESETS.find((p) => p.id === value);
					if (preset) {
						this.plugin.settings.claudeBaseUrl = preset.baseUrl;
						await this.plugin.saveSettings();
						this.render();
						return;
					}
					window.setTimeout(() => baseUrlInput?.focus(), 0);
				});
			});

		new Setting(containerEl)
			.setName(t("API base URL (optional)"))
			.setDesc(
				t(
					"Leave empty for the official Anthropic API. Set it to use an Anthropic-compatible endpoint, for example https://api.deepseek.com/anthropic or https://openrouter.ai/api.",
				),
			)
			.addText((text) => {
				baseUrlInput = text.inputEl;
				text
					.setPlaceholder("https://api.anthropic.com")
					.setValue(this.plugin.settings.claudeBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.claudeBaseUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		const modelSetting = new Setting(containerEl)
			.setName(t("Model"))
			.setDesc(
				t(
					"Claude model ID. Click 'Choose model…' to fetch the list from the provider, or type an ID manually.",
				),
			)
			.addText((text) =>
				text.setValue(this.plugin.settings.model).onChange(async (value) => {
					this.plugin.settings.model = value.trim();
					await this.plugin.saveSettings();
				}),
			);
		this.addChooseModelButton(modelSetting, (model) => {
			this.plugin.settings.model = model;
		});
		this.addTestButton(modelSetting);

		this.renderPrivacyWarning(containerEl);
	}

	/** Any OpenAI-compatible Chat Completions API (third-party providers, local servers). */
	private renderOpenAIProvider(containerEl: HTMLElement): void {
		let baseUrlInput: HTMLInputElement | null = null;
		const base = normalizeOpenAIBaseUrl(this.plugin.settings.openaiBaseUrl ?? "");
		const activePreset =
			OPENAI_COMPATIBLE_PRESETS.find((p) => normalizeOpenAIBaseUrl(p.baseUrl) === base)?.id ??
			"custom";

		new Setting(containerEl)
			.setName(t("Quick fill from a provider"))
			.setDesc(
				t(
					"Pick a provider to prefill the API base URL below. Choose 'Custom provider' to enter any other OpenAI-compatible or Anthropic-compatible endpoint yourself.",
				),
			)
			.addDropdown((dropdown) => {
				for (const preset of OPENAI_COMPATIBLE_PRESETS) {
					dropdown.addOption(preset.id, t(preset.label));
				}
				dropdown.addOption("custom", t("Custom provider"));
				dropdown.setValue(activePreset);
				dropdown.onChange(async (value) => {
					const preset = OPENAI_COMPATIBLE_PRESETS.find((p) => p.id === value);
					if (preset) {
						this.plugin.settings.openaiBaseUrl = preset.baseUrl;
						await this.plugin.saveSettings();
						this.render();
						return;
					}
					window.setTimeout(() => baseUrlInput?.focus(), 0);
				});
			});

		new Setting(containerEl)
			.setName(t("API base URL"))
			.setDesc(
				t(
					"The provider's OpenAI-compatible API root, before /chat/completions (e.g. https://api.deepseek.com/v1).",
				),
			)
			.addText((text) => {
				baseUrlInput = text.inputEl;
				text
					.setPlaceholder("https://api.deepseek.com/v1")
					.setValue(this.plugin.settings.openaiBaseUrl)
					.onChange(async (value) => {
						this.plugin.settings.openaiBaseUrl = value.trim();
						await this.plugin.saveSettings();
					});
			});

		const keySetting = new Setting(containerEl)
			.setName(t("API key (optional)"))
			.setDesc(
				t(
					"Optional. Leave empty for local servers that need no key (Ollama, LM Studio). Stored in Obsidian's Keychain, not in data.json.",
				),
			);
		this.addSecretComponent(keySetting, this.plugin.settings.openaiSecretId, (id, value) => {
			this.plugin.settings.openaiSecretId = id;
			this.plugin.settings.openaiApiKey = value;
		});

		const modelSetting = new Setting(containerEl)
			.setName(t("Model"))
			.setDesc(
				t(
					"Model ID served by this provider. Click 'Choose model…' to fetch the list, or type an ID manually.",
				),
			)
			.addText((text) =>
				text
					.setPlaceholder(t("Model ID"))
					.setValue(this.plugin.settings.openaiModel)
					.onChange(async (value) => {
						this.plugin.settings.openaiModel = value.trim();
						await this.plugin.saveSettings();
					}),
			);
		this.addChooseModelButton(modelSetting, (model) => {
			this.plugin.settings.openaiModel = model;
		});
		this.addTestButton(modelSetting);

		this.renderPrivacyWarning(containerEl);
	}

	/** Attach Obsidian's Keychain picker to a setting. Only the selected secret's ID is saved. */
	private addSecretComponent(
		setting: Setting,
		secretId: string,
		apply: (id: string, value: string) => void,
	): void {
		new SecretComponent(this.app, setting.controlEl)
			.setValue(secretId)
			.onChange((value: string | null) => {
				const id = typeof value === "string" ? value : "";
				apply(id, readSecret(this.app, id));
				void this.plugin.saveSettings();
			});
	}

	private renderPrivacyWarning(containerEl: HTMLElement): void {
		const warning = containerEl.createEl("p", {
			cls: "bookmarker-setting-warning",
		});
		warning.setText(
			t(
				"Privacy: API keys are stored in Obsidian's Keychain (secret storage), not in this plugin's data.json; data.json only keeps the ID of the selected secret. On systems without OS encryption, Obsidian shows a warning in its Keychain settings.",
			),
		);
	}

	/** "Choose model…" button: fetch the provider's model list and open a fuzzy picker. */
	private addChooseModelButton(setting: Setting, apply: (model: string) => void): void {
		setting.addButton((button) =>
			button.setButtonText(t("Choose model…")).onClick(async () => {
				button.setDisabled(true);
				const notice = new Notice(t("Fetching models…"), 0);
				const result = await fetchAvailableModels(this.plugin.settings);
				notice.hide();
				button.setDisabled(false);
				if (!result.ok) {
					new Notice(t("Could not fetch models: {detail}", { detail: result.detail }));
					return;
				}
				if (result.models.length === 0) {
					new Notice(t("The provider returned no models. Type a model ID manually."));
					return;
				}
				new ModelSuggestModal(this.app, result.models, (model) => {
					apply(model);
					void this.plugin.saveSettings().then(() => this.render());
				}).open();
			}),
		);
	}

	/** "Test" button: run a live connection check against the selected provider. */
	private addTestButton(setting: Setting): void {
		setting.addButton((button) =>
			button.setButtonText(t("Test")).onClick(async () => {
				await this.runConnectionTest(button);
			}),
		);
	}

	private async runConnectionTest(button: ButtonComponent): Promise<void> {
		button.setButtonText(t("Testing…")).setDisabled(true);
		const result = await testClassifierConnection(this.plugin.settings);
		new Notice(
			result.ok
				? t("Bookmarker: connection OK ({detail}).", { detail: result.detail })
				: t("Bookmarker: connection failed ({detail}).", { detail: result.detail }),
		);
		button.setButtonText(t("Test")).setDisabled(false);
	}

	private promptSetPassword(refresh: () => void): void {
		new SetPasswordModal(this.app, (password) => {
			void (async () => {
				try {
					this.plugin.settings.hiddenLockHash = await hashPassword(password);
					await this.plugin.saveSettings();
					new Notice(t("Hidden cards password set."));
					refresh();
				} catch {
					new Notice(t("Could not set password."));
				}
			})();
		}).open();
	}
}
