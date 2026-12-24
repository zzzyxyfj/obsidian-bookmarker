# 方案：阅读与摘录（阅读模式 / 高亮摘录 / 稍后读与提醒）

- 状态：待实施
- 日期：2026-12-24
- 目标：给 Bookmarker 增加轻量、纯本地的阅读与摘录能力：抓取网页正文并用干净的阅读窗口展示、把选中文本/手动摘录保存进书签笔记的 `## Highlights` 区块、用 frontmatter 管理阅读状态（稍后读）与提醒日期，并在书签面板里筛选和提示。
- 约束：移动端 + 桌面端可用；HTTP 只用 `requestUrl`（复用 `src/metadata.ts` 的 `fetchHtml`）；HTML 解析只用 `DOMParser`；渲染阅读内容只用 Obsidian DOM API + `textContent`（禁止 `innerHTML` 注入网页 HTML）；不引入运行时依赖；不改现有书签笔记基本结构（只在正文追加 `## Highlights`，frontmatter 按需新增可选字段）。

## 0. 一页结论

- **阅读模式**：书签右键菜单新增 `Read article` / `阅读文章`，打开 `ReaderModal`：用 `fetchHtml()` 拉取页面，抽取 `<article>`/`<main>`/`body` 的标题、段落、标题层级、列表、引用、代码块，以可滚动、可选中文本的干净排版显示，提供 `Open original` 与 `Highlight selection` 按钮。抓取/解析失败时显示错误提示 + 打开原网页按钮。
- **高亮摘录**：`HighlightModal` 接收选中的文本（或手动输入/粘贴），保存为书签笔记正文 `## Highlights` 下的日期化引用块：
  ```markdown
  ## Highlights
  > [!quote] 2026-12-24
  > 摘录内容第一行
  > 第二行
  ```
  阅读窗口里可摘录当前选中文本；书签右键菜单也提供 `Add highlight…` 手动摘录。
- **稍后读/阅读状态**：frontmatter 可选字段 `readingStatus?: "unread" | "reading" | "done"`（缺失视为 `unread`）。工具栏新增状态下拉（全部/未读/在读/已完成），右键菜单可切换状态。
- **提醒**：frontmatter 可选字段 `reminderAt?: "YYYY-MM-DD"`（本地日期）。右键菜单 `Set reminder…` / `Clear reminder`；工具栏新增 `Due` 筛选芯片（显示到期且未完成的书签）；Obsidian 启动/layout ready 时若有到期提醒，弹出一条汇总 Notice。
- 所有改动纯本地，不引入外部服务、不调用 AI。

## 1. 用户体验

### 1.1 阅读模式入口与界面

在 `BookmarkView.showCardMenu(event, item)`（卡片/列表/Headlines 共用）新增：

- `Read article`（图标 `book-open`）→ `new ReaderModal(this.app, item).open()`。

`ReaderModal`（新文件 `src/reader-modal.ts`，继承 `Modal`）：

1. 打开后立即显示标题、域名和操作按钮，正文区先显示 `Loading article…`。
2. 调用现有 `fetchHtml(item.url)`（`src/metadata.ts`，内部 `requestUrl`），再用 `extractReaderContent(html, item.url)` 提取内容。
3. 正文区按 block 渲染（只使用 `createEl` / `setText`）：
   - `heading` → `<h2>/<h3>/<h4>`
   - `paragraph` → `<p>`
   - `list` → `<ul>/<ol>` + `<li>`
   - `quote` → `<blockquote>`
   - `code` → `<pre><code>`
4. 头部操作按钮：
   - `Open original`（`window.open(item.url, "_blank")`，和现有卡片菜单一致）
   - `Highlight selection`（读取 `window.getSelection()?.toString()`；若选区在阅读正文内且有内容则预填到 `HighlightModal`；无选区则打开空的 `HighlightModal` 手动输入）
   - `Close`
5. 失败/空内容处理：
   - 网络/HTTP 错误或没有提取到正文 block 时，正文区显示 `Could not load article text.` + 仍保留 `Open original` 按钮；若 `item.description` 存在，显示描述作为兜底。
   - 不自动打开浏览器、不抛未捕获异常。
6. 移动端：Modal 宽度适配屏幕；正文区最大高度 `70vh` 左右可滚动，避免撑破视口。

### 1.2 高亮摘录

`HighlightModal`（新文件 `src/highlight-modal.ts`）：

- 构造参数：`app`, `bookmarkTitle`, `initialText`, `onSave: (text: string) => void`。
- UI：标题 `Add highlight`，显示书签标题，`textarea` 预填 `initialText`（`rows=6`、wide input），按钮 `Save` / `Cancel`。
- Save：trim 后非空才调用 `onSave` 并关闭；空内容不保存。

