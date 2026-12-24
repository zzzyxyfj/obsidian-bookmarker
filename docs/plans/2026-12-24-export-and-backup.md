# 方案：导出与备份（JSON 完整备份 / CSV / HTML / 恢复）

- 状态：待实施
- 日期：2026-12-24
- 目标：给 Bookmarker 增加本地导出与备份/恢复能力：把全部、当前筛选结果或已选书签导出为 JSON 完整备份、Raindrop 兼容 CSV 或浏览器 Netscape HTML；支持把导出的 JSON 完整备份重新导入恢复（保留自定义 frontmatter、正文、笔记、摘录等）。
- 约束：移动端 + 桌面端可用；所有文件读写走 Obsidian Vault API（`vault.create` / `vault.read` / `getFrontMatterInfo` / `parseYaml` / `stringifyYaml` / `ensureFolder` / `uniqueName`）；不使用 Node `fs` / Electron 对话框 / 浏览器下载依赖；不引入运行时依赖；不改变现有书签笔记格式。

## 0. 一页结论

- 新增纯函数模块 `src/export.ts`：
  - `serializeCsv(items)`：生成与现有 `parseImport` 的 Raindrop CSV 解析器兼容的 CSV（可被 Bookmarker 重新导入，保留 URL/标题/标签/文件夹/创建时间/封面/描述/收藏/类型，并附带额外字段列）。
  - `serializeNetscapeHtml(items)`：生成标准浏览器书签 HTML（按文件夹嵌套 `<H3>/<DL>`，可被浏览器导入，也可被现有 `parseImport` 重新导入）。
  - `serializeBackupJson(records, meta)` / `parseBackupJson(text)`：JSON 完整备份格式（`format: "bookmarker-backup"`, `version: 1`），保存每个书签的原始 frontmatter（含自定义字段、隐藏/失效/阅读状态等）和原始正文 body（含 `## Notes` / `## Highlights` 等）。
- 新增 `ExportModal`（命令 `Export bookmarks…` / `导出书签…`）：
  - 格式：`JSON backup` / `CSV` / `HTML`；
  - 范围：`All bookmarks`（全部，含隐藏）/ `Current filtered view`（当前筛选结果，需打开书签面板）/ `Selected bookmarks`（当前已勾选，需有选择）；
  - 输出到 Vault 里的导出文件夹（设置 `exportFolder`，默认 `Bookmarker Exports`），文件名带时间戳，不覆盖已有文件；完成后 Notice 显示保存路径。
- 恢复：`ImportModal` 支持选择 `.json` 备份；`parseBackupJson` 校验后按记录恢复笔记（保留 frontmatter + body，自动跳过已存在相同 URL，处理重名与文件夹创建），与现有 CSV/HTML 导入共用 Modal。
- 不提供云端上传/同步、不导出二进制封面文件（封面保留原 URL 或 vault wikilink），不做定时自动备份。

## 1. 用户体验

### 1.1 导出入口

- 在 `src/main.ts` 的 `COMMAND_IDS` 与 `registerCommands()` 注册新命令：
  - id：`export-bookmarks`
  - name：`t("Export bookmarks…")` / `导出书签…`
  - callback：`new ExportModal(this.app, this).open()`
- 命令面板可直接执行，无需先打开书签面板（无面板时仅提供 `All bookmarks` 范围）。
- 设置页 → 仓库布局（Vault layout）新增 **Export folder** / **导出文件夹** 文本设置（`exportFolder`，默认 `"Bookmarker Exports"`），保存时 trim，空值回退默认；路径用 `normalizePath` + `sanitizeFolderPath` 规范化。

### 1.2 `ExportModal`（新文件 `src/export-modal.ts`）

Modal 内容：

1. 标题：`Export bookmarks`
2. 说明：`Exports are written inside your vault as a new file; existing files are never overwritten.`
3. 格式下拉（`bookmarker-export-format`）：
   - `json` → `JSON backup (full fidelity)` / `JSON 完整备份`
   - `csv` → `CSV (Raindrop-compatible)` / `CSV（Raindrop 兼容）`
   - `html` → `HTML (browser bookmarks)` / `HTML（浏览器书签）`
