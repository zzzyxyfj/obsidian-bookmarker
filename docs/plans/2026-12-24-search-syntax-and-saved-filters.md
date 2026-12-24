# 方案：搜索语法与保存筛选

- 状态：待实施
- 日期：2026-12-24
- 目标：给书签面板现有的搜索框增加 Raindrop 风格的搜索操作符（标签、域名、类型、分类、收藏/失效/隐藏等），并支持把当前搜索 + 筛选条件保存为命名筛选预设，随时应用或删除。
- 依赖：当前 `src/bookmark-view.ts` 的搜索/筛选状态、工具栏、`matchesFilters()`；如“列表视图 / Headlines 视图”方案已实施，本方案与其兼容，不改动其渲染逻辑。

## 0. 一页结论

现状：搜索框只做“按空白拆词，全部词都出现在 haystack 中”的 AND 子串匹配；筛选器是工具栏里离散的下拉框/芯片（文件夹、类型、标签、收藏、失效、隐藏）。没有操作符语法，也不能保存组合条件。

本方案：

1. 新增纯函数解析模块 `src/search-query.ts`：
   - 保留现有普通文本搜索行为（空白分词，AND，大小写不敏感，子串匹配）；
   - 支持引号短语、否定 `-`、操作符 `tag:` / `#tag` / `domain:` / `type:` / `folder:` / `is:`；
   - 未识别的 `key:value` 自动当普通文本，保证直接搜 URL（`https://...`）不被打断；
   - 不抛异常：未闭合引号、空操作符值、孤立 `-` 都有确定行为。
2. `matchesFilters()` 改用解析后的查询对象；现有 `BookmarkFilterOptions` 字段保持不变，工具栏筛选器与搜索语法是 AND 关系。
3. 新增 `savedFilters` 设置与工具栏“已保存的筛选”下拉：
   - 保存当前搜索 + 所有筛选控件状态为命名预设（同名覆盖）；
   - 选择预设立即应用并刷新工具栏和结果；
   - 支持删除当前匹配到的预设；应用带“隐藏”的预设时遵守现有 Hidden 密码锁。
4. 纯逻辑可单元测试；不依赖 Obsidian UI 也能测解析/匹配/预设管理。

## 1. 搜索语法规格

### 1.1 词法规则

- 按空白分隔 token，**双引号 `"..."` 内的空白不拆词**；引号本身从值中去掉。
- 引号内支持 `\"` 和 `\\` 转义；未闭合引号自动延续到输入末尾（不报错）。
- token 开头（引号或操作符之前）的 `-` 表示否定（排除匹配）。单独的 `-` 忽略。
- 引号开头的 token 始终当普通文本短语，不当作操作符（即使内容含 `:`）。
- 操作符匹配不区分大小写；值去掉首尾空白。
- 空值操作符（如 `tag:`、`domain:`、`is:`）忽略，不产生任何约束。
- **未知操作符**（`foo:bar`、`https://...`）整体当普通文本 term，不再二次拆分。
- 支持 `key:"带 空格 的值"` 形式：因为分词保留引号内空白，`tag:"bug bounty"` 解析为一个 token `tag:bug bounty`，值为 `bug bounty`。

### 1.2 支持的操作符

| 写法 | 含义 | 匹配规则 |
|---|---|---|
| `word` / `"two words"` | 普通文本 / 短语 | `haystack(item)`（标题、域名、URL、标签、描述，保持现有定义不变）转小写后子串包含；多个正词之间为 AND |
| `-word` / `-"two words"` | 文本否定 | 上述 haystack 不包含该词 |
| `tag:foo` 或 `#foo` | 精确标签 | 书签 `tags` 中存在大小写不敏感相等的标签；`tag:#foo` 自动剥掉前导 `#` |
| `-tag:foo` / `-#foo` | 否定标签 | 不存在该标签 |
| `domain:example.com` | 精确域名 | 查询值先规范化：小写、去 `www.`；如包含 `://` 则用 `URL()` 取 hostname 再规范化；与 `item.domain` 同样规范化后相等 |
| `-domain:...` | 否定域名 | 不相等 |
| `type:article` | 内容类型 | `item.type.toLowerCase() === value.toLowerCase()`；未知类型自然无匹配 |
| `-type:article` | 否定类型 | 不相等 |
| `folder:办公/视频处理` 或 `folder:"办公/视频处理"` | 精确文件夹 | `item.folder.toLowerCase() === value.toLowerCase()`（相对根目录的完整路径，非祖先/子树；子树用分类导航） |
| `-folder:...` | 否定文件夹 | 不相等 |
| `is:favorite` | 收藏 | `item.favorite === true` |
| `is:broken` | 失效 | `item.broken === true` |
| `is:hidden` | 隐藏 | `item.hidden === true`（**显式写 `is:hidden` 时可以匹配隐藏书签，即使工具栏 Hidden 开关未开**；不含 `is:hidden` 时保持原有的 hidden 过滤逻辑） |
| `is:uncategorized` | 未分类 | `item.folder === ""` |
| `-is:favorite` 等 | 否定标志 | 对应条件不成立 |

