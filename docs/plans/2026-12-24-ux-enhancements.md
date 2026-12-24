# 方案：体验增强三件套（每分类布局/排序、标签补全与最近标签、分类树全部展开/折叠）

- 状态：待实施
- 日期：2026-12-24
- 目标：在不改变现有数据格式和移动端安全约束的前提下，增加三项日常使用体验：
  1. 每个分类独立的布局（卡片/列表/Headlines + 卡片尺寸）与排序设置，可继承全局默认；
  2. 添加/替换标签输入框的智能补全与最近使用标签；
  3. 树形分类侧栏一键展开全部分类 / 折叠全部分类。
- 前置依赖：当前工作区中已实现的树形分类侧栏、分类右键菜单、列表/Headlines 视图、搜索与保存筛选等改动。工作区可能同时有其他会话在修改 `bookmark-view.ts`、`settings.ts`、`i18n.ts`、`bookmark-data.ts`、`styles.css` 等文件；实施时必须先读最新文件内容，保留所有已有未提交改动，只做局部精确修改，不回退或覆盖他人代码。

## 0. 一页结论

- `settings.categoryPreferences: Record<string, { displayMode?; sortMode?; cardSize? }>` 按分类完整路径保存覆盖值；`activeCategory === null`（全部书签/全局）使用全局设置，`activeCategory` 为 `""`（未分类）或路径时优先使用该分类覆盖值，缺失字段继承全局。
- 工具栏的布局/排序/卡片尺寸下拉框：在具体分类内修改时写入该分类的覆盖值；在“全部书签”/全局视图修改时仍改全局设置；分类右键菜单新增 `Layout & sort…` 弹窗可编辑或重置该分类覆盖。
- 新增纯逻辑模块 `src/tag-suggest.ts` + 可复用下拉组件 `src/tag-suggest-input.ts`，接入 `ReviewModal`、`RegenerateTagsModal`、`ManageTagModal` 的标签输入框：空输入显示“最近使用”，输入时显示匹配候选，支持键盘上下/回车/点击。
- 树形侧栏在虚拟行下方增加 `Expand all` / `Collapse all` 按钮，一键展开/折叠当前所有具名分类；复用现有 `expandedTree` 状态与 `renderTreeSidebar()`。

## 1. 功能一：每个分类独立布局与排序

### 1.1 数据模型（`src/settings.ts`）

新增类型与设置字段：

```ts
export interface CategoryLayoutPreference {
	/** 覆盖全局展示模式；未设置则继承 settings.displayMode。 */
	displayMode?: "cards" | "list" | "headlines";
	/** 覆盖全局排序；未设置则继承 settings.sortMode。 */
	sortMode?: "added" | "modified" | "az" | "za";
	/** 覆盖全局卡片尺寸；未设置则继承 settings.cardSize。 */
	cardSize?: "small" | "medium" | "large";
}
```

`BookmarkerSettings` 增加：

```ts
/** Per-category overrides keyed by folder path relative to root ("" = Uncategorized). */
categoryPreferences: Record<string, CategoryLayoutPreference>;
```

`DEFAULT_SETTINGS` 增加 `categoryPreferences: {}`。旧 `data.json` 缺失该字段时自动补空对象，无需迁移；`persistedSettings()` 会自动保存。

### 1.2 纯逻辑模块 `src/category-prefs.ts`

导出（便于单测）：

```ts
export interface LayoutDefaults {
	displayMode: "cards" | "list" | "headlines";
	sortMode: "added" | "modified" | "az" | "za";
	cardSize: "small" | "medium" | "large";
}

/** 清洗单个覆盖对象，丢弃非法值，返回仅含合法字段的新对象。 */
export function normalizeCategoryPreference(raw: unknown): CategoryLayoutPreference;

/** 计算某个分类的有效设置：activeCategory 为 null 时直接用全局默认，否则按字段合并覆盖。 */
export function effectiveLayout(
	preferences: Record<string, CategoryLayoutPreference>,
	category: string | null,
	defaults: LayoutDefaults,
): LayoutDefaults;

/** 重命名/移动分类时重写 categoryPreferences 的键（与 categoryStyles 的处理一致）。 */
export function remapCategoryPreferenceKeys(
	preferences: Record<string, CategoryLayoutPreference>,
	oldPrefix: string,
	newPrefix: string,
): Record<string, CategoryLayoutPreference>;

/** 删除分类时清理该分类及其所有子分类的覆盖键。 */
export function removeCategoryPreferenceKeys(
	preferences: Record<string, CategoryLayoutPreference>,
	prefix: string,
): Record<string, CategoryLayoutPreference>;
```