4. 范围下拉（`bookmarker-export-scope`）：
   - `all` → `All bookmarks` / `全部书签`（默认）
   - `filtered` → `Current filtered view` / `当前筛选结果`（仅当存在打开的 `BookmarkView` 时提供；否则 disabled/不显示）
   - `selected` → `Selected bookmarks ({count})` / `已选书签（{count}）`（仅当 `view.getSelectedFiles().length > 0` 时提供）
5. 状态行 `statusEl` 用于错误/进度提示。
6. 按钮：`Export`（CTA） / `Cancel`。

获取范围数据：

- `all`：`loadBookmarks(app, settings)`（包含隐藏书签；保持当前排序或按路径排序以便稳定输出，建议按 `path` 升序）。
- `filtered`：通过打开的 `BookmarkView.getVisibleFiles()` 得到当前可见 `TFile[]`，与 `loadBookmarks` 结果按 `file.path` 过滤；如果面板存在但筛选结果为空，显示错误 `No bookmarks to export.`。
- `selected`：`view.getSelectedFiles()` 映射到对应 `BookmarkItem`（路径集合过滤）。
- 找不到对应 `BookmarkView` 时若用户选了 filtered/selected，回退显示错误/重新计算（不静默导出全部）。

写文件（`exportToVault` 辅助，放 `src/export.ts` 或 `src/export-writer.ts`）：

- 目标目录：`normalizePath(sanitizeFolderPath(settings.exportFolder || "Bookmarker Exports"))`；`ensureFolder(app, dir)`（`src/note-writer.ts` 已有）。
- 文件名：
  - `bookmarks-YYYYMMDD-HHmmss.json` / `.csv` / `.html`（用本地时间；同秒冲突由 `uniqueName(app, dir, base, ext)` 自动加 ` 1`）。
- 用 `app.vault.create(path, content)` 写入；成功关闭 Modal 并 `new Notice(t("Exported {count} bookmarks to {path}.", { count, path }))`；失败在 `statusEl` 显示 `Export failed: {message}`，不关闭/或允许重试。
- 不把导出文件夹放在 `_bookmarks` 根目录内（默认 `Bookmarker Exports` 在 vault 根；如果用户手动设到 `_bookmarks` 下，导出的非 `.md` 文件不会成为书签，但空文件夹可能出现在分类树，提示用户默认位置更合适即可）。

### 1.3 恢复 JSON 备份

扩展现有 `ImportModal`（`src/import-modal.ts`）：

- 文件选择 `accept` 改为 `.html,.htm,.csv,.json`。
- 说明文案更新为包含 JSON 备份（新增 i18n key 或修改现有 `Pick a Netscape HTML...` 文案；建议新增一句 `A Bookmarker JSON backup restores full notes including highlights and custom frontmatter.`）。
- `run()` 中：
  - 若文件名 `.json` 或解析出 `format === "bookmarker-backup"`：调用 `parseBackupJson(content)` + `restoreBookmarks(app, settings, parsed, onProgress)`；
  - 否则保持现有 `parseImport` + `importBookmarks` 流程。
- 恢复结果 Notice：`Restored {restored}, skipped {skipped} duplicate(s){tail}.` / 中文；`tail` 复用 `, {failed} failed`。

## 2. 数据格式规范

### 2.1 JSON 完整备份（`version: 1`）

