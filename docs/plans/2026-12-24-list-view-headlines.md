# 方案：列表视图 / Headlines 视图

- 状态：待实施
- 日期：2026-12-24
- 目标：为书签面板增加 `列表` 和 `Headlines（标题列表）` 两种书签展示方式，保留现有卡片视图为默认；不改动书签笔记格式与保存逻辑。

## 0. 一页结论

当前书签面板的条目区域只有卡片网格（`src/bookmark-view.ts` 的 `renderCard()`），适合看图，但不适合快速扫大量书签。参照 Raindrop 的 List / Headlines 视图，新增一个全局展示模式设置：

```ts
displayMode: "cards" | "list" | "headlines" // 默认 "cards"
```

- **卡片（cards）**：现有行为完全不变。
- **列表（list）**：纵向行布局，每行包含复选框、小封面缩略图、标题、域名/类型/失效/隐藏徽标、描述摘要、标签、收藏星标。
- **标题列表（headlines）**：紧凑单行文本列表，无封面、无描述、无标签，仅保留复选框、标题、域名/徽标、收藏星标，便于高速扫描大量条目。
- 两种新视图完全复用现有数据、搜索、筛选、排序、选择、批量操作、右键菜单、收藏切换、隐藏/失效显示、卡片打开笔记、树形分类侧栏和分类卡片视图。
- 展示模式是全局设置（不是每个分类单独配置），同时提供设置页下拉框和书签面板工具栏快速切换；通过 `plugin.saveSettings()` 持久化。
- 默认仍是 `cards`，不改变现有用户的行为。

## 1. 用户体验

### 1.1 切换入口

1. **设置页**：设置 → Bookmarker → **预览 / Preview** 分组（或“仓库布局”分组，实施时选一处并保持一致）新增：
   - 名称：`Bookmark layout` / `书签布局`
   - 说明：`How bookmarks are displayed: cards, list, or compact headlines.` /
     `书签的显示方式：卡片、列表或紧凑标题列表。`
   - 下拉选项：
     - `cards` → `Cards` / `卡片`
     - `list` → `List` / `列表`
     - `headlines` → `Headlines` / `标题列表`
   - 切换后持久化，并立即刷新所有已打开的书签面板（不关闭、不重置当前分类、筛选和搜索）。
2. **书签面板工具栏**：在工具栏（卡片大小下拉框附近）新增同样三个选项的 `Bookmark layout` 下拉框（`select`，class 如 `bookmarker-layout-select`）。
   - 修改后写入设置并保存，然后 `this.rebuild()` 立即重绘。
   - 处于 `list` / `headlines` 时，现有 **卡片大小** 下拉框隐藏（`bookmarker-hidden`），因为它只对卡片生效；切回 `cards` 时重新显示。
   - 树形分类侧栏模式使用同一个 `renderToolbar(containerEl)`，因此树形模式下同样可以切换。

### 1.2 列表视图（List）

每行是横向布局，建议 DOM（顺序从左到右）：

```html
<div class="bookmarker-list-row">
  <input type="checkbox" class="bookmarker-list-select" />
  <div class="bookmarker-list-cover">
    <img src="..." loading="lazy" />  <!-- 或无图占位文字 -->
  </div>
  <div class="bookmarker-list-body">
    <div class="bookmarker-list-title">标题（最多 2 行）</div>
    <div class="bookmarker-list-meta">
      <span class="bookmarker-list-domain">example.com</span>
      <span class="bookmarker-list-badge">类型：文章</span> <!-- type !== link 时 -->
      <span class="bookmarker-list-badge bookmarker-list-badge--broken">失效</span>
      <span class="bookmarker-list-badge bookmarker-list-badge--hidden">已隐藏</span>
    </div>
    <div class="bookmarker-list-desc">描述摘要（有 description 时显示，最多 2 行）</div>
    <div class="bookmarker-list-tags">最多 4 个标签 chip</div>
  </div>
  <span class="bookmarker-list-star">★ 或 ☆</span>
</div>
```

- 封面复用 `resolveCover(this.app, item.image, item.file.path)`（与 `renderCard()` 一致）：
  - `source.kind !== "none"` → `<img src={source.src} loading="lazy">`；
  - 无封面 / 失效 wikilink → 占位区域显示 `Missing cover` / `No cover` / `item.domain` 的简短文字。