规则：

- `effectiveLayout`：`category === null` → 返回 defaults；`category === ""` 是合法键（未分类）；否则 `{...defaults, ...preferences[category]}`（忽略 undefined 字段）。
- `remapCategoryPreferenceKeys` / `removeCategoryPreferenceKeys`：与现有 `remapCategoryPath` 逻辑一致（`path === oldPrefix` 或 `path.startsWith(oldPrefix + "/")`）；`oldPrefix === ""` 不处理（未分类不会重命名）。
- 仅保留合法枚举值；`normalizeCategoryPreference` 对损坏字段丢弃而不是整条报错。

### 1.3 `BookmarkView` 集成

- 新增辅助方法：
  ```ts
  private layoutDefaults(): LayoutDefaults {
    return {
      displayMode: normalizeDisplayMode(this.plugin.settings.displayMode),
      sortMode: this.plugin.settings.sortMode,
      cardSize: this.plugin.settings.cardSize,
    };
  }
  private effectiveLayout(): LayoutDefaults {
    return effectiveLayout(
      this.plugin.settings.categoryPreferences ?? {},
      this.activeCategory,
      this.layoutDefaults(),
    );
  }
  ```
- 替换现有全局读取：
  - `displayMode()`（列表/Headlines/卡片判断）→ 使用 `effectiveLayout().displayMode`；
  - `sortItems()` 中 `switch (this.plugin.settings.sortMode)` → `this.effectiveLayout().sortMode`；
  - `sizeVars()` 中 `this.plugin.settings.cardSize` → `this.effectiveLayout().cardSize`。
- 工具栏 `renderToolbar()` 中的三个下拉框（布局、排序、卡片尺寸）：
  - 显示当前 `effectiveLayout()` 对应的值；
  - `onChange` 写入：
    ```ts
    private setCategoryPreference<K extends keyof CategoryLayoutPreference>(
      key: K,
      value: CategoryLayoutPreference[K] | undefined,
    ): void {
      if (this.activeCategory === null) {
        // 全局视图：更新全局默认设置（保持现有行为）
        if (key === "displayMode") this.plugin.settings.displayMode = value as ...;
        // ... sortMode / cardSize 同理
      } else {
        const prefs = this.plugin.settings.categoryPreferences;
        const current = { ...(prefs[this.activeCategory] ?? {}) };
        if (value === undefined) delete current[key];
        else current[key] = value;
        if (Object.keys(current).length === 0) delete prefs[this.activeCategory];
        else prefs[this.activeCategory] = current;
      }
      void this.plugin.saveSettings();
    }
    ```
    实现时按现有三个 onChange 的具体行为分别更新（布局/排序变化后 `rebuild()` 或 `renderGrid()`；卡片尺寸变化 `applyCardSize()`）；注意布局变化可能改变容器 class，需 `rebuild()`。
  - 建议在分类内修改工具栏选择时保存为该分类覆盖；若要恢复继承全局，通过分类菜单的 `Layout & sort…` 弹窗重置（或工具栏无法表达“继承”，这是可接受的）。
- 分类右键菜单 `showCategoryMenu()` 在 `Change icon / color` 附近新增 `Layout & sort…`（图标 `sliders-horizontal`），点击打开 `CategoryLayoutModal`（见 1.4）。
- 重命名/删除集成：
  - `rewriteCategoryPaths(oldPath, newPath)` 中同时 `settings.categoryPreferences = remapCategoryPreferenceKeys(settings.categoryPreferences ?? {}, oldPath, newPath)`；
  - `deleteCategory(path)` 中同时 `settings.categoryPreferences = removeCategoryPreferenceKeys(settings.categoryPreferences ?? {}, path)`；
  - 如果分类管理增强方案实现了合并分类，合并后源分类的 `categoryPreferences` 键应被删除（或按源→目标合并策略处理；至少不能残留旧路径键）；实施时阅读当时 `bookmark-view.ts` 实际方法并保持一致。
- 切换分类（`selectTreeCategory` / `filterByCategory` / 点击分类卡片）后 `rebuild()` 会按新分类有效设置渲染；无需额外保存。

### 1.4 `CategoryLayoutModal`（可放 `src/category-layout-modal.ts`）

