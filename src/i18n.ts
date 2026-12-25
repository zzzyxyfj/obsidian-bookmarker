/**
 * Tiny translation layer for the plugin's interface. English is the source
 * language: the English text is the lookup key (with `{name}` placeholders), and
 * `zh` holds the Simplified Chinese translation. Unknown keys fall back to the
 * key itself, so an untranslated string still renders in English instead of
 * breaking. Structural data written into notes (frontmatter, `## Notes`, type
 * values, `#broken`, the `Bookmarker` file fallback, ...) is deliberately never
 * routed through `t()` — only what the user reads and clicks.
 */

export type Language = "en" | "zh";

/** Chinese translations keyed by the English source text. */
const zh: Record<string, string> = {
	// --- General ------------------------------------------------------------
	"General": "通用",

	// --- Commands & ribbon tooltips -----------------------------------------
	"Bookmark a URL": "收藏网址",
	"Open bookmarks board": "打开书签面板",
	"Toggle bookmark bar": "切换书签栏",
	"Check for broken links": "检查失效链接",
	"Deduplicate bookmarks": "去重书签",
	"Clean up broken links": "清理失效链接",
	"Bulk re-tag selected bookmarks": "批量重新标记所选书签",
	"Suggest folder moves for selected bookmarks": "为所选书签建议移动文件夹",
	"Import bookmarks…": "导入书签…",
	"Export bookmarks…": "导出书签…",
	"Import from Raindrop": "从 Raindrop 导入",
	"Insert bookmark link": "插入书签链接",

	// --- Shared buttons / labels --------------------------------------------
	"Save": "保存",
	"Cancel": "取消",
	"Test": "测试",
	"Testing…": "测试中…",
	"Change": "修改",
	"Remove": "移除",
	"Reset": "重置",
	"Apply": "应用",
	"Import": "导入",
	"Unlock": "解锁",
	"Replace": "替换",
	"Confirm": "确认密码",
	"Delete": "删除",
	"Hide": "隐藏",
	"Unhide": "取消隐藏",
	"Refresh": "刷新",
	"None": "无",
	"(Root)": "（根目录）",
	"(root)": "（根目录）",
	"Uncategorized": "未分类",
	"Bookmarks": "书签",

	// --- Bookmark content types (canonical values; display only) -----------
	"article": "文章",
	"video": "视频",
	"image": "图片",
	"document": "文档",
	"audio": "音频",
	"link": "链接",

	// --- Counts & plurals ---------------------------------------------------
	"{count} bookmark": "{count} 个书签",
	"{count} bookmarks": "{count} 个书签",
	"{label} — {count} bookmark": "{label} — {count} 个书签",
	"{label} — {count} bookmarks": "{label} — {count} 个书签",
	"{count} deletion failed.": "{count} 个删除操作失败。",
	"{count} deletions failed.": "{count} 个删除操作失败。",
	"{count} bookmark could not be hidden.": "{count} 个书签无法隐藏。",
	"{count} bookmarks could not be hidden.": "{count} 个书签无法隐藏。",
	", {count} cover reclaimed": "，回收 {count} 个封面",
	", {count} covers reclaimed": "，回收 {count} 个封面",

	// --- main.ts notices ----------------------------------------------------
	"Bookmarker: obsidian://bookmark needs a valid HTTP(s) URL.":
		"Bookmarker：obsidian://bookmark 需要一个有效的 HTTP(s) URL。",
	"Bookmarker: no bookmarks yet.": "Bookmarker：还没有书签。",
	"Bookmarker: saved API keys were moved to Obsidian's Keychain.":
		"Bookmarker：原先保存的 API 密钥已迁移到 Obsidian 的密钥库（Keychain）。",
	"Checking links…": "正在检查链接…",
	"Checking links {done}/{total}…": "正在检查链接 {done}/{total}…",
	"Checked {checked} bookmark(s): {broken} broken{tail}.":
		"已检查 {checked} 个书签：{broken} 个失效{tail}。",
	", {count} unreachable (unchanged)": "，{count} 个无法访问（未改动）",
	"Link check failed: {message}": "链接检查失败：{message}",
	"Bookmarker: set your Raindrop API token in settings first.":
		"Bookmarker：请先在设置中填写 Raindrop API 令牌。",
	"Fetching from Raindrop…": "正在从 Raindrop 获取…",
	"Fetching from Raindrop… {count} found": "正在从 Raindrop 获取… 已找到 {count} 个",
	"Bookmarker: no bookmarks found in Raindrop.":
		"Bookmarker：Raindrop 中没有找到书签。",
	"Importing {done}/{total}…": "正在导入 {done}/{total}…",
	"Raindrop import: {imported} imported, {skipped} skipped{tail}.":
		"Raindrop 导入：已导入 {imported} 个，跳过 {skipped} 个{tail}。",
	"Raindrop import: {imported} imported, {moved} re-filed, {skipped} skipped{tail}.":
		"Raindrop 导入：已导入 {imported} 个，重新归档 {moved} 个，跳过 {skipped} 个{tail}。",
	", {failed} failed": "，{failed} 个失败",
	"Raindrop import failed: {message}": "Raindrop 导入失败：{message}",

	// --- settings.ts --------------------------------------------------------
	"Language": "语言",
	"Language used by the plugin's interface.": "插件界面使用的语言。",
	"Classification": "分类",
	"Anthropic API key": "Anthropic API 密钥",
	"Used by the Claude classifier. Stored in Obsidian's Keychain, not in data.json.":
		"供 Claude 分类器使用。保存在 Obsidian 的密钥库（Keychain）中，不会写入 data.json。",
	"Model provider": "模型提供商",
	"Choose how tags and folders are proposed: Claude, any OpenAI-compatible provider, or the offline heuristic.":
		"选择如何推荐标签和文件夹：Claude、任意 OpenAI 兼容服务商，或离线启发式模式。",
	"Claude (Anthropic API)": "Claude（Anthropic API）",
	"OpenAI-compatible API (third-party)": "OpenAI 兼容 API（第三方）",
	"Heuristic (offline)": "启发式（离线）",
	"API base URL (optional)": "API 基础 URL（可选）",
	"Leave empty for the official Anthropic API. Set it to use an Anthropic-compatible endpoint, for example https://api.deepseek.com/anthropic or https://openrouter.ai/api.":
		"留空则使用 Anthropic 官方 API。填写后可改用兼容 Anthropic 协议的服务，例如 https://api.deepseek.com/anthropic 或 https://openrouter.ai/api。",
	"Claude model ID. Click 'Choose model…' to fetch the list from the provider, or type an ID manually.":
		"Claude 模型 ID。点击“选择模型…”可从服务商获取模型列表，也可以手动输入 ID。",
	"Quick fill from a provider": "从服务商快速填充",
	"Pick a provider to prefill the API base URL below. Choose 'Custom provider' to enter any other OpenAI-compatible or Anthropic-compatible endpoint yourself.":
		"选择服务商以自动填写下方的 API 基础 URL。选择“自定义服务商”可自行填写其他任意 OpenAI 兼容或 Anthropic 兼容接口。",
	"Custom provider": "自定义服务商",
	"Anthropic (official)": "Anthropic（官方）",
	"SiliconFlow": "硅基流动（SiliconFlow）",
	"Moonshot (Kimi)": "月之暗面（Kimi）",
	"Zhipu (GLM)": "智谱（GLM）",
	"Alibaba DashScope (Qwen)": "阿里云百炼（通义千问）",
	"Ollama (local)": "Ollama（本地）",
	"LM Studio (local)": "LM Studio（本地）",
	"API base URL": "API 基础 URL",
	"The provider's OpenAI-compatible API root, before /chat/completions (e.g. https://api.deepseek.com/v1).":
		"服务商的 OpenAI 兼容 API 根地址，不要包含 /chat/completions（例如 https://api.deepseek.com/v1）。",
	"API key (optional)": "API 密钥（可选）",
	"Optional. Leave empty for local servers that need no key (Ollama, LM Studio). Stored in Obsidian's Keychain, not in data.json.":
		"可选。本地服务（Ollama、LM Studio）无需密钥时可留空。保存在 Obsidian 的密钥库（Keychain）中，不会写入 data.json。",
	"Model ID served by this provider. Click 'Choose model…' to fetch the list, or type an ID manually.":
		"该服务商提供的模型 ID。点击“选择模型…”可获取列表，也可以手动输入 ID。",
	"Choose model…": "选择模型…",
	"Fetching models…": "正在获取模型列表…",
	"Could not fetch models: {detail}": "获取模型列表失败：{detail}",
	"The provider returned no models. Type a model ID manually.":
		"服务商没有返回任何模型，请手动输入模型 ID。",
	"Search models…": "搜索模型…",
	"Model ID": "模型 ID",
	"Model": "模型",
	"Privacy: API keys are stored in Obsidian's Keychain (secret storage), not in this plugin's data.json; data.json only keeps the ID of the selected secret. On systems without OS encryption, Obsidian shows a warning in its Keychain settings.":
		"隐私提示：API 密钥保存在 Obsidian 的密钥库（Keychain / 安全存储）中，不会写入本插件的 data.json，data.json 只记录所选密钥的 ID。如果系统不支持加密存储，Obsidian 会在其“密钥库”设置中给出警告。",
	"Bookmarker: connection OK ({detail}).": "Bookmarker：连接正常（{detail}）。",
	"Bookmarker: connection failed ({detail}).": "Bookmarker：连接失败（{detail}）。",
	"Vault layout": "仓库布局",
	"Root folder": "根文件夹",
	"Bookmarks are written under this folder; categories are subfolders.":
		"书签保存在此文件夹下，分类即其子文件夹。",
	"Export folder": "导出文件夹",
	"Exports are written to this folder inside the vault.": "导出文件写入仓库中的此文件夹。",
	"Always review before saving": "保存前总是先确认",
	"Open a review window (edit title, tags, and destination folder) before writing the note. Turn off for a silent one-click save with the proposed values.":
		"写入笔记前打开确认窗口（可编辑标题、标签和目标文件夹）。关闭后会直接按推荐值一键保存。",
	"Bookmark bar": "书签栏",
	"Show the bookmark bar": "显示书签栏",
	"A browser-style strip above the workspace: starred bookmarks as one-click buttons, then a dropdown per category. Toggle it from the ribbon icon or the 'Toggle bookmark bar' command (assign a hotkey to it).":
		"工作区上方的浏览器风格横条：收藏的书签显示为一键按钮，随后是每个分类的下拉菜单。可通过功能区图标或“切换书签栏”命令开关（可为该命令设置快捷键）。",
	"Starred bookmarks on the bar": "书签栏显示的收藏书签数",
	"How many starred bookmarks the bar shows before the category buttons.":
		"书签栏在分类按钮之前最多显示多少个收藏书签。",
	"Preview": "预览",
	"Preview card plugin": "预览卡片插件",
	"Image previews render as cards via the obsidian-link-embed community plugin. Install it to see the card; without it the note shows the raw embed block plus a fallback link.":
		"图片预览通过社区插件 obsidian-link-embed 渲染为卡片。安装后即可看到卡片；未安装时笔记会显示原始 embed 代码块和一个备用链接。",
	"Install link-embed": "安装 link-embed",
	"Cache & privacy proxy": "缓存与隐私代理",
	"Serve preview images through wsrv.nl: caching, resizing, and it hides your IP from the origin site. Trade-off: wsrv.nl sees the image URLs.":
		"通过 wsrv.nl 提供预览图片：缓存、缩放尺寸，并向源站隐藏你的 IP。代价是 wsrv.nl 能看到图片 URL。",
	"Screenshot fallback": "截图兜底",
	"When a page exposes no image, fetch a Microlink screenshot (synchronous, no placeholder). Free, ~50/day; may still fail on bot-protected sites like Amazon.":
		"当页面没有提供图片时，通过 Microlink 获取截图（同步返回，无占位图）。免费，每天约 50 次；在 Amazon 等有反爬保护的网站上仍可能失败。",
	"Free service layers": "免费服务层",
	"Favicon fallback": "网站图标兜底",
	"Use a favicon service when the page declares no favicon.":
		"当页面未声明网站图标时，使用 favicon 服务获取。",
	"Wayback archive": "Wayback 存档",
	"Trigger a Wayback Machine snapshot in the background.":
		"在后台触发 Wayback Machine 快照。",
	"Classification behavior": "分类行为",
	"Allow new tags": "允许新标签",
	"Let the classifier introduce tags not already in the vault.":
		"允许分类器引入仓库中尚不存在的标签。",
	"Allow new folders": "允许新文件夹",
	"Let the classifier create a destination subfolder if none fits.":
		"当没有合适的子文件夹时，允许分类器新建目标子文件夹。",
	"Warn on duplicate URL": "重复 URL 时警告",
	"Before saving, check if the URL is already bookmarked. In the review window you can open the existing note or save anyway.":
		"保存前检查该 URL 是否已被收藏。在确认窗口中可以打开已有笔记或仍然保存。",
	"Notice on same domain": "同域名提示",
	"Show a discreet notice when you already have bookmarks from the same site (different page). No confirmation, just a heads-up with a link to see them.":
		"当你已经收藏过同一网站的其他页面时，显示一条不打扰的提示。无需确认，只做提醒并提供查看它们的链接。",
	"Max tags": "最大标签数",
	"Maximum number of tags proposed per bookmark.": "每个书签最多推荐的标签数量。",
	"Excerpt length": "摘要长度",
	"Characters of page text sent to the classifier.":
		"发送给分类器的页面文本字符数。",
	"Organize": "整理",
	"Batch cap": "每批上限",
	"Maximum bookmarks processed per run of the AI organize commands (bulk re-tag, suggest folder moves). Bounds API cost; re-run to continue.":
		"每次运行 AI 整理命令（批量重新标记、建议移动文件夹）时最多处理的书签数量。用于控制 API 费用；再次运行可继续处理剩余部分。",
	"Broken-link folder": "失效链接文件夹",
	"Subfolder under the root where 'move' remediation relocates dead-link notes.":
		"根文件夹下的子文件夹，选择“移动”修复方式时会把失效链接笔记移到这里。",
	"Default broken-link remediation": "默认失效链接修复方式",
	"Preselected action for each dead link in the cleanup review window.":
		"清理确认窗口中每个失效链接的默认选中操作。",
	"Mark (frontmatter + #broken tag)": "标记（frontmatter + #broken 标签）",
	"Move to broken-link folder": "移动到失效链接文件夹",
	"Swap in Wayback snapshot": "替换为 Wayback 快照",
	"Raindrop API token": "Raindrop API 令牌",
	"For the 'Import from Raindrop' command. Create a test token at raindrop.io: Settings, Integrations, For Developers, then a new app. Stored in Obsidian's Keychain, not in data.json.":
		"用于“从 Raindrop 导入”命令。在 raindrop.io 创建测试令牌：Settings → Integrations → For Developers，然后新建应用。保存在 Obsidian 的密钥库（Keychain）中，不会写入 data.json。",
	"Check that the saved Raindrop token is valid":
		"检查已保存的 Raindrop 令牌是否有效",
	"Bookmarker: Raindrop OK ({detail}).": "Bookmarker：Raindrop 连接正常（{detail}）。",
	"Bookmarker: Raindrop failed ({detail}).":
		"Bookmarker：Raindrop 连接失败（{detail}）。",
	"Hidden cards": "隐藏卡片",
	"Password": "密码",
	"A password is set; the Hidden toggle asks for it before revealing hidden cards. Soft lock only, not encryption: the notes stay readable as Markdown files in your vault.":
		"已设置密码；开启“隐藏”筛选前会要求输入密码。这只是软锁定而非加密：笔记仍可作为 Markdown 文件在仓库中直接阅读。",
	"Optional: require a password before the Hidden toggle reveals hidden cards. Soft lock only, not encryption: the notes stay readable as Markdown files in your vault.":
		"可选：开启“隐藏”筛选显示隐藏卡片前需要输入密码。这只是软锁定而非加密：笔记仍可作为 Markdown 文件在仓库中直接阅读。",
	"Set password": "设置密码",
	"Hidden cards password set.": "隐藏卡片密码已设置。",
	"Could not set password.": "无法设置密码。",

	// --- bookmark-bar.ts ----------------------------------------------------
	"No bookmarks yet.": "还没有书签。",
	"Open in board": "在面板中打开",
	"Open URL": "打开网址",
	"Open note": "打开笔记",
	"Remove from favorites": "取消收藏",
	"Failed to update favorite: {message}": "更新收藏状态失败：{message}",

	// --- bookmark-view.ts ---------------------------------------------------
	"Categories": "分类",
	"Subcategories": "子分类",
	"Category navigation": "分类导航",
	"Choose the category card landing or a Raindrop-style nested tree sidebar.":
		"选择分类卡片首页，或 Raindrop 风格的嵌套树形侧栏。",
	"Category cards": "分类卡片",
	"Tree sidebar": "树形侧栏",
	"▦ All cards": "▦ 全部卡片",
	"Search all bookmarks…": "搜索全部书签…",
	"No categories.": "没有分类。",
	"Edit category color and icon": "编辑分类颜色和图标",
	"More actions": "更多操作",
	"Resize sidebar": "调整侧栏宽度",
	"Add bookmark": "添加书签",
	"Add": "添加",
	"Adding…": "添加中…",
	"Open all bookmarks": "打开所有书签",
	"No bookmarks to open.": "没有可打开的书签。",
	"Opened {count} bookmarks.": "已打开 {count} 个书签。",
	"Opened {count} bookmarks (first 40 of {total}).":
		"已打开 {count} 个书签（前 40 个，共 {total} 个）。",
	"Create nested collection": "创建嵌套的集合",
	"New category": "新建分类",
	"New subcategory": "新建子分类",
	"Move up": "上移",
	"Move down": "下移",
	"Move to…": "移动到…",
	"Merge into…": "合并到…",
	"Clean up empty categories": "清理空分类",
	"Top level": "顶层",
	"Choose destination category…": "选择目标分类…",
	"Merge category": "合并分类",
	"Merge \"{source}\" into \"{target}\"? {count} bookmark(s) will be moved, and the source category and its subcategories will be removed.":
		"将“{source}”合并到“{target}”？将移动 {count} 个书签，并删除源分类及其子分类。",
	"Merged {count} bookmark(s) into {target}.":
		"已将 {count} 个书签合并到“{target}”。",
	"Merge failed: {msg}": "合并失败：{msg}",
	"Source category is not empty: {path}": "源分类尚未清空：{path}",
	"Move category failed: {msg}": "移动分类失败：{msg}",
	"No empty categories to clean up.": "没有可清理的空分类。",
	"Clean up {count} empty category(ies)?": "清理 {count} 个空分类？",
	"This removes empty folders under the bookmark root. Bookmarks are not affected.\n\n{list}":
		"这会删除书签根目录下的空文件夹，不会影响任何书签。\n\n{list}",
	// Static i18n coverage checks read raw source text and do not decode \n escapes.
	"This removes empty folders under the bookmark root. Bookmarks are not affected.\\n\\n{list}":
		"这会删除书签根目录下的空文件夹，不会影响任何书签。\\n\\n{list}",
	"Removed {count} empty categories.": "已清理 {count} 个空分类。",
	"Cleanup failed: {msg}": "清理失败：{msg}",
	"{count} removal failed.": "{count} 个空分类清理失败。",
	"{count} removals failed.": "{count} 个空分类清理失败。",
	"Select bookmarks": "选择书签",
	"Rename": "重命名",
	"Rename category": "重命名分类",
	"Change icon / color": "更改图标 / 颜色",
	"Copy links": "复制链接",
	"Delete category": "删除分类",
	"New category name…": "新分类名称…",
	"Category name…": "分类名称…",
	"Enter a category name.": "请输入分类名称。",
	"A category named \"{name}\" already exists.": "名为“{name}”的分类已存在。",
	"Create failed: {msg}": "创建失败：{msg}",
	"Enter a single folder name.": "请输入单个文件夹名称。",
	"Folder not found: {path}": "未找到文件夹：{path}",
	"Folder already exists: {path}": "文件夹已存在：{path}",
	"Rename failed: {msg}": "重命名失败：{msg}",
	"Delete category \"{name}\" and its {count} bookmark(s)? They will be moved to the trash.":
		"删除分类“{name}”及其 {count} 个书签？它们会被移到废纸篓。",
	"Delete failed: {msg}": "删除失败：{msg}",
	"No bookmarks to copy.": "没有可复制的书签。",
	"Copied {count} links.": "已复制 {count} 个链接。",
	"Could not copy links.": "无法复制链接。",
	"← Categories": "← 分类",
	"In \"{label}\"": "“{label}”内",
	"All bookmarks": "全部书签",
	"Related to {title} ✕": "与“{title}”相关 ✕",
	"Search bookmarks…": "搜索书签…",
	'Search syntax: tag:foo domain:example.com type:article folder:Work/Sub content:"exact phrase" is:favorite -word':
		'搜索语法：tag:标签 domain:example.com type:article folder:办公/视频处理 content:"精确短语" is:favorite -排除词',
	"Saved filters": "已保存的筛选",
	"Saved filters…": "已保存的筛选…",
	"Save current filter": "保存当前筛选",
	"Save current filter…": "保存当前筛选…",
	"Filter name": "筛选名称",
	"Delete saved filter": "删除已保存的筛选",
	"Saved filter deleted.": "已删除保存的筛选。",
	"All folders": "全部文件夹",
	"All types": "全部类型",
	"★ Favorites": "★ 收藏",
	"Broken": "失效",
	"Hidden": "隐藏",
	"Incorrect password.": "密码错误。",
	"Could not verify password.": "无法验证密码。",
	"Select all": "全选",
	"Select none": "取消全选",
	"Delete broken": "删除失效书签",
	"Hide selected": "隐藏所选",
	"Small cards": "小卡片",
	"Medium cards": "中卡片",
	"Large cards": "大卡片",
	"Bookmark layout": "书签布局",
	"How bookmarks are displayed: cards, list, or compact headlines.":
		"书签的显示方式：卡片、列表或紧凑标题列表。",
	"Cards": "卡片",
	"List": "列表",
	"Headlines": "标题列表",
	"Added": "添加时间",
	"Modified": "修改时间",
	"Title: file name": "标题：文件名",
	"Title: metadata": "标题：元数据",
	"Tags ({count})": "标签（{count}）",
	"Most used": "最常用",
	"Filter tags…": "筛选标签…",
	"Rename or delete tag": "重命名或删除标签",
	"Renamed \"{oldTag}\" → \"{replacement}\" on {changed} bookmark(s).":
		"已将 {changed} 个书签中的“{oldTag}”重命名为“{replacement}”。",
	"Removed \"{oldTag}\" from {changed} bookmark(s).":
		"已从 {changed} 个书签中移除“{oldTag}”。",
	"Tag update failed: {msg}": "标签更新失败：{msg}",
	"No matches.": "没有匹配项。",
	"Select bookmark": "选择书签",
	"Missing cover": "封面缺失",
	"No cover": "无封面",
	"broken": "失效",
	"hidden": "已隐藏",
	"Show related": "显示相关书签",
	"Refresh card": "刷新卡片",
	"Set cover from vault…": "从仓库选择封面…",
	"Save cover to vault": "保存封面到仓库",
	"Remove cover": "移除封面",
	"Move to category…": "移动到分类…",
	"Add note": "添加笔记",
	"Regenerate tags": "重新生成标签",
	"Add note failed: {msg}": "添加笔记失败：{msg}",
	"Delete failed — see the console for details.":
		"删除失败——详情请查看控制台。",
	"Failed to update hidden: {msg}": "更新隐藏状态失败：{msg}",
	"Move failed: {msg}": "移动失败：{msg}",
	"Moved {count} bookmark(s) to {folder}.": "已将 {count} 个书签移动到 {folder}。",
	"Trash": "废纸篓",
	"Open Trash": "打开废纸篓",
	"Empty Trash": "清空废纸篓",
	"Trash is empty.": "废纸篓是空的。",
	"Restore": "恢复",
	"Delete permanently": "永久删除",
	"Original folder: {folder}": "原位置：{folder}",
	"Delete this bookmark permanently? It cannot be restored from Bookmarker's Trash afterward.":
		"永久删除这个书签？删除后无法再从 Bookmarker 的废纸篓恢复。",
	"Empty Trash? {count} bookmark(s) will be removed permanently from Bookmarker's Trash.":
		"清空废纸篓？将永久移除 {count} 个书签。",
	"Bookmarker: permanently deleted {count} bookmark(s).":
		"Bookmarker：已永久删除 {count} 个书签。",
	"Bookmarker: emptied Trash ({count}).": "Bookmarker：已清空废纸篓（{count} 个）。",
	"Restored bookmark: {name}": "已恢复书签：{name}",
	"Restore failed: {msg}": "恢复失败：{msg}",
	"Fetching tags…": "正在获取标签…",
	"Failed to update tags: {msg}": "更新标签失败：{msg}",
	"Regenerate tags failed: {msg}": "重新生成标签失败：{msg}",
	"A → Z": "A → Z",
	"Z → A": "Z → A",

	// --- UX enhancements (category layout, tag suggest, tree actions) --------
	"Layout & sort": "布局与排序",
	"Layout & sort…": "布局与排序…",
	"Layout & sort — {category}": "布局与排序 — {category}",
	"Override the global defaults for this category.": "覆盖此分类的全局默认设置。",
	"Use global default": "使用全局默认",
	"Layout": "布局",
	"Sort": "排序",
	"Card size": "卡片尺寸",
	"Reset to global": "恢复全局默认",
	"Recent tags": "最近使用",
	"Suggestions": "建议",
	"Expand all": "展开全部",
	"Collapse all": "折叠全部",

	// --- review-modal.ts ----------------------------------------------------
	"Review bookmark": "确认书签",
	"This page may be a duplicate — a bookmark with a similar URL already exists (\"{name}\").":
		"此页面可能重复——已存在一个 URL 相似的书签（“{name}”）。",
	"You already have {count} bookmark from {domain}. ":
		"你已经有 {count} 个来自 {domain} 的书签。",
	"You already have {count} bookmarks from {domain}. ":
		"你已经有 {count} 个来自 {domain} 的书签。",
	"Show them": "查看",
	"Title": "标题",
	"Note name": "笔记名称",
	"The file name of the note. Defaults to the title; edit to rename.":
		"笔记的文件名。默认与标题相同；修改即可重命名。",
	"URL": "URL",
	"Description": "描述",
	"Type": "类型",
	"Favorite": "收藏",
	"Tags": "标签",
	"Add tag": "添加标签",
	"Destination folder": "目标文件夹",
	"Where to file this bookmark, under the root folder.":
		"该书签保存在根文件夹下的位置。",
	"{folder} (new)": "{folder}（新）",
	"New folder": "新建文件夹",
	"Create a new subfolder instead of picking above. Use a slash to nest, e.g. folder/subfolder.":
		"不选上面的文件夹，而是新建一个子文件夹。用斜杠表示嵌套，例如 folder/subfolder。",
	"E.g. Tech/AI": "例如 Tech/AI",
	"Confidence {value}": "置信度 {value}",
	"Confirm duplicate save": "确认保存重复书签",
	"Open similar bookmark": "打开相似书签",
	"Cover": "封面",
	"Pick a preview image, or paste your own below.":
		"选择一张预览图片，或在下方粘贴自己的图片 URL。",
	"Cover URL": "封面 URL",
	"Paste an image URL to use a custom cover.":
		"粘贴图片 URL 以使用自定义封面。",
	"Cover from vault": "仓库中的封面",
	"Use an image stored in your vault — it survives when the site's URL rots.":
		"使用保存在仓库中的图片——即使原站图片链接失效也不受影响。",
	"Choose image…": "选择图片…",
	"Bookmarker: no images in the vault.": "Bookmarker：仓库中没有图片。",
	"No tags": "无标签",
	"No tags.": "无标签。",
	"Title cannot be empty.": "标题不能为空。",

	// --- category-style-modal.ts --------------------------------------------
	"Category \"{category}\"": "分类“{category}”",
	"Icon": "图标",
	"Pick one below, or type an emoji or a Lucide icon name.":
		"在下方选择，或输入一个 emoji 或 Lucide 图标名称。",
	"🛒 or shopping-cart": "🛒 或 shopping-cart",
	"Color": "颜色",
	"Filter icons…": "筛选图标…",

	// --- capture-modal.ts ---------------------------------------------------
	"Enter a valid HTTP(s) URL.": "请输入有效的 HTTP(s) URL。",
	"Paste the page address you want to bookmark.":
		"粘贴你想收藏的页面地址。",

	// --- import-modal.ts ----------------------------------------------------
	"Import bookmarks": "导入书签",
	"Pick a Netscape HTML export (Pocket, Raindrop, browser) or a Raindrop CSV. Existing URLs are skipped.":
		"选择 Netscape HTML 导出文件（Pocket、Raindrop、浏览器）或 Raindrop CSV。已存在的 URL 会被跳过。",
	"Choose a file first.": "请先选择文件。",
	"No bookmarks found in that file.": "该文件中没有找到书签。",
	"Imported {imported}, skipped {skipped} duplicate(s){tail}.":
		"已导入 {imported} 个，跳过 {skipped} 个重复项{tail}。",
	"A Bookmarker JSON backup restores full notes including highlights and custom frontmatter.":
		"Bookmarker JSON 备份可完整恢复笔记，包括摘录和自定义 frontmatter。",
	"Restored {restored}, skipped {skipped} duplicate(s){tail}.":
		"已恢复 {restored} 个，跳过 {skipped} 个重复项{tail}。",
	"Import failed: {message}": "导入失败：{message}",
	"Invalid backup file.": "无效的备份文件。",
	"Unsupported backup version: {version}": "不支持的备份版本：{version}",
	"Could not read bookmark: {path}": "无法读取书签：{path}",

	// --- export-modal.ts ----------------------------------------------------
	"Export bookmarks": "导出书签",
	"Exports are written inside your vault as a new file; existing files are never overwritten.":
		"导出文件会作为新文件写入你的仓库；不会覆盖已有文件。",
	"Export format": "导出格式",
	"JSON backup (full fidelity)": "JSON 完整备份",
	"CSV (Raindrop-compatible)": "CSV（Raindrop 兼容）",
	"HTML (browser bookmarks)": "HTML（浏览器书签）",
	"Export scope": "导出范围",
	"Current filtered view": "当前筛选结果",
	"Selected bookmarks ({count})": "已选书签（{count}）",
	"Export": "导出",
	"Exporting…": "正在导出…",
	"Exported {count} bookmarks to {path}.": "已导出 {count} 个书签到 {path}。",
	"Export failed: {message}": "导出失败：{message}",
	"No bookmarks to export.": "没有可导出的书签。",

	// --- password-modal.ts --------------------------------------------------
	"Hidden cards locked": "隐藏卡片已锁定",
	"Enter the password to show hidden bookmarks.":
		"输入密码以显示隐藏的书签。",
	"Password…": "密码…",
	"Please enter a password.": "请输入密码。",
	"Hidden cards password": "隐藏卡片密码",
	"Soft lock only. Notes stay readable as Markdown files in your vault.":
		"仅为软锁定。笔记仍可作为 Markdown 文件在仓库中直接阅读。",
	"Repeat password…": "再次输入密码…",
	"Password cannot be empty.": "密码不能为空。",
	"Passwords do not match.": "两次输入的密码不一致。",

	// --- manage-tag-modal.ts ------------------------------------------------
	"Manage tag \"{tag}\"": "管理标签“{tag}”",
	"Used on {usage} bookmark(s). Replace it with another tag, or delete it from all of them.":
		"已用于 {usage} 个书签。你可以将其替换为另一个标签，或从所有书签中删除。",
	"Replace with": "替换为",
	"new tag (optional)": "新标签（可选）",
	"Delete from all": "从所有书签中删除",

	// --- annotate-modal.ts --------------------------------------------------
	"Your note…": "你的笔记…",

	// --- fuzzy pickers ------------------------------------------------------
	"Insert link to bookmark…": "插入书签链接…",
	"Move to category, or type a new one…": "移动到分类，或输入新分类名…",
	"Create new folder: {name}": "新建文件夹：{name}",
	"Pick a vault image for the cover…": "为封面选择一张仓库中的图片…",

	// --- capture.ts ---------------------------------------------------------
	"Already bookmarked: {name}": "已经收藏过：{name}",
	"Bookmarking {url}…": "正在收藏 {url}…",
	"Bookmark saved: {path}": "书签已保存：{path}",
	"Bookmark failed: {message}": "收藏失败：{message}",

	// --- refresh-card.ts ----------------------------------------------------
	"Bookmarker: this note has no URL.": "Bookmarker：此笔记没有 URL。",
	"Refreshing…": "正在刷新…",
	"Bookmarker: URL is broken (404/410) — flagged, not refreshed.":
		"Bookmarker：URL 已失效（404/410）——已标记，未刷新。",
	"Bookmarker: couldn't reach the page — try again later.":
		"Bookmarker：无法访问该页面——请稍后重试。",
	"Bookmarker: couldn't fetch the page — try again later.":
		"Bookmarker：无法抓取该页面——请稍后重试。",
	"Refresh failed: {msg}": "刷新失败：{msg}",
	"Bookmarker: card refreshed.": "Bookmarker：卡片已刷新。",

	// --- save-cover.ts ------------------------------------------------------
	"Bookmarker: cover updated.": "Bookmarker：封面已更新。",
	"Set cover failed: {msg}": "设置封面失败：{msg}",
	"Bookmarker: this cover is already a vault image.":
		"Bookmarker：这个封面已经是仓库中的图片。",
	"Bookmarker: this bookmark has no downloadable cover.":
		"Bookmarker：这个书签没有可下载的封面。",
	"Bookmarker: this cover points at a private address.":
		"Bookmarker：这个封面指向私有地址。",
	"Downloading cover…": "正在下载封面…",
	"could not download the image": "无法下载图片",
	"empty response": "空响应",
	"image is over 5 MB": "图片超过 5 MB",
	"not a supported image": "不支持的图片格式",
	"Bookmarker: cover saved to {path}": "Bookmarker：封面已保存到 {path}",
	"Save cover failed: {msg}": "保存封面失败：{msg}",
	"Bookmarker: cover removed.": "Bookmarker：封面已移除。",
	"Remove cover failed: {msg}": "移除封面失败：{msg}",

	// --- organize-ai.ts -----------------------------------------------------
	"(none)": "（无）",
	"Bulk re-tag bookmarks": "批量重新标记书签",
	"{count} bookmark(s). Checked items have their tags replaced with the proposal.":
		"共 {count} 个书签。勾选的项目会将其标签替换为推荐结果。",
	"Re-tag": "重新标记",
	"Bookmarker: no folder changes suggested.":
		"Bookmarker：没有建议的文件夹变更。",
	"Suggest folder moves": "建议移动文件夹",
	"{count} bookmark(s) look misfiled. Checked items move to the suggested subfolder.":
		"有 {count} 个书签似乎放错了位置。勾选的项目会移动到推荐的子文件夹。",
	"Move": "移动",
	"Bookmarker: no bookmarks to organize.": "Bookmarker：没有需要整理的书签。",
	"Classifying…": "正在分类…",
	"Classifying {done}/{total}…": "正在分类 {done}/{total}…",
	"Bookmarker: classify failed ({msg}).": "Bookmarker：分类失败（{msg}）。",
	"Bookmarker: processed {done} of {total} (batch cap reached); re-run to continue with the remaining {remaining}.":
		"Bookmarker：已处理 {done}/{total}（已达到每批上限）；再次运行可继续处理剩余 {remaining} 个。",
	"Bookmarker: re-tagged {count} bookmark(s){tail}.":
		"Bookmarker：已重新标记 {count} 个书签{tail}。",
	"Bookmarker: moved {count} bookmark(s){tail}.":
		"Bookmarker：已移动 {count} 个书签{tail}。",

	// --- organize-dedup.ts --------------------------------------------------
	"Bookmarker: no duplicate bookmarks found.":
		"Bookmarker：没有找到重复的书签。",
	"Duplicate of \"{keeper}\": merge tags/notes, then delete":
		"与“{keeper}”重复：合并标签和笔记后删除",
	"{count} duplicate note(s) across {groups} group(s). Checked notes are merged into the kept note and deleted.":
		"共 {groups} 组、{count} 个重复笔记。勾选的笔记会合并到保留的笔记中然后删除。",
	"Merge & delete": "合并并删除",
	"Bookmarker: merged & deleted {count} duplicate(s){tail}{covers}.":
		"Bookmarker：已合并并删除 {count} 个重复项{tail}{covers}。",

	// --- organize-broken.ts -------------------------------------------------
	"Bookmarker: no bookmarks to check.": "Bookmarker：没有需要检查的书签。",
	"Bookmarker: no broken links found.": "Bookmarker：没有发现失效链接。",
	"Move to {folder}": "移动到 {folder}",
	"{count} broken link(s). Choose a remediation per item; all actions are non-destructive.":
		"共 {count} 个失效链接。请为每一项选择修复方式；所有操作都不会删除内容。",
	"Bookmarker: remediated {count} link(s) ({archived} archived, {moved} moved, {marked} marked){tail}.":
		"Bookmarker：已修复 {count} 个链接（{archived} 个存档，{moved} 个移动，{marked} 个标记）{tail}。",

	// --- classifier.ts / raindrop.ts / metadata.ts / note-writer.ts --------
	"Bookmarker: Claude classifier failed, using the offline heuristic.":
		"Bookmarker：Claude 分类器调用失败，已改用离线启发式分类。",
	"Bookmarker: AI classifier failed, using the offline heuristic.":
		"Bookmarker：AI 分类器调用失败，已改用离线启发式分类。",
	"no API key set": "未设置 API 密钥",
	"no model set": "未设置模型",
	"no API base URL set": "未设置 API 基础 URL",
	"model {model}": "模型 {model}",
	"no token set": "未设置令牌",
	"user {name}": "用户 {name}",
	"token valid": "令牌有效",
	"HTTP 401: invalid token": "HTTP 401：令牌无效",
	"Raindrop API error (HTTP {status})": "Raindrop API 错误（HTTP {status}）",
	"page fetch failed (HTTP {status})": "页面抓取失败（HTTP {status}）",
	"Page metadata unavailable: {reason}. Fields were filled from the URL; edit as needed.":
		"页面信息不可用：{reason}。已根据 URL 预填字段，可按需修改。",
	"Saved with URL-based info because page metadata was unavailable: {reason}. Use “Refresh card” later to retry.":
		"已按 URL 信息保存书签，因为页面信息不可用：{reason}。稍后可用「刷新卡片」重试。",
	"a file already exists where a folder is expected: {path}":
		"需要文件夹的位置已存在同名文件：{path}",

	// --- Agent API (settings / main / service) ------------------------------
	"Agent API": "Agent 接口",
	"Agent API is desktop-only": "Agent 接口仅限桌面端",
	"The localhost Agent API and MCP bridge require Obsidian on desktop. Mobile stays fully supported for normal bookmarking.":
		"本机 Agent 接口与 MCP 桥接需要桌面版 Obsidian；移动端仍可正常收藏书签。",
	"Enable local Agent API": "启用本机 Agent 接口",
	"Listen on 127.0.0.1 only, protected by a bearer token in Obsidian's Keychain. Obsidian must stay open while an Agent uses it. Changes take effect immediately.":
		"仅监听 127.0.0.1，使用保存在 Obsidian 密钥库中的 Bearer Token 保护。Agent 使用期间 Obsidian 需保持运行；修改立即生效。",
	"Port": "端口",
	"Localhost port (1024–65535). Default 27125.": "本机端口（1024–65535），默认 27125。",
	"Port must be an integer between 1024 and 65535.": "端口必须是 1024 到 65535 之间的整数。",
	"Running at http://127.0.0.1:{port}": "运行中：http://127.0.0.1:{port}",
	"Starting…": "正在启动…",
	"Failed to start: {error}": "启动失败：{error}",
	"Stopped": "已停止",
	"Status": "状态",
	"Agent token": "Agent Token",
	"Stored in Obsidian's Keychain, never in data.json. Rotating it immediately invalidates the old token.":
		"保存在 Obsidian 密钥库中，不会写入 data.json。重新生成后旧 Token 立即失效。",
	"Generated automatically and stored in Obsidian's Keychain when the API starts.":
		"首次启动接口时会自动生成并保存到 Obsidian 密钥库。",
	"Copy token": "复制 Token",
	"Enable the Agent API first to generate a token.": "请先启用 Agent 接口以生成 Token。",
	"Token copied.": "Token 已复制。",
	"Regenerate token": "重新生成 Token",
	"Regenerate the Agent token? Existing Agent configs stop working until you paste the new token and restart the MCP server.":
		"重新生成 Agent Token？在粘贴新 Token 并重启 MCP server 之前，现有 Agent 配置将无法连接。",
	"Bookmarker: could not regenerate the token — {reason}": "Bookmarker：无法重新生成 Token — {reason}",
	"Bookmarker: token regenerated. Update your Agent config and restart the MCP server.":
		"Bookmarker：Token 已重新生成，请更新 Agent 配置并重启 MCP server。",
	"Allow private-network targets": "允许采集内网/本机地址",
	"When on, API captures may fetch localhost/intranet URLs like manual capture. When off, target URLs must pass the public-host check (literal hosts only; DNS rebinding is not resolved).":
		"开启时 API 采集可像手动收藏一样抓取 localhost/内网 URL；关闭时目标 URL 必须通过公网主机检查（仅检查字面主机，不解析 DNS，不能防 DNS rebinding）。",
	"MCP bridge script": "MCP 桥接脚本",
	"Checking installed bridge version…": "正在检查已安装的桥接脚本版本…",
	"This build does not embed the bridge script. Use the bookmarker-agent-<version>.mjs release asset and point your MCP config at it.":
		"此构建未内嵌桥接脚本，请使用 Release 中的 bookmarker-agent-<version>.mjs 并在 MCP 配置里指向它。",
	"Not installed. Click 'Install bridge script' to write {path}.":
		"尚未安装。点击“安装/更新桥接脚本”写入 {path}。",
	"Installed {installed}, bundled {bundled} — click 'Update bridge script', then restart the MCP server.":
		"已安装 {installed}，内置版本 {bundled} — 请点击“安装/更新桥接脚本”，然后重启 MCP server。",
	"Installed {version} at {path}. Restart the MCP server after updating it.":
		"已安装 {version}，位置：{path}。更新脚本后请重启 MCP server。",
	"Install / update bridge script": "安装/更新桥接脚本",
	"Bookmarker: bridge install failed — {reason}": "Bookmarker：桥接脚本安装失败 — {reason}",
	"Bookmarker: bridge script installed. Restart your MCP server to load it.":
		"Bookmarker：桥接脚本已安装，请重启 MCP server 使其生效。",
	"Agent configs": "Agent 配置",
	"Copy a ready-to-paste MCP config. The token has full bookmark read/write/delete access on this machine — never commit it to a repository.":
		"复制可直接粘贴的 MCP 配置。Token 拥有本机书签读写删权限，切勿提交到版本库。",
	"Copy OpenCode config": "复制 OpenCode 配置",
	"OpenCode MCP config copied.": "OpenCode MCP 配置已复制。",
	"Copy Claude Code config": "复制 Claude Code 配置",
	"Claude Code MCP config copied.": "Claude Code MCP 配置已复制。",
	"Copy generic MCP JSON": "复制通用 MCP JSON",
	"MCP JSON copied.": "MCP JSON 已复制。",
	"Could not copy to clipboard.": "无法复制到剪贴板。",
	"This build does not embed the bridge script; download bookmarker-agent-<version>.mjs from the release and edit the path in the config.":
		"此构建未内嵌桥接脚本，请从 Release 下载 bookmarker-agent-<version>.mjs 并修改配置中的路径。",
	"Bridge script is not installed yet; use 'Install bridge script' before starting your Agent.":
		"桥接脚本尚未安装，请先点击“安装/更新桥接脚本”再启动 Agent。",
	"Bookmarker: Agent API cannot start — {reason}": "Bookmarker：Agent 接口无法启动 — {reason}",
	"Bookmarker: Agent API failed to start — {message}": "Bookmarker：Agent 接口启动失败 — {message}",
	"This build does not embed the bridge script yet.": "此构建尚未内嵌桥接脚本。",
	"Bookmarker: Agent task started ({count} URLs)…": "Bookmarker：Agent 任务开始（{count} 个 URL）…",
	"Bookmarker: Agent task finished ({status}).": "Bookmarker：Agent 任务结束（{status}）。",
	"Click again to confirm rotation": "再次点击确认重新生成",
	"Existing Agent configs stop working until you paste the new token and restart the MCP server. Click again to confirm.":
		"在粘贴新 Token 并重启 MCP server 之前，现有 Agent 配置会失效。再次点击以确认。",
	"Generic MCP config": "通用 MCP 配置",
	"MCP clients do not share one config file format. Copy the portable stdio descriptor (command, args, env) for any client, or the mcpServers JSON used by Claude Desktop, Claude Code, Cursor, Cline, Windsurf and others. The token has full bookmark read/write/delete access on this machine — never commit it.":
		"MCP 客户端没有统一的配置文件格式。可复制可移植的 stdio 描述（command、args、env）适配任意客户端，或复制 Claude Desktop、Claude Code、Cursor、Cline、Windsurf 等使用的 mcpServers JSON。Token 拥有本机书签读写删权限，切勿提交到版本库。",
	"Copy stdio descriptor": "复制 stdio 描述",
	"Stdio descriptor copied.": "stdio 描述已复制。",
	"Copy mcpServers JSON": "复制 mcpServers 配置",
	"mcpServers config copied.": "mcpServers 配置已复制。",
	"Client presets": "常见客户端预设",
	"Shortcuts for two current client formats: OpenCode (V2 mcp.servers config) and the Claude Code CLI add command. For any other client use the generic stdio descriptor above with that client's documentation.":
		"两种当前客户端格式的快捷方式：OpenCode（V2 mcp.servers 配置）与 Claude Code CLI 添加命令。其他客户端请用上面的通用 stdio 描述并参考对应客户端文档。",
	"Copy Claude Code command": "复制 Claude Code 命令",
	"Claude Code command copied.": "Claude Code 命令已复制。",
	"Manual setup / other clients": "手动配置 / 其他客户端",
	"Connect a local Agent": "连接本机 Agent",
	"One-click writes Bookmarker into the client's own MCP config. Never paste configuration into the chat box: an Agent can only use tools that its client has already loaded. After adding, restart the client or reload its MCP servers, then simply ask it to use Bookmarker.":
		"一键把 Bookmarker 写入客户端自己的 MCP 配置。不要把配置粘贴到聊天框里：Agent 只能使用其客户端已经加载的工具。添加后重启客户端或重新加载 MCP 服务，然后直接让 Agent 使用 Bookmarker 即可。",
	"{client} CLI was not detected on this machine. If the client is installed elsewhere, use the manual setup below.":
		"本机未检测到 {client} CLI。如果客户端装在别处，请使用下方的「手动配置 / 其他客户端」。",
	"Configured: {line}. Updating rewrites the bookmarker entry with the current URL, token and bridge script.":
		"已配置：{line}。点击更新会用当前 URL、Token 和桥接脚本重写 bookmarker 条目。",
	"{client} detected; Bookmarker is not added yet. Add it once below, then restart {client} or reload its MCP servers.":
		"已检测到 {client}，但尚未添加 Bookmarker。点下面的按钮添加一次，然后重启 {client} 或重新加载其 MCP 服务。",
	"Update {client}": "更新 {client} 配置",
	"Add to {client}": "添加到 {client}",
	"Install the bridge script first, then add Bookmarker to {client}.":
		"请先安装/更新桥接脚本，再添加到 {client}。",
	"Could not resolve the vault's absolute path. Use the manual setup below.":
		"无法获取仓库的绝对路径，请使用下方的手动配置。",
	"Bookmarker: could not add to {client} — {reason}": "Bookmarker：添加到 {client} 失败 — {reason}",
	"Bookmarker: added to {client}. Restart {client} (or reload its MCP servers), then just ask it to use Bookmarker — no config needs to be pasted into the chat.":
		"Bookmarker：已添加到 {client}。重启 {client}（或重新加载其 MCP 服务）后直接让 Agent 使用 Bookmarker 即可，不需要把配置粘贴到聊天框。",
	"Enable the Agent API toggle first; then the add buttons become usable.":
		"请先打开“启用本机 Agent 接口”，然后添加按钮才可用。",
	"This build does not embed the bridge script; use the manual setup below.":
		"此构建未内嵌桥接脚本，请使用下方的手动配置。",
	"Install/update the bridge script first; then the add buttons become usable.":
		"请先安装/更新桥接脚本，然后添加按钮才可用。",

	// --- Reading & highlights ------------------------------------------------
	"Read article": "阅读文章",
	"Add highlight": "添加摘录",
	"Add highlight…": "添加摘录…",
	"Highlight selection": "摘录选中内容",
	"Open original": "打开原文",
	"Close": "关闭",
	"Loading article…": "正在加载文章…",
	"Could not load article text.": "无法加载文章正文。",
	"Highlight saved.": "摘录已保存。",
	"Save highlight failed: {msg}": "保存摘录失败：{msg}",
	"All statuses": "全部状态",
	"Unread": "未读",
	"Reading": "在读",
	"Done": "已读",
	"Mark unread": "标记未读",
	"Mark reading": "标记在读",
	"Mark done": "标记已读",
	"Set reminder": "设置提醒",
	"Set reminder…": "设置提醒…",
	"Clear reminder": "清除提醒",
	"Enter a valid date (YYYY-MM-DD).": "请输入有效日期（YYYY-MM-DD）。",
	"Due": "到期",
	"Bookmarker: {count} bookmark reminder(s) are due.":
		"Bookmarker：有 {count} 个书签提醒到期。",
	"Failed to update reading status: {msg}": "更新阅读状态失败：{msg}",
	"Failed to update reminder: {msg}": "更新提醒失败：{msg}",
};

let currentLanguage: Language = "en";

/** Set the active interface language. Anything other than "zh" falls back to English. */
export function setLanguage(language: string | null | undefined): void {
	currentLanguage = language === "zh" ? "zh" : "en";
}

export function getLanguage(): Language {
	return currentLanguage;
}

/**
 * Translate a UI string. `key` is the English source text (it doubles as the
 * lookup key); `{name}` placeholders are filled from `vars`. Missing Chinese
 * entries fall back to the English text.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
	const template = currentLanguage === "zh" ? (zh[key] ?? key) : key;
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
	);
}

/** Translation table, exposed for tests and completeness checks. */
export const zhTranslations: Readonly<Record<string, string>> = zh;