- 标签最多显示 `MAX_CARD_TAGS`（4）个，复用 `bookmarker-tag-chip` 样式但保持单行或裁剪，避免行高失控。
- 隐藏书签被显示时整行降低透明度并显示 `已隐藏` 徽标；失效书签显示 `失效` 徽标；类型 `type !== "link"` 显示本地化类型名 `t(item.type)`。
- 复选框、星标、点击行打开笔记、右键卡片菜单（`showCardMenu`）行为与卡片一致。

### 1.3 标题列表视图（Headlines）

更紧凑的单行列表：

```html
<div class="bookmarker-headline-row">
  <input type="checkbox" class="bookmarker-headline-select" />
  <div class="bookmarker-headline-title">标题（单行省略）</div>
  <div class="bookmarker-headline-meta">
    <span class="bookmarker-headline-domain">example.com</span>
    <!-- 失效/隐藏/类型徽标，紧凑显示 -->
  </div>
  <span class="bookmarker-headline-star">★ 或 ☆</span>
</div>
```

- 不显示封面、描述、标签。
- 行高约 30–36px，适合在 388+ 书签里快速扫读。
- 交互（勾选、星标、点击打开、右键菜单）与列表视图完全一致。

### 1.4 与现有页面结构的关系

- 卡片 / 列表 / 标题列表只改变条目区域的渲染，不影响：
  - 分类卡片落地页（`viewMode === "categories"`）与分类编辑；
  - 树形分类侧栏（`categoryViewMode === "tree"`）；
  - 顶部工具栏其他控件（搜索、文件夹/类型/标签筛选、收藏/失效/隐藏芯片、全选/取消全选、移动/删除等）；
  - 相关书签、域筛选、排序、批量选择逻辑。
- 在树形侧栏模式与卡片分类钻取模式下，右侧条目区域都应遵循 `displayMode`。

## 2. 数据模型与设置

### 2.1 `src/settings.ts`

在 `BookmarkerSettings` 增加：

```ts
/** How bookmark items are displayed in the board: cards, list, or compact headlines. */
displayMode: "cards" | "list" | "headlines";
```

在 `DEFAULT_SETTINGS` 增加：

```ts
displayMode: "cards",
```

无需修改 `persistedSettings()`；`saveSettings()` 会自动保存该字段。旧版 `data.json` 没有该字段时由 `loadSettings()` 的 `Object.assign({}, DEFAULT_SETTINGS, raw ?? {})` 自动补为 `"cards"`，不需要迁移。

### 2.2 运行时校验

在 `BookmarkView` 增加私有辅助方法，避免手动改坏 `data.json` 时异常：

```ts
private displayMode(): "cards" | "list" | "headlines" {
	const mode = this.plugin.settings.displayMode;
	return mode === "list" || mode === "headlines" ? mode : "cards";
}
```

可将其抽成导出的纯函数（如 `normalizeDisplayMode(value: unknown)`）以便单元测试。

## 3. 代码改动点

### 3.1 `src/main.ts`

增加一个方法供设置页切换布局时刷新已打开的面板：

```ts
/** Redraw open bookmark boards after the item layout setting changes. */
refreshBookmarkLayout(): void {
	for (const leaf of this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)) {
		if (leaf.view instanceof BookmarkView) leaf.view.refreshDisplayMode();
	}
}
```

不要复用现有的 `refreshCategoryLayout()`，因为它会把 `viewMode` 重置为 `"categories"`，会丢失用户当前所在分类/筛选状态。新方法应：

```ts
refreshDisplayMode(): void {
	this.rebuild();
}
```

`rebuild()` 会保留 `activeCategory`、`searchScope`、各类筛选、搜索词和树形模式当前节点（只清空临时勾选集合，和现有手动刷新行为一致）。

### 3.2 `src/settings.ts` 设置界面

在合适的设置分组中增加 `Bookmark layout` 下拉框；`onChange`：

```ts
const next = value === "list" || value === "headlines" ? value : "cards";
this.plugin.settings.displayMode = next;
await this.plugin.saveSettings();
this.plugin.refreshBookmarkLayout();
```

### 3.3 `src/bookmark-view.ts`

#### 3.3.1 条目容器 class