```json
{
  "format": "bookmarker-backup",
  "version": 1,
  "exportedAt": "2026-12-24T21:30:00.000Z",
  "pluginVersion": "0.3.0",
  "rootFolder": "_bookmarks",
  "bookmarks": [
    {
      "folder": "办公/视频处理",
      "fileName": "Dashboard Vozo",
      "frontmatter": {
        "url": "https://app.vozo.ai/...",
        "title": "Dashboard | Vozo",
        "description": "...",
        "created": "2026-06-24T12:29:26.448Z",
        "domain": "app.vozo.ai",
        "type": "link",
        "favorite": false,
        "tags": [],
        "image": "",
        "favicon": "",
        "archive": "",
        "source": "obsidian-bookmarker",
        "hidden": false,
        "readingStatus": "unread",
        "reminderAt": "2026-12-24",
        "customField": "保留"
      },
      "body": "# Dashboard | Vozo\n\n...\n\n## Notes\n- [2026-12-24] ...\n\n## Highlights\n> [!quote] 2026-12-24\n> ...\n"
    }
  ]
}
```

- `folder`：相对 `settings.rootFolder` 的父目录路径（`""` 表示根目录）。
- `fileName`：不含 `.md` 的笔记 basename。
- `frontmatter`：通过 `app.vault.read(file)` + `getFrontMatterInfo` + `parseYaml` 得到的原始对象（保留未知自定义字段、所有阅读/摘录/隐藏字段）。
- `body`：`content.slice(frontmatterInfo.contentStart)` 原文（保留 `## Notes`、`## Highlights`、embed 块、用户正文）。
- 记录按 `path` 升序输出，保证 diff 可读；`exportedAt` 为 ISO 时间。
- 若某书签笔记 frontmatter 解析失败，整个导出失败并报告文件路径（不静默丢失字段）；若 `getFrontMatterInfo` 显示无 frontmatter（异常情况）按空对象 + 整个文件作为 body 导出。

### 2.2 CSV（Raindrop 兼容）

表头（固定顺序）：

```csv
url,title,tags,folder,created,cover,excerpt,favorite,type,domain,hidden,broken,readingStatus,reminderAt
```

- 字段来源：`BookmarkItem`：
  - `url`, `title`, `created`, `folder`, `type`, `domain`, `hidden`, `broken`, `readingStatus`, `reminderAt`；
  - `tags`：`item.tags.join(",")`；
  - `cover`：仅当 `item.image` 是 `http(s)://` URL 时输出，否则空字符串（vault wikilink 不写入 CSV）；
  - `excerpt`：`item.description`；
  - `favorite`：`item.favorite ? "true" : "false"`。
- RFC 4180 转义：字段包含 `,`、`"`、`\r`、`\n` 时用双引号包裹，内部 `"` 写成 `""`；每行以 `\n` 结尾。
- 现有 `parseCsv` 能读取前 8 列（url/title/tags/folder/created/cover/excerpt/favorite），额外列忽略；可被 Bookmarker 再次导入且不报错。标签含逗号时 CSV 导入会拆分（已知限制，完整备份请用 JSON）。
- `parseCsv` 无需改动即可读回；如需保留 type/hidden/broken 等额外字段，可在后续扩展 import parser（本方案不要求，JSON 是完整恢复格式）。

### 2.3 Netscape HTML（浏览器书签）

标准格式：

```html
<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. It will be read and overwritten. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3>办公</H3>
  <DL><p>
    <DT><A HREF="https://..." ADD_DATE="1735000000" TAGS="tag1,tag2">Title</A>
    <DD>description
  </DL><p>
  <DT><A HREF="https://..." ADD_DATE="1735000000">Uncategorized bookmark</A>
</DL><p>
```

- 按 `item.folder` 路径分组递归生成嵌套 `<DT><H3>...</H3><DL><p>`；同一父级文件夹只生成一次；书签放在所属文件夹的 `<DL>` 内；根目录（`folder === ""`）直接放在顶层 `<DL>`。
- HTML 转义：标题/描述/文件夹名转义 `& < > "`；URL 用 `encodeURI` 保持可读或 `escapeHtml`（确保 `&` 正确转义）。
- `ADD_DATE` 取 `created` 的 Unix 秒；无合法时间则省略。
- `TAGS` 用 `item.tags.join(",")`（转义 HTML）。
- 该格式可导入浏览器；现有 `parseNetscapeHtml` 会扫描所有 `<A HREF>` 并读标题/标签/ADD_DATE（忽略文件夹层级，这是已知限制；文件夹保留用 CSV/JSON）。

