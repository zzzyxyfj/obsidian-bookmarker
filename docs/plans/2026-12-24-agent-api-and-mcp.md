# Bookmarker Agent 接口与 MCP 方案

- 状态：待实施（目标版本 `0.3.0`）
- 日期：2026-12-24
- 修订：2026-12-24（v3 评审修订版：修正 v2 中批内查重、预算/取消、调度、等待参数、构建嵌入与若干协议歧义，修订明细见第 12 节）
- 适用：Obsidian 桌面端 + 同一台电脑上的 Agent（OpenCode、Claude Code 或任何支持 MCP / HTTP 的客户端）

## 0. 一页结论

```
本机 Agent（OpenCode / Claude Code / 其他 MCP 客户端）
        │ MCP over stdio（14 个工具）
        ▼
agent/ 桥接包（MCP Server + CLI，共用工具与任务查询逻辑；代码内嵌进插件发布，设置页一键安装）
        │ HTTP + Bearer Token，仅 127.0.0.1:<port>（默认 27125）
        ▼
正在运行的 Obsidian + Bookmarker 插件（桌面端）
        ├─ 本机 HTTP 接口（鉴权、路由、校验、长轮询）
        ├─ 书签领域服务（读取、采集、整理、标签、删除；与 UI 采集共享写锁）
        ├─ 采集任务调度器（interactive 优先 / batch FIFO、预算、进度、取消）
        ├─ DuplicateIndex（直接读文件构建、增量维护，不受元数据缓存滞后影响）
        ├─ 无弹窗采集核心（UI 与接口共用）
        └─ Obsidian API → vault 笔记 + 面板实时刷新
```

- 插件只开**本机 HTTP 接口**，不把 MCP 协议塞进插件（取舍理由记入 ADR-006），继续保持移动端安全（`isDesktopOnly: false`）。
- 仓库新增独立 `agent/` 包（Node 20+，官方 MCP SDK），把接口包装成 **stdio MCP Server** 与 **CLI**；桥接脚本**内嵌进插件发布产物**，设置页“安装桥接脚本”一键写入；GitHub Release 同时附独立文件供手动安装。
- `capture_bookmarks` 一次最多提交 **2000 条 URL**（同时受 2 MiB 请求体限制，实际上限取较小者），由插件后台队列逐条处理；默认等 **25 秒**（低于常见 MCP 客户端 30–60 秒的工具超时），没跑完返回 `jobId`，用 `get_job` 继续等。**Agent 断线、桥接器重启都不影响任务继续执行**。
- `capture_bookmark` 内部同样是“1 条 URL 的任务”：慢页面/排队没在等待窗口内完成时返回 `jobId`，**任何未观察完的采集都有恢复句柄**。单条任务属于 **interactive 通道**，在批量任务的条目之间优先执行，不会被前面排队的 2000 条任务饿死；多个批量任务之间按 FIFO。
- 每条采集受**准备阶段预算**约束：抓取 ≤ 20s、模型分类 ≤ 60s、截图 ≤ 15s、准备阶段合计 ≤ 120s；写盘是写锁内的本地短操作。`requestUrl` 不可中止且无内建超时，预算是任务不被挂死 URL 卡住的保障；超时记该条 `failed (timeout)` 并继续，绝不写半截笔记。
- 查重由服务级 `DuplicateIndex` 负责：**直接读文件全量构建、每次 API 写入增量维护、外部文件变化时防抖重建**；批内重复按处理顺序检查（前一条失败时后一条仍会正常处理），不依赖 metadataCache，也不在入队时静态判死。
- 模型 API Key 留在 Obsidian Keychain，不暴露给 Agent；Agent 只拿到权限限于本机书签接口的 Token。
- 修改/删除默认 dry-run，`apply: true` 才落盘；删除走 Obsidian 回收站；每次 `apply` 与批量任务首尾在 console 留不含 URL/Token 的审计行；多条目任务首尾各弹一条任务级 Notice，Obsidian 内的用户始终知道 Agent 在做什么。

## 1. 目标与边界

**要解决的问题**：Obsidian 开着 Bookmarker 时，让本机 Agent 能通过接口/MCP 操控插件本身：收 URL、整理书签、改分类和标签、删除，以及以后扩展出的其他插件操作。

**v1 必须做到**

- 采集复用插件现有管线：抓网页元数据、AI 分类（或启发式）、封面/截图兜底、favicon、重复检测、写笔记；遵守当前设置（根目录、图片代理、Wayback 等）。
- 写操作通过 Obsidian API 实时生效，书签面板和书签栏立即刷新；大批量写入期间界面不卡。
- 大批量 URL 一次提交、后台执行、进度可查、可取消、断线可续查；单条失败不影响其他条；单条采集不被批量任务饿死。
- **任何一条采集都有恢复句柄与准备阶段预算**：慢页面/挂死 URL 最多在预算内记为失败并继续。
- **查重可靠**：批内、跨请求、刚写盘、metadataCache 尚未更新、同批前一条失败后一条重试等场景都不漏检、不误杀。
- 插件在移动端可正常加载：`src/` 不静态导入 Node 模块，HTTP 服务只在桌面端且用户开启时懒加载。
- 默认安全：接口默认关闭、只监听 `127.0.0.1`、Bearer Token、Token 存 Keychain（Keychain 不可用时接口不可用，绝不降级为明文）、修改/删除默认 dry-run。
- 桥接脚本随插件内嵌分发，普通用户在设置页一键安装，无需克隆仓库或本地构建。

**v1 不做**

- 不做公网/远程访问、多用户、多 Token、OAuth。
- 不做插件直出 MCP-over-HTTP（streamable HTTP / SSE）：理由与备选记入 ADR-006。
- 任务状态不落盘：Obsidian 重启/插件重载后任务记录清空（已保存的笔记保留，重新提交时重复会被跳过）。
- 不直接绕过插件读写 vault 文件；所有写操作走插件逻辑和 Obsidian API。
- v1 不暴露去重、失效链接检查/清理、批量重新分类、Raindrop 导入等已有整理命令（见第 10 节扩展路线）。

## 2. 用户实际用起来是什么样

### 2.1 一次性配置

1. 在 Obsidian **设置 → Bookmarker → Agent 接口**打开开关，端口默认 `27125`。
2. 点击 **“安装桥接脚本”**：插件把内嵌的 `bookmarker-agent`（Node 脚本）写入插件目录（如 `<vault>/.obsidian/plugins/bookmarker/agent/mcp.mjs`），设置页显示已安装版本与是否有更新。
3. 点“复制 OpenCode 配置 / 复制 Claude Code 配置”（端口、脚本绝对路径、Token 已自动填好），贴进 Agent 配置。**安装/更新桥接脚本后需要重启对应的 MCP server/Agent 会话**才会加载新脚本。
4. 以后直接对 Agent 说：
   - “把这些 URL 用 Bookmarker 收进来，按技术/阅读分好类，重复的跳过”
   - “把 2024 年以前、没收藏的书签清理一下”
   - “把所有 `AI` 标签统一改成 `人工智能`，再看看有没有重复书签”

### 2.2 批量收 URL 的流程

```
Agent                           Bookmarker 插件
  │  capture_bookmarks(200 条)       │
  │ ───────────────────────────────► │ 建 batch 任务，入队，立即开始逐条处理
  │ ◄─────────────────────────────── │ 最多等 25 秒：
  │                                  │   小任务直接完成 → 返回完整结果
  │                                  │   没完成 → 返回 { jobId, status:"running", progress, nextAction }
  │  get_job(jobId, waitMs: 25000)   │
  │ ───────────────────────────────► │ 服务端长轮询（每次 ≤5s）：进度/状态一变就提前返回
  │ ◄─────────────────────────────── │ 直到终态或本次 waitMs 到期
  │  （期间完全断开也没关系，任务继续在插件里跑；重连后 list_jobs / get_job 接上）
```

- 任务逐条顺序执行，每条最多一次页面抓取和一次模型分类（与手动收藏一致），且受准备阶段预算约束。
- 每条结果：`saved`（带新笔记路径）、`duplicate`（附已有笔记路径与 `inBatch` 标记）、`failed`（附错误码与原因）、`previewed`（预演模式）。
- 终态且 `total ≤ 25` 直接返回全部条目；更大的任务只返回汇总和问题条目，完整结果用 `get_job` 按 `filter` 分页查看，避免把几千条 JSON 塞进模型上下文。
- 任务执行期间，Agent 仍可调用 `list_bookmarks`、`update_bookmarks` 等；整理操作可以在采集条目的间隙执行，不会被整个 2000 条任务堵住。
- 批量任务运行中再提交一个单条 `capture_bookmark`：它属于 interactive 通道，会在当前批量条目结束后、下一个批量条目开始前执行（最多等当前条目完成/超预算），不用等整个批量任务结束。

### 2.3 整理和清理流程

- 先 `get_taxonomy` / `list_bookmarks` / `get_bookmarks` 了解现有分类、标签和内容。
- `update_bookmarks` 先不带 `apply` 拿到逐项前后对比 diff（含各文件当前 `modified` 时间戳），再带 `apply: true` 应用；对“预览之后可能有人动过”的文件，可带 `expectedModified` 防止覆盖人工编辑。
- `rename_tag` / `delete_tag` / `delete_bookmarks` 同理，默认先预览。
- 一切以工具返回的真实路径和实际变化为准；应用时重新校验，不盲信过期预览。

## 3. 工具与 HTTP 接口

路径一律是 vault 相对路径（如 `_bookmarks/Tech/foo.md`），以 `list_bookmarks` / 采集结果返回的为准。所有请求对象拒绝未知字段（strict schema），出错时 `error.details` 指出字段路径。