- 未知 `is:` 值（如 `is:read`）当普通文本 term，避免语法猜错；`flag` 值支持大小写不敏感。
- 多个同类操作符为 AND（如 `tag:ai tag:rust` 需同时有两者；`domain:a.com domain:b.com` 无匹配，符合自然预期）。
- 空搜索仍匹配所有书签（与现状一致）。
- 与工具栏既有筛选（`folderFilter`、`tagFilter`、`domainFilter`、`typeFilter`、`favoritesOnly`、`brokenOnly`、`showHidden`、`searchScope`/`activeCategory`）全部 AND。

### 1.3 Hidden 过滤与 `is:hidden` 的顺序

`matchesFilters()` 当前第一行是 `if (item.hidden && !opts.showHidden) return false;`。改为先解析查询：

```ts
const query = parseSearchQuery(opts.search);
const explicitHidden = query.flags.hidden === true;
if (item.hidden && !opts.showHidden && !explicitHidden) return false;
```

然后其余过滤 + `matchesSearchQuery(item, query)`。这样：

- 普通搜索、`tag:foo` 等不会意外把隐藏书签翻出来；
- 显式 `is:hidden` 可以得到隐藏书签；
- `is:hidden` 与 `showHidden=false` 同时存在时，`is:hidden` 自身在 `matchesSearchQuery` 里要求 `item.hidden === true`，因此只显示隐藏条目；
- `-is:hidden` 在 `showHidden=true` 时排除隐藏条目，在 `showHidden=false` 时结果本来就不含隐藏。

## 2. 新模块：`src/search-query.ts`

不要依赖 Obsidian API（纯 TypeScript，便于单元测试）。导出：

```ts
export interface ParsedSearchQuery {
	/** 普通文本/短语，全部需要匹配（小写） */
	textTerms: string[];
	excludedTextTerms: string[];
	tags: string[];
	excludedTags: string[];
	domains: string[];
	excludedDomains: string[];
	types: string[];
	excludedTypes: string[];
	folders: string[];
	excludedFolders: string[];
	flags: {
		favorite: boolean;
		broken: boolean;
		hidden: boolean;
		uncategorized: boolean;
	};
	excludedFlags: {
		favorite: boolean;
		broken: boolean;
		hidden: boolean;
		uncategorized: boolean;
	};
}

export function parseSearchQuery(raw: string): ParsedSearchQuery;

/** 只检查查询自身的条件；hidden 可见性由 matchesFilters 统一先处理。 */
export function matchesSearchQuery(item: BookmarkItem, query: ParsedSearchQuery): boolean;

/** 复用当前 haystack 定义：title + domain + url + tags + description */
export function searchHaystack(item: BookmarkItem): string;
```

实现注意：

- `parseSearchQuery` 对非字符串输入容错；用字符扫描而不是正则拆分，正确处理引号转义、操作符值内空格。
- `matchesSearchQuery` 对所有正/负集合做 AND；标签大小写不敏感；域名 `normalizeDomain`（小写、去 `www.`、必要时解析 URL host）；folder/type 小写比较；文本 term 已小写，与 `searchHaystack(item).toLowerCase()` 做 `includes`。
- `src/bookmark-view.ts` 删除本地旧 `haystack()` 或改为调用/复用的 `searchHaystack`；确保现有 `matchesFilters` 测试仍通过。
- 不要把解析结果缓存成模块级全局，避免不同 `BookmarkFilterOptions.search` 串味（388 条量级逐条解析足够；如未来要优化可在 `filtered()` 预解析一次，但保持 `matchesFilters(item, opts)` 对外行为不变）。

## 3. 工具栏 UI：搜索提示

`src/bookmark-view.ts` 的 `renderToolbar()`：