## 3. 模块与文件改动

### 3.1 新增 `src/export.ts`

纯函数（无 Obsidian 运行时依赖，便于单测）：

```ts
export interface BackupRecord {
	folder: string;
	fileName: string;
	frontmatter: Record<string, unknown>;
	body: string;
}

export interface BackupFile {
	format: "bookmarker-backup";
	version: 1;
	exportedAt: string;
	pluginVersion?: string;
	rootFolder?: string;
	bookmarks: BackupRecord[];
}

export function csvEscape(value: string): string;
export function serializeCsv(items: BookmarkItem[]): string;
export function htmlEscape(value: string): string;
export function serializeNetscapeHtml(items: BookmarkItem[]): string;
export function serializeBackupJson(
	records: BackupRecord[],
	meta: { exportedAt: string; pluginVersion?: string; rootFolder?: string },
): string;

/** 解析并校验备份；不合法时抛出带明确消息的 Error（Modal 捕获展示）。 */
export function parseBackupJson(text: string): BackupFile;
```

`parseBackupJson` 校验：

- JSON 可解析；`format === "bookmarker-backup"`；`version === 1`（不支持的 version 抛出 `Unsupported backup version: {version}`）；
- `bookmarks` 为数组；每项对象，`folder` 字符串（缺失默认 `""`）、`fileName` 字符串（缺失/空用 `"Bookmark"` 兜底或拒绝？建议 fileName 缺失时用 frontmatter.title 或 "Bookmark" 兜底）、`frontmatter` 为普通对象、`body` 为字符串（缺失默认 `""`）；
- 丢弃/报告非法条目：建议严格校验并抛出带索引的错误，避免恢复半截数据；空数组允许返回空结果（ImportModal 显示 `No bookmarks found in that file.`）。

### 3.2 新增 `src/export-writer.ts`（或并入 `src/export.ts` 的 Obsidian 部分）

- `collectBackupRecords(app, items: BookmarkItem[]): Promise<BackupRecord[]>`
  - 遍历 `items`，用 `app.vault.read(item.file)`、`getFrontMatterInfo(content)`、`parseYaml(info.frontmatter)` 得到 frontmatter 与 body；`folder = item.folder`；`fileName = item.file.basename`。
  - 解析异常抛出 `Error("Could not read bookmark: {path}")`。
- `exportBookmarksToVault(app, settings, items, format): Promise<{ path: string; count: number }>`
  - 根据 format 调用对应 serializer（JSON 先 `collectBackupRecords`）；
  - `ensureFolder` + `uniqueName` + `vault.create`；返回路径。
- `restoreBookmarks(app, settings, backup: BackupFile, onProgress): Promise<{ restored: number; skipped: number; failed: number }>`
  - 遍历 `backup.bookmarks`：
    - 目标文件夹：`record.folder ? normalizePath(`${root}/${sanitizeFolderPath(record.folder)}`) : root`；
    - 查重：用 `findDuplicate(app, settings.rootFolder, url)`，其中 `url` 取 `record.frontmatter.url` 字符串；若存在 `exact` 重复 → `skipped++` 跳过（不覆盖现有笔记）；无 URL 的条目也跳过或按 fileName 生成？建议跳过并计入 failed/skipped（在方案中明确：无有效 http(s) url 的记录计入 failed）。
    - 目标文件名：`uniqueName(app, targetDir, sanitizeFileName(record.fileName || title || "Bookmark"))`；
    - 写入内容：`---\n${stringifyYaml(record.frontmatter).replace(/\s+$/, "")}\n---\n\n${record.body}`（若 body 为空则只写 frontmatter + 末尾换行；确保 frontmatter 中 `source: "obsidian-bookmarker"` 保留，不篡改其他字段）；
    - `ensureFolder`；`app.vault.create(path, content)`；成功 `restored++`；失败 `failed++` 并 `console.warn`（不记录 URL 全量？日志只含 path/错误可接受，参考现有 import-writer 风格）。
  - 返回统计；不覆盖已有文件（uniqueName 自动重名加序号）。