| # | MCP 工具 | HTTP 端点 | 默认行为 | 用途 |
|---|---|---|---|---|
| 1 | `status` | `GET /v1/status` | 只读 | 版本、根目录、书签数、模型提供商与模型、当前任务/排队数、能力开关（不含密钥/地址） |
| 2 | `get_taxonomy` | `GET /v1/taxonomy` | 只读 | 现有分类文件夹+计数、书签标签+计数 |
| 3 | `list_bookmarks` | `POST /v1/bookmarks/list` | 只读 | 按分类、标签、域名、类型、收藏、隐藏、失效、关键字、排序筛选分页 |
| 4 | `get_bookmarks` | `POST /v1/bookmarks/get` | 只读 | 批量读取完整 frontmatter + 正文（正文默认截断防上下文爆仓） |
| 5 | `preview_capture` | `POST /v1/capture/preview` | 只读（联网+可能调模型） | 单个 URL 采集预演，不写文件、不进任务队列 |
| 6 | `capture_bookmark` | `POST /v1/capture` | **写入**（内部为 1 条 interactive 任务） | 保存单个 URL；默认等 25 秒，没完成返回 `jobId` |
| 7 | `capture_bookmarks` | `POST /v1/capture/jobs` + 轮询 `GET /v1/jobs/:id` | **写入**（`mode:"preview"` 只预演） | 批量采集/预演，最多 2000 条，后台任务，默认等 25 秒 |
| 8 | `get_job` | `GET /v1/jobs/:id` | 只读 | 查看任务进度/结果；支持 `waitMs` 长轮询、按状态筛选分页 |
| 9 | `list_jobs` | `GET /v1/jobs` | 只读 | 最近任务列表（断线/重启桥接器后找回任务） |
| 10 | `cancel_job` | `POST /v1/jobs/:id/cancel` | 修改任务状态 | 取消任务 |
| 11 | `update_bookmarks` | `POST /v1/bookmarks/update` | **dry-run**，`apply:true` 才写 | 批量改标题、描述、标签、文件夹、收藏、隐藏、失效、类型、文件名 |
| 12 | `rename_tag` | `POST /v1/tags/rename` | **dry-run**，`apply:true` 才写 | 全局重命名标签（大小写不敏感，可合并） |
| 13 | `delete_tag` | `POST /v1/tags/delete` | **dry-run**，`apply:true` 才写 | 从所有书签移除标签 |
| 14 | `delete_bookmarks` | `POST /v1/bookmarks/delete` | **dry-run**，`apply:true` 才写 | 批量移入回收站并回收插件下载的孤立封面 |

所有“等待”参数统一命名为 **`waitMs`**（HTTP 与 MCP 同名）：`0` 表示不等待，默认见各端点，最大 `120000`。

### 3.1 读取接口

- **`status`**：返回 `apiVersion: 1`、`pluginVersion`、`rootFolder`、`bookmarkCount`、`classifier: { mode, model }`、`activeJob: { jobId, lane, kind, status, progress } | null`、`queuedJobs: number`、`capabilities: { allowPrivateTargets, previewCapture: true }`。不返回 Base URL、API Key 等。
- **`get_taxonomy`**：返回 `folders: [{ path, count }]`（根目录为 `""`；包含根目录下现有子文件夹并排除 `_assets` 与当前失效链接文件夹，但补上 `_broken` 等书签实际所在目录；计数基于全部书签，含隐藏）和 `tags: [{ name, count }]`（**只统计书签笔记里出现的标签**，大小写不敏感合并计数，显示名取使用次数最多的大小写，平局取字典序最小）。
- **`list_bookmarks`** 过滤字段：`folder`、`tags` + `tagMatch: "any"|"all"`、`domain`、`type`、`favorite`、`broken`、`hidden`、`includeHidden`（默认 `false`）、`query`（标题/描述/URL/域名/标签/文件夹）、`sort`（`"created"` 默认 | `"modified"` | `"title"` | `"path"`）、`order`（`"desc"` 默认 | `"asc"`；`path` 默认升序）、`limit`（1–500，默认 50）、`offset`。返回 `{ total, count, offset, items: [BookmarkSummary] }`；同值按 `path` 升序打破平局。
  - **缓存滞后说明**：本接口基于 `metadataCache`，刚写盘几秒内的笔记可能尚未出现在结果里；要读刚保存的内容请用 `get_bookmarks`（直读文件）或以采集返回的路径为准。
- **`get_bookmarks`**：`{ paths: string[] (1–100), body?: boolean（默认 true）, bodyMaxChars?: 0–20000（默认 4000） }`，逐项返回 `{ path, ok, frontmatter, body, bodyTruncated }` 或 `{ path, ok:false, error }`。`frontmatter` 为完整解析对象（含自定义字段）；`body` 为 frontmatter 之后的原文，超过 `bodyMaxChars` 时按 Unicode 码点安全截断并标记 `bodyTruncated: true`（`body: false` 不带正文）。直接 `vault.read` + `getFrontMatterInfo` + `parseYaml`，不依赖可能滞后的缓存。

**BookmarkSummary**：

```json
{
  "path": "_bookmarks/Tech/foo.md",
  "title": "Example article",
  "url": "https://example.com/a",
  "domain": "example.com",
  "type": "article",
  "folder": "Tech",
  "tags": ["ai", "reading"],
  "favorite": false,
  "broken": false,
  "hidden": false,
  "created": "2026-12-24T08:00:00.000Z",
  "modified": "2026-12-24T08:05:00.000Z",
  "description": "Short description"
}
```

### 3.2 单个 URL 采集

**`preview_capture`**（`POST /v1/capture/preview`）：`{ url, overrides? }`。

- URL 必须是 http/https、长度 ≤ 4096。默认允许内网/localhost 目标（与手动收藏一致）；设置 `allowPrivateTargets: false` 时目标必须通过现有 `isSafeRemoteUrl` 校验，否则 400 `invalid_request`（code `private_target_not_allowed`）。注意 `isSafeRemoteUrl` 只检查字面主机，不解析 DNS，不能防 DNS rebinding 到内网。页面解析出的封面/图标始终走现有 SSRF 保护。
- 先查 DuplicateIndex：完全相同 URL 直接返回 `duplicate.match = "exact"`、`draft = null`，不抓取不调模型；归一化重复（协议、`www.`、跟踪参数等不同）仍继续准备草稿并附上重复信息。
- 准备流程：抓取 HTML → 解析元数据 → 读取分类体系 → AI 分类（或启发式）→ 无图时截图兜底 → 生成草稿 → 应用 overrides → 规范化，受单条准备预算约束（§3.3）。
- 分类器**请求报错**退回启发式时不弹 Notice，在 `warnings` 中记录；分类器**超时**按预算记失败（`timeout`），不静默降级。
- 返回 `{ url, duplicate, draft, classification: { confidence, newTags, isNewFolder, overriddenFields }, sameDomainCount, imageCandidates, warnings }`。
- 预演是只读同步请求，不占任务队列也不占写锁；每次预演都会实际抓页面并可能调用模型（多个并发预演会叠加调用，由调用方自行节制）。预演失败不产生任何写入，直接重试即可。

**`capture_bookmark`**（`POST /v1/capture`）：`{ url, overrides?, onDuplicate?: "skip" | "allow", waitMs?: 0–120000（默认 25000） }`（`onDuplicate` 默认 `skip`）。

- **内部创建一个 1 条的 interactive 采集任务**，与批量共用调度器、写锁、预算与 DuplicateIndex，等待至多 `waitMs` 后返回**扁平结果**（始终带 `jobId`）：
  - **终态**（在等待窗口内完成）：
    - `{ jobId, status: "saved", path, title, url, folder, tags, duplicateOf, warnings }`
    - `{ jobId, status: "duplicate", match: "exact" | "normalized", existingPath, existingTitle }`
    - `{ jobId, status: "failed", error: { code, message } }`
    - `{ jobId, status: "cancelled" }`
  - **未完成**（排队中/运行中/正在取消）：
    - `{ jobId, status: "queued" | "running" | "cancelling", progress, nextAction }`，Agent 用 `get_job { jobId, waitMs: 25000 }` 续查；终态后 `get_job` 的条目就是上面的终态结果。
- 相同 URL **永远**返回 `duplicate`，不重复保存（`onDuplicate: "allow"` 只影响归一化重复）。
- 正式采集**不弹 ReviewModal、不弹进度/成功 Notice、不自动打开笔记**；写完后按规则触发 Wayback 快照；单条任务不弹任务级 Notice。
- 预演/单条/批量共用下图 `CaptureOverrides`（全部可选、strict）：

- `title?`：覆盖标题；未显式给 `name` 时，文件名跟着改用新标题。
- `name?`：覆盖文件名（不含 `.md`）。
- `description?`：覆盖描述，允许 `""`。
- `tags?`：覆盖标签列表，允许 `[]`；显式覆盖不受 `allowNewTags` 限制。
- `folder?`：覆盖分类，`""` 为根目录；显式覆盖不受 `allowNewFolders` 限制，但不能指向内部目录。
- `type?`：覆盖类型（仅 `article | video | image | document | audio | link`）。
- `favorite?`：覆盖收藏状态。

### 3.3 批量采集任务（核心）

**创建任务 `POST /v1/capture/jobs`**：

```json
{
  "mode": "capture",
  "onDuplicate": "skip",
  "overrides": { "folder": "Tech" },
  "items": [
    { "url": "https://example.com/a", "overrides": { "tags": ["ai"] } },
    { "url": "https://example.com/b" }
  ],
  "waitMs": 25000
}
```

- `mode`：`"capture"`（默认，正式保存）或 `"preview"`（只预演，不写文件）。
- `items`：1–2000 条。每个条目有效 overrides = 任务级 `overrides` 为底，条目级出现的字段整体覆盖（数组不拼接）。
- **入队时只做逐项校验，不做静态查重判死**：URL 非 http/https/超长/命中 `allowPrivateTargets: false` 限制，或条目级 overrides 字段非法，直接记该条 `failed`（`invalid_url` / `invalid_field` / `private_target_not_allowed`），不占处理时间、不中断任务；任务级 `overrides` 非法则整个请求 400。
- **批内查重按处理顺序进行**：每条开始处理时与写锁内复检都查 DuplicateIndex。若同批前面已有相同 URL 成功保存，则本条返回 `duplicate`（`match: "exact"` 或 `"normalized"`，`existingPath` 指向前面保存的笔记，`inBatch: true`）；若前面那条**失败或未保存**，本条照常抓取保存，不会被误判为重复。详情见下方“查重一致性”。
- `waitMs`：0–120000，默认 25000。创建端点等待至任务终态或 `waitMs` 到期（任务在窗口内完成会立即返回；不会因普通进度提前返回），返回 **JobView**（与 `GET /v1/jobs/:id` 同形：`{ job, items, itemsPage, nextAction? }`；默认 `filter=all, offset=0, limit=50`）。`waitMs: 0` 立即返回。
- `lane`：`items.length === 1` 为 `interactive`，否则为 `batch`（由服务端判定，不接受客户端指定）。

**任务状态与进度**

- 任务状态：`queued | running | cancelling | completed | completed_with_errors | cancelled | failed`。
- 条目状态：`pending | running | saved | previewed | duplicate | failed | cancelled`。
- **终态优先级：`cancelled` > `completed_with_errors` > `completed`**；被取消时即使已有失败条目也记 `cancelled`，各类计数仍保留在 `progress` 与 `summary`。
- `jobId` 形如 `job_a1b2c3d4e5f60718`（内存中唯一）。
- `progress`：

