# 方案：本地全文搜索（书签笔记正文 / Notes / Highlights）

- 状态：待实施
- 日期：2026-12-24
- 目标：让书签面板的搜索框不仅搜索 frontmatter 元数据（标题、域名、URL、标签、描述），还能搜索书签笔记正文内容（`## Notes`、`## Highlights`、用户追加的正文/注释），纯本地、离线、移动端可用、不依赖任何外部服务或 AI。
- 前置依赖：当前工作区中的 `src/search-query.ts` 搜索语法（`tag:`/`domain:`/`type:`/`folder:`/`is:`/引号/否定）、列表视图、树形侧栏等改动。实施前必须重新读取最新文件，保留其他会话的未提交改动，做局部精确修改。

## 0. 一页结论

- 新增 `src/fulltext.ts`：
  - `extractSearchableBody(markdownBody)`：把笔记正文转成适合子串匹配的纯文本（去除插件生成的 ```embed 块，保留 Notes/Highlights/用户正文，折叠空白，小写，限长）。
  - `FullTextIndex`：内存 `Map<path, searchableText>`，支持 `update(path, markdown)` / `remove(path)` / `rename(oldPath, newPath)` / `get(path)` / `clear()` / `size()`。
- `BookmarkItem` 增加可选 `bodyText?: string`；`BookmarkView` 打开时异步构建全文索引（`vault.cachedRead` + `getFrontMatterInfo` 截取正文），监听 vault 的 create/modify/delete/rename 增量更新索引；索引完成后把正文文本填回 `item.bodyText` 并刷新结果。
- `search-query.ts`：
  - `searchHaystack(item)` 追加 `item.bodyText ?? ""`，所以普通文本词/短语默认同时搜索元数据与正文；
  - 新增 `content:` / `-content:` 操作符，仅匹配/排除正文（`content:"exact phrase"` 支持引号），与现有操作符、工具栏筛选、隐藏过滤全部 AND。
- 不新增设置项，默认启用全文搜索；不落盘索引（每次打开书签面板按当前书签重建，之后增量更新）。

## 1. 搜索行为

### 1.1 默认行为

- 搜索框输入普通词：如 `xray`、`内网渗透`、`"two words"`：
  - 匹配 `title`、`domain`、`url`、`tags`、`description` 以及 `bodyText`（笔记正文）；
  - 仍为大小写不敏感子串匹配、多个词 AND、否定 `-term` 排除；
  - 例如书签标题/描述都不含某词，但笔记 `## Notes` 或 `## Highlights` 里有该词 → 能搜到。
- 明确按正文搜索：`content:keyword`、`content:"exact phrase"`、`-content:keyword`：
  - 仅检查 `bodyText`；不含 `bodyText` 的书签不匹配（索引尚未就绪时也暂时不匹配，索引完成后自动刷新）。
  - 与 `tag:`、`domain:`、`type:`、`folder:`、`is:` 等操作符 AND。
- 现有工具栏筛选（文件夹、类型、标签、收藏、失效、隐藏、阅读状态、到期、分类范围）与全文搜索 AND。
- 搜索结果数量、批量选择、排序、卡片/列表/Headlines 展示全部沿用现有逻辑，无额外 UI 变化（可选：搜索输入框 title 提示补充 `content:` 示例）。

### 1.2 不索引的内容

- frontmatter 本身不进入 `bodyText`（其字段已由元数据搜索覆盖；自定义 frontmatter 字段不搜索）。
- 插件生成的 ```embed ... ``` 代码块不索引（其中 title/description/url 与元数据重复，且会污染正文匹配）。
- 代码块中的其他用户内容保留；`## Notes`、`## Highlights`、普通段落、标题、列表、引用全部保留。
- 每条书签索引文本截断到 `MAX_INDEXED_CHARS = 100_000` 字符，避免异常大文件占用内存。

## 2. `src/fulltext.ts`（纯逻辑，无 Obsidian 依赖）