当前在 `rebuild()` 和 `renderTreeMain()` 中分别创建 `<div class="bookmarker-grid">`。抽成统一方法，例如：

```ts
private itemsContainerClass(): string {
	switch (this.displayMode()) {
		case "list":
			return "bookmarker-list";
		case "headlines":
			return "bookmarker-headlines";
		default:
			return "bookmarker-grid";
	}
}
```

两处创建 `this.gridEl` 时改用 `this.itemsContainerClass()`。只有 `displayMode() === "cards"` 时才调用 `this.applyCardSize()`（或保持调用也无害，但语义上应仅卡片模式设置卡片尺寸 CSS 变量）。`refreshData()` 中的重绘沿用相同容器和 `renderGrid()`。

#### 3.3.2 `renderGrid()` 分派

当前：

```ts
for (const item of items) this.renderCard(item);
```

改为：

```ts
const mode = this.displayMode();
for (const item of items) {
	if (mode === "list") this.renderListRow(item);
	else if (mode === "headlines") this.renderHeadlineRow(item);
	else this.renderCard(item);
}
```

空状态文案、`this.countEl`、批量按钮显示逻辑保持不变。`renderGrid()` 开头仍调用 `this.renderSubcategories()`（只在卡片分类钻取模式有 container，其他模式是 null/no-op）。

#### 3.3.3 抽取共享交互 helper

为避免卡片/列表/标题列表三处重复逻辑，从 `renderCard()` 抽出并复用：

- `private bindSelectCheckbox(input: HTMLInputElement, item: BookmarkItem, cls?)`  
  行为：设置 `input.checked = this.selected.has(item.file.path)`；点击阻止冒泡；`change` 更新 `this.selected` 后调用 `this.renderGrid()`。
- `private bindStarToggle(star: HTMLElement, item: BookmarkItem)`  
  行为：现有星标逻辑原样保留（`busy` 防重入，`processFrontMatter` 设置/删除 `favorite`，成功后更新 `item.favorite` 并 `renderGrid()`，失败 Notice，`finally busy=false`）。
- `private bindOpenAndMenu(el: HTMLElement, item: BookmarkItem)`  
  行为：`click` → `this.app.workspace.getLeaf(false).openFile(item.file)`；`contextmenu` → `event.preventDefault(); this.showCardMenu(event, item)`。
- 可选：`private renderItemMetaBadges(parent, item)` 在列表/标题列表复用类型/失效/隐藏徽标逻辑。

更新 `renderCard()` 改用这些 helper 时保持现有 DOM 结构、class、样式顺序不变，避免卡片视觉回归。

#### 3.3.4 新增 `renderListRow(item)`

按 1.2 的结构创建元素：

- 外层 `div.bookmarker-list-row`，若 `item.hidden && this.showHidden` 加 `bookmarker-list-row--hidden`。
- 复选框：`input type=checkbox` class `bookmarker-list-select`，`aria-label=t("Select bookmark")`，调用 `bindSelectCheckbox()`。
- 封面：`div.bookmarker-list-cover`，逻辑与 `renderCard()` 相同（`resolveCover` + `img` 或占位文字 `t("Missing cover")` / `t("No cover")` / `item.domain`）。
- 主体 `div.bookmarker-list-body`：
  - `div.bookmarker-list-title` → `item.title`
  - `div.bookmarker-list-meta` → 域名；`item.type && item.type !== "link"` 时 `t(item.type)`；`item.broken` 时 `t("broken")`；`item.hidden && this.showHidden` 时 `t("hidden")`
  - 有 `item.description` 时 `div.bookmarker-list-desc` → `item.description`
  - 有 `item.tags.length` 时 `div.bookmarker-list-tags`，显示 `item.tags.slice(0, MAX_CARD_TAGS)` 个 `span.bookmarker-tag-chip`
- 星标：`span.bookmarker-list-star`，文本 `item.favorite ? "★" : "☆"`，收藏时加 `bookmarker-card-star-on`（或新共享 class），调用 `bindStarToggle()`。
- 调用 `bindOpenAndMenu(row, item)`。

#### 3.3.5 新增 `renderHeadlineRow(item)`

按 1.3 的结构创建：