```json
{
  "total": 120, "completed": 35, "running": 1, "pending": 84,
  "saved": 33, "previewed": 0, "duplicates": 1, "failed": 1, "cancelled": 0,
  "percent": 29, "current": { "index": 35, "url": "https://..." }
}
```

`completed = saved + previewed + duplicates + failed + cancelled`；`pending = total - completed - running`；`percent = floor(completed / total * 100)`。

**查询任务 `GET /v1/jobs/:id`**：查询参数 `filter`（`all` 默认、`problems` = 失败+重复+取消、`pending` = `pending` 或 `running`、`saved`、`previewed`、`duplicates`、`failed`、`cancelled`）、`offset`、`limit`（1–200，默认 50）、**`waitMs`（0–120000，默认 0 服务端长轮询）**。`waitMs > 0` 时每 250ms 检查内存任务，进度或状态一变就提前返回，否则等到 `waitMs` 到期；客户端断开或服务停止时立即清理等待器/定时器，不泄漏。返回 `{ job: 摘要, items: [...], itemsPage: { matching, offset, limit, returned }, nextAction? }`；未终态附 `nextAction`。不存在或已淘汰 → `404 job_not_found`。

**其他任务接口**

- `GET /v1/jobs?limit=20`：最近任务摘要（倒序，不含条目），上限 50。
- `POST /v1/jobs/:id/cancel`（JSON body `{}`）：排队中立即变 `cancelled`；运行中变 `cancelling`，按下方“取消安全点”停止，剩余条目标记 `cancelled` 并计入进度；已终态幂等返回。
- **保留策略与内存**：运行中/排队中的任务全部保留；已结束任务只保留最近 20 个，按完成时间淘汰最旧的。任务进入终态时对条目记录**瘦身**：采集任务每条仅保留摘要字段（path/title/url/folder/tags/duplicateOf/warnings，重复条目保留 match/existingPath/existingTitle/inBatch）；`preview` 任务**仅在超过 25 条时**瘦身为分类摘要（`folder`、`tags`、`confidence` 及 duplicate 摘要），丢弃 `draft` 全文、`imageCandidates`、`warnings` 等大字段。≤25 条的预演任务终态保留完整草稿，保证 `capture_bookmarks(mode:"preview")` 能一次返回全部预演结果；超过 25 条的预演任务需要完整草稿时请用单个 `preview_capture` 或拆成较小任务。

**调度规则（interactive 优先）**

- 全局单 worker，同一时刻只处理一个条目；**interactive（1 条）任务在批量任务的下一个条目之前优先执行**，同一优先级内 FIFO。因此：
  - 批量任务 A（2000 条）运行中，提交单条 `capture_bookmark`：当前条目结束（或达到预算）后先跑单条任务，再继续 A 的下一条；A 的 `status` 保持 `running`，期间 `current` 可能短暂为 `null`。
  - 多个批量任务之间严格 FIFO（B 等 A 的全部条目完成）；多个 interactive 任务之间 FIFO；若当前空闲，任一新任务立即开始。
- 任务内条目严格按顺序逐条处理，不在任务内并发采集（避免服务商限流与重复竞态）。
- 每个任务开始处理第一条时显示任务级 Notice（`lane === "batch"` 或 `total > 1`），全部结束/取消时再显示一次汇总 Notice；interactive 单条任务不弹任务级 Notice。
- `status.activeJob` 报告当前正在处理条目的任务（没有则为 `null`，批量暂停期间可能短暂为 `null`），`queuedJobs` 报告排队中的任务数。

**单条预算与取消安全点**

- 准备阶段预算：页面抓取 ≤ 20s、模型分类 ≤ 60s、截图兜底 ≤ 15s、准备阶段合计 ≤ 120s（复用 `src/timeout.ts` 的 `withTimeout`，API 路径显式传入预算）。任一步超预算 → 该条 `failed { code: "timeout", message: ... }`，任务继续下一条；超时的底层 `requestUrl`/模型请求成为孤儿（仍可能占用网络或模型额度，但**不会写盘**，因为准备阶段没有任何写入，超时后控制流不会再进入写锁）。
- 分类器行为区分：**请求快速报错**（网络/鉴权/解析错误）仍按现有逻辑退回启发式并记录 `warnings`；**超时**属于预算失败，不退回启发式、不保存低质量结果。
- 写盘阶段（获取写锁 → DuplicateIndex 复检 → `writeBookmarkNote` → 释放锁）是本地短操作，不设 120s 上限，也不被强制中断（避免半截文件/坏 frontmatter）。
- **取消安全点**：每条开始前、准备完成后、获取写锁之前、拿到写锁之后写入之前、写入完成后都会检查取消标记。等待写锁支持放弃等待（取消/不写入）。因此：
  - 条目在排队或等锁：取消后立即放弃、不写入；
  - 条目正在抓取/分类：最多等当前步骤预算/准备总预算到期后放弃、不写入；
  - 条目已在写盘：等本次本地写入完成（通常毫秒级）。
  - 剩余条目全部标记 `cancelled`，任务最终状态 `cancelled`。
- 取消不会留下半截笔记；`cancelling → cancelled` 的等待上限是“当前步骤剩余预算”或“当前本地写入完成”。

**查重一致性（DuplicateIndex）**

- `DuplicateIndex` 是 `AgentApiService` 生命周期内的内存索引：raw URL → paths 与 normalized URL（复用 `normalizeUrl`）→ paths，**每个 key 用集合保存多个 path**（vault 里本来就可能存在历史重复笔记；删除/移动其中一条不能误删另一个条目的映射）。
- **构建**：首次需要时**直接扫描根目录下的书签文件**（`vault.getMarkdownFiles()` 过滤根目录 → `vault.cachedRead` + `getFrontMatterInfo` + `parseYaml` → `source === "obsidian-bookmarker"` 且有 `url`），不依赖可能滞后的 metadataCache。一次构建后复用。
- **增量维护**：每次 API 采集落盘登记 `(url, path)`；`update_bookmarks`/移动改名同步更新 path（URL 不变）；删除移除 path；UI 采集落盘也通过共享 hook 登记/标脏；标签修改不影响索引。
- **外部变化**：插件监听根目录下的 `vault` create/delete/rename 事件与书签源文件修改（排除本插件正在进行的 API 写入或对其幂等处理），将索引标脏并防抖重建（例如 300–500ms 合并多次事件）；重建前任何查重先等待重建完成。这样用户在 Obsidian 里手动新增/删除/改名/编辑 URL 后，API 不会使用过期索引。
- **使用**：`preview_capture` / `capture_bookmark` / 批量条目的预检与写锁内复检都查询它；查询不到重复时才准备；写锁内复检若发现重复（例如另一个并发写入抢先保存）按 `onDuplicate` 规则处理。写锁内同时更新索引与写盘，保证“索引里有 = 已落盘或即将落盘”。
- **批内重复**：完全按处理顺序解决；入队时不静态标记 `duplicate`，确保前一条失败时后一条仍能成功；当前一条保存成功后，后一条查索引命中并报告 `duplicate` 且 `inBatch: true`。

**其他执行细节**

- **分类体系与同域计数快照**：任务开始时对 `readTaxonomy` 与同域域名计数做一次快照供模型上下文与 `sameDomainCount` 使用；每保存一条把它的标签/文件夹/域名增量并入快照（让后续条目看到新建分类），并每 100 条全量刷新一次以吸收外部变化。避免 2000 条逐条全库扫描。
- **Wayback 节流**：新增独立 `WaybackPacer`（可放在 `src/api/wayback-pacer.ts`）：API 采集任务（含单条任务）触发的 `triggerWaybackSnapshot` 经它串行化，相邻触发间隔 ≥ 10s，积压上限 100，超出直接丢弃（保持 best-effort 语义，不触发 archive.org 限流）；UI 手动采集路径维持现状直接触发。
- **审计**：任务开始/结束（jobId、数量、统计）与每次 `apply: true`（操作类型、规模、结果统计）在 console 留一行；**不含 Token、请求体或 URL 列表**。
- **可见性**：多条目任务首尾各弹一条任务级 Notice（含条数与汇总，不逐条弹），文案走 `t()` 并补中文翻译。

**MCP `capture_bookmarks`**

输入：`{ items, overrides?, onDuplicate?, mode?, waitMs?: 25000 }`。

- `items` 1–2000 条，每项可以是 URL 字符串，或 `{ url, overrides? }`；任务级 `overrides` 是共享默认值。
- `waitMs` 默认 25000（低于常见 MCP 客户端 30–60 秒的工具调用超时，给响应留余量），最大 120000；`waitMs: 0` 表示提交后立即返回（短超时客户端用它 + `get_job`）。**MCP 工具不自动拆分超过 2000 条或 1.8 MiB 的输入**：校验失败直接返回可操作错误（“拆成多个 ≤2000 条的任务”）；只有 CLI 自动拆分。
- 桥接器提交后拿 `jobId`，用 `GET /v1/jobs/:id?waitMs=5000` **分段长轮询**，每段返回即向客户端发 MCP progress 通知，直到终态或本次等待总时长 `waitMs` 到期。桥接器只是观察者，被杀掉不影响插件里的任务。
- 返回裁剪后的结果：
  - **终态且 `total ≤ 25`**：返回 `jobId`、`status`、`summary` + 全部 `items`。
  - **终态且 `total > 25`**：返回 `jobId`、`status`、`summary` + `problems`（最多前 25 条失败/重复/取消摘要）+ `itemsOmitted: true` + `nextAction`，提示用 `get_job` 按 `filter`/`limit`/`offset` 取完整结果（例如 `filter: "saved"` 取保存路径）。
  - **仍在运行/排队**：返回 `jobId`、`status`、`progress`、`summary`、问题条目（最多 25 条）+ `nextAction`（用该 `jobId` 调 `get_job { jobId, waitMs: 25000 }`）。任务继续在插件里跑。

示例（运行中返回）：

```json
{
  "jobId": "job_a1b2c3d4e5f60718",
  "status": "running",
  "progress": { "total": 120, "completed": 35, "pending": 84, "running": 1, "saved": 33, "duplicates": 1, "failed": 1, "percent": 29, "current": { "index": 35, "url": "https://..." } },
  "summary": { "total": 120, "saved": 33, "duplicates": 1, "failed": 1, "cancelled": 0 },
  "problems": [
    { "index": 12, "url": "https://...", "status": "failed", "error": { "code": "fetch_failed", "message": "page fetch failed (HTTP 404)" } }
  ],
  "nextAction": "Job is still running. Call get_job with this jobId and waitMs: 25000 until status is completed, completed_with_errors, cancelled, or failed."
}
```

