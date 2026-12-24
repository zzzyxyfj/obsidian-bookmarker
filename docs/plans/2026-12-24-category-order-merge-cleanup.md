# 方案：分类管理增强（拖拽排序 / 移动层级 / 合并分类 / 清理空分类）

- 状态：待实施
- 日期：2026-12-24
- 目标：在现有嵌套分类、树形侧栏和分类右键菜单的基础上，补齐 Raindrop 式的分类整理能力：手动拖拽排序同级分类、拖拽或菜单调整分类层级、把两个分类合并、一键清理书签根目录下的空分类文件夹。
- 前置依赖：当前工作区中已实现的嵌套分类、树形侧栏（`categoryViewMode = "tree"`）以及“列表视图 / Headlines 视图”改动；本方案必须保留这些未提交改动。

## 0. 一页结论

现状：

- 分类是 `_bookmarks` 根目录下的真实文件夹（相对路径，如 `办公/视频处理`），`buildCategoryTree()` 每次按字母排序（`a.name.localeCompare(b.name)`），不受用户控制。
- 树形侧栏已有右键菜单：打开所有书签、创建嵌套集合、选择书签、重命名、更改图标/颜色、复制链接、删除；但还不能拖拽排序、移动层级、合并分类，也没有清理空文件夹的入口。
- 之前从扁平 Raindrop 导入留下的空文件夹，以及用户删空后的文件夹不会再出现在分类树里，但仍留在磁盘上。

本方案新增四件事：

1. **自定义同级排序**：设置新增 `categoryOrder: string[]`（默认 `[]`），树形侧栏、分类卡片首页/子分类卡片、顶部书签栏统一按该顺序显示；未指定的分类保持字母排序，“未分类”始终最后。
2. **树形侧栏拖拽**：支持同级拖拽排序，也支持把分类拖到另一个分类上（成为其子分类），或拖到目标行上/下边缘（成为目标同级的兄弟）。HTML5 拖拽在移动端不可用，因此右键菜单同步提供 **上移 / 下移 / 移动到…**，保证手机也能整理分类。
3. **合并分类**：右键 **合并到…** 选择目标分类（含“未分类”根目录），把源分类及其子分类中的全部文件递归合并到目标分类中（同名子文件夹递归合并、同名文件自动加序号），保留目标已有书签，最后移除空的源分类文件夹和过期设置。
4. **清理空分类**：新增命令面板命令和树形侧栏底部入口 **清理空分类**；递归扫描书签根目录下不含任何文件（含间接子文件夹）的文件夹，排除插件内部目录（`_assets`、用户配置的损坏链接文件夹），弹出确认后删除空文件夹并清理相关设置。

所有操作只基于 Obsidian Vault API 和 `app.fileManager.renameFile` / `vault.delete`，不改书签笔记的 frontmatter 和正文格式，不引入任何运行时依赖，保持移动端安全。

## 1. 用户体验

### 1.1 显示顺序

- 树形侧栏、分类卡片首页、进入分类后的子分类卡片、顶部书签栏都按 `categoryOrder` 排序。
- `categoryOrder` 按完整分类路径记录（例如 `["AI", "AI/AI-编程", "办公", "办公/视频处理"]`）；同一个父级下，出现在 `categoryOrder` 中的兄弟按数组中的相对顺序排，未出现的兄弟按当前字母顺序排在后面。
- 虚拟项“全部书签”“未分类”、以及 `buildCategoryTree()` 末尾的 `""`（未分类）永远保持固定位置，不参与拖拽排序。
- 旧设置没有 `categoryOrder` 时自动使用 `[]`，显示行为与现在完全一致（纯字母排序）。

### 1.2 树形侧栏拖拽

在 `renderTreeNode()` 渲染的具名分类行上启用 HTML5 拖拽（虚拟行“全部书签 / 未分类”不启用）：

- `row.setAttr("draggable", "true")`；`dragstart` 时把节点路径写入 `dataTransfer`（同时记录在视图字段 `draggingCategoryPath` 中，因为某些环境下 `dragover` 读不到 `dataTransfer` 数据），加入 `is-dragging` 样式。
- `dragover` 时按目标行矩形计算落点：
  - 上部 25% → `before`（插到目标行之前，成为目标同级的兄弟）；
  - 下部 25% → `after`（插到目标行之后，成为目标同级的兄弟）；
  - 中间 50% → `inside`（移动到目标分类内部，成为其子分类末尾）。
- 非法落点不显示高亮且不调用 `preventDefault()`：
  - 拖到自己；
  - `inside` 自己或自己的子分类；
  - `before` / `after` 计算出的目标父级是源分类自身或其后代。
- 合法落点时调用 `preventDefault()`，设置 `dataTransfer.dropEffect = "move"`，给当前行加 `bookmarker-drop-before` / `bookmarker-drop-after` / `bookmarker-drop-inside` 之一。`dragleave` / `dragend` 清理状态。
- `drop` 时根据落点执行移动（见 3.4）。整个操作期间若失败只弹出 Notice 并重绘，不破坏现有文件。