保存位置（`src/note-writer.ts` 新增 `appendHighlight(app, file, text)`）：

- 规范化摘录：按行 trim，去掉首尾空行，连续空行合并为一个空行，保留段落换行；总长度上限 4000 字符（超出截断并加 `…`）。
- 在笔记正文追加到 `## Highlights` 区块末尾（与现有 `appendNote` 的 `## Notes` 插入逻辑相同：找到 `## Highlights`，插到下一个标题之前；不存在则追加 `\n## Highlights\n` 后再插入）。
- 每条摘录写入：
  ```markdown
  > [!quote] 2026-12-24
  > 第一行
  > 第二行
  ```
  日期用本地日期（`YYYY-MM-DD`）。空行在引用块中写成 `>`。
- 使用 `app.vault.process(file, ...)`，不改 frontmatter、不覆盖其他正文内容。
- `BookmarkView.showCardMenu` 新增 `Add highlight…`（图标 `highlighter`）→ 打开空 `HighlightModal`，保存时调用 `appendHighlight`，成功后 `new Notice(t("Highlight saved."))`，失败 Notice。

### 1.3 稍后读（阅读状态）

Frontmatter 字段（可选）：

```yaml
readingStatus: unread | reading | done
```

- 缺失或非法值一律按 `"unread"` 处理；不强制给旧笔记补字段。
- 工具栏新增阅读状态下拉（class `bookmarker-reading-select`）：
  - `All statuses` / `全部状态`（默认）
  - `Unread` / `未读`
  - `Reading` / `在读`
  - `Done` / `已读`
- 书签右键菜单新增三项状态切换（用 `Menu` 的 `setChecked` 显示当前状态）：
  - `Mark unread` / `标记未读`
  - `Mark reading` / `标记在读`
  - `Mark done` / `标记已读`
- 写入 helper：`setReadingStatus(app, file, status)` 用 `processFrontMatter` 写 `fm.readingStatus = status`；成功后更新内存 `item.readingStatus` 并 `renderGrid()`；失败 Notice。
- 可选视觉提示：在列表/Headlines/卡片元信息区给 `reading` 加小徽标 `在读`、给 `done` 加 `已读`（若对应渲染器已有共享 badge helper 则复用；没有则本方案不强制改卡片布局）。

### 1.4 提醒（Reminders）

Frontmatter 字段（可选）：

```yaml
reminderAt: "2026-12-24"   # 本地日期 YYYY-MM-DD
```

- 右键菜单：
  - `Set reminder…`（图标 `alarm-clock`）→ 复用现有 `TextPromptModal`：
    - title `Set reminder`，placeholder `YYYY-MM-DD`，initial 为现有 `reminderAt`
    - 校验必须匹配 `/^\d{4}-\d{2}-\d{2}$/` 且是真实日期（构造 Date 并回读年月日一致）；非法则 Notice `Enter a valid date (YYYY-MM-DD).`，不保存；
    - 合法则 `processFrontMatter` 设置 `fm.reminderAt = value`，更新 `item.reminderAt`，`renderGrid()`。
  - 当 `item.reminderAt` 非空时额外显示 `Clear reminder`（图标 `bell-off`）→ 删除 `fm.reminderAt`，清空内存字段，`renderGrid()`。
- 工具栏新增 `Due` 芯片（class 沿用 `bookmarker-tag-chip`，激活态 `bookmarker-tag-active`，文案 `Due` / `到期`）：
  - 开启后只显示 `isReminderDue(item.reminderAt, today)` 且 `readingStatus !== "done"` 的书签。
  - `today` 用本地日期 `YYYY-MM-DD` 字符串比较（`reminderAt <= today`）。
- 启动提示：`BookmarkerPlugin.onload()` 中注册 `this.app.workspace.onLayoutReady(() => this.notifyDueReminders())`：
  - `loadBookmarks()` 找出到期且未完成的书签；
  - 若数量 > 0，弹出一条 Notice：`Bookmarker: {count} bookmark reminder(s) are due.` / `Bookmarker：有 {count} 个书签提醒到期。`
  - 不阻塞、不修改文件；每次插件加载只提示一次。

## 2. 数据模型与模块

### 2.1 `src/reader.ts`（纯解析，无 Obsidian 运行时依赖）