**MCP `get_job`**：`{ jobId, waitMs?: 25000（默认 0）, filter?, offset?, limit? }`。`waitMs > 0` 时用 5000ms 分段长轮询到终态或本次等待到期；返回筛选页、任务摘要和 `itemsPage`；未终态附 `nextAction`。

**MCP `list_jobs`**：`{ limit?: 1..50 (default 20) }` → 最近任务摘要。

**MCP `cancel_job`**：`{ jobId }` → 任务摘要（`cancelling` 或 `cancelled`）；最终状态用 `get_job` 查。

**MCP `capture_bookmark`**：`{ url, overrides?, onDuplicate?, waitMs?: 25000 }`。等待窗口内完成返回 §3.2 的**终态扁平结果**；否则返回 pending 扁平结果 `{ jobId, status: "queued"|"running"|"cancelling", progress, nextAction }`，Agent 用 `get_job` 续查（终态结果在 `items[0]`）。

**CLI 批量能力**：`bookmarker-agent capture <url...> --file urls.txt [--preview] [--no-wait] [--wait-ms 25000] [--json]`。文件每行一个 URL（忽略空行和 `#` 开头注释，可多个文件）；**CLI 在提交前按 2000 条与约 1.8 MiB 双约束自动拆成多个任务顺序提交**；默认轮询到完成，在 stderr 打进度（如 `[42/120] saved …`），最后输出汇总和失败项。`--no-wait` 等价 `waitMs=0`。

### 3.4 更新接口 `update_bookmarks`

请求：

```json
{
  "apply": false,
  "changes": [
    {
      "path": "_bookmarks/Tech/foo.md",
      "expectedModified": "2026-12-24T08:05:00.000Z",
      "patch": {
        "title": "New title",
        "addTags": ["reading"],
        "removeTags": ["old"],
        "folder": "Tech/AI",
        "favorite": true,
        "hidden": false,
        "broken": false,
        "type": "article",
        "description": "Updated description",
        "name": "new-file-name"
      }
    }
  ]
}
```

- `changes` 1–200 条，**`path` 不得重复**（重复直接 400 `invalid_request`）；`apply` 默认 `false`；`patch` 至少一个字段。
- `expectedModified` 可选，必须是 ISO 8601 时间字符串；预览响应里每项带该文件当前 `modified`（ISO）。应用时若带上且 `file.stat.mtime > Date.parse(expectedModified)`，该项报 `conflict` 而不覆盖人工编辑（mtime 精度为毫秒，同一毫秒内的修改无法察觉，属可接受的 advisory 保护）。不带则以写锁内当前内容为准。
- `tags`（整体替换）与 `addTags`/`removeTags` 互斥；`addTags`/`removeTags` 可同时出现，先移除再添加并去重。标签大小写不敏感，忽略前导 `#`。
- **只改 frontmatter，不改正文**：`# 标题`、原有 `## Notes`、自定义正文、封面 embed 全部原样保留；改标题不会自动改正文标题。要改文件名用独立的 `name`。
- `folder` 移动笔记，`name` 重命名笔记，两者同时存在则移动并改名；新目录自动创建（`ensureFolder` 容忍并发建目录竞态），重名自动加 ` 1`、` 2`…；移动/改名后 Obsidian 自动维护 wikilink，并同步更新 DuplicateIndex 的 path。
- 自定义 frontmatter 字段、`image`、`favicon`、`created`、`url`、`source` 等保持不动。
- **预览（`apply:false`）**：只校验并计算 diff，不写文件不建目录。逐项返回 `ok`、`status: valid | unchanged | invalid`、`modified`、`changes`（每字段 `{ from, to }`）、`newPath`（预计路径）或 `error`。
- **应用（`apply:true`）**：在写锁内逐项重新读取并校验（含 `expectedModified` 冲突检查），应用 frontmatter 修改和移动/重命名；逐项返回 `ok`、`path`、`newPath`（实际路径）、`applied`（实际 `from`/`to`）或 `error`，顶层 `summary: { succeeded, failed, unchanged }`。单项失败不中断。应用后 console 留一行审计（操作类型与统计，不含 Token/URL 列表）。

### 3.5 标签接口

- **`rename_tag`**（`POST /v1/tags/rename`）：`{ oldTag, newTag, apply?: false }`。去掉前导 `#` 后必须非空，匹配大小写不敏感；仅大小写不同视为统一大小写。
  - 预览：`{ apply:false, oldTag, newTag, count, items: [{ path, title, tagsFrom, tagsTo }], warnings }`（目标标签已存在时提示合并）。
  - 应用：修改所有带该标签的书签，按原顺序替换、大小写不敏感去重，返回 `changed` 与逐项结果。
- **`delete_tag`**（`POST /v1/tags/delete`）：`{ tag, apply?: false }`。预览列出将受影响的笔记；应用时从所有书签 frontmatter 移除该标签，返回实际修改篇数。

### 3.6 删除接口 `delete_bookmarks`

- 请求：`{ paths: ["_bookmarks/foo.md"], apply?: false }`，1–200 条、不重复（重复 400）。
- 预览：逐项校验并返回 `coversToRemove`（只包含插件自己下载、登记在 `downloadedAssets`，且除待删笔记外没有任何其他笔记引用的封面）。
- 应用：在写锁内重新校验后调用现有 `trashBookmarks`：笔记走 `app.fileManager.trashFile`，再清理上述孤立下载封面并更新 `downloadedAssets`；用户自己选的 vault 图片、未登记资源一律不碰；同步从 DuplicateIndex 移除对应 path。console 留一行审计。
- 返回 `{ apply:true, trashed:[{path,title}], failed:[{path,error}], coversRemoved:[...] }`。
- 说明：`trashFile` 遵循 Obsidian 的“删除文件”设置（系统回收站 / 仓库 `.trash` / 永久删除）。README 明确提醒：想要可恢复请把 Obsidian 设置为回收站。

## 4. 安全与生命周期

### 4.1 服务生命周期与设置

- 只在 `Platform.isDesktopApp` 为真时工作；移动端不加载、不启动，设置页禁用并提示“仅桌面端可用”。
- **Keychain 前置条件**：Token 只存 Obsidian Keychain（`app.secretStorage`）。启用时先确保 `secretStorage` 可用，生成 Token 写入后**读回校验一致**；不可用或读回不一致时接口拒绝启用、设置页显示原因——绝不降级为明文写入 `data.json`。
- 新增设置（存 `data.json`，均非密钥）：
  - `agentApiEnabled: boolean`，默认 `false`
  - `agentApiPort: number`，默认 `27125`（1024–65535）
  - `agentApiAllowPrivateTargets: boolean`，默认 `true`：API 采集是否允许内网/localhost 目标（与手动收藏行为对齐）。
- 桥接脚本**不是设置项**：安装位置为 `<vault>/<manifest.dir>/agent/mcp.mjs`；`manifest.dir` 缺失时回退 `${app.vault.configDir}/plugins/${manifest.id}`（不硬编码 `.obsidian`）。写文件用 `app.vault.adapter.mkdir` + `write`（vault 相对路径）。生成“复制配置”时的绝对路径 = 桌面 `FileSystemAdapter.getBasePath()` + 上述相对路径（按平台用正确的路径分隔符；`FileSystemAdapter` 可用 `instanceof` 或安全读取 `getBasePath()`，取不到时提示用户手动填写脚本路径）。
- `allowPrivateTargets: false` 时，`preview_capture`、`capture_bookmark` 与批量任务条目在入队/请求校验阶段用 `isSafeRemoteUrl(url)` 检查目标 URL，不通过返回 `private_target_not_allowed`；`status.capabilities.allowPrivateTargets` 暴露当前值。
- 监听 `127.0.0.1:<port>`，绝不监听 `0.0.0.0` / `::`。
- 打开开关立即启动；改端口在启用状态下重启；关闭开关或插件卸载立即 `server.close()` 并销毁连接（含空闲 keep-alive 连接），同时中止所有长轮询等待。
- 启动失败（端口占用等）记录状态为 `error`，设置页显示原因并弹一次 Notice，不自动重试；多窗口/多 vault 同时开启时只有一个实例能占端口，其余显示端口占用。

### 4.2 Token 与请求安全

- 固定 Keychain ID：`bookmarker-agent-api-token`。首次启用时用 **Web Crypto（`crypto.getRandomValues`，渲染器原生）**生成 32 字节随机数并转 64 位十六进制写入 Keychain；不写入 `data.json`，不进入日志/错误。
- 校验用纯 JS 定长常量时间比较（Token 固定 64 位 hex，无需哈希，也无需 Node `crypto`）。
- 设置页显示“已生成/未生成”，提供“复制 Token”和“重新生成 Token”（确认后立即生效，旧 Token 立刻 401；**已运行的桥接进程持有旧 env 会持续 401，需更新 Agent 配置并重启 MCP server**，桥接器的 401 文案会指引这一步）。
- 每个 `/v1/*` 请求校验：
  1. `Host` 必须等于 `127.0.0.1:<port>` 或 `localhost:<port>`（均为本机字面量，不弱化 DNS rebinding 防护，也方便 `BOOKMARKER_API_URL=http://localhost:<port>`），否则 403。
  2. 存在 `Origin` 头即 403；不返回任何 CORS 头。
  3. `Authorization: Bearer <token>` 常量时间比较；失败 401。
  4. POST 必须 `Content-Type: application/json`，否则 415。
  5. 请求体最大 **2 MiB**，UTF-8 JSON，超过 413（`error.details` 附“拆分为多个任务”的指引）；非法 JSON 400。
  6. 未知路径 404，方法不匹配 405（带 `Allow`）。
- 所有响应带 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；不记录请求体、Token 或密钥。
- 懒加载 Node 模块：`src/` 内禁止静态导入 Node 模块（只允许 `import type`）；**唯一需要懒加载的 Node 模块是 `http`**，在 `server.ts` 的 `start()` 内通过 `window.require("http")` 获取。Token 生成/比较用 Web Crypto 与纯 JS。移动端永远不会执行到。

### 4.3 协议约定与上限