- 外层 `div.bookmarker-headline-row`，隐藏时加 `bookmarker-headline-row--hidden`。
- 复选框 `input.bookmarker-headline-select`（`bindSelectCheckbox`）。
- 标题 `div.bookmarker-headline-title` → `item.title`。
- 元信息 `div.bookmarker-headline-meta` → 域名 + 类型/失效/隐藏徽标（紧凑、单行省略）。
- 星标 `span.bookmarker-headline-star`（`bindStarToggle`）。
- `bindOpenAndMenu(row, item)`。

#### 3.3.6 工具栏布局切换

在 `renderToolbar(containerEl)` 中：

- 在卡片大小 `sizeSel` 附近创建 `select.bookmarker-layout-select`：
  ```ts
  const layoutSel = toolbar.createEl("select", { cls: "bookmarker-layout-select" });
  layoutSel.createEl("option", { value: "cards", text: t("Cards") });
  layoutSel.createEl("option", { value: "list", text: t("List") });
  layoutSel.createEl("option", { value: "headlines", text: t("Headlines") });
  layoutSel.value = this.displayMode();
  layoutSel.addEventListener("change", () => {
    const value = layoutSel.value;
    this.plugin.settings.displayMode =
      value === "list" || value === "headlines" ? value : "cards";
    void this.plugin.saveSettings();
    this.rebuild();
  });
  ```
- 卡片大小 `sizeSel` 在 `this.displayMode() !== "cards"` 时加 `bookmarker-hidden`。
- 保留排序、标题来源、刷新、总数等现有控件与顺序。

### 3.4 `styles.css`

新增（放在现有 `.bookmarker-grid` / `.bookmarker-card` 相关样式附近，不改动现有卡片样式）：

```css
/* --- List view & Headlines view --- */
.bookmarker-list,
.bookmarker-headlines {
	display: flex;
	flex-direction: column;
	gap: var(--size-2-2);
}

.bookmarker-list-row {
	display: grid;
	grid-template-columns: auto 96px minmax(0, 1fr) auto;
	align-items: center;
	gap: var(--size-4-2);
	padding: var(--size-2-3);
	border: 1px solid var(--background-modifier-border);
	border-radius: var(--radius-m);
	background: var(--background-secondary);
	cursor: pointer;
	transition: border-color 0.1s ease;
}

.bookmarker-list-row:hover {
	border-color: var(--interactive-accent);
}

.bookmarker-list-row--hidden {
	opacity: 0.45;
}

.bookmarker-list-cover {
	width: 96px;
	height: 64px;
	overflow: hidden;
	border-radius: var(--radius-s);
	background: var(--background-primary);
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	text-align: center;
}

.bookmarker-list-cover img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.bookmarker-list-body {
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: var(--size-2-1);
}

.bookmarker-list-title {
	font-weight: var(--font-semibold);
	line-height: 1.3;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
}

.bookmarker-list-meta {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--size-2-1);
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	min-width: 0;
}

.bookmarker-list-domain {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.bookmarker-list-badge {
	padding: 1px 6px;
	border-radius: var(--radius-s);
	background: var(--background-modifier-hover);
	font-size: var(--font-ui-smaller);
	text-transform: uppercase;
}

.bookmarker-list-badge--broken {
	background: var(--text-error);
	color: #fff;
}

.bookmarker-list-badge--hidden {
	background: var(--background-modifier-cover);
	color: var(--text-muted);
}

.bookmarker-list-desc {
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	line-height: 1.35;
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
}

.bookmarker-list-tags {
	display: flex;
	flex-wrap: wrap;
	gap: var(--size-2-1);
	overflow: hidden;
}

.bookmarker-list-star,
.bookmarker-headline-star {
	cursor: pointer;
	color: var(--text-muted);
	font-size: 18px;
	line-height: 1;
}

.bookmarker-list-star.bookmarker-card-star-on,
.bookmarker-headline-star.bookmarker-card-star-on {
	color: var(--color-yellow, gold);
}

.bookmarker-list-select,
.bookmarker-headline-select {
	margin: 0;
}

/* Headlines: dense single-line rows */
.bookmarker-headline-row {
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto auto;
	align-items: center;
	gap: var(--size-2-3);
	padding: var(--size-2-1) var(--size-2-3);
	border-bottom: 1px solid var(--background-modifier-border);
	cursor: pointer;
}

.bookmarker-headline-row:hover {
	background: var(--background-modifier-hover);
}

.bookmarker-headline-row--hidden {
	opacity: 0.45;
}

.bookmarker-headline-title {
	font-size: var(--font-ui-small);
	font-weight: var(--font-semibold);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.bookmarker-headline-meta {
	display: flex;
	align-items: center;
	gap: var(--size-2-1);
	max-width: 35%;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	overflow: hidden;
	white-space: nowrap;
}

@media (max-width: 640px) {
	.bookmarker-list-row {
		grid-template-columns: auto 56px minmax(0, 1fr) auto;
		gap: var(--size-2-2);
	}

	.bookmarker-list-cover {
		width: 56px;
		height: 40px;
	}

	.bookmarker-list-desc {
		-webkit-line-clamp: 1;
	}

	.bookmarker-headline-meta {
		max-width: 40%;
	}
}
```