```ts
export type ReaderBlock =
	| { type: "heading"; level: 2 | 3 | 4; text: string }
	| { type: "paragraph"; text: string }
	| { type: "list"; ordered: boolean; items: string[] }
	| { type: "quote"; text: string }
	| { type: "code"; text: string };

export interface ReaderContent {
	title: string;
	siteName: string;
	blocks: ReaderBlock[];
}

/** 从 HTML 提取可读正文。使用 DOMParser，仅做文本提取，绝不返回 HTML 字符串。 */
export function extractReaderContent(html: string, pageUrl: string): ReaderContent;

/** 纯文本规范化辅助（可单测）：折叠空白、去重相邻相同块、截断上限。 */
export function normalizeReaderText(value: string): string;
export function cleanReaderBlocks(blocks: ReaderBlock[]): ReaderBlock[];
```

提取规则（实现要点）：

- `new DOMParser().parseFromString(html, "text/html")`；`title` 优先 `og:title` / `<title>` / `item.title` 兜底由调用方处理；`siteName` 取 `og:site_name` 或 `new URL(pageUrl).hostname`。
- 根节点选择顺序：`article` → `[role="main"]` → `main` → `body`（若某候选文本过短 `< 200` 字符则尝试下一个/父级，最终 body）。
- 克隆根节点并移除噪声：`script, style, nav, header, footer, aside, form, noscript, iframe, svg, canvas, button, input, select, textarea, [aria-hidden="true"]`。
- 遍历块级元素（`h1-h6, p, li, blockquote, pre`）：
  - `h1-h6` → `heading`（level clamp 到 2/3/4）；
  - `pre` → `code`（保留换行）；
  - `blockquote` → `quote`；
  - `li` → 合并进相邻的 `list` block（`ol` 为 ordered，`ul` 为 unordered）；
  - `p` / 其他含直接文本的块 → `paragraph`；
  - 嵌套容器递归；每个块文本用 `normalizeReaderText` 折叠空白（`code` 仅去首尾空行）。
- `cleanReaderBlocks`：丢弃空文本；去掉相邻完全重复的文本块；限制最多 400 个 block / 总字符 120,000（超出截断并保留最后提示？不需要提示，直接停止）。
- 注意 `DOMParser` 在 Node 测试环境不存在；单元测试只测 `normalizeReaderText` / `cleanReaderBlocks` 等纯函数，DOM 提取用测试夹具手工验收。

### 2.2 `src/reading.ts`（纯逻辑，可单测）

```ts
export type ReadingStatus = "unread" | "reading" | "done";
export const READING_STATUSES: readonly ReadingStatus[] = ["unread", "reading", "done"];

export function normalizeReadingStatus(value: unknown): ReadingStatus;
export function formatLocalDate(date?: Date): string; // YYYY-MM-DD
export function isValidReminderDate(value: string): boolean; // 严格 YYYY-MM-DD 真实日期
export function isReminderDue(reminderAt: string, today?: string): boolean;
```

- `normalizeReadingStatus`：只接受 `"unread" | "reading" | "done"`，其他返回 `"unread"`。
- `isValidReminderDate`：格式 + 真实日期校验（拒绝 `2026-02-31`）。
- `isReminderDue`：`reminderAt` 合法且 `reminderAt <= (today ?? formatLocalDate())`；空/非法返回 false。
- 可导出 `formatHighlightBlock(text, date)`（返回 `> [!quote] ...` 多行字符串）供 `note-writer.ts` 与测试复用。

### 2.3 `src/bookmark-data.ts`

`BookmarkItem` 增加：

```ts
readingStatus: ReadingStatus; // normalizeReadingStatus(fm.readingStatus)
reminderAt: string;           // typeof fm.reminderAt === "string" ? fm.reminderAt : ""
```

在 `loadBookmarks` 的 `items.push({...})` 中填充。`BookmarkItem` 其他字段不变。

### 2.4 `src/note-writer.ts`

新增导出函数：

```ts
export async function appendHighlight(app: App, file: TFile, text: string): Promise<void>;
```

- 使用 `formatHighlightBlock` 生成引用块；
- 插入到 `## Highlights` 区块末尾（与 `appendNote` 的 `## Notes` 逻辑对称，建议内部抽公共 `insertIntoSection(data, sectionTitle, block)`，但保持 `appendNote` 输出格式不变）；
- 空文本 no-op；`vault.process` 写入。

### 2.5 `src/bookmark-view.ts`

- 新增实例状态：
  ```ts
  private readingFilter: "all" | "unread" | "reading" | "done" = "all";
  private dueOnly = false;
  ```