- 成功：HTTP 200 `{ "ok": true, "data": ... }`。
- 协议/校验/鉴权错误：非 2xx `{ "ok": false, "error": { "code", "message", "details"? } }`。
- 错误码：`invalid_request`、`unauthorized`、`forbidden`、`not_found`、`job_not_found`、`method_not_allowed`、`payload_too_large`、`unsupported_media_type`、`internal_error`、`private_target_not_allowed`、`timeout`；逐项错误：`invalid_url`、`invalid_path`、`not_bookmark`、`invalid_field`、`conflict`、`fetch_failed`、`write_failed`、`move_failed`、`trash_failed` 等。
- 单条采集/整理的业务失败仍返回 HTTP 200，放在 `data` 的状态或逐项 `ok:false` 中；只有请求本身不合法才 4xx。
- 所有上限：

| 对象 | 上限 |
|---|---|
| HTTP 请求体 | 2 MiB（采集任务实际上限 = min(2000 条, 2 MiB 体积)） |
| `list_bookmarks.limit` | 1–500，默认 50 |
| `get_bookmarks.paths` | 1–100 |
| `get_bookmarks.bodyMaxChars` | 0–20000，默认 4000 |
| 采集任务 `items` | 1–2000 |
| 单条**准备阶段**预算 | 总计 ≤ 120s（抓取 20s / 模型 60s / 截图 15s）；写盘为本地短操作不设预算 |
| `get_job.limit` | 1–200，默认 50 |
| `update_bookmarks.changes` | 1–200（path 不重复） |
| `delete_bookmarks.paths` | 1–200（不重复） |
| 保留的已结束任务 | 最近 20 个（终态条目瘦身，见 §3.3） |
| 等待参数 `waitMs` | 0–120000；默认 0（`get_job`）/ 25000（`POST /v1/capture`、`POST /v1/capture/jobs`、MCP `capture_bookmark` / `capture_bookmarks`）；桥接器内部按 5000ms 分段长轮询 |
| 字段 | `title` 1–200 字符；`description` ≤ 2000；标签最多 20 个、每个 ≤ 64 字符；`name` 清洗后 ≤ 100 字符；URL ≤ 4096 |

- **等待时长与 MCP 客户端超时**：常见 MCP 客户端对单次工具调用有约 30–60 秒超时（Claude Code 可用 `MCP_TIMEOUT` / `MCP_TOOL_TIMEOUT` 调整，具体以所用客户端文档为准）。因此所有 MCP 默认等待 ≤ 25 秒；客户端超时更短的用户使用 `waitMs: 0` + `get_job`，README 写明。

## 5. 并发、一致性与失败处理

- **写锁**：API 发起的写操作与 **UI 手动采集的落盘步骤**共享同一个 FIFO 队列（`runExclusive`）。只有“写盘 / 改 frontmatter / 移动 / 删除”时短暂持有；抓取、解析、AI 分类、截图都不持锁。
- **目录竞态**：`ensureFolder` 容忍并发建目录（`createFolder` 抛错后复查目录是否已被并发方建好，仍失败才抛）——API 与 UI 同时新建同一分类文件夹不会撞车。
- **交互写入插队**：采集条目与整理/删除操作在每条写入释放锁后交替；`update_bookmarks apply` 等不会被整个 2000 条任务堵住，只可能在单条写入期间等毫秒级。
- **调度**：单 worker；interactive（单条）任务在批量任务条目之间优先；批量任务 FIFO；同一时刻只处理一个条目（§3.3）。
- **预算与取消**：准备阶段预算 120s；超时记 `failed(timeout)` 继续；取消在安全点生效（排队/等锁立即，抓取/分类/截图最迟至预算到期，已开始写盘则等本次本地写入完成）；写盘不中断、不留半截笔记。孤儿请求不写盘但可能继续消耗网络/模型额度。
- **查重一致性**：服务级 `DuplicateIndex`（直接读文件构建、增量维护、集合映射、外部变更防抖重建）；API 预检与写锁内复检都查它；批内重复按顺序判定；不依赖 metadataCache（§3.3）。
- **读侧一致性**：`list_bookmarks` / `get_taxonomy` 基于 metadataCache，可能有秒级滞后；`get_bookmarks` 直读文件无滞后。文档与工具描述均注明。
- 任何 `apply:true` 都在写锁内重新校验文件存在、仍是 Bookmarker 书签、字段合法（带 `expectedModified` 时先查冲突），并返回实际应用结果。
- 批量接口/任务逐条隔离错误，单条失败不导致整批 500 或任务中断；终态按 `cancelled > completed_with_errors > completed`。
- 路径安全：必须是根目录下、以 `.md` 结尾、规范化后不含 `..` 的现有文件；frontmatter 中 `source === "obsidian-bookmarker"`；目标分类不能指向 `_assets` 或当前 `brokenFolderName`。
- 采集不弹 Review/Notice/打开文件；多条目任务仅首尾各一条任务级 Notice（文案走 `t()` 并补中文）；`classifyBookmark` 增加可选 `onFallback` 与超时参数，API 传回调收集 `warnings`，UI 不传时保持原有 Notice。
- **长轮询清理**：`GET /v1/jobs/:id?waitMs>` 的等待器在返回、客户端断开（`req.close` / AbortSignal）、服务停止时立即注销并清除定时器；`server.close()` 中止全部等待器。
- **审计**：任务开始/结束、每次 `apply:true` 的整理与删除各在 console 留一行（操作类型、规模、结果统计；不含 Token、请求体与 URL 列表）。
- 客户端中止 MCP 调用只停止等待，不停止插件内任务；要取消必须显式调用 `cancel_job`。
- Obsidian 重启/插件重载会清空内存任务与 DuplicateIndex；已保存笔记不受影响；重新提交时由重建后的索引跳过已有 URL，适合断点续跑。
- **UI 压力**：现有书签面板（`src/bookmark-view.ts`）与书签栏（`src/bookmark-bar.ts`）已对 vault/metadata 事件做 300ms debounce；批量写盘期间沿用现有防抖并实测 500+ 条场景，如有其它新视图/列表未防抖再补。

## 6. 实现拆分

### 6.1 采集核心（UI 与接口共用）

新增 `src/capture-core.ts`，把现有 `src/capture.ts` 的无头部分抽出：

```ts
prepareCapture(plugin, url, { overrides?, budgets? }) // 抓取→解析→分类→截图→overrides→规范化，返回草稿/候选/警告，不写文件；API 传 budgets
commitCaptureDraft(plugin, draft, { wayback?: "direct" | "paced" }) // writeBookmarkNote + Wayback + 返回 { path, file }，无弹窗；调用方负责写锁
```

- `prepareCapture` 的 `budgets` 为 `{ fetchMs, classifyMs, screenshotMs, totalMs }`；用 `withTimeout` 包裹各网络步骤与总准备阶段，超时抛带 `code: "timeout"` 的错误；准备阶段不调用任何写入。
- 分类器：`classifyBookmark(settings, input, taxonomy, options?: { onFallback?, timeoutMs? })`。`onFallback` 不传时保持现有 Notice 行为；`timeoutMs` 触发超时向上抛出（不退回启发式）；普通请求失败仍按现有行为退回启发式并调用 `onFallback`。`prepareCapture` 通过该参数给模型调用加 60s 预算。
- 查重：API 单条/任务用 DuplicateIndex 预检与写锁内复检；UI 保留现有 `findDuplicate` 行为（精确重复打开已有笔记、归一化重复强制 Review），UI 落盘后通过共享 hook 更新/标脏 DuplicateIndex。
- `src/capture.ts` 的 `captureBookmark(plugin, url)` 改成 UI 包装：进度 Notice → 查重 → `prepareCapture`（无 budgets，保持现状）→ 需要时 `ReviewModal` → `runExclusive(() => commitCaptureDraft(...))` → Notice + 打开文件。现有扩展入口、`obsidian://bookmark`、移动端行为完全不变。
- `ensureFolder` 按 §5 容忍目录竞态。

### 6.2 插件接口层 `src/api/`

全部是不静态导入 Node 模块的 TS：

- `types.ts`：请求/响应 DTO、任务类型、错误类型。
- `validate.ts`：纯校验函数 —— 路径/身份辅助、field 清洗、`applyCaptureOverrides`、`mergeCaptureOverrides`、`planUpdate`、任务条目校验、strict 请求结构校验。
- `duplicate-index.ts`：`DuplicateIndex` —— 直接文件扫描构建（复用 `getFrontMatterInfo`/`parseYaml`/`normalizeUrl`）、多 path 集合、查询/登记/移动/删除、防抖重建；纯内存、可注入 fake，单测覆盖缓存滞后与批内场景。
- `jobs.ts`：`CaptureJobManager` —— 入队、单 worker 调度（interactive 优先于 batch 条目、同级 FIFO）、单条执行回调（含超时错误映射）、进度、取消与安全点、终态优先级、筛选分页、长轮询等待与清理、保留 20 个终态任务与瘦身；可注入执行器、时钟、ID 生成器，单测覆盖。
- `wayback-pacer.ts`：`WaybackPacer` —— ≥10s 间隔、积压上限 100、丢弃溢出；用全局定时器，无 Node 导入。
- `service.ts`：`AgentApiService` —— 读写/采集/更新/标签/删除逻辑、写锁 `runExclusive`（UI 共用）、`captureOne` 核心、DuplicateIndex 生命周期与 vault 事件监听/标脏、基于 `vault.read` 的 `readBookmarkNote`、任务方法与结果分页、审计、任务级 Notice（调用 UI 层的 `t()` 文案）。
- `handler.ts`：纯请求处理器 `createAgentRequestHandler(service, options)`，完成校验、路由、查询参数（含 `waitMs`）、响应信封；Token 校验通过注入函数完成；路由包含 `/v1/jobs/:id`、`/v1/jobs/:id/cancel`；长轮询接受 `AbortSignal`。
- `server.ts`：`AgentApiServer` —— 桌面端懒加载 `http`（`window.require`），2 MiB 请求体上限，`start/stop/setToken/address`，构造时可注入 handler 以便真实 `node:http` 测试；把请求关闭/服务停止转成 `AbortSignal` 传给 handler，`stop()` 中止所有等待器并关闭连接。Host 校验接受 `127.0.0.1:<port>` 与 `localhost:<port>`。

需要顺带扩展的现有模块：

- `src/tag-ops.ts`：新增标签变更规划（预览受影响笔记和前后标签）与逐项应用结果；`changeTagEverywhere` 保留兼容，继续服务 UI。
- `src/cover-gc.ts`：抽出 `planDeletionCovers` 供删除预览与实际清理共用；`TrashResult` 增加失败路径和移除封面列表。
- `src/organize-ai.ts`：抽出 `moveOrRenameNote` 之类的移动/重命名 helper，供接口和现有批量整理复用，保证重名后缀规则一致；`src/note-writer.ts` 的 `ensureFolder` 增加并发容忍。

### 6.3 设置页、构建与主插件