- 构造：`new CategoryLayoutModal(app, { category: string; preference: CategoryLayoutPreference; defaults: LayoutDefaults; onSave: (pref: CategoryLayoutPreference) => void }).open()`。
- UI：
  - 标题：`Layout & sort — {category}`（分类路径或 `Uncategorized`）
  - 说明：`Override the global defaults for this category.`
  - 下拉 1 `Layout`：`Use global default` / `Cards` / `List` / `Headlines`
  - 下拉 2 `Sort`：`Use global default` / `Added` / `Modified` / `A → Z` / `Z → A`
  - 下拉 3 `Card size`：`Use global default` / `Small cards` / `Medium cards` / `Large cards`
  - 按钮：`Save`（CTA）、`Reset to global`（清除该分类全部覆盖并关闭）、`Cancel`
- 保存：仅把非 `undefined` 字段写入 `settings.categoryPreferences[category]`；全空则删除该 key；`saveSettings()` 后 `rebuild()`。
- 可复用现有 `Setting.addDropdown` 风格；所有文案走 `t()`。

## 2. 功能二：标签智能补全与最近使用标签

### 2.1 纯逻辑 `src/tag-suggest.ts`

```ts
export interface TagSuggestion {
	tag: string;      // 展示大小写
	count: number;    // 出现次数
}

export interface TagStats {
	/** 大小写不敏感去重后的全部标签及出现次数，按 count 降序、名称升序。 */
	all: TagSuggestion[];
	/** 最近使用的标签名（去重，按最近使用时间从新到旧，最多 12 个）。 */
	recent: string[];
}

/** 从书签列表统计标签使用次数与最近使用顺序。 */
export function collectTagStats(
	items: Pick<BookmarkItem, "tags" | "modified">[],
): TagStats;

/** 根据输入过滤候选；exclude 为当前已选标签（大小写不敏感排除）。 */
export function suggestTags(
	query: string,
	stats: TagStats,
	exclude: string[],
	limit?: number,
): { recent: string[]; matching: TagSuggestion[] };
```

规则：

- `all`：标签按小写归并计数，展示名取首次出现或出现次数最多的原始大小写（约定：保留首次出现的大小写，若同小写已有则计数 +1）；按 `count` 降序、再按 `tag.localeCompare` 升序。
- `recent`：把 `items` 按 `modified` 降序排序，按顺序遍历其 `tags`，大小写不敏感去重，取前 12 个（如果 `modified` 相同保持原顺序）。`modified` 缺失按 0 处理。
- `suggestTags`：
  - `query` trim 小写；`exclude` 小写集合；
  - `recent`：从 `stats.recent` 中过滤未排除且（query 为空或 `tag.toLowerCase().includes(query)`），最多 `limit` 个；
  - `matching`：从 `stats.all` 中过滤未排除、且包含 query（或 query 为空时取 top），排除已出现在 `recent` 中的项，最多 `limit` 个；
  - 空 query 时最近标签优先展示，其余按热度；默认 `limit = 8`。
- 纯函数，无 Obsidian 依赖，便于单测。

### 2.2 可复用下拉组件 `src/tag-suggest-input.ts`

导出函数：

```ts
export interface TagSuggestOptions {
	/** 返回当前应展示的候选（recent + matching），由调用方用 suggestTags 计算。 */
	getSuggestions: (query: string) => { recent: string[]; matching: string[] };
	/** 选择候选时回调（通常提交该标签并清空输入）。 */
	onPick: (tag: string) => void;
}

/** 在已有 input 上挂载下拉建议；返回清理函数（Modal onClose 时可调用）。 */
export function attachTagSuggestions(
	inputEl: HTMLInputElement,
	opts: TagSuggestOptions,
): () => void;
```

行为：

- 在 `inputEl.parentElement` 上添加 `bookmarker-tag-suggest-host`（CSS `position: relative`）；创建 `div.bookmarker-tag-suggestions`（`role="listbox"`），位于输入框下方。
- `focus` / `input` 时刷新；`query` 为空时仍展示“最近使用”分组（如果有）。
- 分组标题 `Recent tags` / `最近使用` 与 `Suggestions` / `建议`；每条候选为可点击项，显示标签名（可显示次数，如 `tag (3)` 可选，保持简洁）。
- 键盘：`ArrowDown` / `ArrowUp` 移动高亮；`Enter` 若当前有高亮项则选择高亮项并阻止默认（否则保留调用方原有 Enter 提交行为）；`Escape` 关闭；`Tab` 关闭。
- 点击候选用 `mousedown`/`click` 阻止失焦，调用 `opts.onPick(tag)` 并隐藏；输入框失焦（延迟或 `blur` 检查）隐藏；`onClose` 时移除 DOM 和事件监听。
- 无候选时不显示空下拉；不引入第三方库；移动端可点击。

### 2.3 接入三个标签输入位置