- 搜索输入框继续使用现有类 `bookmarker-search`，placeholder 可保持 `Search bookmarks…`；
- 增加 `title` / `aria-label` 提示语法（新增 i18n key）：
  - `Search syntax: tag:foo domain:example.com type:article folder:Work/Sub is:favorite -word`
  - 中文：`搜索语法：tag:标签 domain:example.com type:article folder:办公/视频处理 is:favorite -排除词`
- 保持现有 `this.search = searchInput.value.toLowerCase().trim()`（或统一为 trim 后由解析器小写；但不要改变现有 plain text 大小写不敏感行为）。解析器本身需对大小写不敏感。

## 4. 保存筛选

### 4.1 数据模型（`src/settings.ts`）

```ts
export interface SavedFilter {
	id: string;
	name: string;
	search: string;
	folderFilter: string;
	tagFilter: string;
	domainFilter: string;
	typeFilter: string;
	favoritesOnly: boolean;
	brokenOnly: boolean;
	showHidden: boolean;
}
```

`BookmarkerSettings` 增加：

```ts
savedFilters: SavedFilter[];
```

`DEFAULT_SETTINGS` 增加 `savedFilters: []`。

不保存 `activeCategory`、`searchScope`、`viewMode`、`displayMode`、排序方式：保存筛选只保存“搜索词 + 筛选控件”，应用时保留用户当前所在分类和搜索范围；这样同一筛选在“某个分类内”与“全部书签”都能复用。

### 4.2 纯逻辑模块（建议新建 `src/saved-filters.ts`）

便于单测、避免 UI 耦合：

```ts
export type FilterSnapshot = Omit<SavedFilter, "id" | "name">;

export function newSavedFilterId(): string;
export function normalizeSavedFilters(raw: unknown): SavedFilter[];
export function snapshotMatches(filter: SavedFilter, snapshot: FilterSnapshot): boolean;
export function upsertSavedFilter(
	filters: SavedFilter[],
	name: string,
	snapshot: FilterSnapshot,
	idFactory?: () => string,
): SavedFilter[];
```

规则：

- `normalizeSavedFilters`：忽略非对象/无 `id` 或 `name` 的条目；字符串字段缺失/非字符串用 `""`；布尔字段用 `Boolean(...)`；重复 id 丢弃后者；保证返回新数组。`loadSettings` 合并默认值即可，若需要对损坏的 `data.json` 做清洗，可在 `BookmarkerPlugin.loadSettings()` 里对 `settings.savedFilters` 调一次 `normalizeSavedFilters`（纯函数）。
- `snapshotMatches`：比较 `search/folderFilter/tagFilter/domainFilter/typeFilter`（字符串精确比较，来自同一状态）和 `favoritesOnly/brokenOnly/showHidden`，不比较 `id/name`。
- `upsertSavedFilter`：名称去首尾空白；若已有同名（大小写不敏感）条目，原地更新其 snapshot 并保留 id；否则追加新条目。空名称不写入。
- `newSavedFilterId`：优先 `crypto.randomUUID()`（可用时），否则 `filter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`。

### 4.3 工具栏下拉与交互

在 `renderToolbar()` 中（位置建议紧邻搜索框或类型筛选之后，不要影响现有控件顺序/行为）增加：

```ts
const savedSel = toolbar.createEl("select", {
	cls: "bookmarker-saved-filter-select",
	attr: { "aria-label": t("Saved filters") },
});
savedSel.createEl("option", { value: "", text: t("Saved filters…") });
for (const filter of this.plugin.settings.savedFilters) {
	savedSel.createEl("option", { value: filter.id, text: filter.name });
}
savedSel.createEl("option", { value: "__save__", text: t("Save current filter…") });
```

- 当前状态与某个已保存预设完全一致时（用 `snapshotMatches` 找第一个匹配），`savedSel.value = matching.id`，并额外显示一个选项 `value="__delete__"`，文案 `Delete saved filter`；否则 `value=""`。**不需要**额外的 `activeSavedFilterId` 会话状态：每次重建工具栏时根据当前筛选状态推导匹配预设，这样用户手动改任何筛选/搜索词后自动不再高亮旧预设，语义自然。
- `change` 事件：
  1. `value === "__save__"`：
     - 打开已有 `TextPromptModal`（来自分类功能，`src/text-prompt-modal.ts`）：
       - title：`Save current filter`
       - placeholder：`Filter name`
       - onSubmit：`upsertSavedFilter(settings.savedFilters, name, currentSnapshot())`，`await plugin.saveSettings()`，`this.rebuild()`；
     - 如果用户取消弹窗，`rebuild()` 或把 `savedSel.value` 还原为 `""` 即可。
  2. `value === "__delete__"`：找到当前匹配预设（或按当前 snapshot 匹配的 filter）从 `savedFilters` 移除，`await saveSettings()`，`this.rebuild()`；可 `new Notice(t("Saved filter deleted."))`（可选）。
  3. 其他非空 id：在 `savedFilters` 中按 id 查找并 `applySavedFilter(filter)`。
  4. 空字符串：无操作，重置 `savedSel.value = ""`。