- `src/secrets.ts`：`SECRET_IDS.agentApiToken`，新增 `readAgentToken` / `ensureAgentToken` / `rotateAgentToken`；`secretStorage` 不可用或写入后读回不一致时返回明确失败原因（§4.1）。
- `src/settings.ts`：新增“Agent 接口 / Agent API”分区：
  - 启用开关（移动端禁用；Keychain 不可用禁用并提示原因）
  - 端口输入（1024–65535，非法恢复并提示）
  - 状态行（已停止 / 启动中 / 运行中 `http://127.0.0.1:<port>` / 失败原因 / 当前活动任务与排队数）
  - Token 行（已生成/未生成；复制 Token；重新生成 Token，附“重新生成后需更新 Agent 配置并重启 MCP server”提示）
  - **桥接脚本行**：“安装/更新桥接脚本”按钮——把内嵌的 bridge 写到插件目录 `<manifest.dir 或 configDir/plugins/id>/agent/mcp.mjs`，按文件头版本注释与内嵌版本对比显示“未安装 / 已安装 0.3.0 / 有新版本”；未打包（构建占位）时提示“请从 GitHub Release 下载或更新插件版本”；安装/更新后提示需重启 MCP server
  - “允许 API 采集内网/localhost 目标”开关（默认开，附风险提示文案）
  - “复制 OpenCode 配置 / 复制 Claude Code 配置 / 复制通用 MCP JSON”按钮（把端口、安装后的脚本绝对路径、Token 填进去；未安装时仍生成并附提醒；取不到 vault 绝对路径时用明显占位符）
  - 提示：Token 拥有本机书签读写删权限，不要把配置提交到版本库。
- **桥接内嵌构建（scripts/embed-bridge.mjs）**：
  - `agent/` 先构建出压缩后的自包含 `dist/mcp.mjs`（头部 banner `// bookmarker-agent <version>`）；
  - `scripts/embed-bridge.mjs` 读取它，生成 `src/generated/bridge-source.ts`（导出脚本字符串与版本；缺失时生成空串 + `available:false` 占位），**不提交仓库**；
  - 插件构建顺序：`npm run build` = 构建 agent → 生成 bridge-source → `tsc` → esbuild；`npm test` 前也先生成（允许缺失占位）；`eslint.config.mjs` 忽略 `src/generated/**`；`tsconfig` 正常包含它（放 `src/` 下）；开发时改 `agent/` 后需重跑生成脚本，`npm run dev` 文档说明；
  - 插件依赖仍不增加；`main.js` 体积增量以实测为准（见 §6.4 的阈值与备选）。
- `src/main.ts`：持有 `AgentApiServer` 与状态；`onload` 中 `syncAgentApi()`，根据桌面端/启用/端口/Token 启动、重启或停止，启动失败只提示一次并记录状态；`rotateAgentToken()` 调服务 `setToken`；`onunload` 停服务、中止长轮询、停止任务并清空内存。
- **i18n 边界**：当前 `test/i18n.test.ts` 只扫描 `src/` 顶层 `*.ts` 文件，`src/api/` 子目录不在扫描范围内。`src/settings.ts` 中新增的设置页文案会自动被检查；API 的错误 `message` / `nextAction` / 工具描述是给 Agent 看的英文，**不走 `t()`**；但如果任务级 Notice 等用户可见字符串放在 `src/api/` 下，必须手动补中文翻译，并在 `i18n.test.ts` 增加一项针对这些已知 key 的检查（或把 Notice 文案常量放在顶层/经 UI 层生成），不能因为目录未被扫描而漏译。

### 6.4 `agent/` 独立包（MCP Server + CLI）

```
agent/
  package.json          bookmarker-agent, type module, engines node >= 20, private
  tsconfig.json
  esbuild.config.mjs    产出 dist/mcp.mjs、dist/cli.mjs（自包含 bundle、platform=node、format=esm、release 压缩 + 版本 banner）
  src/
    config.ts           BOOKMARKER_API_URL（默认 http://127.0.0.1:27125）、BOOKMARKER_API_TOKEN（必填）、BOOKMARKER_API_TIMEOUT_MS（非等待请求默认 300000）
    client.ts           fetch + Bearer 头 + 单请求超时 + 统一信封解析 + 可读网络错误（连接拒绝/401/403/413 指引）
    tools.ts            14 个工具定义、zod 校验、处理函数（MCP 与 CLI 共用）
    jobs.ts             waitForJob：GET /v1/jobs/:id?waitMs=5000 分段长轮询、MCP progress、JobView 摘要/裁剪
    submit.ts           提交前条数/体积预检：MCP 用于报可操作错误；CLI 用于自动拆分成多个任务
    mcp.ts              官方 @modelcontextprotocol/sdk McpServer + stdio transport
    cli.ts              命令行入口
  test/                 client / jobs / submit / tools / MCP stdio 冒烟 / CLI 测试
  README.md
```

- 依赖只在 `agent/package.json`：`@modelcontextprotocol/sdk`、`zod`；devDependencies：`typescript`、`esbuild`、`@types/node`；测试用 Node 自带 `node --test`。根 `package.json` 不加运行时依赖。`agent/` 是独立 Node 包，可用 `fetch` 与任何 Node 模块；CLAUDE.md 的 `requestUrl`/无 Node 模块约束只适用于插件 `src/`。
- 构建产物自包含，运行只需 Node 20+；新增忽略 `agent/dist/`、`agent/test-dist/`、`src/generated/`。
- **分发与安装**：
  - 主路线——内嵌 + 一键安装（§6.3）：`mcp.mjs` 压缩后嵌入 `main.js`，设置页写出到插件目录；版本与插件一致；复制配置自动使用该绝对路径。
  - 兜底——Release 附件：`release.yml` 把压缩后的 `dist/mcp.mjs` 作为 `bookmarker-agent-<version>.mjs` 附到 GitHub Release，供手动安装/手动指定路径。
  - 体积阈值与备选：实测压缩后的 `mcp.mjs` 大小并在构建日志打印；若嵌入导致 `main.js` 超过约 **2 MB**（压缩前）或加载明显变慢，则**放弃内嵌**，改为 Release 附件 + 设置页提供“桥接脚本路径”手动输入并把该路径写进复制配置——**不改用手写 JSON-RPC 协议实现**（MCP 协议/客户端兼容风险远大于体积收益）。
  - 开发者路径：克隆仓库后 `npm ci && npm run build` 于 `agent/` 即得 `agent/dist/mcp.mjs`，配置可直接指向它。
- **stdio 纪律**：stdout 只写 MCP 协议消息；日志/错误只写 stderr，绝不输出 Token 或完整请求体。
- 工具 annotations：`status`/`get_taxonomy`/`list_bookmarks`/`get_bookmarks`/`get_job`/`list_jobs` 只读；`preview_capture` 只读+`openWorldHint`；`capture_bookmark`/`capture_bookmarks` 联网写入；修改/删除/取消标 `destructiveHint`（按客户端约定）；工具描述提醒批量采集逐条消耗模型额度、单条与批量的区别（单条 interactive 优先，批量 FIFO）。
- Server instructions（英文）说明：这是本机 Obsidian Bookmarker 的工具；先看 `status`/`get_taxonomy`；批量 URL 直接 `capture_bookmarks`（单次 ≤2000 条，更多拆多次）；若返回运行中按 `nextAction` 用 `get_job` 继续等，不要重复提交；修改/删除先 dry-run 再 `apply:true`；路径以工具返回为准；刚写盘的笔记在 `list_bookmarks` 里可能滞后几秒，以采集返回路径为准。
- 返回：成功用 `content: [{ type: "text", text: JSON.stringify(result, null, 2) }]` + `structuredContent`；连接失败/401/413 等返回 `isError: true` 和可操作提示。逐项业务失败保留在结果数据里。
- 超时：单次非等待 HTTP 请求默认 300 秒（`BOOKMARKER_API_TIMEOUT_MS` 可调，用于 `preview_capture` 等可能调用模型的同步接口）；带 `waitMs` 的请求超时 = `max(30000, waitMs + 15000)` 毫秒。若长轮询某段返回时任务仍未终态，桥接器继续发下一段 5000ms 长轮询，直到终态或本次等待总时长 `waitMs` 用完。
- **CLI** 环境变量同上（Token 不通过命令行参数传）。子命令：`status`、`taxonomy`、`list`、`get`、`preview`、`capture [--file urls.txt] [--preview] [--no-wait] [--wait-ms]`、`update <plan.json> [--apply]`、`rename-tag`、`delete-tag`、`delete`、`jobs`、`job <jobId> [--wait-ms]`、`cancel-job`；支持 `--json`。退出码：0 成功/预览成功；1 有失败项/任务被取消；2 用法或配置错误；3 连接/鉴权/协议错误。CLI 的 `capture` 是唯一自动拆分超限输入（>2000 条或 >1.8 MiB）的入口。
- **为什么不是插件直出 MCP-over-HTTP**（记入 ADR-006）：Claude Code / OpenCode 虽支持 HTTP 传输的 MCP，但在 Electron 渲染器内实现 JSON-RPC + SSE 会话协议面大、连接管理与移动端安全论证复杂，且客户端支持参差；stdio 桥接让协议复杂度留在 Node 侧、CLI 复用同一套工具逻辑、移动端零风险。桥接分发成本已由内嵌安装 + Release 附件解决。

### 6.5 接入配置示例

OpenCode（当前官方文档 V2 的 `mcp.servers` 格式，实现时再核对一次官方文档）：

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

Claude Code（`.mcp.json`）：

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

```bash
claude mcp add --env BOOKMARKER_API_URL=http://127.0.0.1:27125 --env BOOKMARKER_API_TOKEN=<token> --transport stdio bookmarker -- node "D:\vault\.obsidian\plugins\bookmarker\agent\mcp.mjs"
```

- 设置页“复制配置”自动填入端口、实际安装后的脚本绝对路径与 Token；README 中英文写完整步骤。
- **客户端超时说明（README 必写）**：所有 MCP 默认等待 ≤ 25 秒，适配多数客户端默认超时；客户端超时更短时用 `waitMs: 0` + `get_job`，或按客户端文档调大工具超时。
- Token 写入配置文件属预期行为，但不要提交到版本库；轮换 Token 或更新桥接脚本后需同步更新配置并重启 MCP server。
- `BOOKMARKER_API_URL` 用 `127.0.0.1` 或 `localhost` 均可（Host 白名单都接受）。

## 7. 实施顺序与验收