1. **`ReviewModal`（`src/review-modal.ts`）**
   - `ReviewInput` 增加 `recentTags?: string[]`（或 `tagStats?: TagStats`）。
   - `capture.ts` 的 `reviewDraft()` / `captureBookmark()` 计算 `collectTagStats(loadBookmarks(app, settings))` 并传入（或只传 `stats.recent`/候选标签；为少改接口可传 `tagStats`）。如 capture 不方便引入 `loadBookmarks`，也可在 `ReviewModal.onOpen` 中通过传入的 `recentTags` + `taxonomy.tags` 构造最小 `TagStats`（`all` 用 taxonomy 标签 count 1，`recent` 用传入）。优先保持 `ReviewModal` 只依赖传入数据，避免 UI 层读盘。
   - Add tag 输入框挂载 `attachTagSuggestions`：`getSuggestions` 使用 `suggestTags(query, stats, this.result.tags)`；`onPick(tag)` 复用现有 `commit` 逻辑（去 `#`、去重、push、`renderTags()`、清空输入）。
   - 保存 `cleanup` 并在 `onClose()` 调用。
2. **`RegenerateTagsModal`（`src/regenerate-tags-modal.ts`）**
   - 构造参数增加 `stats?: TagStats`（或 `candidates` + `recentTags`）；`bookmark-view.ts` 调用处传入 `collectTagStats(this.items)`。
   - 输入框挂载 `attachTagSuggestions`，`exclude` 用 `this.tags`；`onPick(tag)` 添加标签并 `renderTags()`、清空输入。
   - 无传入 stats 时降级为空候选（不报错）。
3. **`ManageTagModal`（`src/manage-tag-modal.ts`）**
   - `ManageTagOptions` 增加 `suggestions?: TagStats`（或 `candidates: TagSuggestion[]` / `recentTags`）；`bookmark-view.ts` 调用处传入 `collectTagStats(this.items)`。
   - Replace with 输入框挂载建议（排除当前 `this.opts.tag`）；`onPick(tag)` 设置 `this.replacement = tag`、更新 `text.setValue(tag)`、启用 replace 按钮。
   - 无传入候选时降级为空候选。

### 2.4 样式（`styles.css`）

```css
.bookmarker-tag-suggest-host { position: relative; }
.bookmarker-tag-suggestions {
	position: absolute;
	top: calc(100% + 4px);
	left: 0;
	right: 0;
	z-index: var(--layer-popover, 50);
	max-height: 240px;
	overflow-y: auto;
	padding: var(--size-2-1);
	border: 1px solid var(--background-modifier-border);
	border-radius: var(--radius-m);
	background: var(--background-primary);
	box-shadow: var(--shadow-s);
}
.bookmarker-tag-suggestion-group {
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	padding: var(--size-2-1) var(--size-2-2);
}
.bookmarker-tag-suggestion {
	padding: var(--size-2-1) var(--size-2-2);
	border-radius: var(--radius-s);
	cursor: pointer;
	font-size: var(--font-ui-small);
}
.bookmarker-tag-suggestion:hover,
.bookmarker-tag-suggestion.is-active {
	background: var(--background-modifier-hover);
}
```

- 输入框所在 `Setting` 的 controlEl 宽度下正常定位；确保不遮挡模态按钮过多（最大高度可滚动）。

## 3. 功能三：树形分类一键展开/折叠全部

### 3.1 纯辅助 `src/bookmark-data.ts`

新增导出：

```ts
/** 返回树中所有含子分类的节点 path，供“展开全部”使用。 */
export function collectExpandableCategoryPaths(tree: CategoryNode[]): string[];
```

递归收集 `node.children.length > 0` 的 `node.path`（含嵌套）。便于单测。

### 3.2 `BookmarkView` 集成

- `renderTreeSidebar()` 在虚拟行（All bookmarks / Uncategorized）之后、分隔线/具名分类之前，若存在任何含子分类的节点（`collectExpandableCategoryPaths(tree).length > 0`），渲染一行操作按钮：
  ```html
  <div class="bookmarker-tree-actions">
    <button class="bookmarker-tree-action">Expand all</button>
    <button class="bookmarker-tree-action">Collapse all</button>
  </div>
  ```
- 行为：
  - `Expand all`：`for (const path of collectExpandableCategoryPaths(tree)) this.expandedTree.add(path); this.renderTreeSidebar();`
  - `Collapse all`：`this.expandedTree.clear(); this.renderTreeSidebar();`
  - 按钮 `type="button"`，点击不触发分类选择；`renderTreeSidebar` 已保存/恢复 `scrollTop`，操作后滚动位置不跳。