移动端 / 触屏没有 HTML5 拖拽，使用右键菜单等价操作（1.3）。

### 1.3 分类右键菜单新增项

在现有 `showCategoryMenu(event, node)` 中，在“创建嵌套集合”和分隔线之间新增：

1. **上移**（仅当同父级中前面还有具名兄弟时显示或启用）
2. **下移**（仅当同父级中后面还有具名兄弟时显示或启用）
3. **移动到…**（打开目标分类选择器，含“顶层”选项）
4. **合并到…**（打开目标分类选择器，不含源分类及其子孙；含“未分类”）

菜单顺序建议：

```text
打开所有书签
创建嵌套的集合
上移
下移
移动到…
合并到…
──────────
选择书签
重命名
更改图标 / 颜色
复制链接
──────────
删除
```

“上移 / 下移”只在同级具名兄弟中交换位置，不跨父级；“移动到…”选择同一个父级时也仅调整排序，选择其他父级时移动真实文件夹；“合并到…”语义见 1.4。

### 1.4 合并分类

- 选择 **合并到…** 后打开 `CategoryPickerModal`（`FuzzySuggestModal`），列出：
  - 第一项：`t("Uncategorized")`，值 `""`（表示书签根目录）；
  - 其余为当前分类树中所有**非空路径**分类，排除源分类本身及其所有后代（不能合并到自己或自己的子分类里）。
- 选择后弹出 `ConfirmModal`：
  - 标题：`Merge category`
  - 消息：`Merge "{source}" into "{target}"? {count} bookmark(s) will be moved, and the source category and its subcategories will be removed.`
  - `{count}` 为源分类文件夹子树中真实文件数量（包含隐藏书签和任何其它文件，不受当前搜索/隐藏筛选影响）；`{target}` 为 `""` 时显示 `t("Uncategorized")`。
- 确认后执行递归合并（见 3.5）：
  - 源文件夹直属文件移动到目标文件夹；目标已有同名文件时自动追加 ` 1`、` 2`… 后缀，绝不覆盖。
  - 源分类的子文件夹移动到目标下同名子文件夹；若目标下已有同名子文件夹则递归合并两者内容；若同名项是普通文件而非文件夹，则给源子文件夹取唯一名字后再移入。
  - 合并完成后删除源路径下已经变空的文件夹（包括被递归合并掉的子文件夹）。
  - 源分类的图标/颜色、createdCategories、categoryOrder、展开状态中被移除或重映射；目标分类的样式保持不变。若当前正停留在源分类或其子分类内，合并后把 `activeCategory` 指向目标分类（`""` 表示未分类）。
  - 成功后 Notice：`Merged {count} bookmark(s) into {target}.`（`{count}` 为实际移动的文件数）。
  - 失败时 Notice：`Merge failed: {msg}`，并 `rebuild()` 反映已经发生的部分移动。

### 1.5 清理空分类

空分类定义：书签根目录（`settings.rootFolder`）下，某个文件夹及其整个子树中**没有任何普通文件**（`TFile`，不区分是否书签笔记），也不包含插件内部目录。

- 内部目录不参与扫描也不删除：`internalFolderPaths(root, settings.brokenFolderName)` 返回的 `_assets` 目录和损坏链接文件夹（及其后代）。遇到内部目录时，其父目录不视为空（因为内部目录本身不是待清理对象，不能顺带删除它）。
- 扫描结果按“最大空子树”展示：如果 `A/B` 为空且 `A` 也没有任何文件，只把 `A` 作为待清理项；如果 `A` 里还有书签而 `A/B` 为空，则只包含 `A/B`。
- 入口：
  1. 命令面板：`Clean up empty categories` / `清理空分类`（加入 `COMMAND_IDS`，语言切换时自动重新注册）；没有打开的 BookmarkView 时先 `openBoard()` 再执行。
  2. 树形侧栏底部：当扫描到至少一个空分类时，在分类树下方显示一行低干扰文本按钮 `Clean up empty categories`；否则不显示。
- 点击后：
  - 没有空分类：Notice `No empty categories to clean up.`；
  - 有：`ConfirmModal` 标题 `Clean up empty categories`，消息 `Clean up {count} empty category(ies)?`，并在弹窗消息或紧随其后的说明中列出最多 8 个路径（超过时追加 `…`）；确认后逐个 `this.app.vault.delete(folder)` 删除（不进入系统回收站，因为里面没有任何文件；若删除前发现非空或失败则记录失败数）。
  - 清理成功后从 `createdCategories`、`categoryStyles`、`categoryOrder`、`expandedTree` 移除对应路径及其后代；若 `activeCategory` 指向被删除的空分类，重置为 `null` / `searchScope = "global"`。保存设置并 `rebuild()`。
  - Notice：`Removed {count} empty categories.`；部分失败时 `Cleanup failed: {msg}` 或 `{count} removals failed.`（可复用现有复数风格）。

## 2. 数据模型与设置

### 2.1 `src/settings.ts`

`BookmarkerSettings` 增加：

```ts
/** Manual sibling order for categories, keyed by full category path. */
categoryOrder: string[];
```

`DEFAULT_SETTINGS` 增加：