- `BookmarkFilterOptions` 增加 `readingFilter`、`dueOnly`（并更新 `filterOptions()`、`matchesFilters()`、测试中的 `baseOpts()` 默认值）：
  - `readingFilter !== "all"` 时要求 `item.readingStatus === opts.readingFilter`；
  - `dueOnly` 时要求 `item.reminderAt !== "" && isReminderDue(item.reminderAt) && item.readingStatus !== "done"`。
  - 保持 `hidden` 过滤、category scope、现有筛选、搜索语法全部 AND。
- `renderToolbar(containerEl)` 在现有筛选控件附近添加：
  - 阅读状态下拉 `select.bookmarker-reading-select`，选项 `all/unread/reading/done`，onChange 更新 `readingFilter` 并 `renderGrid()`；
  - `Due` 芯片（`bookmarker-tag-chip`），toggle `dueOnly` 并 `renderGrid()`。
- `showCardMenu` 增加（放在合适分组，不删除现有项）：
  - `Read article` → `new ReaderModal(this.app, item).open()`
  - `Add highlight…` → `new HighlightModal(this.app, item.title, "", (text) => void this.addHighlight(item, text)).open()`
  - 分隔线
  - `Mark unread` / `Mark reading` / `Mark done`（`setChecked(item.readingStatus === ...)`）→ `void this.setReadingStatus(item, status)`
  - `Set reminder…` / 条件显示的 `Clear reminder` → `this.promptReminder(item)` / `void this.clearReminder(item)`
- 新增私有方法：
  - `addHighlight(item, text)`：`appendHighlight(this.app, item.file, text)`，成功 Notice `Highlight saved.`，失败 Notice `Save highlight failed: {msg}`；
  - `setReadingStatus(item, status)`：`processFrontMatter` 写 `fm.readingStatus = status`，成功后更新 `item.readingStatus` 并 `renderGrid()`；
  - `promptReminder(item)`：`TextPromptModal` + 日期校验；保存 `fm.reminderAt`；成功后更新 `item.reminderAt` 并 `renderGrid()`；
  - `clearReminder(item)`：`processFrontMatter` 删除 `fm.reminderAt`；更新内存并 `renderGrid()`。

### 2.6 `src/reader-modal.ts` / `src/highlight-modal.ts`

- `ReaderModal` 构造函数 `(app: App, item: BookmarkItem)`；内部状态 `loading/error/content`；`onOpen` 渲染头部和正文容器；异步调用 `fetchHtml` + `extractReaderContent`，完成后替换加载提示。确保 modal 关闭后异步回调不操作已移除 DOM（可检查 `this.contentEl.isConnected` 或使用 token/closed 标志）。
- 选区读取：`window.getSelection()?.toString() ?? ""`，仅当 `selection.rangeCount > 0` 且 selection anchorNode 位于 reader 正文容器内时采用，否则传空字符串给 HighlightModal（允许手动输入）。
- 所有错误用 Notice 或正文区文字展示，不抛出未处理 Promise rejection。
- `HighlightModal` 复用 `TextPromptModal` 的样式/布局习惯，`textarea` 自动 focus。

### 2.7 `src/main.ts`

- `onload()` 中注册一次到期提醒检查（`this.app.workspace.onLayoutReady(() => this.notifyDueReminders())`），私有方法 `notifyDueReminders()` 使用 `loadBookmarks(this.app, this.settings)` 和 `isReminderDue`；到期且 `readingStatus !== "done"` 计数 > 0 时 Notice。注意不要在其他地方重复弹。
- 无需新增命令/设置项（阅读/摘录/状态/提醒都在书签面板右键菜单与工具栏中使用）。

## 3. 样式（`styles.css`）

新增：

```css
.bookmarker-reader-modal { /* 宽度适配：max-width: min(820px, 92vw) */ }
.bookmarker-reader-content {
	max-height: 68vh;
	overflow-y: auto;
	line-height: 1.7;
	user-select: text;
}
.bookmarker-reader-content h2,
.bookmarker-reader-content h3,
.bookmarker-reader-content h4 {
	margin: 1.1em 0 0.4em;
}
.bookmarker-reader-content p { margin: 0 0 0.85em; }
.bookmarker-reader-content blockquote {
	margin: 0 0 0.85em;
	padding-left: 1em;
	border-left: 3px solid var(--background-modifier-border);
	color: var(--text-muted);
}
.bookmarker-reader-content pre {
	overflow-x: auto;
	padding: var(--size-4-2);
	background: var(--background-secondary);
	border-radius: var(--radius-s);
}
.bookmarker-reader-header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--size-2-3);
	margin-bottom: var(--size-4-2);
}
.bookmarker-reader-actions {
	display: flex;
	flex-wrap: wrap;
	gap: var(--size-2-2);
	margin-left: auto;
}
.bookmarker-reader-status {
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
}
.bookmarker-reader-error { color: var(--text-error); }
.bookmarker-highlight-input { width: 100%; }
```