- 样式：

```css
.bookmarker-tree-actions {
	display: flex;
	gap: var(--size-2-2);
	padding: var(--size-2-1) var(--size-2-3);
}
.bookmarker-tree-action {
	padding: 0;
	border: none;
	background: none;
	box-shadow: none;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	cursor: pointer;
}
.bookmarker-tree-action:hover {
	color: var(--text-normal);
	text-decoration: underline;
}
```

- 展开状态仍为当前视图会话内存（`expandedTree`），不持久化；新打开面板首次仍按 `ensureTreeExpanded` 默认全部展开（现有行为）。

## 4. i18n（`src/i18n.ts`）

新增英文 key + 简体中文（`test/i18n.test.ts` 强制覆盖）：

| English key | 简体中文 |
|---|---|
| `Layout & sort` | `布局与排序` |
| `Layout & sort…` | `布局与排序…` |
| `Layout & sort — {category}` | `布局与排序 — {category}` |
| `Override the global defaults for this category.` | `覆盖此分类的全局默认设置。` |
| `Use global default` | `使用全局默认` |
| `Layout` | `布局` |
| `Sort` | `排序` |
| `Card size` | `卡片尺寸` |
| `Reset to global` | `恢复全局默认` |
| `Recent tags` | `最近使用` |
| `Suggestions` | `建议` |
| `Expand all` | `展开全部` |
| `Collapse all` | `折叠全部` |

复用已有 key：`Cards` / `List` / `Headlines`、`Added` / `Modified` / `A → Z` / `Z → A`、`Small cards` / `Medium cards` / `Large cards`、`Uncategorized`、`Save`、`Cancel`、`Add tag` 等。

## 5. 测试计划

### 5.1 `test/category-prefs.test.ts`

- `normalizeCategoryPreference`：合法值保留；非法 displayMode/sortMode/cardSize 丢弃；非对象/空值返回 `{}`。
- `effectiveLayout`：`category === null` 返回全局；空对象继承全局；单字段覆盖只改该字段；`category === ""` 使用未分类覆盖。
- `remapCategoryPreferenceKeys`：重命名父分类同步改自身和所有子分类键；不相关键不变；空 oldPrefix 不处理。
- `removeCategoryPreferenceKeys`：删除分类及子分类键，保留兄弟/父级键。

### 5.2 `test/tag-suggest.test.ts`

- `collectTagStats`：大小写不敏感合并计数；展示名保持首次出现大小写；按 count/名称排序；`recent` 按 modified 降序取标签并去重、最多 12。
- `suggestTags`：空 query 返回 recent + 热门；query 子串过滤大小写不敏感；排除已选标签（大小写不敏感）；recent 与 matching 不重复；limit 生效；无匹配返回空。

### 5.3 `test/bookmark-data.test.ts` 扩展

- `collectExpandableCategoryPaths`：只返回有子节点的 path（含多层嵌套）；叶子节点、未分类不返回；空树返回 `[]`。

### 5.4 手动验收

1. 树形侧栏选中分类 A → 工具栏切到列表视图/按标题排序/小卡片；切到分类 B 仍显示其原设置；切回 A 保持 A 的设置；选中“全部书签”使用全局默认；重启 Obsidian 后保持。
2. 分类右键 `Layout & sort…`：修改并保存生效；`Reset to global` 恢复继承全局；重命名/删除分类后无残留错误覆盖（按方案集成）。
3. ReviewModal 添加标签：聚焦空输入显示最近使用；输入 `ai` 显示匹配候选；点击/方向键+回车可选；已选标签不出现在建议中；手动输入回车仍能创建新标签。
4. RegenerateTagsModal 与 ManageTagModal 替换输入同样有补全；点击候选项正确填入/添加。
5. 树形侧栏点击 `Collapse all` 所有分类折叠（只剩虚拟行和顶层节点）；点击 `Expand all` 全部层级展开；操作不改变当前选中分类；窄屏/滚动位置正常。
6. `tsc -noEmit -skipLibCheck`、`npm test`、lint、`npm run build` 全部通过；i18n 中英文齐全。

## 6. 非目标

- 不做每个分类独立搜索词/筛选条件保存（已有“保存筛选”方案负责搜索+筛选）。
- 不持久化分类展开状态；不做拖拽调整分类（分类管理增强方案负责）。
- 不做标签模糊拼写纠错、同义词、AI 标签推荐（已有 classifier 负责 AI 建议）；只做本地标签补全与最近使用。
- 不引入新依赖；不改变书签笔记格式；保持移动端安全。