```ts
categoryOrder: [],
```

无需修改 `persistedSettings()`，旧版 `data.json` 由 `Object.assign({}, DEFAULT_SETTINGS, raw ?? {})` 补齐默认值。

### 2.2 `loadSettings()` 清洗

在 `src/main.ts` 的 `loadSettings()` 里（`hydrateRuntimeSecrets` 之前或之后均可）：

```ts
this.settings.categoryOrder = normalizeCategoryOrder(this.settings.categoryOrder);
```

`normalizeCategoryOrder` 是纯函数（见 3.1），保证损坏/手改的 `data.json` 不会造成异常。

## 3. 代码改动点

### 3.1 新模块：`src/category-ops.ts`

纯 TypeScript 逻辑，不直接依赖 Obsidian UI，便于单元测试。导出：

```ts
import type { CategoryNode } from "./bookmark-data";

export type CategoryDropPlacement = "before" | "after" | "inside";

/** 去首尾空白与多余斜杠，丢弃非字符串和空串，去重并保持首次出现的顺序；非数组输入返回 []。 */
export function normalizeCategoryOrder(raw: unknown): string[];

/** 父级完整路径；顶层分类返回 ""。 */
export function categoryParent(path: string): string;

/** 分类路径最后一段。 */
export function categoryLeaf(path: string): string;

/** `path` 是否等于 ancestor 或位于 ancestor 的子树中（ancestor 不应为空串）。 */
export function isCategoryWithin(path: string, ancestor: string): boolean;

/** 路径重映射：等于 oldPrefix 的替换成 newPrefix；oldPrefix/ 开头的保留后缀。 */
export function remapCategoryPath(path: string, oldPrefix: string, newPrefix: string): string;

/** 批量重映射排序数组并 normalize（去重）。 */
export function remapCategoryOrder(order: string[], oldPrefix: string, newPrefix: string): string[];

/** 删除被合并/删除/清理的分类路径及其后代，返回 normalize 后的新数组。 */
export function removeCategoryBranchFromOrder(order: string[], removedPrefix: string): string[];

/**
 * 把 movedPath 调整到同级 targetPath 的前/后，返回新的 categoryOrder。
 * siblingPaths 是当前父级下按显示顺序排列的全部具名兄弟完整路径。
 * 不修改入参；若路径不相干则返回 normalizeCategoryOrder(order)。
 */
export function reorderCategorySiblings(
  order: string[],
  siblingPaths: string[],
  movedPath: string,
  targetPath: string,
  placement: "before" | "after",
): string[];

/** 按落点计算移动后的父级完整路径（inside → targetPath；before/after → categoryParent(targetPath)）。 */
export function dropDestinationParent(
  sourcePath: string,
  targetPath: string,
  placement: CategoryDropPlacement,
): string;

/** 该拖放是否合法（排除自己、自己后代、以及 before/after 落入自己子树的情况）。 */
export function canDropCategory(
  sourcePath: string,
  targetPath: string,
  placement: CategoryDropPlacement,
): boolean;

/**
 * 按 categoryOrder 排序一棵树（原地修改每个节点的 children）。
 * 规则：
 * - ""（未分类）永远排在同级最后；
 * - 在 order 中有索引的兄弟按索引升序排在前面；
 * - 未出现在 order 中的兄弟排在已指定兄弟之后，按 name.localeCompare 升序；
 * - 递归处理所有层级。
 */
export function sortCategoryTreeByOrder(tree: CategoryNode[], order: string[]): void;
```

实现注意：