- 保存后如果同名覆盖，下拉选中项自动显示该名称（因为当前状态匹配其 snapshot）。
- 删除选项只在当前状态匹配到已保存预设时出现；不会显示“删除任意预设”的管理器（本方案不做完整设置页管理器）。

### 4.4 快照与应用

在 `BookmarkView` 增加：

```ts
private filterSnapshot(): FilterSnapshot {
	return {
		search: this.search,
		folderFilter: this.folderFilter,
		tagFilter: this.tagFilter,
		domainFilter: this.domainFilter,
		typeFilter: this.typeFilter,
		favoritesOnly: this.favoritesOnly,
		brokenOnly: this.brokenOnly,
		showHidden: this.showHidden,
	};
}
```

`applySavedFilter(filter)`：

1. 如果 `filter.showHidden === true`，且当前存在 `hiddenLockHash`、本次会话尚未 `hiddenUnlocked`：
   - 弹出已有 `PasswordPromptModal` 验证密码（逻辑与“Hidden”芯片点击一致，可抽共享 helper `requestUnlockHidden(onSuccess)` 避免重复）；
   - 密码错误则 `Notice("Incorrect password.")` 并中止，不应用该预设；验证失败/异常按现有提示处理；
   - 验证成功设置 `hiddenUnlocked = true` 后继续。
2. 依次赋值：`search`、`folderFilter`、`tagFilter`、`domainFilter`、`typeFilter`、`favoritesOnly`、`brokenOnly`、`showHidden`。
3. **保留** `activeCategory`、`searchScope`、`viewMode`、`displayMode`、`tree` 展开状态；不修改 `relatedTo`（如当前在 related 模式，筛选继续作用于相关候选，行为与手动改筛选一致）。
4. `this.rebuild()` 重绘工具栏（下拉自动回显匹配预设、搜索框显示新词、文件夹/类型下拉和芯片状态同步）与结果网格；树形侧栏模式下同时刷新主区域。

## 5. i18n（`src/i18n.ts`）

新增并同时提供简体中文（`test/i18n.test.ts` 会检查）：

| English key | 简体中文 |
|---|---|
| `Search syntax: tag:foo domain:example.com type:article folder:Work/Sub is:favorite -word` | `搜索语法：tag:标签 domain:example.com type:article folder:办公/视频处理 is:favorite -排除词` |
| `Saved filters` | `已保存的筛选` |
| `Saved filters…` | `已保存的筛选…` |
| `Save current filter` | `保存当前筛选` |
| `Save current filter…` | `保存当前筛选…` |
| `Filter name` | `筛选名称` |
| `Delete saved filter` | `删除已保存的筛选` |
| `Saved filter deleted.` | `已删除保存的筛选。` |

复用已有 key：`Save`、`Cancel`、`Incorrect password.`、`Could not verify password.`、`Search bookmarks…` 等。

## 6. 文件清单

- 新增：`src/search-query.ts`
- 新增：`src/saved-filters.ts`
- 修改：`src/bookmark-view.ts`（`matchesFilters`、`renderToolbar`、快照/应用/解锁辅助）
- 修改：`src/settings.ts`（`SavedFilter`、`savedFilters` 默认值）
- 修改：`src/main.ts`（仅当需要清洗 `savedFilters` 时在 `loadSettings` 调用 `normalizeSavedFilters`；否则可不改）
- 修改：`src/i18n.ts`
- 新增：`test/search-query.test.ts`
- 新增：`test/saved-filters.test.ts`
- 扩展：`test/bookmark-view.test.ts`（如补充 hidden/查询交互用例）

## 7. 测试计划

### 7.1 `test/search-query.test.ts`

覆盖：

