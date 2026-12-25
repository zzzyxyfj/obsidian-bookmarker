# Bookmarker for Obsidian

**简体中文** | [English](README_EN.md)

把任意网页保存为 Obsidian 仓库中整洁的 Markdown 笔记，带预览图、AI 推荐的标签和 AI 推荐的目标文件夹。桌面端与移动端均可使用，所有数据都留在仓库内，不需要任何自建后端。

目标是打造类似 Raindrop 的书签体验，而数据完全以你拥有的纯 Markdown 文件形式保存。

![面板视图：带封面、标签和筛选器的卡片网格](docs/screenshots/board-view.png)

## 关于本仓库

本仓库是 [istefox/obsidian-bookmarker](https://github.com/istefox/obsidian-bookmarker) 的 fork，基于上游 `main` 分支修改而来。上游项目由 [Stefano Ferri（@istefox）](https://github.com/istefox) 创建并维护，采用 MIT 许可证开源——非常感谢原作者和所有贡献者，正是他们的工作让这个插件有了今天的样子。

本仓库在保留上游全部功能的基础上，新增了以下内容：

- **中英文界面切换**：在 **设置 → Bookmarker → 通用 → 语言** 中可在 English 与 简体中文 之间切换，切换后设置页、命令面板、功能区提示、书签面板、书签栏、所有弹窗与提示消息都会立即切换语言。
- **支持第三方大模型 API**：模型提供商新增「OpenAI 兼容 API（第三方）」，可接入 DeepSeek、OpenRouter、硅基流动（SiliconFlow）、月之暗面（Kimi）、智谱（GLM）、阿里云百炼（通义千问）、Groq、OpenCode、OpenCode Go、Command Code、Ollama、LM Studio 以及任意自定义 OpenAI 兼容端点；Claude 模式也支持填写自定义 API 基础 URL，用来接入兼容 Anthropic 协议的服务（如 DeepSeek `https://api.deepseek.com/anthropic`、OpenRouter `https://openrouter.ai/api`、OpenCode、Command Code）。
- **OpenCode 与 Command Code**：在两种提供商模式下都内置了 OpenCode、OpenCode Go 和 Command Code 的预设。插件会自动为 `opencode.ai` 请求附加 `x-opencode-session` 会话请求头，为 `api.commandcode.ai` 请求附加 `CommandCode-Session-Id` 会话请求头；模型列表也会根据各家接口声明的能力自动过滤掉不适用于当前协议的模型。
- **自定义第三方服务商**：在「从服务商快速填充」中选择「自定义服务商」，即可自由填写任意 OpenAI 兼容或 Anthropic 兼容的 API 基础 URL、API 密钥和模型 ID；模型选择与连接测试对这些自定义端点同样有效。
- **API 密钥安全存储**：API 密钥与令牌不再以明文写入插件的 `data.json`，而是保存在 Obsidian 1.11.4+ 的密钥库（Keychain / `secretStorage`）中，由操作系统加密（Windows DPAPI、macOS 钥匙串、Linux libsecret/kwallet 或兼容的口令管理服务，移动端使用系统密钥库）。`data.json` 只保存所选密钥的 ID，因此同步 `.obsidian` 时不会再把密钥本身同步出去；旧版本留在 `data.json` 中的明文密钥会在首次加载时自动迁移到密钥库并清除原字段。
- **选择模型**：在设置中点击「选择模型…」，会自动从服务商获取可用模型列表（OpenAI 兼容 `/models`、Anthropic `/v1/models`），并通过模糊搜索弹窗选择；也可以直接手动输入模型 ID。
- **测试连接**：设置中提供「测试」按钮，向当前服务商发送一次最小请求，验证 Base URL、API 密钥和模型是否可用，并显示具体的成功或失败原因（含服务商返回的错误信息）。
- **模型调用兜底**：AI 分类调用失败时会自动回退到离线启发式模式并给出提示，不影响书签保存流程。
- **本机 Agent 接口与 MCP**：可在设置中开启仅监听 `127.0.0.1`、用 Keychain Token 保护的本机接口，并通过内嵌的一键安装 MCP 桥接脚本让 OpenCode、Claude Code 等本机 Agent 直接采集/整理/删除书签（批量任务最多 2000 条 URL、可查进度、可取消、断线可续查）。详见下文「Agent 接口与 MCP」。
- **Raindrop 式分类管理**：分类导航支持「卡片」与「树形侧栏」两种模式（设置或工具栏切换）。树形侧栏支持嵌套分类、拖拽排序、拖拽或菜单移动层级、合并分类、清理空分类、在侧栏直接新建顶层/子分类（空分类及其父级保持显示），以及完整右键菜单（打开所有书签、新建子分类、选择书签、上移/下移、移动到…、合并到…、重命名、更改图标/颜色、复制链接、删除）；还可以把右侧卡片 / 列表项直接拖到左侧任意分类（或「未分类」）上移动书签，拖拽多选中的任一项会一次移动全部已选书签，并使用缩小的拖拽预览。Raindrop 导入会按父子收藏夹生成嵌套目录，重新导入时自动把旧的扁平笔记迁移到嵌套目录。
- **列表 / Headlines 视图与每分类布局**：除卡片网格外新增列表视图和紧凑标题列表（Headlines）。每个分类可以单独覆盖布局、排序方式和卡片尺寸（未设置时继承全局默认，可在分类右键「布局与排序…」中编辑或恢复全局默认）。
- **搜索语法、保存筛选与本地全文搜索**：搜索框支持 `tag:` / `#tag`、`domain:`、`type:`、`folder:`、`is:favorite` / `is:broken` / `is:hidden` / `is:uncategorized`、`content:`、引号短语和 `-` 排除；可把当前搜索与筛选条件保存为命名预设并随时应用。本地全文搜索会同时匹配笔记正文（`## Notes`、`## Highlights` 及自定义正文），并随笔记新建/修改/删除/重命名增量更新。
- **阅读与摘录**：右键「阅读文章」打开干净的阅读窗口；可将选中文本或手动摘录写入笔记的 `## Highlights` 区块。可选 frontmatter 字段 `readingStatus`（未读/在读/已读）与 `reminderAt`（提醒日期），支持工具栏筛选、到期芯片和启动到期提醒。
- **导出与备份**：支持导出 JSON 完整备份（保留 frontmatter 与正文/摘录）、Raindrop 兼容 CSV、浏览器 Netscape HTML；可按全部、当前筛选结果或已选书签导出到仓库内导出文件夹；JSON 备份可在导入窗口恢复。
- **体验增强**：标签输入框提供最近使用标签与智能补全（采集确认、重新生成标签、替换标签弹窗）；树形侧栏支持一键展开全部 / 折叠全部。

除以上新增功能外，其余功能与文档均来自上游项目。如果你只需要原版插件，请前往 [istefox/obsidian-bookmarker](https://github.com/istefox/obsidian-bookmarker)（原版已在 Obsidian 社区插件市场上架）。

**致谢**：感谢上游作者与所有贡献者。密钥库存储基于 Obsidian 官方 `SecretStorage` / `SecretComponent` API；OpenCode 与 Command Code 的接口地址和会话请求头细节参考了它们的官方文档以及开源项目 [patlux/pi-commandcode-provider](https://github.com/patlux/pi-commandcode-provider)、[thaolaptrinh/commandcode-api-proxy](https://github.com/thaolaptrinh/commandcode-api-proxy)。

## 更新内容

**2026-12-24 功能更新。** 本仓库新增一整套 Raindrop 式书签管理能力：Raindrop 嵌套收藏夹导入与旧扁平笔记自动迁移；卡片 / 树形分类导航，以及分类拖拽排序、移动层级、合并分类、清理空分类、把右侧书签直接拖到左侧分类移动和完整右键菜单；列表 / Headlines 视图与每分类独立布局、排序、卡片尺寸；搜索语法（`tag:` / `domain:` / `type:` / `folder:` / `is:` / `content:`、引号短语、`-` 排除）与命名保存筛选；本地全文搜索（笔记正文 / Notes / Highlights，随文件变化增量更新）；阅读模式、高亮摘录（`## Highlights`）、阅读状态与到期提醒；JSON 完整备份 / Raindrop CSV / Netscape HTML 导出与 JSON 备份恢复；标签智能补全与最近使用标签、树形侧栏全部展开 / 折叠。

**0.1.30。** 网站图标兜底和 Wayback Machine 快照设置现在真正生效了（此前只存在于界面中但未接入）。此外修复了若干正确性与隐私问题：隐藏的书签不再泄漏到标签计数或链接选择器中；去重合并时不再丢失自定义 frontmatter 或正文内容；相关书签模式现在会遵守当前筛选条件；只有封面正文嵌入确实属于插件自己写入时才会被修改，不会误改笔记中其它无关图片。

**书签栏。** 工作区顶部、功能区和两侧边栏上方的浏览器风格横条。收藏的书签以带网站图标的一键按钮显示；每个分类是一个可下拉展开其链接的按钮。点击打开网站，Cmd/Ctrl+点击打开笔记，而你正在编辑的笔记始终完整可见。默认关闭：在设置中开启后，可通过功能区图标或「切换书签栏」命令（可设置快捷键）来开关。

**本地封面图片。** 卡片的封面现在可以是保存在仓库中的图片，而不是远程 URL。像 Instagram 这类站点会轮换缩略图 URL，保存的预览迟早会失效，而仓库内的图片不会。右键卡片选择「从仓库选择封面…」，或用「保存封面到仓库」把当前预览下载到 `_bookmarks/_assets/` 长期保存。引用以 wikilink 形式保存，重命名或移动图片都不会破坏卡片。刷新卡片时，如果页面已不再提供 `og:image`，也不会清空已有封面。

删除书签时笔记会进入插件内的废纸篓（`_bookmarks/_trash/`），原封面会保留以便恢复；只有从废纸篓永久删除或清空废纸篓时，才清理不再被任何笔记引用的、由插件自己下载到 `_bookmarks/_assets/` 的封面，并连同笔记一起交给 Obsidian/系统回收站。你从仓库其它位置选用的图片永远属于你，不会随书签删除。

完整历史见 [CHANGELOG.md](CHANGELOG.md) 或[上游发布页](https://github.com/istefox/obsidian-bookmarker/releases)。

## 功能特性

- **一键收藏。** 通过小巧的配套浏览器扩展保存当前标签页，也可以在 Obsidian 内直接发起收藏。在 iOS/iPad 上还可以通过「分享」面板的快捷指令完成同样的操作。
- **AI 推荐标签与文件夹。** AI 分类器（默认 Claude，或任意 OpenAI 兼容的第三方服务商）读取页面并推荐标签与目标子文件夹，优先复用仓库中已有的标签和文件夹，而不是凭空发明新的分类体系。也提供无需 API 密钥的离线启发式模式。
- **保存前确认。** 写入笔记前可在确认窗口中编辑标题、标签和目标文件夹；关闭后即可一键静默保存。
- **预览图片。** 从页面的 Open Graph、Twitter 和 JSON-LD 中提取图片，页面没有图片时回退到 Microlink 截图，并可通过 wsrv.nl 缓存/代理提供图片。确认窗口的封面选择器支持在候选图片中挑选或粘贴自定义图片 URL。
- **重复检测。** 保存前检查 URL 是否已被收藏：完全相同的 URL 会直接拦截；同一页面但带不同跟踪参数的 URL 会给出提示；同一域名下的其它页面会以低调提示的方式告知你，并提供查看链接。
- **类型识别与收藏夹。** 每个书签会标记为文章、视频、图片、文档、音频或链接，并可在卡片上一键加星，无需打开笔记。
- **失效链接检查。** 按需运行命令检查所有已保存的 URL，并在 frontmatter 中标记失效项。判定策略刻意保持保守：只有 404/410 或网络失败才算失效，反爬导致的 403/429 和 5xx 不会被误判。
- **整理。** 对凌乱的书签进行批量整理：合并指向同一 URL 的笔记并去重、批量重新打标签、把放错位置的书签移入更合适的文件夹，以及通过归档、移动或标记来处理失效链接。每项操作都会先预览改动，只应用你确认的部分。
- **导入。** 通过 Raindrop API 导入整个 Raindrop 书签库（包含封面和收藏夹），只需在设置中填写令牌；也可以导入 Pocket、Raindrop、浏览器的 HTML 导出文件或 Raindrop CSV。
- **书签栏。** 可选的、固定在工作区上方的浏览器风格书签栏：收藏的书签以网站图标按钮显示，随后是各分类下拉菜单。它压缩工作区高度而不是覆盖内容，因此正在阅读的笔记始终可见。默认关闭，可通过功能区图标或快捷键开关。
- **插入书签链接。** 一个命令，通过模糊搜索已保存的书签，并在光标处把你选中的 wiki 链接插入当前正在编辑的笔记。
- **阅读与摘录。** 在书签右键菜单选择「阅读文章」会在干净的阅读窗口中抓取并展示正文；可将选中文本或手动输入的摘录追加到笔记的 `## Highlights` 区块，并记录阅读状态（未读 / 在读 / 已读）与提醒日期，支持筛选、到期提示和启动提醒。
- **搜索与筛选。** 搜索框支持元数据与笔记正文的本地全文搜索，以及 `tag:` / `#tag`、`domain:`、`type:`、`folder:`、`is:`、`content:` 等操作符、引号短语和 `-` 排除；可把搜索词与所有筛选条件保存为命名预设。
- **导出与备份。** 将全部、当前筛选结果或已选书签导出为 JSON 完整备份、Raindrop 兼容 CSV 或浏览器书签 HTML；JSON 备份可重新导入恢复（保留自定义 frontmatter、笔记和摘录）。

若干辅助功能会优雅降级且不打扰你：网站图标兜底服务、可选的 Wayback Machine 快照以及图片代理都可以单独关闭。

## 面板视图

打开面板后首先进入**分类**页：默认是**卡片模式**，每个子文件夹对应一个磁贴，显示图标和书签数量；根目录下的书签固定放在最后的「未分类」磁贴中。点击磁贴可进入该分类的卡片网格；分类网格只显示**直接放在该文件夹里的书签**（子文件夹有自己的分类，把书签拖到子文件夹后会从父文件夹的视图和计数中消失，不会看起来像复制）；点击「▦ 全部卡片」一次查看所有书签；也可以在搜索框输入内容直接进行全局卡片搜索。每个分类磁贴都带有编辑入口，可为其设置自定义强调色和图标（emoji 或可搜索的 Lucide 图标选择器）。

也可以在设置或工具栏把分类导航切换为**树形侧栏模式**：左侧以可折叠的嵌套树显示全部分类，支持拖拽排序、拖拽或右键菜单移动层级、合并分类、一键展开全部 / 折叠全部，以及完整的分类右键菜单（打开所有书签、新建子分类、选择书签、上移/下移、移动到…、合并到…、重命名、更改图标/颜色、布局与排序…、复制链接、删除）。侧栏顶部有「＋ 新建分类」按钮，鼠标悬停在任意分类行上会出现「+」可直接新建子分类，右键侧栏空白处也可以新建分类。空分类及其父分类会一直保留显示，直到你手动删除或执行「清理空分类」。把右侧卡片 / 列表行直接拖到左侧分类（或「未分类」）上即可移动书签；拖拽已选中的卡片会一次移动全部选中的书签，并显示缩小的拖拽预览与移动结果提示。左侧还有 **废纸篓** 入口（带数量与右键菜单）：删除的书签会连同原分类路径移入 `_bookmarks/_trash/`，点击废纸篓可以逐条 **恢复**、**永久删除** 或 **清空废纸篓**；恢复会把书签放回原分类（文件夹不存在时自动重建），封面在废纸篓期间保留，永久删除/清空时才回收无用的已下载封面。设置中的「清理空分类」命令和侧栏入口可以递归删除书签根目录下不再包含任何文件的空文件夹。

卡片网格内：

- **布局与每分类偏好**：工具栏可在卡片 / 列表 / Headlines 三种展示模式间切换。在具体分类中修改布局、排序方式或卡片尺寸时，会保存为该分类自己的覆盖设置；回到「全部书签」则使用全局默认。分类右键的「布局与排序…」可以编辑或恢复全局默认。
- **筛选**：可折叠的标签面板（按使用频率或 A–Z 排序，自带搜索框）、文件夹与类型下拉框、域名芯片，收藏 / 失效 / 隐藏切换芯片，以及阅读状态下拉和「到期」芯片。范围选择器可以限定在当前分类内搜索，也可以搜索全部书签。
- **搜索语法与保存筛选**：搜索框支持 `tag:foo` / `#foo`、`domain:example.com`、`type:article`、`folder:Work/Sub`、`is:favorite` / `is:broken` / `is:hidden` / `is:uncategorized`、`content:"exact phrase"`、引号短语和 `-word` 排除；未识别的 `key:value` 按普通文本处理。搜索框旁提供「已保存的筛选」下拉，可将当前搜索词和筛选条件保存为命名预设、一键应用或删除。
- **本地全文搜索**：普通搜索词默认同时匹配标题、域名、URL、标签、描述和笔记正文（`## Notes`、`## Highlights` 及自定义正文）；`content:` 只匹配正文，`-content:` 排除正文命中。索引在打开面板时用 `vault.cachedRead` 异步建立，并随文件新建 / 修改 / 删除 / 重命名增量更新，不落盘、不联网。
- **卡片大小、排序方式和标题来源**（frontmatter 标题还是文件名）都在面板工具栏中控制；列表和 Headlines 视图共用同一套搜索、筛选、选择、排序和右键菜单。
- **选择**：每张卡片 / 每一行都有复选框，工具栏提供「全选 / 取消全选」。选中的卡片可供两个 AI 整理命令、「删除失效书签」批量操作、「隐藏所选」批量操作和「导出所选书签」使用；没有选中任何卡片时，这些命令会作用于当前筛选条件显示的结果。
- **点击打开**：点击卡片 / 列表行 / Headlines 行会直接用系统默认浏览器打开保存的网址；Ctrl/Cmd+点击打开对应的 Markdown 书签笔记。右键菜单也提供「打开网址」和「打开笔记」。
- **右键卡片**可执行：阅读文章、打开网址、打开笔记、显示相关书签（按共享标签、域名和类型排序）、刷新卡片（重新抓取页面、重新分类标签与文件夹、重新挑选封面，然后打开预填了更新内容的确认窗口）、从仓库选择封面、把当前封面保存到仓库、移除封面、移动到其它分类、添加带日期的笔记、添加摘录、标记未读 / 在读 / 已读、设置 / 清除提醒、重新生成标签、隐藏/取消隐藏、删除（移入 Bookmarker 的废纸篓，可在废纸篓里恢复或永久删除）。
- **阅读与摘录**：选择「阅读文章」会在阅读窗口中抓取并排版正文，可复制选中文本或点击「摘录所选」写入 `## Highlights`；也可以在右键菜单「添加摘录…」手动输入。阅读状态保存在可选 frontmatter `readingStatus` 中；`reminderAt` 保存提醒日期，到期且未完成的书签会出现在「到期」筛选中，并在 Obsidian 启动时收到汇总提醒。
- **标签输入补全**：采集确认窗口、重新生成标签窗口和替换标签窗口的标签输入框会显示最近使用的标签和匹配候选，支持方向键 + 回车或点击选择；已选标签不会重复出现。
- **本地封面**：封面可以是保存在仓库中的图片而不是远程 URL。通过「从仓库选择封面…」挑选，或用「保存封面到仓库」把当前预览下载到 `_bookmarks/_assets/` 长期保存——适用于 Instagram 这类图片 URL 会轮换失效的站点。引用以 wikilink 形式保存，重命名或移动图片都不会破坏卡片。收藏时的确认窗口中也提供同一个选择器。
- **隐藏书签**可设置密码保护（在设置中设置）：锁定后，在面板会话中显示隐藏卡片前需要先输入密码。
- **标签管理**：在标签面板中编辑标签，可以全局重命名（不区分大小写合并）或从所有书签中删除该标签。
- 文件发生变化、新建或重命名时，面板会自动刷新，无需手动重载。

## 书签栏

面板是一个完整的标签页，当你只想快速打开链接、又不想失去正在写的笔记时并不方便。书签栏正是为此设计的：一条横跨窗口顶部、位于功能区和两侧边栏上方的细横条。它压缩下方区域的高度而不是悬浮覆盖，因此不会遮挡内容。

在 **设置 → 书签栏** 中开启后，通过功能区图标或 **切换书签栏** 命令（支持快捷键）来开关。默认关闭。

- **收藏的书签**排在最前，每个显示网站图标和标题。显示数量可配置（4–30）。没有可用网站图标的书签会回退为链接图标。
- **分类**紧随其后，每个分类一个按钮，顺序与面板分类磁贴一致，并使用相同的强调色和图标。点击后打开该分类的书签下拉菜单；超过 40 个时改为提供「在面板中打开」。
- **点击**在浏览器中打开网站，**Cmd/Ctrl+点击**打开书签笔记，**右键**收藏项可打开网址 / 打开笔记 / 取消收藏。
- 书签栏实时跟踪仓库变化：在面板上给卡片加星后无需刷新就会出现在栏上；重命名分类文件夹后按钮也会跟着更新。

桌面端与移动端均可用。有两点限制：弹出窗口中没有书签栏；隐藏的书签永远不会出现在书签栏上。

## 笔记格式

每个书签都是一个带 YAML frontmatter 和可选预览卡片的 Markdown 文件：

```markdown
---
url: https://example.com/article
title: The article title
description: A short summary pulled from the page.
created: 2026-06-14T10:00:00.000Z
domain: example.com
type: article
favorite: false
tags:
  - reading
  - research
image: https://wsrv.nl/?url=...
favicon: https://example.com/favicon.ico
archive: ""
source: obsidian-bookmarker
---

# The article title

```embed
title: The article title
image: https://wsrv.nl/?url=...
description: A short summary pulled from the page.
url: https://example.com/article
favicon: https://example.com/favicon.ico
aspectRatio: 1.91
```

[example.com](https://example.com/article)
```

即使没有安装预览插件，底部的备用链接也能正常使用。

当封面是仓库内的图片时，`image` 保存的是 wikilink 而不是 URL，正文使用原生嵌入，因此完全不依赖预览插件也能渲染：

```markdown
image: "[[_bookmarks/_assets/The article title.png]]"
```

```markdown
# The article title

![[_bookmarks/_assets/The article title.png]]
```

可选的阅读相关 frontmatter 字段（旧笔记没有这些字段时按默认值处理，不会自动改写）：

```yaml
readingStatus: unread   # unread | reading | done
reminderAt: "2026-12-24" # 本地日期 YYYY-MM-DD
```

摘录和笔记会追加在正文中：

```markdown
## Notes

- 2026-12-24: 手动笔记

## Highlights

> [!quote] 2026-12-24
> 摘录内容
```

## 环境要求

- Obsidian 1.11.4 或更新版本（桌面端或移动端）。密钥库（Keychain）安全存储需要 1.11.4+。
- AI 分类器所需的 API 密钥：默认使用 Anthropic（Claude），也可以使用任意 OpenAI 兼容或 Anthropic 兼容的第三方服务商。此项可选：启发式模式离线运行、无需密钥；本地 Ollama / LM Studio 同样无需密钥。
- 用于渲染预览卡片的 [obsidian-link-embed](https://github.com/Seraphli/obsidian-link-embed) 社区插件。未安装时笔记仍会正常保存，只是显示原始 embed 代码块和备用链接。插件设置中提供了安装按钮。

## 安装

原版插件可在 Obsidian 社区插件市场直接安装：打开 设置 → 第三方插件 → 浏览，搜索「Bookmarker」安装并启用。要使用本仓库的新增功能，请安装本仓库的构建产物：

1. 获取 `main.js`、`manifest.json` 和 `styles.css`：可在本仓库的 Release 下载，或在仓库目录执行 `npm install && npm run build` 后，取根目录生成的 `main.js` 以及现有的 `manifest.json`、`styles.css`。
2. 复制到 `<你的仓库>/.obsidian/plugins/bookmarker/`。
3. 在「第三方插件」中启用 Bookmarker，然后重新加载。

### 浏览器扩展（桌面端一键收藏）

可从 [Chrome 应用商店](https://chromewebstore.google.com/detail/gmpfgkokpoblhaajglclanlmfnldoiee) 安装（Chrome、Edge、Brave、Arc）。点击任意页面上的工具栏按钮，Obsidian 就会保存该书签。

`extension/` 目录中也包含其源码。开发时以未打包方式运行：Chrome 打开 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择 `extension/`。按钮会打开 `obsidian://bookmark?url=<当前标签页>`，把 URL 交给插件处理。详见 `extension/README.md`。

### 移动端（iOS/iPad）

无需扩展。在「分享」面板中创建一个 Apple 快捷指令，打开 `obsidian://bookmark?url=` 后接共享的 URL，插件会处理剩余工作。

## 使用

命令面板中可用的命令：

- **收藏网址**：打开收藏窗口；如果剪贴板中有链接会自动预填。
- **打开书签面板**：也可通过功能区图标打开，进入分类视图。
- **检查失效链接**：扫描所有已保存的书签并标记失效 URL。
- **清理空分类**：递归扫描书签根目录，确认后删除不再包含任何文件的空分类文件夹。
- **导出书签…**：打开导出窗口，将全部 / 当前筛选结果 / 已选书签导出为 JSON 完整备份、Raindrop 兼容 CSV 或浏览器书签 HTML。
- **导入书签…**：打开导入窗口，支持 Pocket / Raindrop / 浏览器 HTML、Raindrop CSV，以及本插件导出的 JSON 完整备份恢复。
- **从 Raindrop 导入**：通过 API 拉取 Raindrop 账号中的全部书签，包含封面和嵌套收藏夹，需先在设置中填写令牌。
- **插入书签链接**：模糊搜索已保存的书签，并在光标处插入选中书签的 wiki 链接。

### 从 Raindrop 导入

1. 在 raindrop.io 获取测试令牌：**Settings → Integrations → For Developers**，然后新建一个应用并复制其测试令牌。
2. 在 Obsidian 中打开 **设置 → Bookmarker → 导入**，把令牌粘贴到 **Raindrop API 令牌**（保存在 Obsidian 密钥库中），点击 **测试** 确认可用。
3. 打开命令面板（Cmd/Ctrl+P），运行 **从 Raindrop 导入**。

就是这样，无需先打开面板。导入会把 Raindrop 账号中的所有书签（含封面和收藏夹）写入根文件夹下的笔记。收藏夹的父子层级会还原为嵌套分类路径（例如 `办公/视频处理`）；重新导入时，旧版本导入的扁平笔记会自动迁移到对应的嵌套目录。

### 整理

四个命令用于整理变得凌乱的书签集合。每个命令都会先扫描并显示确认窗口，每项建议改动都有复选框，只应用你保留勾选的改动。

- **去重书签**：把指向同一 URL 的笔记分组（忽略跟踪参数、`www.` 和末尾斜杠），保留每组中内容最丰富的一条，把其它笔记的标签、笔记正文和收藏标记合并进去，然后删除你确认的重复项。
- **批量重新标记所选书签**：重新运行分类器并替换标签，同时显示旧标签集和新标签集。
- **为所选书签建议移动文件夹**：为看起来放错位置的笔记建议更合适的子文件夹，并移动你确认的部分。
- **清理失效链接**：找出失效 URL，并为每一项提供修复方式：替换为 Wayback Machine 快照、移动到 `_broken` 文件夹，或标记 `broken` 字段并加上 `#broken` 标签。不会删除任何内容。

两个 AI 命令作用于你在面板上勾选的卡片（每张卡片都有选择复选框，工具栏提供「全选 / 取消全选」）。没有选中任何卡片时，它们会作用于当前筛选条件下可见的卡片。批量上限用于限制单次运行规模；再次运行可继续处理。

## Agent 接口与 MCP（本机）

适合“我开着 Obsidian，让本机上的 Agent（OpenCode、Claude Code 等）帮我批量收 URL、整理书签或做其他操作”。

### 它是什么

- **插件内本机 HTTP 接口**：只在桌面端、且你在 **设置 → Bookmarker → Agent 接口** 手动开启后运行；只监听 `127.0.0.1:<端口>`（默认 `27125`），所有请求要求 Bearer Token（随机生成，保存在 Obsidian 密钥库，不写入 `data.json`），并校验 Host/Origin，不返回 CORS 头。移动端不会加载它。
- **`agent/` 桥接包**：基于官方 MCP SDK 的 stdio MCP Server（14 个工具），同时提供命令行 CLI。构建插件时会把压缩后的桥接脚本内嵌进 `main.js`；设置页点 **“安装/更新桥接脚本”** 即可写入当前插件目录，无需克隆仓库或构建。GitHub Release 也附独立的 `bookmarker-agent-<版本>.mjs` 备用。
- 模型 API Key 仍留在 Obsidian 密钥库中，Agent 拿不到；分类推理仍在插件内按当前“模型提供商”设置执行。

### 快速接入

1. 在 **设置 → Bookmarker → Agent 接口** 打开 **启用本机 Agent 接口**（需要 Obsidian 1.11.4+ 且桌面端密钥库可用；不可用时接口拒绝启用，不会明文降级）。
2. 点击 **安装/更新桥接脚本**，状态会显示已安装版本。首次连接前需要本机有 **Node.js 20 或更新版本**。
3. 在 **连接本机 Agent** 区域，插件会检测本机已安装的 OpenCode / Claude Code CLI：直接点 **添加到 OpenCode**（或 **更新 OpenCode 配置**）等按钮，插件会调用客户端自己的 `opencode mcp add` / `claude mcp add` 写入全局 MCP 配置（端口、桥接脚本绝对路径、Token 自动填好），不需要手工复制；也可展开 **手动配置 / 其他客户端** 复制片段。
4. 重启对应客户端（或在 OpenCode 中打开 `/mcps` 重新加载 MCP 服务）。**不要把配置 JSON 粘贴到 Agent 的聊天框里**——Agent 只能使用其客户端已经加载的 MCP 工具，配置必须写入客户端的 MCP 配置；添加成功后直接对 Agent 说“用 Bookmarker 把这些 URL 收进来”即可。

> 如果你的客户端没有出现在一键列表里，展开设置页的 **手动配置 / 其他客户端**，或参考下方各客户端放法。安装/更新桥接脚本、重新生成 Token 或修改端口后，需要重新点一次更新按钮（或更新手动配置）并重启 MCP server。

#### 手动配置：通用 stdio 描述（任何支持本地 stdio MCP 的客户端都适用）

设置页 **复制 stdio 描述** 生成的就是这段，按各客户端文档把它放进 `command` / `args` / `env` 即可：

```json
{
  "command": "node",
  "args": ["D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
  "env": {
    "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
    "BOOKMARKER_API_TOKEN": "<从设置页复制的 token>"
  }
}
```

#### 各客户端放法（当前常见格式，具体以客户端文档为准）

| 客户端 | 配置位置/形状 | 复制/写法 |
|---|---|---|
| Claude Code | `.mcp.json`、`~/.claude.json` 或 `claude mcp add ...`；形状 `mcpServers.<name>` | 设置页 **复制 Claude Code 命令**（`claude mcp add --env ... --transport stdio bookmarker -- node "…"`）或 **复制 mcpServers 配置** |
| Claude Desktop | `claude_desktop_config.json`；形状 `mcpServers.<name>` | **复制 mcpServers 配置** |
| Cursor / Cline / Windsurf | Cursor `~/.cursor/mcp.json`（或项目 `.cursor/mcp.json`）等；形状 `mcpServers.<name>` | **复制 mcpServers 配置** |
| OpenCode（当前 V2 官方文档） | `opencode.json`；形状 `mcp.servers.<name>`，`type: "local"`、`command` 数组、`environment` | 设置页 **复制 OpenCode 配置**（旧版 OpenCode 使用 `mcp.<name>` 时，把同一个 server 对象放到旧格式下） |
| VS Code / Copilot | `.vscode/mcp.json` 或用户 `mcp.json`；形状 `servers.<name>`，`type: "stdio"` | 用 **复制 stdio 描述** 的 `command` / `args` / `env` 填入 `servers.bookmarker` |
| OpenAI Codex | `~/.codex/config.toml`；`[mcp_servers.bookmarker]` 表，`command` / `args` / `env` 按 Codex 官方文档的 MCP 配置填写 | 用 **复制 stdio 描述** 的字段；Codex 也支持 `codex mcp add bookmarker -- node "…"` 后补 env |

`mcpServers` 示例（Claude Desktop / Claude Code / Cursor / Cline / Windsurf 等）：

```json
{
  "mcpServers": {
    "bookmarker": {
      "command": "node",
      "args": ["D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
      "env": {
        "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
        "BOOKMARKER_API_TOKEN": "<从设置页复制的 token>"
      }
    }
  }
}
```

OpenCode 示例（当前官方文档 V2 的 `mcp.servers` 形状）：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "bookmarker": {
        "type": "local",
        "command": ["node", "D:\\vault\\.obsidian\\plugins\\bookmarker\\agent\\mcp.mjs"],
        "environment": {
          "BOOKMARKER_API_URL": "http://127.0.0.1:27125",
          "BOOKMARKER_API_TOKEN": "<从设置页复制的 token>"
        }
      }
    }
  }
}
```

> 说明：这不是本插件独有的问题——主流开源 MCP 服务（如 Playwright MCP、Chrome DevTools MCP、Context7、mcpvault、GitHub MCP Server）通常也是给出一个“通用 JSON 片段”再按客户端列不同配置（或提供各家的 CLI 安装命令 / 一键安装链接）。因此这里以 **stdio 描述为通用层**，`mcpServers` 与 OpenCode 只是两个常见预设；其他客户端按其文档套用 stdio 字段即可。

### 14 个 MCP 工具

| 工具 | 作用 |
|---|---|
| `status` | 插件版本、根目录、书签数、模型提供商/模型、当前任务、能力开关（不含任何密钥） |
| `get_taxonomy` | 现有分类文件夹及书签数、书签标签及使用次数 |
| `list_bookmarks` | 按分类、标签、域名、类型、收藏、隐藏、失效、关键字、排序筛选分页（基于 Obsidian 元数据缓存，刚写盘的笔记可能滞后几秒） |
| `get_bookmarks` | 批量直读 1–100 篇书签的完整 frontmatter 和正文（正文默认最多 4000 字符，可调至 20000） |
| `preview_capture` | 单个 URL 采集预演：抓取页面、AI 分类、封面候选、查重，不写文件 |
| `capture_bookmark` | 保存单个 URL；交互式单条任务，会在批量任务的条目之间优先执行；默认最多等 25 秒，没完成返回 `jobId` |
| `capture_bookmarks` | 批量采集或预演：**一次最多 2000 条 URL**（也受约 1.8 MiB 上限约束），后台队列表格处理，默认等 25 秒，返回 `jobId`/进度或最终结果 |
| `get_job` | 查任务进度/筛选分页结果（`all/problems/pending/saved/previewed/duplicates/failed/cancelled`），支持 `waitMs` 长轮询 |
| `list_jobs` | 最近任务列表，断线/重启桥接器后找回任务 |
| `cancel_job` | 取消任务（排队中立即取消；运行中在当前条目的安全点停止） |
| `update_bookmarks` | 批量修改 1–200 篇书签的标题、描述、标签、文件夹、收藏、隐藏、失效、类型、文件名；**默认 dry-run**，`apply: true` 才写入 |
| `rename_tag` / `delete_tag` | 全局重命名或移除标签；**默认 dry-run** |
| `delete_bookmarks` | 批量把笔记移入 Bookmarker 的废纸篓（可在面板废纸篓中恢复）；封面保留至清空/永久删除废纸篓时才回收；**默认 dry-run** |

**批量采集要点**

- `capture_bookmarks` 的 `items` 可直接传 URL 字符串数组，也可传 `{ url, overrides }`；顶层 `overrides`（`title/name/description/tags/folder/type/favorite`）作为默认值，条目级覆盖任务级。`mode: "preview"` 只预演不写盘；`onDuplicate: "allow"` 只放行归一化重复，完全相同的 URL 永远跳过。
- 计算密集型/网络步骤（抓取 ≤20s、模型分类 ≤60s、截图 ≤15s、准备阶段合计 ≤120s）有预算；超时记该条 `timeout` 失败并继续。每个 URL 最多一次页面抓取和一次模型调用，会产生相应模型费用。
- 任务逐条执行并受**查重索引**保护：批内重复、跨请求重复、刚写盘尚未进 Obsidian 缓存的笔记、手动新建/删除的书签都不会漏检或误杀。批内相同 URL 按处理顺序判断：前一条成功保存后一条才记为 `duplicate`，前一条失败后一条仍会正常处理。
- **Agent 断线、关闭会话或桥接器重启不影响任务继续执行**（任务保存在插件内存中）；重新连接后用 `list_jobs` / `get_job` 接上。Obsidian 退出或插件重载会清空任务记录，但已保存的笔记不受影响，重新提交时重复的 URL 会被跳过。
- 结果裁剪：任务结束且 ≤25 条时 `capture_bookmarks` 返回全部条目；更大的任务只返回汇总和问题条目，完整列表用 `get_job` 分页取。输入超过 2000 条或约 1.8 MiB 时 MCP 工具会报错让你拆成多次调用；CLI 会自动拆分。
- 默认等待 25 秒是为了适配常见 MCP 客户端 30–60 秒的工具调用超时；如果你的客户端超时更短，可传 `waitMs: 0` 然后用 `get_job` 轮询，或按客户端文档调大工具超时。

**整理安全规则**

- `update_bookmarks`、`rename_tag`、`delete_tag`、`delete_bookmarks` 默认只预览不落盘；`apply: true` 才会写入。更新只改 frontmatter，不改正文和自定义字段；`folder`/`name` 会移动/重命名笔记并自动处理重名。
- 带 `expectedModified`（预览返回的 `modified`）应用时，若文件之后被修改则报 `conflict`，避免覆盖人工编辑。
- 删除会把笔记移动到 Bookmarker 插件自己的废纸篓 `_bookmarks/_trash/`（保留原目录结构，可在面板废纸篓中恢复）；只有从废纸篓永久删除/清空时才会通过 `fileManager.trashFile` 移入系统回收站并清理插件自己下载且不再被任何笔记引用的封面。废纸篓中的书签不会出现在列表、搜索、分类、查重或 API 扫描中。
- `allowPrivateTargets` 默认开启，允许 Agent 采集 localhost/内网 URL（和手动收藏一致；被 prompt injection 诱导的 Agent 可能借此探测内网，可在设置中关闭）。关闭后只做字面主机检查，不解析 DNS，不能防 DNS rebinding。
- 审计：多条目任务首尾各弹一条任务级提示；每次 `apply: true` 与任务首尾在开发者控制台留一行统计（不含 Token、URL 列表或请求体）。

### CLI

`agent/dist/cli.mjs`（或 Release 附带的独立脚本）与 MCP 共用同一套客户端；需要设置环境变量：

```bash
export BOOKMARKER_API_URL=http://127.0.0.1:27125
export BOOKMARKER_API_TOKEN=<token>
node agent/dist/cli.mjs status
node agent/dist/cli.mjs preview https://example.com/a
node agent/dist/cli.mjs capture https://example.com/a https://example.com/b --folder Tech --tag ai
node agent/dist/cli.mjs capture --file urls.txt --wait-ms 25000
node agent/dist/cli.mjs update plan.json --apply
node agent/dist/cli.mjs job <jobId> --wait-ms 25000
```

`capture --file` 每行一个 URL（忽略空行与 `#` 开头注释），超过 2000 条或约 1.8 MiB 自动拆成多个任务顺序提交；`--preview` 只预演，`--no-wait` 等价 `--wait-ms 0`。退出码：`0` 成功/预览成功；`1` 有失败项或任务被取消；`2` 用法/配置错误；`3` 连接/鉴权/协议错误。Token 只从环境变量读取，不接受命令行参数。

### 安全与隐私

- 接口默认关闭，只监听 `127.0.0.1`；Token 存在 Obsidian 密钥库（ID `bookmarker-agent-api-token`），`data.json` 只保存普通设置（是否启用、端口、是否允许内网目标）。
- 借用本机接口的 Agent 拥有书签的读写删权限；Token 会写进你给 Agent 的 MCP 配置/环境变量中，**不要把该配置提交到版本库**。怀疑泄露时在设置页 **重新生成 Token**，旧 Token 立即失效，然后更新配置并重启 MCP server。
- 隐藏书签的密码只是面板 UI 的软锁；持有 Token 的 Agent 可以看到隐藏书签。这与“本机全信任”模型一致，但请不要把 Token 交给不可信的 Agent。

## 设置

设置页涵盖：界面语言（English / 简体中文）；AI 提供商（Claude / OpenAI 兼容 / 启发式，API 基础 URL、密钥库中的 API 密钥、模型选择器、连接测试、服务商快速填充预设）；仓库布局（根文件夹、导出文件夹、保存前是否确认）；书签栏（是否显示、显示多少个收藏书签）；预览行为（图片代理、截图兜底）；免费服务层（网站图标兜底、Wayback 快照）；分类行为（允许新标签、允许新文件夹、重复与同域名提示、最大标签数、摘要长度）；整理命令（批量上限、失效链接文件夹、默认失效链接修复方式）；Raindrop 导入的 API 令牌；以及面板「隐藏卡片」的锁定密码。AI 提供商和 Raindrop 令牌旁都有 **测试** 按钮用来检查配置是否可用。

卡片大小、排序方式、标题来源、每分类布局/排序覆盖、分类导航模式（卡片 / 树形侧栏）以及每个分类的颜色/图标样式位于面板工具栏或分类右键菜单中，而不在此设置页里，因为它们属于面板查看偏好而非插件配置。已保存的筛选预设与每分类布局覆盖保存在插件数据中，随 `saveSettings()` 持久化。

## 隐私

- API 密钥和令牌保存在 Obsidian 的密钥库（Keychain / 安全存储）中，而不是插件的 `data.json` 里；`data.json` 只记录所选密钥的 ID。桌面端由操作系统提供加密（Windows DPAPI、macOS 钥匙串、Linux libsecret/kwallet 或兼容的口令管理服务），移动端使用系统密钥库。如果系统无法提供加密存储，Obsidian 会在 **设置 → 密钥库** 中显示警告。同步 `.obsidian` 文件夹时只会同步密钥 ID，不会同步密钥值。
- 旧版本曾把密钥以明文保存在 `data.json`；升级到本版本后首次加载会自动把它们迁移到密钥库并清除 `data.json` 中的明文字段。但同步历史、备份文件或旧电脑上可能仍留有明文副本，如有疑虑请到各服务商后台轮换密钥。
- AI 分类器会把页面标题、描述和一段正文摘录发送给你配置的服务商（默认 Anthropic，或你设置的 OpenAI 兼容 / Anthropic 兼容端点）。想保持完全离线请使用启发式模式。
- 图片代理（wsrv.nl）和截图兜底（Microlink）会看到你保存的图片和页面 URL。两者都是可选的，可在设置中关闭。
- 隐藏卡片的密码是以哈希形式保存的软锁定，用于防止书签在面板上被随意看到，并非加密：隐藏的笔记在磁盘上仍是可读的普通 Markdown 文件。
- Agent 接口默认关闭；启用后只监听 `127.0.0.1`，Token 存在 Obsidian 密钥库（不写入 `data.json`），但会写入你的 MCP 配置/环境变量。拿到 Token 的 Agent 可以读写删书签；不要把 MCP 配置提交到版本库，泄露时在设置页重新生成 Token。
- 全文搜索索引仅保存在内存中，打开面板时通过 Obsidian 的 `vault.cachedRead` 在本地建立，不写入磁盘、不联网、不调用任何外部服务或 AI；关闭面板或重载插件后索引自动释放并重建。阅读模式抓取文章正文与普通采集一样通过 Obsidian `requestUrl` 进行。

## 实现方式

采集管线为：校验 URL → 用 Obsidian 的 `requestUrl` 抓取 HTML → 用 `DOMParser` 提取元数据 → 解析预览图片 → 分类 → 可选确认 → 把笔记写入选定的子文件夹。所有网络和文件访问都通过 Obsidian API 完成，因此插件保持移动端安全，不依赖任何仅限 Node 的模块。UI 手动采集与 Agent API 共用无弹窗采集核心 `src/capture-core.ts`、写锁和查重索引；本机 HTTP 接口位于 `src/api/`（仅桌面端懒加载 `http`），stdio MCP 桥接位于 `agent/`。分类器是可替换接口，包含 Claude（Anthropic Messages API）、OpenAI 兼容和启发式三种实现。`docs/architecture/` 中的 ADR-001 记录了“一键采集”的设计，ADR-006 记录了 Agent 接口与 MCP 的架构决策。

## 开发

```bash
npm ci
npm ci --prefix agent   # MCP 桥接依赖（Node 20+）
npm run dev             # esbuild 监听重建（改动 agent/ 后需运行 node scripts/embed-bridge.mjs）
npm run build           # 构建 agent → 内嵌桥接脚本 → 类型检查 → 生产构建
npm run test:agent      # MCP 桥接测试（构建 dist/mcp.mjs 并运行 node:test）
```

仅做类型检查：`npx tsc -noEmit -skipLibCheck`。

单元测试位于 `test/`（包含 i18n 文案完整性、分类器、密钥库迁移、搜索语法与全文索引、阅读与摘录、导出/恢复、分类树与分类偏好、标签补全、列表/Headlines 展示模式，以及 Agent API 的校验、任务队列、handler、查重索引、真实 HTTP 服务测试）和 `agent/test/`（桥接拆分、客户端错误映射、MCP stdio 冒烟测试）。在 Windows 上根目录 `npm test` 脚本使用了 POSIX 风格的环境变量写法，建议在 Git Bash 中运行，或改用 `npx tsc -p tsconfig.test.json` 后手动 `node --test`（设置 `NODE_PATH=test/stubs`）。

## 许可证

MIT，见 [LICENSE](LICENSE)。