- `reorderCategorySiblings` 先验证 `movedPath`、`targetPath` 都在 `siblingPaths` 且不相等；把 `siblingPaths` 去掉 `movedPath` 后按 `targetPath` 位置插入（before 插到 target 下标，after 插到下标 + 1），然后把原 `order` 中属于这些兄弟的项移除，再按新的兄弟顺序追加到末尾；最后 `normalizeCategoryOrder`。由于排序只在兄弟之间比较相对索引，追加到末尾不会影响其他层级兄弟的相对顺序。
- `normalizeCategoryOrder` 去掉首尾 `/`，把 `\` 统一成 `/`，丢弃 `""` 和 `"."`/`".."` 段；保留完整路径。

### 3.2 `src/bookmark-data.ts`：分类树按顺序排序

修改 `buildCategoryTree` 签名（向后兼容）：

```ts
export function buildCategoryTree(
  items: BookmarkItem[],
  extraFolders: string[] = [],
  order: string[] = [],
): CategoryNode[]
```

现有构建和分配逻辑不变；最后的 `sortTree` 改为：

```ts
const rank = new Map<string, number>();
for (let i = 0; i < order.length; i++) {
	if (!rank.has(order[i])) rank.set(order[i], i);
}
const sortTree = (list: CategoryNode[]): void => {
	list.sort((a, b) => {
		if (a.path === "") return 1;
		if (b.path === "") return -1;
		const ra = rank.get(a.path);
		const rb = rank.get(b.path);
		if (ra !== undefined && rb !== undefined) return ra - rb;
		if (ra !== undefined) return -1;
		if (rb !== undefined) return 1;
		return a.name.localeCompare(b.name);
	});
	for (const node of list) sortTree(node.children);
};
```

也可以直接调用 `sortCategoryTreeByOrder(roots, order)`（放在 `category-ops.ts`，避免循环依赖时让 `category-ops.ts` 只依赖类型）。

### 3.3 调用方传入顺序

- `BookmarkView.categoryTree()`：

```ts
return buildCategoryTree(
	visibleItems(this.items, this.showHidden),
	this.extraCategoryPaths(),
	normalizeCategoryOrder(this.plugin.settings.categoryOrder),
);
```

- `BookmarkBar.render()`：

```ts
const categories = buildCategoryTree(items, [], this.plugin.settings.categoryOrder ?? []);
```

`renderCategories()`、`renderSubcategories()`、`renderTreeSidebar()` 都通过 `categoryTree()` 取树，自动获得排序。`renderCategories()` 里“Top-level categories alphabetically”注释改为按用户顺序。

### 3.4 `src/bookmark-view.ts`：拖拽与移动

新增视图字段：

```ts
/** Category path currently being dragged in the tree sidebar, if any. */
private draggingCategoryPath: string | null = null;
```

`renderTreeRow` 改为返回创建的 `row`（`HTMLElement`），并在 `renderTreeNode()` 中为具名节点绑定拖拽事件。虚拟行（全部书签 / 未分类）不绑定、不设置 `draggable`。

拖拽事件处理：

- `dragstart`：记录 `draggingCategoryPath = node.path`，`dataTransfer.setData("text/plain", node.path)`，`effectAllowed = "move"`，`row.addClass("is-dragging")`。
- `dragend` / `drop` 后调用统一的清理方法，移除所有行的 `is-dragging`、`bookmarker-drop-before`/`-after`/`-inside`，清空 `draggingCategoryPath`。
- `dragover`：
  - 若 `draggingCategoryPath` 为空（例如从外部拖入文本）直接返回；
  - 计算 `placement`：
    ```ts
    const rect = row.getBoundingClientRect();
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    const placement: CategoryDropPlacement =
      ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
    ```
  - 用 `canDropCategory(draggingCategoryPath, node.path, placement)` 与目标父级路径存在/不冲突校验；不合法时不 `preventDefault` 并清掉当前行高亮。
  - 合法：`event.preventDefault()`、`stopPropagation()`，设置 `dropEffect = "move"`，清理其他行的 drop class 后给当前行加对应 class。
- `drop`：`event.preventDefault()`、`stopPropagation()`，取 `source = draggingCategoryPath`，用与 `dragover` 相同的计算得到 `placement`，清理状态，然后 `void this.handleCategoryDrop(source, node.path, placement)`。

校验与执行方法：

```ts
private async handleCategoryDrop(
	sourcePath: string,
	targetPath: string,
	placement: CategoryDropPlacement,
): Promise<void>
```

流程：

1. `if (!canDropCategory(sourcePath, targetPath, placement)) return;`
2. 计算 `destParent = dropDestinationParent(sourcePath, targetPath, placement)`。
3. 取当前源父级 `sourceParent = categoryParent(sourcePath)`。
4. **仅同级排序**（`destParent === sourceParent` 且 `placement !== "inside"`）：
   - 从 `categoryTree()` 找到 `sourceParent` 下的具名兄弟数组 `siblingPaths`（按当前显示顺序；顶层分类从树根筛掉 `""`，子级从对应节点 `children` 取）；
   - `settings.categoryOrder = reorderCategorySiblings(settings.categoryOrder ?? [], siblingPaths, sourcePath, targetPath, placement)`；
   - `await plugin.saveSettings()`；
   - 树形模式调用 `this.renderTreeSidebar()`（或 `this.rebuild()`，保持当前分类和筛选），分类卡片/书签栏下次绘制自动按新顺序显示。
5. **调整层级**（`destParent !== sourceParent`，包含 `inside` 和跨父级 `before/after`）：
   - 目标完整路径 `newPath = destParent ? `${destParent}/${categoryLeaf(sourcePath)}` : categoryLeaf(sourcePath)`；
   - 检查 vault：源文件夹 `TFolder` 存在；目标路径 `root/newPath` 不存在（存在则 Notice `Folder already exists: {path}`，其中 `path` 用 `newPath`）；如果不通过直接返回；
   - `await this.app.fileManager.renameFile(sourceFolder, normalizePath(`${root}/${newPath}`))`；失败 Notice `Move category failed: {msg}`（新增 i18n）并返回；
   - 调用已有的 `this.rewriteCategoryPaths(sourcePath, newPath)`（它目前已经处理 categoryStyles、createdCategories、expandedTree、activeCategory；本方案将其内部改用 `remapCategoryPath`，并**新增对 `categoryOrder` 的重映射**：`remapCategoryOrder(order, sourcePath, newPath)`）；
   - 确保新位置的排序顺序：
     - `before` / `after`：重新加载数据与树后，拿到目标父级 `destParent` 下的兄弟路径（已包含 `newPath`），调用 `reorderCategorySiblings(settings.categoryOrder, siblingPaths, newPath, targetPath, placement)`；
     - `inside`：把 `newPath` 排到 `destParent` 的具名子分类末尾——若 `destParent` 已有具名子分类，用 `reorderCategorySiblings(..., newPath, lastChild, "after")`；否则 `settings.categoryOrder = normalizeCategoryOrder([...order, newPath])`；
   - 展开 `destParent` 及其所有祖先节点（加入 `expandedTree`），并把 `activeCategory` 已通过 `rewriteCategoryPaths` 重映射；`this.selected.clear()`；
   - `await plugin.saveSettings()`；`this.rebuild()`（会重新 `loadBookmarks()` 并重绘树和右侧）。

右键菜单的移动操作复用同一流程：

- **上移 / 下移**：取同级具名兄弟数组，找到相邻目标路径后调用 `reorderCategorySiblings`（`before` 上移、`after` 下移），保存并重绘；已在首/尾时不显示或禁用该项。
- **移动到…**：打开 `CategoryPickerModal`，候选项为 `{ value: "", label: t("Top level"), kind: "parent" }` 加上所有不在源子树中的具名分类（label 为完整路径）；选中后调用 `handleCategoryMove(sourcePath, destParent)` 逻辑（可把第 5 步抽成 `moveCategoryToParent(sourcePath, destParent)` 供拖拽和菜单共用）。若 `destParent` 与当前父级相同直接返回。

### 3.5 合并分类实现

在 `src/bookmark-view.ts` 增加右键菜单处理与执行方法：

```ts
private promptMergeCategory(path: string): void
private async doMergeCategory(sourcePath: string, targetPath: string): Promise<void>
```

- `promptMergeCategory` 收集当前 `categoryTree()` 中所有具名分类，排除 `sourcePath` 及其后代（`isCategoryWithin(candidate, sourcePath)`），连同 `""`（label `t("Uncategorized")`）传入 `CategoryPickerModal`；选择后计算源子树文件数，弹出 `ConfirmModal`，确认回调调用 `doMergeCategory`。
- 文件计数用辅助函数递归遍历 `TFolder.children` 统计 `TFile` 数量（不排除隐藏书签）。
- `doMergeCategory`：
  1. 解析 `root`、源 `TFolder`（`root/sourcePath`）和目标目录：`targetPath === ""` 时为根 `TFolder`（不存在则 `ensureFolder`），否则 `root/targetPath` 的 `TFolder`（不存在则 `ensureFolder`）。
  2. 递归合并 `mergeFolderInto(sourceFolder, targetFolder)`：
     ```ts
     const children = [...sourceFolder.children]; // 快照，rename 会改动 children
     for (const child of children) {
       if (child instanceof TFolder) {
         const match = targetFolder.children.find(
           (c) => c.name.toLowerCase() === child.name.toLowerCase(),
         );
         if (match instanceof TFolder) {
           await this.mergeFolderInto(child, match);
           // 递归后 child 应为空，删除空目录
           if (child.children.length === 0) await this.app.vault.delete(child);
         } else {
           const destPath = normalizePath(
             `${targetFolder.path}/${match ? this.uniqueChildName(targetFolder, child.name) : child.name}`,
           );
           await this.app.fileManager.renameFile(child, destPath);
         }
       } else if (child instanceof TFile) {
         const destPath = this.uniqueTargetFilePath(targetFolder, child);
         await this.app.fileManager.renameFile(child, destPath);
         moved++;
       }
     }
     ```
  3. 唯一文件名/文件夹名生成：在目标目录 `TFolder.children` 中做大小写不敏感冲突检测，冲突时在扩展名（或文件夹名）前追加 ` 1`、` 2`…；文件名保留原始 basename/extension，不调用会做字符替换的 `sanitizeFileName` 以免改变已有文件名（源文件本来就合法）。`uniqueTargetFilePath` 用 `normalizePath` 拼 `targetFolder.path`。
  4. 递归结束后，确保 `sourceFolder` 已空并由递归调用方删除；顶层 `sourceFolder` 也尝试 `vault.delete(sourceFolder)`（仅当 `sourceFolder.children.length === 0`）。
  5. 设置清理：
     - `categoryStyles`：删除 key 等于 `sourcePath` 或以 `${sourcePath}/` 开头的项；目标样式保留；
     - `createdCategories`：删除源路径及后代；如果 `targetPath` 非空且原先不在 `createdCategories` 中，不需要新增（目标文件夹已存在）；
     - `categoryOrder`：`removeCategoryBranchFromOrder` 删除源路径及后代（若源下子分类已合入目标同名子分类，不需要保留旧顺序，目标原有顺序仍生效；若希望保留可后续增强，本方案不要求）；
     - `expandedTree`：删除源路径及后代，并加入 `targetPath` 及其祖先（如果 `targetPath` 非空）；若 `activeCategory` 位于源分支（`isCategoryWithin(activeCategory, sourcePath)`），改为 `targetPath`；若 `activeCategory === sourcePath` 同样指向 `targetPath`；
     - `selected.clear()`；
     - `await plugin.saveSettings()`；`this.rebuild()`。
  6. Notice 显示移动数量与目标标签。若捕获异常，Notice `Merge failed: {msg}`，随后 `rebuild()`（并仍尝试保存/清理已经变空的设置——实现时可在 `finally` 中重建，避免界面停留在旧状态）。

### 3.6 清理空分类实现

新增小模块 `src/category-maintenance.ts`：

```ts
import { TFolder } from "obsidian";