### 3.3 `src/export-modal.ts`

- `ExportModal extends Modal`，构造 `(app, plugin)`。
- 打开时查找 `plugin.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)` 第一个 `BookmarkView`，读取 `getVisibleFiles()` / `getSelectedFiles()` 决定可用范围选项与计数。
- 导出按钮异步执行：禁用按钮、显示 `Exporting…`，调用 `exportBookmarksToVault`，成功 Notice + `close()`；失败显示 `Export failed: {message}`。
- 不直接使用 Node/electron；文件对话框由 Vault API 取代。

### 3.4 `src/import.ts` / `src/import-modal.ts`

- `parseImport(filename, content)` 保持现有 HTML/CSV 行为不变；JSON 由 `ImportModal` 判断后调用 `parseBackupJson`（避免改变 `parseImport` 签名/现有测试）。
- `ImportModal` 文件选择 accept 增加 `.json`；`run()` 分支：
  - `.json` 或 `content.trimStart().startsWith("{")` 且解析为 backup → `parseBackupJson` + `restoreBookmarks`；Notice `Restored {restored}, skipped {skipped} duplicate(s){tail}.`；
  - 否则现有流程。
- 错误信息通过 `statusEl` 显示，沿用 `Import failed: {message}`。

### 3.5 `src/settings.ts`

- `BookmarkerSettings` 增加：
  ```ts
  /** Vault-relative folder where exports are written (default "Bookmarker Exports"). */
  exportFolder: string;
  ```
- `DEFAULT_SETTINGS` 增加 `exportFolder: "Bookmarker Exports"`。
- 设置页“仓库布局”分组新增 `Export folder` / `导出文件夹` 文本设置，说明 `Exports are written to this folder inside the vault.`；onChange trim，空值回退 `"Bookmarker Exports"`，保存。

### 3.6 `src/main.ts`

- `COMMAND_IDS` 加入 `"export-bookmarks"`。
- `registerCommands()` 注册命令 `Export bookmarks…` → `new ExportModal(this.app, this).open()`。
- 保持现有命令与语言切换重注册逻辑（`refreshLanguage()` 会重新注册全部命令，确保新 id 加入 `COMMAND_IDS`）。

### 3.7 `src/i18n.ts`

新增英文 key + 简体中文：

| English key | 简体中文 |
|---|---|
| `Export bookmarks` | `导出书签` |
| `Export bookmarks…` | `导出书签…` |
| `Exports are written inside your vault as a new file; existing files are never overwritten.` | `导出文件会作为新文件写入你的仓库；不会覆盖已有文件。` |
| `Export format` | `导出格式` |
| `JSON backup (full fidelity)` | `JSON 完整备份` |
| `CSV (Raindrop-compatible)` | `CSV（Raindrop 兼容）` |
| `HTML (browser bookmarks)` | `HTML（浏览器书签）` |
| `Export scope` | `导出范围` |
| `Current filtered view` | `当前筛选结果` |
| `Selected bookmarks ({count})` | `已选书签（{count}）` |
| `Export` | `导出` |
| `Exporting…` | `正在导出…` |
| `Exported {count} bookmarks to {path}.` | `已导出 {count} 个书签到 {path}。` |
| `Export failed: {message}` | `导出失败：{message}` |
| `No bookmarks to export.` | `没有可导出的书签。` |
| `Export folder` | `导出文件夹` |
| `Exports are written to this folder inside the vault.` | `导出文件写入仓库中的此文件夹。` |
| `A Bookmarker JSON backup restores full notes including highlights and custom frontmatter.` | `Bookmarker JSON 备份可完整恢复笔记，包括摘录和自定义 frontmatter。` |
| `Restored {restored}, skipped {skipped} duplicate(s){tail}.` | `已恢复 {restored} 个，跳过 {skipped} 个重复项{tail}。` |
| `Unsupported backup version: {version}` | `不支持的备份版本：{version}` |
| `Invalid backup file.` | `无效的备份文件。` |