要点：
- 不要复用 `.bookmarker-card-select` / `.bookmarker-card-star` 的绝对定位样式到列表/标题行，新增 `-list-*` / `-headline-*` class。
- 收藏星标亮色可直接复用现有 `.bookmarker-card-star-on` class（它只定义颜色），或抽取为共享 class；保持与卡片一致。
- 所有样式使用 Obsidian 主题变量，维持浅色/深色与移动端兼容。

### 3.5 `src/i18n.ts`

为所有新增 `t()` key 同时增加英文 key 与简体中文翻译（`test/i18n.test.ts` 会强制检查）：

```ts
"Bookmark layout": "书签布局",
"How bookmarks are displayed: cards, list, or compact headlines.":
	"书签的显示方式：卡片、列表或紧凑标题列表。",
"Cards": "卡片",
"List": "列表",
"Headlines": "标题列表",
```

已有 key 直接复用：`Select bookmark`、`Missing cover`、`No cover`、`broken`、`hidden`、`No matches.`、`No bookmarks yet.`、`Select all`、`Select none`、`Hide selected` 等。

## 4. 测试

### 4.1 自动测试

- `test/i18n.test.ts` 会自动验证所有新增 `t()` key 都有中文翻译和匹配的占位符；确保通过。
- 建议增加一个纯函数测试（可放到新文件 `test/display-mode.test.ts` 或 `test/bookmark-view.test.ts`）：
  - 导出 `normalizeDisplayMode(value: unknown): "cards" | "list" | "headlines"`；
  - 验证 `"list"` / `"headlines"` / `"cards"` 返回自身；
  - 验证 `undefined` / 非法值 / 空串回退 `"cards"`。
- 运行：
  - `tsc -noEmit -skipLibCheck`
  - `npm test`
  - `npm run lint`
  - `npm run build`

### 4.2 手工验收清单

1. 升级后默认仍是卡片视图，旧书签、旧设置不受影响。
2. 工具栏切到 **列表**：
   - 行内显示封面缩略图、标题、域名、徽标、描述、标签、复选框、星标；
   - 无封面 / wikilink 缺失 / 本地封面显示正确；
   - 点击行打开笔记；右键打开现有卡片菜单；
   - 点击星标切换 `favorite`；点击复选框后批量按钮可用；
   - 搜索、筛选、排序、分类卡片、树形分类侧栏全部正常；
   - 卡片大小下拉框隐藏。
3. 切到 **标题列表**：
   - 无封面/描述/标签，单行紧凑；标题过长省略；
   - 所有交互与列表一致；移动端窄屏可用。
4. 设置页下拉框与工具栏下拉框同步；切换后刷新所有已打开书签面板、保留当前分类和筛选；重启 Obsidian 后保持上次选择。
5. 树形侧栏模式（`categoryViewMode = "tree"`）下三种展示模式都工作正常；侧栏节点选择、右键菜单、计数正常。
6. 明暗主题、桌面与窄屏布局无明显错位。

## 5. 非目标 / 不做什么

- 不做每个分类独立布局设置（Raindrop 的 per-collection layout 留待以后；本方案是全局 `displayMode`）。
- 不做 Masonry/Moodboard/看板列拖拽。
- 不改变 Markdown 笔记格式、frontmatter、封面下载/GC、元数据缓存逻辑。
- 不引入任何运行时 npm 依赖；不引入 Node/Electron 模块；保持移动端安全（CLAUDE.md 约束）。
- 不修改 Raindrop 导入、分类树数据模型、Agent API 协议。