/**
 * 返回书签根目录下“最大空子树”的文件夹（不含根目录自身），按由浅到深排列。
 * - 文件夹子树内没有任何 TFile 才算空；
 * - 路径命中 internalFolders（或其后代）的文件夹不返回，且会阻止其父级被视为空；
 * - 若 A 与 A/B 都为空，只返回 A（删除 A 会连同 B 一起删除）。
 */
export function findEmptyCategoryFolders(
	rootFolder: TFolder,
	rootPath: string,
	internalFolders: string[],
): TFolder[];
```

实现扫描时递归返回 `isEmptySubtree: boolean`；记录进入递归前的 `out.length`，若当前文件夹最终为空，则 `out.length = before` 截掉已收录的后代并把当前文件夹 push 进去；根目录自身不 push，直接返回其结果。遇到内部目录时把它当作“非空内容”，使父目录不被选入。

`BookmarkView` 新增公开方法：

```ts
/** 命令面板和树形侧栏入口共用：先确认，再删除空分类文件夹并清理设置。 */
cleanUpEmptyCategories(): void
```

- 扫描：`this.app.vault.getAbstractFileByPath(root)` 为 `TFolder` 才继续；`internalFolderPaths(root, settings.brokenFolderName)` 传入 `findEmptyCategoryFolders`。
- 若为空：Notice `No empty categories to clean up.` 返回。
- 否则打开 `ConfirmModal`（标题 `Clean up empty categories`；消息含数量与最多 8 条路径列表，超出显示 `…`）；确认回调异步执行：
  - 逐个 `await this.app.vault.delete(folder)`，统计成功/失败；删除前可再确认 `folder.children.length === 0`；
  - 对每个成功删除路径清理 `categoryStyles`、`createdCategories`、`categoryOrder`、`expandedTree`（移除路径本身及后代）；若 `activeCategory` 在删除分支中，改为 `null` 并 `searchScope = "global"`；
  - `await plugin.saveSettings()`；`this.rebuild()`；
  - 全部成功 Notice `Removed {count} empty categories.`；有失败 Notice `Cleanup failed: {msg}`（或 `{count} removals failed.`）。

树形侧栏底部入口：在 `renderTreeSidebar()` 渲染完具名节点后，计算一次 `hasEmpty`（同一扫描逻辑，可抽 `emptyCategoryFolders()` 私有方法）；若有，创建 `button.bookmarker-tree-cleanup`，文本 `t("Clean up empty categories")`，点击调用 `this.cleanUpEmptyCategories()`。

### 3.7 `src/main.ts`：命令与加载清洗

- `COMMAND_IDS` 数组加入 `"clean-up-empty-categories"`。
- `registerCommands()` 增加：

```ts
this.addCommand({
	id: "clean-up-empty-categories",
	name: t("Clean up empty categories"),
	callback: async () => {
		const existing = this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)[0];
		if (!existing) await this.openBoard();
		const leaf = this.app.workspace.getLeavesOfType(BOOKMARK_VIEW_TYPE)[0];
		if (leaf?.view instanceof BookmarkView) leaf.view.cleanUpEmptyCategories();
	},
});
```

- `loadSettings()` 中对 `categoryOrder` 调用 `normalizeCategoryOrder`（见 2.2）。
- 语言切换通过 `refreshLanguage()` 会重建命令、重绘面板，文案自动更新。

### 3.8 `src/category-picker-modal.ts`

新增基于 Obsidian `FuzzySuggestModal` 的通用分类选择器：

```ts
import { App, FuzzyMatch, FuzzySuggestModal } from "obsidian";
import { t } from "./i18n";