```ts
export const MAX_INDEXED_CHARS = 100_000;

/**
 * 把笔记正文（已去掉 frontmatter）转成可搜索的小写纯文本：
 * - 移除 ```embed ... ``` 代码块；
 * - 折叠空白为单个空格并 trim；
 * - 转小写；
 * - 截断到 MAX_INDEXED_CHARS。
 */
export function extractSearchableBody(markdownBody: string): string;

/** 内存全文索引：path -> 小写可搜索正文。 */
export class FullTextIndex {
	update(path: string, markdownBody: string): void; // 内部调用 extractSearchableBody
	remove(path: string): void;
	rename(oldPath: string, newPath: string): void;
	get(path: string): string; // 不存在返回 ""
	clear(): void;
	size(): number;
}
```

实现细节：

- 移除 embed 块：按行扫描状态机或正则处理以 ```` ```embed ```` 开头的 fenced block，直到匹配结束 ```` ``` ````；不要误删普通 ```` ``` ```` 代码块。
- 保留 Markdown 文本内容本身即可（无需去标点/分词；搜索是子串匹配）；折叠连续空白；`toLowerCase()`。
- `update` 接收的是正文（调用方负责去掉 frontmatter），`extractSearchableBody` 也会再折叠/截断；传入空正文会删除/存空串（`get` 返回 ""）。
- `rename` 若 oldPath 不存在则 no-op；newPath 覆盖旧值。
- 纯函数便于 Node 单测。

## 3. `BookmarkItem` 与搜索匹配

### 3.1 `src/bookmark-data.ts`

`BookmarkItem` 增加可选字段：

```ts
/** Lowercased searchable note body text, filled asynchronously by BookmarkView. */
bodyText?: string;
```

- `loadBookmarks()` 不读取文件正文（保持同步、快速），可不设置或设置为 `undefined`；现有测试 helper 无需大改。
- `searchHaystack` 负责 `item.bodyText ?? ""`。

### 3.2 `src/search-query.ts`

扩展 `ParsedSearchQuery`：

```ts
bodyTerms: string[];          // content:foo 正向正文词（小写）
excludedBodyTerms: string[];  // -content:foo
```

- `emptyQuery()` 初始化两个空数组。
- `parseSearchQuery` 的 `switch (key)` 增加 `case "content":`：
  - 值去首尾空白、转小写；空值忽略；
  - 根据 `negated` push 到 `excludedBodyTerms` / `bodyTerms`；
  - 支持引号值 `content:"two words"`（现有 tokenizer 已保留引号内空格并去掉引号；注意 `token.quotedContent` 分支只针对整个 token 以引号开头，`content:"..."` 仍会进入操作符解析）。
  - 未知 `foo:bar` 仍按普通文本处理（保持现状）。
- `searchHaystack(item)`：
  ```ts
  return `${item.title} ${item.domain} ${item.url} ${item.tags.join(" ")} ${item.description} ${item.bodyText ?? ""}`;
  ```
- `matchesSearchQuery(item, query)`：
  - 现有 `textTerms` / `excludedTextTerms` 对扩展后的 haystack 匹配（普通词自然覆盖正文）；
  - 新增正文检查：
    ```ts
    const body = (item.bodyText ?? "").toLowerCase();
    for (const term of query.bodyTerms) if (!body.includes(term)) return false;
    for (const term of query.excludedBodyTerms) if (body.includes(term)) return false;
    ```
  - 其他 tags/domain/type/folder/flags 逻辑不变。
- 更新 `search-query` 相关注释与测试；现有所有搜索语法测试必须继续通过。

## 4. `BookmarkView` 全文索引生命周期

### 4.1 字段

```ts
private readonly fullTextIndex = new FullTextIndex();
private fullTextReady = false;
private fullTextBuilding: Promise<void> | null = null;
private fullTextBuildGeneration = 0;
```

### 4.2 读取与填充

新增私有辅助：

```ts
private applyFullTextToItems(): void {
	for (const item of this.items) {
		item.bodyText = this.fullTextIndex.get(item.file.path);
	}
}