- 普通词 AND、大小写不敏感、原有行为；haystack 范围（title/domain/url/tags/description）。
- 引号短语 `"bug bounty"`；多个短语 AND；`-"..."` 否定。
- `tag:foo`、`#foo`、`tag:#foo`、`tag:"bug bounty"`；多 tag AND；否定 tag。
- `domain:example.com` 对 `www.example.com` 生效；`domain:https://www.Example.com/path` 规范化；否定。
- `type:article`、`type:"video"`、未知类型；否定。
- `folder:办公/视频处理` 大小写不敏感精确匹配；不匹配父级/子级；`folder:"带 空格/路径"`；否定。
- `is:favorite`、`is:broken`、`is:hidden`、`is:uncategorized` 及否定；`is:unknown` 作为普通文本处理。
- 未知前缀 `foo:bar`、`https://example.com/path` 不误判成操作符。
- 未闭合引号、空操作符 `tag:`、孤立 `-`、空白输入不抛错且行为确定。
- `matchesFilters` 集成：
  - `showHidden=false` + 普通搜索不返回 hidden；
  - `showHidden=false` + `is:hidden` 返回 hidden；
  - `is:hidden` 与 `is:favorite`、`tag:`、工具栏筛选组合 AND；
  - 现有 `matchesFilters` 所有旧用例（搜索、域、文件夹、类型、tag、hidden、category scope、related）全部继续通过。

### 7.2 `test/saved-filters.test.ts`

- `normalizeSavedFilters` 丢弃损坏条目、填默认字段、去重 id。
- `snapshotMatches` 忽略 id/name，逐字段比较；任一字段不同返回 false。
- `upsertSavedFilter` 追加新条目、同名（大小写不敏感）覆盖保留 id、空名拒绝、使用注入 idFactory 保证可预测。
- 可选：工具栏初始状态推导逻辑已由 `snapshotMatches` 覆盖（无需 DOM 测试）。

### 7.3 运行命令

- `node node_modules/typescript/bin/tsc -noEmit -skipLibCheck`（Windows 可直接用 node 调 tsc）
- `node node_modules/typescript/bin/tsc -p tsconfig.test.json` + Node test runner（或 `cmd /c "npm test"`）
- `node node_modules/eslint/bin/eslint.js ...`
- `cmd /c "npm run build"`

## 8. 手工验收清单

1. 普通搜索行为与之前完全一致：`deep learning` 仍然按两个词 AND 子串匹配。
2. 输入 `tag:ai`、`domain:github.com`、`type:video`、`folder:"办公/视频处理"`、`is:favorite`、`is:broken`、`is:hidden`、`is:uncategorized` 均正确过滤；与工具栏文件夹/类型/标签/收藏/隐藏芯片叠加时是 AND。
3. 输入 `https://example.com` 或 `foo:bar` 不被当作操作符；`-"exact phrase"`、`-tag:spam` 正确排除。
4. `is:hidden` 在 Hidden 开关关闭时也能显示隐藏书签；普通搜索仍隐藏隐藏书签；`showHidden=true` + `-is:hidden` 排除隐藏书签。
5. 设置搜索词 + 文件夹/标签/域名/类型下拉 + 收藏/失效/隐藏芯片后，从下拉选“保存当前筛选…”，命名保存；下拉回显该名称；重新加载 Obsidian 后预设仍在；选择同名再次保存会覆盖。
6. 选择已保存预设：搜索框文字、所有筛选控件和结果卡片/列表/标题列表同步更新；当前分类与搜索范围保持不变；切到另一个分类后应用同一预设仍作用于当前分类。
7. 手动修改任一筛选或搜索词后，下拉不再高亮旧预设（推导匹配失效）；把状态改回原组合后再次匹配显示。
8. 带 `showHidden: true` 的预设：Hidden 锁开启且未解锁时，应用会要求输入密码；取消/输错不应用；正确解锁后显示隐藏项；无锁时直接应用。
9. 树形侧栏模式、卡片分类钻取模式、相关书签模式、列表/Headlines 模式下都正常；工具栏控件不换行错位严重。
10. 中英文界面新文案齐全，无未翻译 key。

## 9. 非目标

- 不做设置页内的完整筛选预设管理器（只做工具栏下拉的保存/应用/删除当前匹配项）。
- 不做保存排序方式、展示布局、当前分类/搜索范围到预设。
- 不改 Agent API/MCP `list_bookmarks` 的 `query` 语义（本方案仅改书签面板搜索框；后续需要时再统一）。
- 不支持 OR、正则表达式、模糊拼写、日期范围、全文索引；不引入新依赖。