- 所有颜色/间距使用 Obsidian 变量；移动端 Modal 宽度自适应。

## 4. i18n（`src/i18n.ts`）

新增英文 key + 简体中文翻译（`test/i18n.test.ts` 强制覆盖）：

| English key | 简体中文 |
|---|---|
| `Read article` | `阅读文章` |
| `Add highlight` | `添加摘录` |
| `Add highlight…` | `添加摘录…` |
| `Highlight selection` | `摘录选中内容` |
| `Open original` | `打开原文` |
| `Close` | `关闭` |
| `Loading article…` | `正在加载文章…` |
| `Could not load article text.` | `无法加载文章正文。` |
| `Highlight saved.` | `摘录已保存。` |
| `Save highlight failed: {msg}` | `保存摘录失败：{msg}` |
| `All statuses` | `全部状态` |
| `Unread` | `未读` |
| `Reading` | `在读` |
| `Done` | `已读` |
| `Mark unread` | `标记未读` |
| `Mark reading` | `标记在读` |
| `Mark done` | `标记已读` |
| `Set reminder` | `设置提醒` |
| `Set reminder…` | `设置提醒…` |
| `Clear reminder` | `清除提醒` |
| `Enter a valid date (YYYY-MM-DD).` | `请输入有效日期（YYYY-MM-DD）。` |
| `Due` | `到期` |
| `Bookmarker: {count} bookmark reminder(s) are due.` | `Bookmarker：有 {count} 个书签提醒到期。` |

复用已有 key：`Save`、`Cancel`、`Open URL`、`No cover`、`Missing cover`、`broken`、`hidden` 等。

## 5. 测试计划

### 5.1 新增 `test/reading.test.ts`

- `normalizeReadingStatus`：合法三值原样返回；`undefined`/`null`/非法值/大小写不符回退 `"unread"`。
- `formatLocalDate`：返回 `YYYY-MM-DD`，可用固定 Date 断言（用本地时区构造）。
- `isValidReminderDate`：合法日期 true；`2026-02-31`、`2026-13-01`、`2026-2-3`、`""`、非字符串 false。
- `isReminderDue`：过去/今天 true；未来 false；空/非法 false；传入自定义 today 可测。
- `formatHighlightBlock`：单行/多行/含空行/超长截断输出符合预期。

### 5.2 更新 `test/bookmark-view.test.ts`

- `baseOpts()` 补 `readingFilter: "all"`、`dueOnly: false`。
- 新用例：
  - `readingFilter` 过滤 unread/reading/done；
  - `dueOnly` 只保留到期且未完成项（未到期、已完成、无提醒排除）；
  - 与 search/tag/category 等现有过滤 AND。
- 现有所有 `matchesFilters` / `computeRelatedItems` 用例必须继续通过。

### 5.3 手动验收

1. 右键任意书签 → `Read article`：普通文章页能展示标题/段落/列表/引用/代码；JS 重页面或断网显示错误 + `Open original` 可用；Modal 关闭后无报错。
2. 在阅读窗口选中一段文字 → `Highlight selection` → 保存；打开书签笔记看到 `## Highlights` 下出现日期化 `> [!quote]` 块；多次摘录追加在同一区块且不覆盖 Notes/正文。
3. 右键 `Add highlight…` 手动输入多行文本，保存格式正确；空内容不保存。
4. 状态菜单切换 Unread/Reading/Done，frontmatter `readingStatus` 正确写入；工具栏状态筛选准确；旧笔记无字段时视为 Unread。
5. `Set reminder…` 输入非法日期被拒绝，合法日期写入 `reminderAt`；到期筛选 `Due` 生效；完成状态不显示；清除提醒删除字段；重启 Obsidian 到期时弹出一条汇总 Notice。
6. 中英文文案齐全；移动端 Modal 可滚动、无横向溢出；类型检查、测试、lint、构建通过。

## 6. 非目标

- 不做全文抓取缓存/离线正文库、不做 AI 摘要或问答（以后可基于 Reader 文本另开方案）。
- 不做 PDF/图片 OCR、不做 PDF 标注、不做笔记编辑器内高亮。
- 不做系统级/后台定时推送提醒；提醒仅表现为到期筛选 + 启动汇总 Notice。
- 不做公开分享/浏览器扩展（已明确砍掉）。
- 不修改 `## Notes` 现有格式，不改变书签 frontmatter 必需字段；`readingStatus` / `reminderAt` 均为可选字段。