private async indexFile(file: TFile): Promise<string> {
	try {
		const content = await this.app.vault.cachedRead(file);
		const info = getFrontMatterInfo(content);
		const body = content.slice(info.contentStart);
		return extractSearchableBody(body);
	} catch {
		return "";
	}
}
```

- `loadBookmarks()` 末尾调用 `this.applyFullTextToItems()`，保证重建工具栏/网格时已有索引文本立即附着到新的 `BookmarkItem` 对象上。
- `onOpen()` 启动 `void this.ensureFullTextIndex()`，并在现有 vault 事件之外注册：
  - `this.registerEvent(this.app.vault.on("modify", (file) => { if (this.isUnderRoot(file.path) && file instanceof TFile) void this.updateFullTextFile(file); }))`
  - create/delete/rename 已有事件会触发 `refreshData()`；同时在事件回调里增量维护索引：
    - create / modify → `updateFullTextFile(file)`；
    - delete → `fullTextIndex.remove(file.path)`；
    - rename → `fullTextIndex.rename(oldPath, file.path)`（若新路径是 markdown 且 under root 则重新索引；旧路径 remove）。
  - 注意避免重复事件导致重复读取/渲染；可在事件处理里调用 `this.refreshData()` 已有逻辑之外，仅做索引更新 + `applyFullTextToItems()`；`refreshData()` 会重新 load items 并自动应用索引。
- `ensureFullTextIndex()`：

```ts
private async ensureFullTextIndex(): Promise<void> {
	if (this.fullTextReady) return;
	if (this.fullTextBuilding) return this.fullTextBuilding;
	const generation = ++this.fullTextBuildGeneration;
	const files = this.items.map((item) => item.file);
	this.fullTextBuilding = (async () => {
		const next = new FullTextIndex();
		// 并发读取（vault.cachedRead 是 Obsidian 缓存读取，移动端安全）
		await Promise.all(
			files.map(async (file) => {
				next.update(file.path, await this.indexFile(file));
			}),
		);
		if (generation !== this.fullTextBuildGeneration) return; // 已被更新的重建取代
		this.fullTextIndex.clear();
		for (const file of files) {
			const text = next.get(file.path);
			if (text) this.fullTextIndex.update(file.path, text); // 或提供 setText 方法避免重复解析
		}
		this.fullTextReady = true;
		this.applyFullTextToItems();
		// 索引完成前输入过搜索词：刷新结果以包含正文命中
		if (this.search.trim()) this.renderGrid();
	})();
	try {
		await this.fullTextBuilding;
	} finally {
		this.fullTextBuilding = null;
	}
}
```

  - 为避免二次 `extractSearchableBody`，`FullTextIndex` 可提供 `setText(path, searchableText)` 内部方法（或让 `next` 直接作为新索引：`this.fullTextIndex = next`，需字段非 readonly；建议字段非 readonly 或提供 `replace(other)` 方法）。实施时选择简单实现，保证纯函数/索引可测。
- `updateFullTextFile(file)`：
  ```ts
  private async updateFullTextFile(file: TFile): Promise<void> {
    const text = await this.indexFile(file);
    this.fullTextIndex.update(file.path, text); // update 接收正文；若已 extract 则用 setText
    this.applyFullTextToItems();
    if (this.search.trim()) this.renderGrid();
  }
  ```
  实现时统一：`FullTextIndex.updateFromMarkdown(path, body)` vs `setSearchableText(path, text)`，避免重复/歧义；在方案实现中固定一种 API（推荐 `update(path, body)` 做 extract，`setText` 用于构建合并）。
- 错误容错：单文件读取失败忽略该文件（bodyText 为空），不影响其他书签；不记录敏感内容。
- 重建时机：切换根目录/打开面板时 `rebuild()` 会重新 `loadBookmarks`；若根目录变化或 `fullTextReady` 已但文件集合变化较大，可重置 `fullTextReady=false` 并重新 `ensureFullTextIndex()`（简单做法：`rebuild()` 里若当前根目录变化或每次 `onOpen` 首次构建；vault create/delete/rename 增量已覆盖常规变化）。注意 `rebuild()` 会因筛选/排序/布局切换频繁调用，**不要每次 rebuild 都全量重建索引**；仅在 `onOpen()` 和根目录变化时全量构建，其余用增量维护。
- 隐藏/搜索无关：索引包含隐藏书签正文，但结果仍受 `matchesFilters` 的 hidden 过滤控制。

## 5. UI / i18n

- 无需新增设置项；搜索框 title/aria 提示更新为包含 `content:` 示例：
  - 新 key：
    - `Search syntax: tag:foo domain:example.com type:article folder:Work/Sub content:"exact phrase" is:favorite -word`
    - 中文：`搜索语法：tag:标签 domain:example.com type:article folder:办公/视频处理 content:"精确短语" is:favorite -排除词`
  - 若现有搜索提示 key 已存在（搜索语法方案已加），更新该 key 的文案并同步中文，避免重复 key。
- 可选：索引构建期间可在搜索框 `title` 或占位符显示 `Indexing note text…`（非必须，不阻塞使用；若不做则无需额外 i18n）。
- 无新增命令/菜单；全文搜索就是现有搜索框能力。

## 6. 测试计划

### 6.1 新增 `test/fulltext.test.ts`

- `extractSearchableBody`：
  - 移除 ```` ```embed ... ``` ```` 块，保留块外正文/Notes/Highlights；
  - 保留普通 ```` ```js ... ``` ```` 代码块内容；
  - 折叠换行/多空白、转小写、trim；
  - 超过 `MAX_INDEXED_CHARS` 截断；
  - 空字符串/只有 embed 块返回 ""。
- `FullTextIndex`：
  - `update/get/remove/rename/clear/size` 行为正确；
  - rename 旧路径不存在 no-op；覆盖已有目标路径；
  - 更新同一路径替换文本；remove 后 get 返回 ""。

### 6.2 扩展 `test/search-query.test.ts`

- 普通词/引号短语匹配 `item.bodyText`（元数据不含但正文含 → true；`-term` 排除正文匹配）；
- `content:foo` 只匹配正文，元数据含 `foo` 但正文不含 → false；`content:"two words"`；`-content:foo` 排除；
- `content:` 与 `tag:`/`domain:`/`type:`/`is:` 组合 AND；
- `content:` 空值忽略；未知 `foo:bar` 仍为普通文本；
- 无 `bodyText`（undefined）时行为与之前一致；
- 现有全部搜索语法用例保持通过。

### 6.3 扩展 `test/bookmark-view.test.ts`

- `makeItem` 可传 `bodyText`；`matchesFilters` 使用 `search: "keyword"` 能匹配正文（如果 matchesFilters 通过 searchHaystack 自动包含 bodyText，应通过现有路径自动生效，补一条用例）；
- 隐藏过滤与全文搜索组合仍正确。

### 6.4 手动验收

1. 在书签笔记 `## Notes` 或 `## Highlights` 里写一个独特词（如 `zebracross`），确认标题/描述/标签都不含该词；在面板搜索 `zebracross` 能找到该书签。
2. 搜索 `content:zebracross` 只命中正文含该词的书签；`content:"two words"` 精确短语生效；`-content:zebracross` 排除。
3. 修改该笔记正文后无需刷新/重开面板，搜索结果自动更新；重命名/删除/新建笔记后索引正确更新。
4. 搜索普通词仍能匹配标题/域名/URL/标签/描述；与 tag/domain/type/folder/is 等操作符及工具栏筛选叠加正常；隐藏书签不会因正文命中而绕过 Hidden 过滤。
5. 在 388+ 书签下打开面板索引构建无明显卡顿；移动端 `vault.cachedRead` 正常；`tsc -noEmit -skipLibCheck`、`npm test`、lint、`npm run build` 通过。

## 7. 非目标

- 不持久化索引文件、不做倒排索引/分词库/中文分词/模糊拼写/正则；使用内存 Map + 子串匹配（当前 388+ 规模足够，未来可替换 `FullTextIndex` 内部实现）。
- 不做全文搜索高亮片段/预览面板；不做 `has:highlight` / `has:notes` 操作符（可作为后续增强）。
- 不改变 Agent API/MCP `list_bookmarks` 的 `query` 语义（本方案只改书签面板搜索；若以后需要 API 全文搜索再统一）。
- 不搜索 frontmatter 自定义字段、不索引二进制附件/封面图片；不做 AI 语义搜索。