复用已有 key：`All bookmarks`、`Import`、`Import bookmarks`、`Choose a file first.`、`No bookmarks found in that file.`、`Import failed: {message}`、`, {failed} failed`、`Save`、`Cancel` 等。

## 4. 测试计划

### 4.1 新增 `test/export.test.ts`

- `csvEscape`：普通、含逗号、含双引号、含换行、空串。
- `serializeCsv`：表头正确；字段映射（tags join、cover 仅 http(s)、favorite true/false）；含特殊字符字段被正确转义；用现有 `parseImport("x.csv", csv)` 能读回 url/title/tags/folder/created/cover/description/favorite（验证兼容）。
- `serializeNetscapeHtml`：HTML 转义；嵌套文件夹只出现一次且层级正确；根目录书签在顶层；ADD_DATE 秒值；用 `parseImport("x.html", html)` 能读回 URL/标题/标签。
- `serializeBackupJson` / `parseBackupJson`：
  - 正常往返：frontmatter 自定义字段、body（Notes/Highlights）、folder/fileName 保留；
  - 校验失败：非法 JSON、缺 format、错误 version、bookmarks 非数组、条目字段非法抛错；
  - 空 bookmarks 数组返回空备份。
- 不依赖 Obsidian 运行时（纯函数测试）。

### 4.2 恢复逻辑测试（可选）

- 若 `restoreBookmarks` 可注入 mock `App`（参考 `test/agent-duplicate-index.test.ts` 等的 stub 模式），测试：
  - 重复 URL 跳过；
  - 新记录创建在正确文件夹与文件名；
  - 重名自动加序号；
  - frontmatter/body 原样写入。
- 若 mock 成本高，至少手动验收恢复流程。

### 4.3 手动验收

1. 命令面板运行 `Export bookmarks…`，分别导出 JSON/CSV/HTML：
   - 文件出现在 `Bookmarker Exports/`，带时间戳，不覆盖已有文件；Notice 显示路径与数量。
   - JSON 可被 JSON 解析器打开，包含所有书签及自定义字段/Notes/Highlights；CSV 可用表格软件打开；HTML 可用浏览器打开/导入。
2. 在书签面板筛选/搜索后选择 `Current filtered view`，只导出可见结果；勾选若干卡片后选择 `Selected bookmarks`，只导出已选。
3. 全选/隐藏/失效/阅读状态/提醒字段在 JSON 中保留；CSV 至少保留 url/title/tags/folder/created/cover/excerpt/favorite。
4. 在一个测试 vault（或删除/改名测试书签后）通过 `Import bookmarks…` 选择导出的 JSON：恢复出相同数量笔记、frontmatter 自定义字段、Notes/Highlights 正文、文件夹层级；重复 URL 被跳过；同名文件加序号不覆盖。
5. 导出的 CSV / HTML 用现有 `Import bookmarks…` 重新导入，不报错且 URL/标题/标签等正确。
6. 设置导出文件夹为空/非法路径时回退默认值；移动端导出/恢复通过 Vault API 正常工作；中英文文案齐全；`tsc`、`npm test`、lint、`npm run build` 全部通过。

## 5. 非目标

- 不导出封面图片/附件二进制文件（封面仍为原始 URL 或 vault wikilink；需要备份附件请用 Obsidian vault 同步/备份方案）。
- 不做 zip 打包、不做系统文件保存对话框、不做自动定时备份、不做云盘/网盘上传、不做 Raindrop 双向同步。
- 不改变现有 `parseImport` 对 HTML/CSV 的解析契约；不改变书签笔记 frontmatter 必需字段。
- 不导出插件设置/密钥（API Key 在 Keychain，绝不写入备份文件）；JSON 备份只包含书签笔记。