export interface CategoryChoice {
	/** 目标分类完整路径；"" 根据场景表示顶层或未分类。 */
	value: string;
	/** 列表显示文案（完整路径 / Uncategorized / Top level）。 */
	label: string;
}

export class CategoryPickerModal extends FuzzySuggestModal<CategoryChoice> {
	constructor(
		app: App,
		private readonly choices: CategoryChoice[],
		private readonly placeholder: string,
		private readonly onChoose: (value: string) => void,
	);
	getItems(): CategoryChoice[];
	getItemText(item: CategoryChoice): string;
	onChooseItem(item: CategoryChoice): void;
}
```

- `setPlaceholder(this.placeholder)`：移动到… 用 `t("Choose destination category…")`，合并到… 用同一 key 即可。
- 不需要“创建新分类”项；不引入新依赖。

### 3.9 `styles.css`

在树形侧栏样式附近追加：

```css
.bookmarker-tree-row[draggable="true"] {
	cursor: grab;
}

.bookmarker-tree-row.is-dragging {
	opacity: 0.45;
}

.bookmarker-tree-row.bookmarker-drop-inside {
	background: var(--background-modifier-hover);
	outline: 1px dashed var(--interactive-accent);
	outline-offset: -1px;
}

.bookmarker-tree-row.bookmarker-drop-before {
	box-shadow: inset 0 2px 0 var(--interactive-accent);
}