| 阶段 | 内容 | 退出标准 |
|---|---|---|
| 1. 采集核心重构 | 抽出 `capture-core.ts`（预算与 `onFallback`/超时）；`captureBookmark` 改 UI 包装并共享写锁；`ensureFolder` 容忍目录竞态；UI 落盘登记/标脏索引 hook | 原有采集/Review/扩展/移动端行为不变，原有测试与新增测试通过 |
| 2. 领域服务、写锁、查重索引与任务队列 | `types.ts`、`validate.ts`、`duplicate-index.ts`、`jobs.ts`、`wayback-pacer.ts`、`service.ts`；扩展 `tag-ops.ts`、`cover-gc.ts`、移动 helper；内存 fake vault 测试（含 UI 事件/外部变更模拟） | 无 HTTP 无 UI 下全部通过测试；写锁只在写盘/修改时持有；**预算超时、取消安全点、interactive 优先调度、直接扫描查重/批内前条失败后条成功、长轮询清理、终态优先级、筛选分页、淘汰瘦身**全部正确 |
| 3. 本机 HTTP + 设置页 | `handler.ts`、`server.ts`、Keychain Token（含读回校验与不可用降级）、设置分区（含桥接安装按钮）、`main.ts` 生命周期、i18n、styles、真实 `node:http` 测试（含长轮询断开清理） | 构建、lint、测试通过；curl 验证 401/403（含 localhost Host）/200/413、端口切换、Token 轮换、启停；Keychain 不可用路径通过单测模拟 |
| 4. 桥接构建链 + `agent/` 包 | `scripts/embed-bridge.mjs`、构建 pre-step、eslint 忽略 generated；MCP server、CLI、`jobs.ts` 长轮询/进度、`submit.ts` 校验/CLI 拆分、错误映射、配置生成文案、包测试、README；`ci.yml` agent job 与构建顺序；`release.yml` 附件；记录实测 main.js 体积 | agent 构建/压缩/测试通过；MCP stdio 冒烟通过；**设置页内嵌安装流程可用**；OpenCode / Claude Code 实际可连接并跑通批量任务；体积未超阈值或已切换到手动路径备选 |
| 5. 文档、版本与交付 | 版本 `0.3.0`（根 `package.json`、`package-lock.json`、`manifest.json`、`versions.json`、`agent/package.json`）；更新 `README.md`、`README_EN.md`、`CLAUDE.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`.gitignore`；补 ADR-006；全量构建/测试/真实批量验收；部署到 vault 只复制 `main.js`、`manifest.json`、`styles.css`（不覆盖 `data.json`）及（可选）手工验证安装；commit 并推送 fork | 全部测试与手工验收通过，commit/push 完成 |

**测试重点**

- 插件测试：
  - 校验与 overrides；strict 字段校验；`expectedModified` 冲突（>` mtime`）；重复 path 拒绝；
  - DuplicateIndex：直接扫描构建、多 path 集合删除不丢映射、增量登记/移动/删除、外部变更防抖重建、批内前条成功→后条 duplicate、前条失败→后条照常处理（含归一化重复）；
  - JobManager：单 worker interactive 优先（批量运行中提交单条，在条目之间插入）、batch FIFO、进度与终态优先级、入队非法条目即失败、筛选分页、保留 20 个与瘦身、取消（排队立即；等锁放弃不写；写入中完成后停止；`cancelling`→`cancelled`）、单步预算超时（fake 挂起执行器）、长轮询进度提前返回/超时/AbortSignal 清理；
  - handler/server：401、Host（`127.0.0.1`/`localhost` 通过、`evil.test` 403）、Origin 403、无 CORS、415、413（带拆分指引）、400/404/405、任务路由与 `waitMs`、真实 `node:http` 启停/Token 轮换/长轮询断开清理；
  - service：读写（正文/自定义字段不变、重名后缀、内部目录拒绝）、标签操作、封面清理预览、`allowPrivateTargets:false` 拒绝内网目标、`get_bookmarks` 正文截断、审计行不含 URL/Token、任务级 Notice 中文文案检查；
  - Token Keychain：生成/轮换、读回不一致/不可用降级、`persistedSettings` 不含 Token；原有 104 个测试继续全部通过。
- agent 测试：
  - HTTP client 错误映射（连接拒绝/401/403/413 可读文案）与超时（`max(30000, waitMs+15000)`）；
  - `waitForJob` 5000ms 分段长轮询、终态/超时/进度通知去重；
  - `submit`：MCP 超 2000 条或 1.8 MiB 给出可操作错误；CLI >2000 条或 >1.8 MiB 自动拆分（含边界值）；
  - 14 个工具输入输出、裁剪规则（≤25 全量 / >25 summary+problems+itemsOmitted）、`waitMs` 统一、zod strict；
  - MCP stdio 冒烟：14 个工具，`capture_bookmarks` running→`get_job`→completed，`capture_bookmark` 慢任务返回 pending 扁平结果并可用 `get_job` 续查；
  - CLI `--file`、`--wait-ms`、`--no-wait`、退出码、不泄露 Token、`mcp.mjs` 版本头与压缩产物可运行；
  - 嵌入生成脚本：缺失占位/正常嵌入/版本号写入。

**手工验收**

1. 设置页开启接口 → 无 Token 401、带 Token 200；`Host: evil.test` 或带 `Origin` 返回 403、无 CORS 头；`Host: localhost:<port>` 返回 200；`allowPrivateTargets:false` 时内网 URL 被拒绝且 `status.capabilities` 显示为 false。
2. 设置页点“安装桥接脚本”→ 状态显示已安装版本；OpenCode / Claude Code 接入后能看到 14 个工具；关闭 Obsidian 后返回“Obsidian 未运行”清晰错误，重开后恢复；更新脚本后按提示重启 MCP server 生效。
3. 准备 40–100 个真实 URL（含新 URL、已收录、404、重复、归一化变体）用 `capture_bookmarks` 一次提交：单次调用约 25 秒内返回（完成或运行中，之后按 `nextAction` 用 `get_job` 等到终态）；新 URL 全部落盘、无弹窗、不自动打开笔记，面板实时刷新且界面不卡；重复/404 正确归类。
4. **批内重复 semantics**：同一任务里混入 2 个相同 URL 和 1 个归一化变体 → 只有一份笔记，后续重复条目标 `duplicate` 且 `inBatch:true`；单元测试另验证“前一条失败时后一条相同 URL 仍能成功”。
5. **交互任务插队**：启动一个较慢的批量任务，再调 `capture_bookmark`：单条在当前批量条目结束后先执行并尽快返回，不用等整个批量任务；`update_bookmarks apply` 可在采集条目间隙完成。
6. **挂死 URL 验收**：任务里放一个指向不响应端口的 URL，该条在准备预算内记 `failed (timeout)`，任务继续并最终 `completed_with_errors`；对正在抓取/排队的任务调 `cancel_job`，观察 `cancelling → cancelled`，不会留下半截笔记。
7. **500+ 条压力**：真实或本地桩 URL 跑一次 500+ 条任务——Obsidian 全程可交互、board/书签栏不卡顿（现有 300ms debounce 生效）、内存可接受（终态瘦身后 `get_job` 仍可查）；Wayback 经 pacer 串行不触发限流；期间手动在 Obsidian 新建/删除书签后 API 查重仍正确。
8. `mode:"preview"` 不写任何文件；共享 overrides 与条目级 overrides 合并正确；精确重复永远跳过，`onDuplicate:"allow"` 只放行归一化重复；预演任务终态后条目已瘦身（仅保留摘要）。
9. `update_bookmarks` 预览不写盘；`apply:true` 后标题/标签/文件夹/收藏/隐藏正确，正文 `## Notes`、封面 embed、自定义 frontmatter 原样保留；重名自动加后缀；预览后手动改同一文件，带 `expectedModified` 的 apply 报 `conflict`，不带则以当前内容为准；重复 path 请求被拒绝。
10. `rename_tag`/`delete_tag` 预览与实际一致；`delete_bookmarks` 预览列出孤立封面，应用后笔记进回收站，只清理插件下载且无其他引用的封面；console 出现审计行（无 URL/Token）；多条目任务首尾各一条中文任务 Notice。
11. 修改端口、重新生成 Token 后旧 Token 立即失效（`data.json` 无 Token 明文，Keychain 有 `bookmarker-agent-api-token`、模拟 Keychain 不可用时接口无法启用）；桥接器对 401 给出“轮换/重启”指引，更新配置并重启 MCP server 后恢复；关闭接口后端口拒绝连接。
12. 移动端/构建检查：`src/` 无静态 Node 导入（`src/generated/` 为构建产物字符串且 eslint 忽略），`npm run lint`、`npm run build`（含 agent 前置构建与 bridge 生成）、`npm test` 通过；CLI `capture --file urls.txt` 超 2000 条或体积超限自动拆分；退出码正确；`main.js` 实测体积在阈值内。
13. **普通用户路径**：在没有克隆仓库的机器上，仅通过“安装 Obsidian 插件 + 设置页按钮 + 复制配置”完成全部接入（验证分发链路闭环）。

## 8. 文件变更总览

**新增**

- `src/capture-core.ts`
- `src/api/types.ts`、`validate.ts`、`duplicate-index.ts`、`jobs.ts`、`wayback-pacer.ts`、`service.ts`、`handler.ts`、`server.ts`
- `src/generated/bridge-source.ts`（构建时生成、gitignore）
- `scripts/embed-bridge.mjs`
- `test/agent-*.test.ts`（含 duplicate-index、jobs、handler、server、service、capture、i18n 补充）
- `agent/`：`package.json`、`package-lock.json`、`tsconfig.json`、`esbuild.config.mjs`、`src/{config,client,tools,jobs,submit,mcp,cli}.ts`、`test/*.test.ts`、`README.md`
- `docs/architecture/ADR-006-agent-api-and-mcp.md`（实施时记录最终决策，含“为何不直出 MCP-over-HTTP”、内嵌与手动路径备选）

**修改**

- `src/capture.ts`、`src/classifier.ts`、`src/note-writer.ts`（`ensureFolder` 竞态容忍）、`src/organize-ai.ts`、`src/tag-ops.ts`、`src/cover-gc.ts`、`src/secrets.ts`、`src/settings.ts`、`src/main.ts`、`src/i18n.ts`、`styles.css`
- `package.json`（构建/测试脚本顺序、版本）、`package-lock.json`、`esbuild.config.mjs`、`eslint.config.mjs`（忽略 `src/generated/**`）
- `.gitignore`（`agent/dist/`、`agent/test-dist/`、`src/generated/`）
- `manifest.json`、`versions.json`（版本 `0.3.0`，`minAppVersion` 保持 `1.11.4`）
- `.github/workflows/ci.yml`（新增 agent job、构建顺序；确保 Linux 下 `npm test` 正常）、`.github/workflows/release.yml`（附 `bookmarker-agent-<version>.mjs`）
- `README.md`、`README_EN.md`、`CLAUDE.md`、`CONTRIBUTING.md`、`CHANGELOG.md`
- `test/i18n.test.ts`（如新增对 `src/api/` 用户可见 Notice 文案的已知 key 检查）