.bookmarker-tree-row.bookmarker-drop-after {
	box-shadow: inset 0 -2px 0 var(--interactive-accent);
}

.bookmarker-tree-cleanup {
	display: block;
	width: 100%;
	margin-top: var(--size-2-3);
	padding: var(--size-2-1) var(--size-2-3);
	border: none;
	border-radius: var(--radius-s);
	background: transparent;
	box-shadow: none;
	color: var(--text-muted);
	font-size: var(--font-ui-smaller);
	text-align: left;
	cursor: pointer;
}

.bookmarker-tree-cleanup:hover {
	background: var(--background-modifier-hover);
	color: var(--text-normal);
}
```

全部使用 Obsidian 主题变量，不加固定亮色/暗色硬编码，窄屏适配沿用现有 `@media (max-width: 640px)`。

### 3.10 `src/i18n.ts`

新增所有英文 key 与简体中文翻译（`test/i18n.test.ts` 会强制检查，占位符必须一致）：

| English key | 简体中文 |
|---|---|
| `Move up` | `上移` |
| `Move down` | `下移` |
| `Move to…` | `移动到…` |
| `Merge into…` | `合并到…` |
| `Clean up empty categories` | `清理空分类` |
| `Top level` | `顶层` |
| `Choose destination category…` | `选择目标分类…` |
| `Merge category` | `合并分类` |
| `Merge "{source}" into "{target}"? {count} bookmark(s) will be moved, and the source category and its subcategories will be removed.` | `将“{source}”合并到“{target}”？将移动 {count} 个书签，并删除源分类及其子分类。` |
| `Merged {count} bookmark(s) into {target}.` | `已将 {count} 个书签合并到“{target}”。` |
| `Merge failed: {msg}` | `合并失败：{msg}` |
| `Move category failed: {msg}` | `移动分类失败：{msg}` |
| `No empty categories to clean up.` | `没有可清理的空分类。` |
| `Clean up {count} empty category(ies)?` | `清理 {count} 个空分类？` |
| `This removes empty folders under the bookmark root. Bookmarks are not affected.\n\n{list}` | `这会删除书签根目录下的空文件夹，不会影响任何书签。\n\n{list}` |
| `Removed {count} empty categories.` | `已清理 {count} 个空分类。` |
| `Cleanup failed: {msg}` | `清理失败：{msg}` |

复用已有 key：`Uncategorized`、`Folder already exists: {path}`、`Folder not found: {path}`、`Move failed: {msg}`、`Delete failed: {msg}`、`OK`/`Cancel`/`Confirm`（`ConfirmModal` 内部已有对应文案）、`Rename` 等。

## 4. 文件清单

- 新增：`src/category-ops.ts`
- 新增：`src/category-maintenance.ts`
- 新增：`src/category-picker-modal.ts`
- 修改：`src/settings.ts`（`categoryOrder` 字段与默认值）
- 修改：`src/bookmark-data.ts`（`buildCategoryTree` 第三参数与排序规则）
- 修改：`src/bookmark-view.ts`（拖拽/菜单/移动/合并/清理；`categoryTree()` 传顺序；`rewriteCategoryPaths` 与 `deleteCategory` 维护 `categoryOrder`）
- 修改：`src/bookmark-bar.ts`（`buildCategoryTree` 传 `categoryOrder`）
- 修改：`src/main.ts`（加载清洗 `categoryOrder`、命令 `clean-up-empty-categories`）
- 修改：`src/i18n.ts`
- 修改：`styles.css`
- 新增：`test/category-ops.test.ts`
- 新增：`test/category-maintenance.test.ts`
- 扩展：`test/bookmark-data.test.ts`（按 `categoryOrder` 排序用例）

## 5. 测试计划

### 5.1 `test/category-ops.test.ts`

- `normalizeCategoryOrder`：非数组返回 `[]`；丢弃空串/非字符串、去首尾斜杠、`\` 转 `/`、去重保序。
- `categoryParent` / `categoryLeaf` / `isCategoryWithin`：顶层、嵌套、前缀相似（`Office` 与 `Office2`）。
- `remapCategoryPath` / `remapCategoryOrder` / `removeCategoryBranchFromOrder`：重命名父级时带子级重映射、删除分支只删自身与后代、去重。
- `reorderCategorySiblings`：移到第一个之前、最后一个之后、中间位置；同级顺序正确；未知路径或相同路径返回原顺序；不修改入参数组。
- `dropDestinationParent` / `canDropCategory`：`inside` 与 `before/after` 的父级计算；拒绝自己、拒绝拖进自己后代、拒绝 `before/after` 落进自己子树；允许跨父级、允许顶层。
- `sortCategoryTreeByOrder`：构造嵌套 `CategoryNode` 树，验证已指定顺序、未指定字母兜底、嵌套递归、`""`（未分类）永远最后。

### 5.2 `test/category-maintenance.test.ts`

使用 `test/stubs/obsidian.js` 提供的 `TFolder`/`TFile` 构造假文件夹树：

- 纯空叶子文件夹被找到；
- `A` 与 `A/B` 都为空时只返回 `A`（最大空子树）；
- `A` 含书签、`A/B` 为空时只返回 `A/B`；
- 文件夹含非书签普通文件时不算空；
- 内部目录（`_shared/_assets` 或配置的 broken folder）不被返回，且其父目录也不被视为空；
- 根目录自身不在结果中。

### 5.3 现有测试

- `test/bookmark-data.test.ts`：保留现有断言；新增 `buildCategoryTree(items, extras, order)` 排序用例。
- `test/i18n.test.ts`：确保新增 key 都有简体中文翻译且占位符一致。
- 手工验收（无法用 Node 单测覆盖的 UI/文件移动）：

### 5.4 运行命令

- 类型检查：`node node_modules/typescript/bin/tsc -noEmit -skipLibCheck`
- 单元测试：`npm test`（Windows 下若 npm 脚本环境变量不兼容，可用 Git Bash 或等价命令 `node node_modules/typescript/bin/tsc -p tsconfig.test.json` 后设 `NODE_PATH=test/stubs` 运行 `node --test node-test-out/test/*.test.js`）
- Lint：`npm run lint`
- 完整构建：`npm run build`

## 6. 手工验收清单

1. 升级后旧设置没有 `categoryOrder` 时显示顺序与现在完全一致（字母序、未分类最后）；`data.json` 手改为非数组不会崩。
2. 树形侧栏拖拽同一父级同级分类到另一行上/下边缘：出现上/下指示线，松手后顺序变化并持久化；重启 Obsidian 后保持。
3. 右键 **上移 / 下移** 与拖拽效果一致；第一个不能上移、最后一个不能下移；移动端（触屏无拖拽）用菜单可完成排序。
4. 拖到另一个分类行中间：该分类（连同子分类和所有书签）移动到目标分类下成为子分类；浏览器/树中位置正确；分类图标/颜色、createdCategories、展开状态、当前选中分类跟随；未落入自己或自己的后代；目标同名时提示且不移动。
5. 把分类拖到其他父级某行的上/下边缘：移动到该父级下并排在目标前/后；子分类路径同步更新；书签全部还在新位置；顶部书签栏同步刷新。
6. 右键 **移动到…**：选择“顶层”可把嵌套分类提升为顶层；选择当前父级为无操作；选择源分类子孙不在候选列表中。
7. **合并分类**：
   - 选择器中不出现源分类自身及其子孙，第一项为“未分类”；
   - 确认框数量包含隐藏书签；确认后源子树的所有书签进入目标，隐藏书签也移动；
   - 目标已有同名文件不被覆盖，自动改名 `xxx 1.md`；
   - 源与目标都有同名子分类时递归合并，各自书签都在；
   - 合并完成后源分类及其空子目录从磁盘移除，分类树/分类卡片/书签栏刷新；
   - 源分类的图标/颜色、createdCategories、categoryOrder、expandedTree、activeCategory 清理或重定向正确；目标分类样式保持不变；
   - 合并到“未分类”时书签进入根目录，源分类消失。
8. **清理空分类**：
   - 命令面板在未打开面板时也能打开面板并执行；树形侧栏底部仅在存在空分类时显示入口；
   - 空分类预览按最大空子树列出，`A`/`A/B` 都空时只列 `A`；含普通文件或含内部目录的父目录不被误判；
   - 取消不删任何东西；确认后空文件夹被删除，书签、`_assets` 图片、损坏链接文件夹不受影响；
   - 设置中对应 `categoryStyles` / `createdCategories` / `categoryOrder` / `expandedTree` 被清理，当前分类若被删则回到“全部书签”；
   - 没有空分类时给出“没有可清理的空分类”提示。
9. 分类卡片模式、树形侧栏模式、列表/Headlines/卡片三种条目布局、顶部书签栏在操作后均正常刷新，无控制台报错。
10. 中英文界面所有新增文案齐全；桌面与窄屏布局正常。

## 7. 非目标 / 不做什么

- 不做“每个分类单独的排序方式”设置，不改变 `sortMode`（书签条目排序）逻辑；本方案只新增同级分类的手动顺序，未手动排序的分类继续按字母排序。
- 不做分类卡片首页上的拖拽（拖拽仅在树形侧栏提供；菜单和命令在所有模式下可用）；不重排书签卡片/列表行。
- 不合并标签体系、不修改书签 frontmatter/正文内容、不把排序或合并反向同步到 Raindrop。
- 不改 Agent API / MCP 协议与工具列表；外部 Agent 现有的按路径操作行为保持不变。
- 清理空分类不进入系统回收站，但只删除确认没有任何文件的目录；绝不删除非空文件夹或任何文件。
- 不引入新的运行时 npm 依赖；不引入 Node/Electron 模块；保持移动端安全（CLAUDE.md 约束）。