## 9. 明确限制与风险

- **Obsidian 必须开着**且加载了插件；接口和任务随插件关闭/卸载停止。多窗口/多 vault 同时开时只有一个实例能占端口（其余显示端口占用错误）。
- **任务仅内存保存**：Obsidian 重启/插件重载后 `job_not_found`，已保存的笔记保留；重新提交时由重建的索引跳过已有 URL。客户端中止一次 MCP 调用不会停止插件侧任务，要取消请用 `cancel_job`。终态任务条目会瘦身；超过 25 条的预演任务不再保留完整草稿（≤25 条保留）。
- **单条/批量调度**：单条 interactive 任务可优先于批量任务排队，但**多个批量任务之间严格 FIFO**——一个 2000 条长任务会让后面的另一个批量任务等待；Agent 可先看 `status.activeJob`/`queuedJobs` 规划。单条任务最坏也要等当前批量条目完成或超预算（≤120s）。
- **预算超时的底层请求无法真正中止**：`requestUrl`/模型调用超时后底层请求可能仍在后台消耗网络或模型额度，但不会写盘、不会阻塞队列；写盘阶段不强制超时，只受写锁和本地文件操作速度约束。
- **`allowPrivateTargets` 默认开启**：持有 Token 的 Agent 可以让插件抓内网/localhost 页面并把元数据带回；被 prompt injection 诱导的 Agent 可能借此探测内网。可关闭该开关；关闭后使用 `isSafeRemoteUrl`，它只检查字面主机，不解析 DNS，不能防 DNS rebinding。
- **preview 与 apply 之间可能有人动过文件**：不带 `expectedModified` 时，apply 以写锁内当前内容为准，预览之后的人工修改会在 patch 指定字段上被覆盖（正文/自定义字段不动）。`expectedModified` 基于 mtime，同一毫秒内的修改无法察觉。
- **Token 会写进 Agent 配置**：Token 本身存 Keychain，但外部 Agent 需要通过 env/配置拿到它；不要把配置提交到版本库，泄露时在设置页重新生成。**轮换 Token 或重新安装/更新桥接脚本后，必须更新配置并重启 MCP server**，否则运行中的桥接进程仍用旧 Token/旧脚本。
- **删除的可恢复性取决于 Obsidian 设置**：`trashFile` 遵循用户“删除文件”设置；如果用户设成永久删除，`delete_bookmarks` 也会永久删除。
- **更新不改正文**：`update_bookmarks` 只改 frontmatter，不重写正文标题或其他正文内容；正文编辑留到后续工具。
- **批量采集逐条调用模型**：条数多会产生费用与时间；顺序执行避免服务商限流，但不并发加速；`mode:"preview"` 也消耗模型调用；预演与单条同步 `preview_capture` 可能和运行中的任务并发调用模型（最多 1 个运行条目 + 并发预演），由调用方节制。
- **请求大小/条目限制**：单任务上限 = min(2000 条, 2 MiB 体积)；更大列表由 Agent 拆多次（MCP 直接报可操作错误）或 CLI 自动拆任务。
- **list 结果有秒级缓存滞后**：`list_bookmarks`/`get_taxonomy` 基于 metadataCache，刚写盘几秒内的笔记可能未出现；`get_bookmarks` 直读文件无滞后。
- **隐藏书签不是安全边界**：隐藏锁只是 UI 软锁；持有接口 Token 的 Agent 可通过 `includeHidden`/`hidden` 看到隐藏书签。这符合本机全信任模型，文档注明。
- **内嵌桥接体积**：为普通用户一键安装，`main.js` 会增大；已设实测阈值与“手动脚本路径 + Release 附件”备选（§6.4）。

## 10. 后续扩展路线

新增操作只需要：`service.ts` 加方法 → `handler.ts` 加路由 → `agent/src/tools.ts` 注册工具 → 补测试；HTTP 协议、任务队列和 MCP 配置不变。任务模型已含 `kind`、`lane`，可扩展到非采集类任务。

1. `refresh_bookmarks`：重新抓取页面元数据、重新分类，预览/应用（复用 `refresh-card.ts` 逻辑，保留本地封面与正文；复用任务队列与预算）。
2. `append_bookmark_note` / `update_bookmark_body`：受控编辑正文（追加带日期笔记复用 `appendNote`；正文覆盖需预览并保护封面 embed）。
3. `check_broken_links` / `clean_up_broken_links`：失效链接探测与清理（Wayback / 移到 `_broken` / 标记），预览后可应用。
4. `deduplicate_bookmarks`：按 URL 归一化分组预览合并方案，应用复用 `organize-dedup.ts` 的合并与回收站逻辑（DuplicateIndex 可直接复用）。
5. `retag_bookmarks` / `suggest_folder_moves`：把 `organize-ai.ts` 的批量采模型、预览确认流程无头化。
6. `open_board`：让 Agent 在 Obsidian 中定位到某个分类/域名/搜索。
7. `import_raindrop`：可选高级工具，复用任务队列并单独做配额/预览保护。
8. 任务状态落盘（跨插件重载恢复任务进度），视 v1 使用反馈决定。

## 11. 完成定义

- 插件与 `agent/` 包各自的构建、类型检查、lint、测试全部通过；第 7 节手工验收全部通过（含 500+ 条压力、interactive 插队、挂死 URL、批内重复与普通用户路径）。
- 40–100 个真实 URL 的批量采集在 OpenCode/Claude Code 中一次工具调用即可启动，最终拿到完整汇总；期间 Obsidian 正常可用、整理操作与单条采集可穿插执行、断线重连能继续查询任务；挂死 URL 不影响任务收尾。
- 桥接脚本经设置页一键安装即可用，配置复制即所得（或按体积阈值切换到 Release 附件 + 手动路径备选）；GitHub Release 附独立文件。
- 版本统一为 `0.3.0`；部署到 vault 只覆盖 `main.js`、`manifest.json`、`styles.css`，不覆盖 `data.json`；修改提交并推送到 fork `origin/main`；中英文 README 均含 Agent 接口 / MCP / 批量任务 / 超时与分发完整说明。

## 12. 评审修订记录（v3，相对 v2）

1. **批内查重修正**：删除“入队时把同批相同 raw URL 静态标记为 duplicate”的设计（v2 会在前一条失败时误杀后一条）；改为入队只校验，重复严格按处理顺序经 DuplicateIndex 判定，前一条保存成功后续条才 `duplicate (inBatch:true)`。
2. **DuplicateIndex 一致性**：明确为服务级内存索引，直接读文件全量构建（不再依赖 metadataCache 作为初始来源），支持同一 key 多 path 集合、增量登记/移动/删除、UI 写盘 hook 与外部 vault 变化防抖重建；解决“上一任务刚写、下一任务从滞后缓存重建索引”的漏洞。
3. **调度改进**：单条任务设为 interactive 通道，在批量任务条目之间优先执行，解决 v2 “单条排在 2000 条批量任务后面”的体验问题；批量任务之间仍 FIFO。
4. **预算/取消表述修正**：预算只约束准备阶段（抓取/分类/截图/合计 120s），写盘不中断；取消细化为安全点（排队/等锁立即放弃、抓取/分类至预算到期、写盘中完成后停止），不再宣称“总耗时含写盘必然 ≤120s”；明确模型超时记失败而不退回启发式，仅快速报错才回退。
5. **等待参数统一**：全部改为 `waitMs`（移除 `waitTimeoutMs` 与 `wait` 布尔），`0` = 不等待；统一 HTTP/MCP/CLI 名称，减少 Agent 误用。
6. **创建任务响应统一**：`POST /v1/capture/jobs` 等待后返回与 `GET /v1/jobs/:id` 同形的 JobView（`{job, items, itemsPage, nextAction?}`），不再一处说“立即返回摘要”一处接受 `waitMs`；`capture_bookmark` 明确定义终态/未完成扁平联合的 status 枚举。
7. **MCP 与 CLI 拆分职责**：MCP `capture_bookmarks` 固定 1–2000 条、不自动拆分，超限返回可操作错误；仅 CLI 自动按 2000 条/1.8 MiB 拆分（消除 v2 中 `submit.ts` 供 MCP 自动拆分与 zod 上限 2000 的矛盾）。
8. **长轮询清理**：补充服务端等待器在客户端断开、返回、服务停止时注销/清理；`server.stop()` 中止等待器。
9. **桥接构建与体积备选**：补 `scripts/embed-bridge.mjs`、eslint 忽略 generated、构建/测试 pre-step；压缩产物并实测体积；备选改为“不内嵌，Release 附件 + 手动脚本路径”，删去 v2 “体积超标就手写 JSON-RPC”的高风险备选；补 vault 绝对路径获取（`manifest.dir`/`configDir` 回退 + `FileSystemAdapter.getBasePath()`）与安装/更新脚本后重启 MCP server 说明。
10. **i18n 边界事实修正**：当前 `i18n.test.ts` 只扫描 `src/` 顶层文件，`src/api/` 不在其中；明确设置页文案自动覆盖，放在 `src/api/` 的任务级 Notice 需手动补中文并加显式测试，API 英文常量不走 `t()`。
11. **界面防抖现状**：书签面板与书签栏已有 300ms debounce，不再写成“需要新增”；改为验收确认批量写盘期间流畅。
12. **安全细节**：补 `allowPrivateTargets:false` 的校验位置/错误码与 `isSafeRemoteUrl` 仅按字面主机检查（不防 DNS rebinding）的说明；Token 写入后读回校验；Keychain 不可用不降级。
13. **小项收紧**：`update_bookmarks` 拒绝重复 path、`expectedModified` ISO 校验与毫秒精度说明；`get_taxonomy` 明确只统计书签标签；`get_bookmarks` Unicode 安全截断；`status.activeJob` 增加 `lane/kind/queuedJobs`；预演任务（>25 条）瘦身后不保留完整草稿的提示；审计行不记录 URL 列表。
14. **测试/验收同步**：新增 interactive 插队、前条失败后条成功、多 path 索引、长轮询 abort 清理、MCP 不自动拆分/CLI 自动拆分、嵌入构建等测试与手工验收项。
