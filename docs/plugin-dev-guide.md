# Qizuo 工具箱 · 插件开发指南

本指南面向想为 **Qizuo 工具箱** 编写本地插件的开发者。读完并按「快速开始」操作，你可以在 5 分钟内做出一个能导入、能运行、数据可持久化的插件。

> 应用内入口：**工具管理 → 插件开发指南**（会打开本文件的本地副本）。
> 配套示例：安装版在 `<安装目录>/resources/examples/sample-plugin/`，源码仓库在 `deploy/examples/sample-plugin/`。

---

## 0. 随包示例

安装包与仓库内提供两个可直接导入的示例，**建议先各导入一次**再动手写自己的：

| 示例目录 | 支持平台 | 用来看什么 |
| --- | --- | --- |
| `deploy/examples/sample-plugin/`（安装版：安装目录 `examples/sample-plugin`） | 全部（Windows + macOS） | 双平台插件的标准写法：`storage` 存数据、`notification` 发通知、`systemInfo` 取平台信息 |
| `deploy/examples/sample-mac-only/`（安装版：安装目录 `examples/sample-mac-only`） | **仅 macOS** | 单平台插件的完整写法：`manifest.platforms` 声明 + 运行时平台判断降级 |

单平台示例在 Windows 上导入会被拒绝（提示「仅支持 macOS」），这正是 §4.3 描述的行为。

---

## 1. 插件是什么

Qizuo 工具箱的工具分两类，对外契约完全一致（同一套 `ToolManifest`、`ToolContext`、启停、收藏、权限与数据规则）：

| 类型 | 来源 | 开发方式 |
| --- | --- | --- |
| 内置工具 | 随应用发布 | Vue SFC + TypeScript（仅应用自身开发使用） |
| **本地插件** | 用户通过「导入本地插件」安装 | **`manifest.json` + 纯 ESM 的 `main.js`**，无需构建工具 |

本地插件的运行方式：

- 插件代码由宿主通过自定义协议 `qizuo-plugin://<插件 id>/...` 动态 `import` 到**渲染进程**，与主界面在同一个页面上下文里运行（v1 不做 iframe/Worker 沙箱）。
- 插件**不能**访问 Node.js API、文件系统或直接打开网络；只能通过宿主提供的 `ctx` 对象调用受控 API（需要用户在 manifest 中声明能力，敏感能力首次使用时还需用户授权）。
- 生产环境启用严格 CSP：禁止外部脚本与网络请求，只允许加载 `qizuo-plugin://<id>/` 下的自有资源。
- 因此：**只从可信来源导入插件**，并在分享插件时提醒使用者同样只信任可信来源。

---

## 2. 快速开始（最小插件）

一个本地插件最少只需**两个文件**，放在同一个文件夹里：

```
hello-plugin/
├─ manifest.json     # 插件清单
└─ main.js           # 入口模块（ESM）
```

### 2.1 `manifest.json`

```json
{
  "schemaVersion": 1,
  "id": "hello-plugin",
  "name": "Hello 插件",
  "description": "最小插件示例",
  "icon": "puzzle",
  "category": "other",
  "version": "1.0.0",
  "author": "你的名字",
  "platforms": "all",
  "capabilities": [],
  "builtin": false
}
```

### 2.2 `main.js`

```js
let container = null

export function mount(el, ctx) {
  container = el
  const title = document.createElement('p')
  title.textContent = 'Hello, Qizuo!'
  title.style.fontSize = '15px'
  el.appendChild(title)
  ctx.logger.info('hello-plugin mounted')
  ctx.ui.toast('Hello 插件已加载', 'success')
}

export function unmount() {
  if (container) container.innerHTML = ''
  container = null
}
```

### 2.3 导入并运行

1. 打开「**工具管理**」→ 点击右上角「**导入本地插件**」。
2. 阅读风险提示并确认，然后在系统对话框里选择插件文件夹（选 `hello-plugin` 这一层）。
3. 导入成功后切换到「**本地**」标签，点击该插件行的「**详情**」。
4. 在详情抽屉底部勾选「**我已了解风险并信任该插件**」。
5. 关闭详情，打开该插件的启用开关。
6. 回到首页（或收藏 / 最近 / 搜索）点击工具卡片，默认以独立窗口打开，即可看到 `Hello, Qizuo!`。

> 导入后插件默认**停用且未信任**；未信任前无法启用。

---

## 3. 目录结构与文件约定

```
my-plugin/
├─ manifest.json        # 必需：插件清单
├─ main.js              # 必需：ESM 入口模块
├─ icon.svg             # 可选：本地图标（svg / png / jpg / jpeg / webp）
├─ README.md            # 可选：给使用者看的说明
└─ lib/…、assets/…      # 可选：自己的模块与静态资源
```

导入时整个文件夹会被复制到数据目录下的 `plugins/<插件 id>/`：

- 安装版：`<安装目录>/data/plugins/<id>/`
- 开发模式：`apps/desktop/data/plugins/<id>/`

**不要**把 `node_modules`、构建缓存或大体积无关文件放进插件目录——它们会被原样复制。

### 3.1 入口 `main.js` 与生命周期

`main.js` 是一个**浏览器环境下的 ES Module**：

- 生产环境通过 `qizuo-plugin://<id>/main.js` 加载，**不要**写 `import ... from 'vue'` 等裸模块说明符（浏览器无法解析，需要自行打包为单文件）；可以 `import './lib/helper.js'` 这类**相对路径**模块（它们同样经由协议从插件目录加载）。
- 入口必须**命名导出 `mount` 函数**（`export function mount`、`export async function mount`、`export const mount = …` 或 `export { mount }`）；否则导入会被拒绝并提示「插件缺少入口文件或未导出 mount 函数」。
- 当前宿主调用的生命周期：

| 导出 | 必需 | 何时被调用 | 说明 |
| --- | --- | --- | --- |
| `mount(el, ctx)` | 是 | 第一次打开该工具（或重置 / 更新 / 淘汰后重新打开） | `el` 是宿主提供的容器元素（`div.qz-plugin-root`），插件只应操作它；可返回 Promise |
| `unmount()` | 否（推荐） | 停用、移除、更新、重置、退出、KeepAlive 缓存被淘汰、独立窗口关闭 | 清理计时器、全局事件监听、`el` 内容等 |
| `activate(ctx)` / `deactivate()` | 否 | **当前版本不调用** | 预留给未来版本，写了也不会被调用，请把初始化逻辑放在 `mount` 中 |

生命周期要点：

- 宿主对已打开的工具使用 KeepAlive 缓存（最多 6 个）。**切换页面再回来不会重新 `mount`**，DOM 与状态会保留；被停用 / 移除 / 更新 / 重置 / 淘汰时才会 `unmount`。
- 多次打开时若上次实例仍在缓存中，`mount` 不会重复调用——不要依赖“每次打开都会 mount”。
- `unmount` 必须自己清掉 `setInterval`、`setTimeout`、`window`/`document` 上的监听器（如果添加过）。插件若注册了全局监听而不清理，由插件自行负责。
- **不要修改宿主页头、菜单、路由或 `el` 之外的 DOM**；页头（返回、收藏、「⋯ 工具设置」）由宿主渲染，插件只能渲染 `el` 内的内容。
- 插件加载失败或 `mount` 抛错时，宿主显示错误面板（可重试 / 重置），不会影响其他工具。

### 3.2 静态资源与样式

- 插件目录内除 `.js` 外，还允许经 `qizuo-plugin://` 读取 `.css`、`.svg`、`.png`、`.jpg`/`.jpeg`、`.webp`、`.json`；其它扩展名一律返回 403。
- 引用资源的地址为 `qizuo-plugin://<插件 id>/<相对路径>`，例如：

```js
const img = document.createElement('img')
img.src = `qizuo-plugin://${ctx.pluginId}/assets/logo.svg`
```

- 样式可以直接在 `el` 内插入 `<style>` 标签或使用元素的行内样式；也可以给 `<link rel="stylesheet" href="qizuo-plugin://<id>/style.css">` 并加到 `el` 里（随 `unmount` 一起移除）。
- 宿主提供了 CSS 变量（如 `--qz-text`、`--qz-text-2`、`--qz-surface`、`--qz-bg`、`--qz-border`、`--qz-primary`、`--qz-r-sm` 等），建议优先使用，自动适配明暗主题。

### 3.3 插件图标

`manifest.icon` 支持两种形式：

1. **内置图标名**：如 `puzzle`（默认拼图）、`star`、`code`、`image`、`settings`、`folder`、`copy`、`check`、`clock`、`search`、`bell`、`volume`、`trash`、`info`、`warning`、`upload`、`download`、`save`、`list-todo`、`type`、`shield`、`grid`、`add`、`close`、`reset`、`more`、`back`、`braces`、`boxes`、`albums`、`apps` 等。
2. **本地图片相对路径**：如 `icon.svg`、`assets/icon.png`，支持 `.svg` / `.png` / `.jpg` / `.jpeg` / `.webp`，位于插件目录内，经 `qizuo-plugin://<id>/<路径>` 加载；加载失败时回退为拼图图标。本地插件建议使用自己的图标文件。

---

## 4. `manifest.json` 字段说明

| 字段 | 类型 | 必填 | 规则与说明 |
| --- | --- | --- | --- |
| `schemaVersion` | number | 是 | 必须为 `1`（其它值提示「插件版本不支持」） |
| `id` | string | 是 | 全局唯一；`^[a-z][a-z0-9-]{2,31}$`（小写字母开头，仅小写字母/数字/连字符，3~32 位）；同时用作插件目录名与 `qizuo-plugin://` 的 host |
| `name` | string | 是 | 1~12 个字符，工具显示名 |
| `description` | string | 是 | 1~24 个字符，一句话描述（显示在卡片、页头、搜索结果） |
| `icon` | string | 是 | 内置图标名或本地图片相对路径，见 §3.3 |
| `category` | string | 是 | `dev`（开发辅助）/ `text`（文本处理）/ `media`（图片与多媒体）/ `system`（系统与效率）/ `other`（其他） |
| `version` | string | 是 | semver，如 `1.0.0`、`1.2.0-beta.1` |
| `author` | string | 是 | 非空字符串 |
| `platforms` | `"all"` \| string[] | 是 | 声明支持的平台：`"all"`（Windows + macOS 全平台）、`["win32","darwin"]`（等价于全平台）、`["win32"]`（仅 Windows）、`["darwin"]`（仅 macOS）。**只支持一个平台时必须显式写出该平台**，宿主会在导入时校验，详见 §4.3 |
| `capabilities` | array | 是 | 能力声明数组（可为 `[]`），每项 `{ id, reason, methods? }`，见下 |
| `builtin` | boolean | 是 | 本地插件必须为 `false` |
| `alias` | string[] | 否 | 搜索别名，最多 8 项，每项 1~12 个字符 |
| `resetLabel` | string | 否 | 工具页底部重置按钮的文案，1~8 个字符；缺省为「重置」 |
| `layout` | `"page"` \| `"fill"` | 否 | 内容区布局，缺省为 `"page"`。`"page"` 表示内容随窗口高度增长、整页滚动；`"fill"` 表示内容区撑满并**内部滚动**（宿主容器切 `min-height:0; overflow:hidden`）。需要「左侧大纲 / 侧边栏与右侧内容分别独立滚动」时必须用 `"fill"` |
| `standaloneWindow` | boolean | 否 | 保留字段；当前版本打开方式由用户设置决定（默认独立窗口，可按工具覆盖为当前工作区） |
| `mcp` | object | 否 | MCP 声明 `{ enabled, tools? }`：`enabled: true` 表示本插件参与 MCP，工具会被登记到本机的 MCP Server；详见 §4.4 与 §11 |

### 4.1 `capabilities` 能力声明

```json
"capabilities": [
  { "id": "storage", "reason": "保存便签内容到本地数据库" },
  { "id": "file", "reason": "让用户选择要处理的文本文件", "methods": ["openFile"] },
  { "id": "clipboard", "reason": "把转换结果写入剪贴板" }
]
```

- `id` 必须是下方支持的能力之一；`reason` 必填且不少于 4 个字符，会展示在工具详情与首次授权确认框中；**如实填写**。
- `methods` 可选：只申请该能力的部分方法（例如 `["openFile"]`），未列出的方法调用会被拒绝。不填则允许该能力的全部方法。
- 声明了能力后，`ctx` 上对应对象的方法才可调用；**未声明就调用会被拒绝**（`PERMISSION_DENIED`）。
- 支持的能力与对应 `ctx` 方法见 §5。`image` 仅作声明用途（画布编解码由插件自己在渲染进程完成），没有对应的 `ctx` 方法；`screenColor` 已提供运行时接口（`ctx.screenColor.snapshot()`，见 §5.8）。
- `mcp` 是双向的：`capabilities` 里声明 `mcp` 表示插件**可以调用外部 MCP server**（`ctx.mcp`，见 §5.12）；而 manifest 顶层的 `mcp` 字段表示插件**可以被外部 MCP 客户端调用**（见 §4.4）。两者互相独立，按需声明。

### 4.4 MCP 声明（`mcp`）：让外部 AI 客户端调用你的工具

```json
"mcp": {
  "enabled": true,
  "tools": [
    {
      "name": "sample-note-read",
      "description": "读取示例便签当前保存的内容",
      "inputSchema": {
        "type": "object",
        "properties": {
          "withMeta": { "type": "boolean", "description": "是否附带保存时间" }
        }
      }
    }
  ]
}
```

- `enabled`：`true` 表示本插件参与 MCP；省略整个 `mcp` 字段或 `enabled: false` 表示不参与。
- `tools`：最多 32 个；`enabled: true` 时**必须至少声明 1 个**，否则导入会被拒绝。
- `name`：全局唯一，`^[a-z][a-z0-9_-]{1,63}$`。建议带插件前缀（如 `sample-note-read`），避免不同插件之间撞名。
- `description`：**直接展示给模型**，写清「做什么、什么时候用」，不少于 4 个字符。
- `inputSchema`：JSON Schema 子集，支持 `type` / `properties` / `items` / `required` / `description` / `enum` / `default`。

> 只有 manifest 里声明过的工具才会被注册。插件代码中多导出的工具一律忽略，避免插件私自扩大暴露面。

### 4.3 平台支持（`platforms`）：双平台与单平台插件

插件可以同时支持 Windows 与 macOS，也可以只支持其中一个。**这一节决定你的插件在两个平台上分别能不能用。**

#### 4.3.1 三种声明方式

| 写法 | 含义 | 效果 |
| --- | --- | --- |
| `"platforms": "all"` | 全平台（推荐） | Windows 与 macOS 都能导入、都能启用 |
| `"platforms": ["win32", "darwin"]` | 全平台（等价写法） | 同上；想显式列出两个平台时用这个 |
| `"platforms": ["win32"]` | 仅 Windows | **在 macOS 上导入会被拒绝**；在 Windows 上正常 |
| `"platforms": ["darwin"]` | 仅 macOS | **在 Windows 上导入会被拒绝**；在 macOS 上正常 |

> 只支持一个平台时**必须显式写出**，不能省略 `platforms` 字段（它是必填项）。
> `"platforms": []`（空数组）是非法结构，导入会提示「插件结构不合法」。

#### 4.3.2 平台不匹配时宿主的行为

- **导入阶段**：若 `platforms` 不含当前系统，导入会被拒绝并给出中文提示：
  「导入失败：当前平台不支持该插件（仅支持 macOS）」。此时插件文件**不会**被写入安装目录，插件表也不会留下记录。
- **已安装插件**：若插件文件被手工放入数据目录、或从另一台机器拷入，宿主扫描时会把它标记为「当前平台不支持」：
  - 工具管理页该行**置灰**，并显示「仅支持 macOS」/「仅支持 Windows」标签；
  - **启用开关不可点击**（后端也会拒绝）；
  - 详情页顶部显示同样的提示标签。
- 因此，**单平台插件的开发者要清楚声明**——写错成 `"all"` 会让用户在另一平台上看到一个打不开的工具。

#### 4.3.3 单平台插件必须自己做运行时判断

宿主只负责「能不能装、能不能启用」，**不会**替插件屏蔽平台特有代码。单平台插件要在运行时按平台降级，避免在不支持的系统上直接报错。

```js
// main.js
export async function mount(el, ctx) {
  const info = await ctx.systemInfo.get()      // 需在 manifest 声明 "systemInfo" 能力
  const isMac = info.platform === 'darwin'

  if (!isMac) {
    el.innerHTML = '<p class="hint">本工具仅支持 macOS，请在 macOS 上使用。</p>'
    return
  }

  // 只有 macOS 才会走到这里，可以安全调用 macOS 专属逻辑
  el.innerHTML = '<p class="hint">macOS 专属功能已启用</p>'
}
```

也可以在 `mount` 之前就判断，把降级提示做得更早、更明确。

#### 4.3.4 常见平台差异（写双平台插件时留意）

| 差异点 | Windows | macOS |
| --- | --- | --- |
| 主修饰键 | `Ctrl` | `Cmd`（`⌘`） |
| 常见快捷键 | `Ctrl+Shift+Q` 唤出/隐藏主窗口 | `Cmd+Shift+Q` |
| 菜单 | 无全局菜单栏，托盘承担入口 | 顶部系统菜单栏（应用菜单 + 托盘图标并存） |
| 关闭窗口 | 默认最小化到托盘（可在设置关闭该行为） | 不退出应用，Dock 点击可重新打开 |
| 路径分隔符 | `\\` | `/` |
| 文件对话框 | 传统 Windows 风格 | macOS 原生风格 |

提示文案与快捷键**不要写死** `Ctrl`：用 `ctx.systemInfo.get().platform` 判断，或在文案里同时写出两种写法。

#### 4.3.5 自检清单

- [ ] `platforms` 字段存在且非空；
- [ ] 只支持一个平台时写了该平台（`["win32"]` / `["darwin"]`）；
- [ ] 单平台插件在 `mount` 里做了平台判断并给出友好提示（而不是抛异常白屏）；
- [ ] 文案与快捷键未写死 `Ctrl`；
- [ ] 在**两个平台**都导入试过一次（或在不支持的平台确认被正确拒绝）。

### 4.2 校验规则速查

- `id`/`name`/`description`/`icon`/`version`/`author` 必须通过 §4 表格中的格式校验；
- `capabilities[].reason` 至少 4 个字符；
- 本地插件必须以 `builtin: false` 声明，且目录中存在 `main.js` 并导出 `mount`。
- `platforms` 必填且只能是 `"all"` 或 `["win32"]` / `["darwin"]` / `["win32","darwin"]`；空数组非法。

---

## 5. `ctx`（ToolContext）API 参考

`mount(el, ctx)` 拿到的 `ctx` 由宿主为当前插件创建，**闭包绑定你的插件 id**，所有调用都经过宿主校验与权限裁决。

### 5.1 `ctx.pluginId`

当前插件 id（只读字符串）。

### 5.2 `ctx.storage`（需声明 `storage`，**无需授权弹窗**）

本地持久化键值存储（落在 `qizuo.db` 的 `plugin_kv` 表，与其他插件按 `plugin_id` 隔离）。

| 方法 | 说明 |
| --- | --- |
| `get<T>(key): Promise<T \| undefined>` | 读取并反序列化；不存在返回 `undefined` |
| `set(key, value): Promise<void>` | 写入（序列化为 JSON）；`key` 不能为空 |
| `remove(key): Promise<void>` | 删除单个键 |
| `keys(): Promise<string[]>` | 列出当前插件的所有键 |
| `clear(): Promise<void>` | 清空当前插件的全部数据 |

- 值必须是可 JSON 序列化的数据（对象、数组、字符串、数字、布尔、`null`）；包含循环引用会报错。
- 配额（按 JSON 字符串的 UTF-8 字节计）：单个值 ≤ **1 MiB**，单个插件合计 ≤ **5 MiB**。
- 用户可以通过工具页「⋯ 工具设置 → 清空此工具数据」或详情页「移除插件并删除数据」清空这些数据；停用 / 仅移除插件不会删除数据。

```js
const saved = await ctx.storage.get('items')   // 没有时返回 undefined
await ctx.storage.set('items', [{ id: 1, text: '示例' }])
```

### 5.3 `ctx.file`（需声明 `file`，**敏感能力，首次会弹窗确认**）

| 方法 | 说明 |
| --- | --- |
| `openFile(opts?): Promise<OpenedFile \| null>` | 弹出系统文件选择框；`opts.filters` 为 `[{ name, extensions }]`（如 `[ { name: '文本', extensions: ['txt', 'json'] } ]`）；返回 `{ name, size, data: Uint8Array, path }`，用户取消返回 `null`。当前版本一次返回一个文件 |
| `saveFile(opts): Promise<string \| null>` | 弹出保存对话框；`opts = { suggestedName, data: Uint8Array, mime?, filters? }`；**成功返回保存后的完整路径**，取消/失败返回 `null` |
| `chooseSavePath(opts): Promise<string \| null>` | 只选路径不写内容，返回所选路径或 `null` |
| `selectPaths(opts?): Promise<SelectedPath[]>` | 弹出选择框，可多选文件或文件夹，返回 `{ path, name, isDirectory }[]` |
| `openDirectory(): Promise<OpenedDirectory \| null>` | 弹出目录选择框，返回 `{ path, name }` |
| `listDirectory(opts): Promise<DirEntry[]>` | 列出目录内容；`opts = { path, recursive? }`；返回 `{ name, path, isDirectory, size? }[]` |
| `rename(opts): Promise<string>` | 重命名已授权路径；`opts = { path, newName }`；返回新路径 |
| `writeFile(opts): Promise<boolean>` | 写入已授权路径；`opts = { path, data }` |
| `revealInFolder(path): Promise<boolean>` | 在系统文件管理器中定位该文件 |

> **路径授权约束**：只有**经系统对话框选择过**的路径才允许 `listDirectory` / `rename` / `writeFile`。
> 宿主用路径登记表（`PathGrantRegistry`）追踪授权来源，插件无法凭空构造路径来读写本机文件。

```js
const opened = await ctx.file.openFile({ filters: [{ name: '文本', extensions: ['txt'] }] })
if (opened) {
  const text = new TextDecoder().decode(opened.data)
}
```

### 5.4 `ctx.clipboard`（需声明 `clipboard`，**敏感能力，首次会弹窗确认**）

| 方法 | 说明 |
| --- | --- |
| `readText(): Promise<string>` | 读取剪贴板纯文本 |
| `writeText(text): Promise<void>` | 写入纯文本 |

仅支持纯文本（不支持图片 / HTML）。普通复制场景可直接使用浏览器原生 `navigator.clipboard`（不会触发授权弹窗）；需要读取剪贴板或明确走受控能力时使用 `ctx.clipboard`。

### 5.5 `ctx.notification`（需声明 `notification`，**非敏感、不弹授权**）

| 方法 | 说明 |
| --- | --- |
| `notify(input): Promise<void>` | `input = { title: string, body?: string, silent?: boolean }`；`title` 不能为空 |

- 发送一条系统通知（应用内同时触发提示音，由宿主统一处理）；适合“长任务完成”等场景。
- 受用户设置「系统通知」与「提示音」开关控制：被关闭时通知静默跳过，但调用仍返回成功。
- `silent: true` 表示本次静默（不弹通知、不响），仍返回成功。
- 用户拒绝/关闭通知系统设置时，插件界面仍应按“已调用”处理，不要把它当成操作失败。

### 5.6 `ctx.shell`（需声明 `shell`，**敏感能力，首次会弹窗确认**）

| 方法 | 说明 |
| --- | --- |
| `openExternal(url): Promise<void>` | 仅允许 `http:` / `https:` 链接；其它协议会被拒绝（`PERMISSION_DENIED`） |

### 5.7 `ctx.systemInfo`（需声明 `systemInfo`，**非敏感**）

| 方法 | 说明 |
| --- | --- |
| `get(): Promise<{ platform, appVersion, locale, isPackaged }>` | `platform` 为 `'win32'` 或 `'darwin'`；`appVersion` 为应用版本；`locale` 为系统语言；`isPackaged` 表示是否为安装版 |

`platform` 是单平台插件做运行时降级的唯一依据，详见 §4.3.3。

### 5.8 `ctx.screenColor`（需声明 `screenColor`，**敏感能力，首次会弹窗确认**）

| 方法 | 说明 |
| --- | --- |
| `snapshot(options?): Promise<ScreenSnapshot>` | 截取**全部显示器**的画面。返回 `captures` 数组：每个元素为 `{ dataUrl, x, y, width, height, scaleFactor }`——该屏原生分辨率的 PNG dataURL + 它在虚拟桌面中的位置（DIP，可含负值）与 DPI 缩放倍数。多屏使用时自己按坐标把各屏拼到一张 canvas 上 |

`options` 可选字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `hideWindows` | `boolean` | 抓屏前临时隐藏本应用的全部窗口，等系统重绘后再抓屏，抓完自动恢复。**取窗口外的颜色必须开启它** |
| `hideDelayMs` | `number` | 隐藏后等待系统重绘的毫秒数（默认 250）。窗口较大或系统较慢时可适当调大 |

典型用途是「屏幕取色」：把截图画到 canvas 上，用户点击哪个像素就取哪个像素的颜色。

```js
// 需在 manifest 声明 "screenColor" 能力
const snap = await ctx.screenColor.snapshot({ hideWindows: true })
const img = new Image()
img.src = snap.captures[0].dataUrl      // 多屏时按 captures[i].x/y 拼接后再取色
await img.decode()
const canvas = document.createElement('canvas')
canvas.width = img.naturalWidth
canvas.height = img.naturalHeight
const g = canvas.getContext('2d', { willReadFrequently: true })
g.drawImage(img, 0, 0)
const d = g.getImageData(x, y, 1, 1).data          // x / y 为截图内的像素坐标
const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()
```

注意：

- **为什么需要 `hideWindows`**：抓屏会把「当前桌面上真实显示的内容」拍进去，而本应用的窗口通常在最前面。
  不隐藏窗口时，窗口外的桌面被自己的界面盖住，用户只能取到窗口内的颜色；
  开启后宿主会先隐藏本应用全部窗口（等待系统重绘），截图里就是纯桌面 + 其他应用，取色范围才真正覆盖屏幕外部。
  抓屏结束宿主会自动把窗口恢复显示，插件无需处理恢复逻辑。
- **坐标换算**：截图是显示器的**物理像素**，在页面上通常会被 CSS 缩放显示。
  必须按「显示尺寸 → 原始尺寸」的比例换算，否则在缩放显示器（scaleFactor ≠ 1）上取到的颜色会整体偏移：
  ```js
  const rect = img.getBoundingClientRect()
  const x = Math.floor(((event.clientX - rect.left) / rect.width) * img.naturalWidth)
  const y = Math.floor(((event.clientY - rect.top) / rect.height) * img.naturalHeight)
  ```
- 截图取自**鼠标所在**的显示器，多屏环境下请在界面上提示用户先把鼠标移到目标屏幕；
- macOS 首次调用需要用户在「系统设置 → 隐私与安全性 → 屏幕录制」中允许本应用，否则会返回“没有录屏权限”的提示；
- 也可以直接用浏览器原生 `window.EyeDropper`（Chromium 内置的系统级吸管）实现一键取色，它不需要声明能力；
  但在 Electron 里它**只能取到当前窗口内的颜色**，取窗口外请用 `snapshot({ hideWindows: true })`；
- 截屏结果只在插件自己的进程内使用，不要外传。

### 5.9 `ctx.logger`（无需声明）

`info(...args)` / `warn(...args)` / `error(...args)`：输出到渲染进程 DevTools 控制台，前缀 `[你的插件 id]`。

### 5.10 `ctx.ui`（无需声明）

`toast(message: string, kind?: 'info' | 'success' | 'error')`：显示应用内消息提示（非阻塞）。

### 5.11 权限拒绝的处理（重要）

- 未声明能力、超出 `methods` 白名单、用户拒绝或撤回授权时，`ctx` 方法会 **reject** 一个 `PermissionDeniedError`，其属性：
  - `err.code === 'PERMISSION_DENIED'`
  - `err.capability` 为被拒绝的能力 id
  - `err.message` 是可直接展示给用户的中文提示
- **插件必须捕获并给出界面提示，不能白屏**。推荐写法：

```js
try {
  await ctx.clipboard.writeText(result)
  ctx.ui.toast('已复制', 'success')
} catch (err) {
  if (err && err.code === 'PERMISSION_DENIED') {
    ctx.ui.toast(err.message, 'error')   // 如“未授权：无法使用剪贴板能力”
    return
  }
  throw err
}
```

- 敏感能力首次调用时宿主弹出系统确认框（显示工具名 + 你的 `reason`）；用户选择「允许」后本次及以后不再询问；选择「拒绝」后本次会话内不再询问。
- 用户可以在「详情 → 权限状态」里**撤回**某个已允许的能力；撤回后下次调用会重新询问。

---

### 5.12 `ctx.mcp`（需声明 `mcp` 能力，**敏感能力，首次会弹窗确认**）

插件可以反过来调用**外部 MCP server** 提供的工具（用户在「设置 → MCP → 外部 MCP Server」里配置）。

```js
// 列出已配置的外部 MCP server（含状态与可用工具）
const servers = await ctx.mcp.listServers()
// [{ config: { id: 'my-docs', name: '文档检索', command: 'npx', args: [...], enabled: true },
//    status: 'ready', tools: [{ name, description, inputSchema }] }]

// 调用外部 server 的工具
const result = await ctx.mcp.callTool({
  serverId: 'my-docs',
  tool: 'search',
  arguments: { query: 'Qizuo' }
})
// { content: [{ type: 'text', text: '…' }], isError?: false }
```

- 外部 server 以 **stdio** 方式启动，需要本机装有对应运行时（通常是 Node.js / Python）。
- 该能力属于敏感能力：插件会驱动外部进程，首次调用会弹窗向用户确认。
- 连接失败 / server 未配置时抛错，插件应自行 `catch` 并提示，不要让界面崩掉。

### 5.13 `ctx.process`（需声明 `process`，**敏感能力，首次会弹窗确认**）

调用**宿主白名单内**的外部可执行程序。

| 方法 | 说明 |
| --- | --- |
| `which(command): Promise<string \| null>` | 查询白名单程序的真实路径；未安装返回 `null`。**只读探测，不执行任何代码，因此免授权弹窗** |
| `exec(opts): Promise<ProcessExecResult>` | 执行白名单程序；`opts = { command, args?, cwd?, timeoutMs? }`；返回 `{ code, stdout, stderr }` |

```json
"capabilities": [
  { "id": "process", "reason": "调用本机已安装的 7-Zip 完成压缩与解压", "methods": ["which", "exec"] }
]
```

```js
const path = await ctx.process.which('7z.exe')
if (!path) {
  toast.warning('未安装 7-Zip，请先安装后重试')
  return
}
const res = await ctx.process.exec({ command: '7z.exe', args: ['l', '-slt', archivePath] })
```

> **白名单是硬约束**：当前只开放 `7z.exe`（7-Zip）与 `es.exe`（Everything 的命令行工具）。
> 插件**不能**指定任意可执行文件路径 —— 路径由宿主解析（PATH + 常见安装目录），
> 否则等于给了插件任意代码执行能力。调用未登记的程序会抛 `PERMISSION_DENIED`。
>
> `exec` **不经过 shell**，参数以数组传入，不会被 shell 解析拼接。

### 5.14 `ctx.localHttp`（需声明 `localHttp`，**敏感能力，首次会弹窗确认**）

访问本机回环地址上的 HTTP 服务（例如 Everything 的 HTTP 服务端）。

| 方法 | 说明 |
| --- | --- |
| `request(opts): Promise<LocalHttpResponse>` | `opts = { url, method?, headers?, body?, timeoutMs? }`；返回 `{ status, headers, body }` |

```js
const res = await ctx.localHttp.request({
  url: 'http://127.0.0.1:8080/search?q=report',
  timeoutMs: 8000
})
```

> **仅允许回环地址**：`localhost` / `127.0.0.1` / `::1`，其余地址一律拒绝。
> 这样该能力无法被用来访问内网或外网资源。

## 6. 安全模型与限制

| 限制 | 说明 |
| --- | --- |
| 无沙箱 | v1 本地插件与宿主运行在同一渲染进程，可以访问页面 DOM 与 `window`；只信任你信任的插件 |
| 无 Node / 文件系统 | 渲染进程 `sandbox` 开启、`nodeIntegration` 关闭；没有 `require`、`fs`、`path` 等 |
| 无网络 | 生产环境 CSP `connect-src 'none'`，只允许 `qizuo-plugin://` 自身资源；不要做在线请求 |
| 无动态执行 | CSP 禁止 `eval` / `new Function`；不能使用 Vue 运行时编译模板，请用原生 DOM API 或预先打包好的渲染代码 |
| 资源范围 | `qizuo-plugin://` 只读 `<数据目录>/plugins/<你的 id>/` 下的 `.js/.css/.svg/.png/.jpg/.jpeg/.webp/.json`，带路径穿越防护 |
| 能力最小化 | 只声明真正需要的能力与 `methods`；不要申请用不到的敏感能力 |
| 宿主 UI 不可触碰 | 不得替换/隐藏页头、菜单、路由；不提供相关 API |

**分发提醒**：把插件文件夹压缩成 ZIP 发给别人即可（对方解压后通过「导入本地插件」选择文件夹导入；当前版本不支持直接导入 ZIP）。请在 README 中说明插件用途、所需能力与数据保存位置，并提醒用户只从可信来源导入。

---

## 7. 调试与日志

- `ctx.logger.*` 输出在**渲染进程控制台**。开发时用 `pnpm dev` 启动应用，按 `Ctrl/Cmd+Shift+I` 打开 DevTools 查看；排查安装版时可临时在 `main/app/window-manager.ts` 打开 `webContents.openDevTools()`。
- 宿主拒绝能力调用、协议访问被拦截、插件导入/更新/移除等事件会写入主进程日志：`<数据目录>/logs/main.log`（安装版 `<安装目录>/data/logs/main.log`，开发版 `apps/desktop/data/logs/main.log`）。
- 插件 `mount` / `unmount` 抛错时，工具页会显示错误面板并提供「重试」「重置」；可在 DevTools 中看到原始错误。
- 常见问题排查：
  1. 打开后白屏 / 报「插件加载失败」→ 检查 `main.js` 是否能被浏览器作为 ESM 解析（不要有裸模块 `import`），并确认导出了 `mount`；导入阶段会校验入口文件存在且包含 `mount` 导出，但语法错误要到运行时才会暴露。
  2. 调用能力报 `PERMISSION_DENIED` → 检查 `manifest.json` 是否声明了该能力（以及 `methods` 是否包含当前方法）；敏感能力被拒绝时先捕获并提示，再到详情页重新授权/提醒用户。
  3. 导入提示「已存在同 ID 的插件」→ 换一个 `id`，或对已有插件使用「更新插件」。
  4. 修改插件后界面没变化 → 请用详情页「更新插件」覆盖安装（不要只改磁盘文件）；覆盖后宿主会重新加载模块并重启正在打开的工具。

---

## 8. 数据、更新与移除

- **数据位置**：插件文件在 `<数据目录>/plugins/<id>/`；键值数据在 `<数据目录>/qizuo.db` 的 `plugin_kv` 表；权限记录在 `permissions` / `auth_records` 表；收藏与最近使用在 `usage` 表。
- **更新插件**（详情页 → 更新插件）：选择包含新版本 `manifest.json` 的文件夹；要求 `id` 与当前插件一致。更新会覆盖插件目录，**保留信任与启用状态**，并关闭该工具的独立窗口 / 重启工作区中的实例以加载新代码；建议同时递增 `version`（即使版本号不变也会刷新模块缓存）。版本号未变化时也会先弹窗确认。
- **移除插件**（详情页 → 移除插件）：
  - 若该插件有本地数据，可二选一：「仅移除插件」（保留 `plugin_kv`，以后重装同 ID 插件仍可读回）或「移除插件并删除数据」（不可恢复）；
  - 若没有数据，只做一次确认；
  - 移除会同时清理该插件的权限记录、授权记录与收藏/最近使用记录，并删除插件目录。
- **文件缺失**：如果插件目录或 `manifest.json` / `main.js` 被手动删除，工具列表会显示「插件文件缺失」并禁止启用；可重新导入或移除。
- **重置此工具**（工具页「⋯」菜单或底部按钮）：卸载当前实例并重新 `mount`；不删除 `storage` 数据（插件可在自己的界面里调 `ctx.storage.clear()` 完成“清空”）。**清空此工具数据**（仅声明了 `storage` 能力的工具显示）：清空 `plugin_kv` 中该插件的全部数据并重启工具。

---

## 9. 完整示例插件

仓库 `deploy/examples/sample-plugin/`（安装版：`<安装目录>/resources/examples/sample-plugin/`）提供了可直接导入运行的示例 **「示例便签」**：

- `manifest.json`：声明 `storage` 与 `notification` 能力，图标为本地 `icon.svg`；
- `main.js`：纯 ESM、无构建步骤，演示了 `mount/unmount`、`ctx.storage` 读写、`ctx.notification.notify`、`ctx.systemInfo.get`、`ctx.logger`、`ctx.ui.toast` 以及错误处理；
- `icon.svg`：本地图标示例；
- `README.md`：复制、改名、导入、信任、启用的步骤。

建议先按它的 `README.md` 复制一份并改 `id` / `name` 后导入，再逐步替换成自己的界面与逻辑。

---

## 10. 附录

### 10.1 能力与 `ctx` 方法对照

| 能力 id | 中文名 | 敏感（首次弹窗） | `ctx` 方法 |
| --- | --- | --- | --- |
| `storage` | 本地存储 | 否 | `storage.get/set/remove/keys/clear` |
| `file` | 文件读写 | 是 | `file.openFile/saveFile/chooseSavePath/selectPaths/openDirectory/listDirectory/rename/writeFile/revealInFolder` |
| `clipboard` | 剪贴板 | 是 | `clipboard.readText/writeText` |
| `notification` | 系统通知 | 否（受设置开关影响） | `notification.notify` |
| `shell` | 打开外部链接 | 是（仅 http/https） | `shell.openExternal` |
| `systemInfo` | 系统信息 | 否 | `systemInfo.get` |
| `image` | 图片处理 | 否 | 无 `ctx` 方法（声明用途，Canvas 编解码由插件自行完成） |
| `screenColor` | 屏幕取色 | 是 | `screenColor.snapshot()` |
| `mcp` | 外部 MCP 服务 | 是 | `mcp.listServers/callTool` |
| `process` | 执行外部程序 | 是（`which` 除外） | `process.which/exec` |
| `localHttp` | 访问本机服务 | 是 | `localHttp.request` |
| `lan` | 局域网传输 | 是（`getLocalInfo`/`shareState` 除外） | `lan.getLocalInfo/shareState/startShare/stopShare/discoverPeers/sendToPeer` |
| `iis` | 管理 IIS（仅 Windows） | 是 | `iis.execScript`（执行宿主构建的 IIS 管理 PowerShell 脚本，需要管理员时自动 UAC 提权） |

### 10.2 导入/更新失败提示对照

| 提示 | 可能原因 |
| --- | --- |
| 导入失败：插件结构不合法 | 缺少 `manifest.json`、JSON 语法错误、字段不符合 §4 规则、`builtin` 不是 `false` |
| 导入失败：插件版本不支持 | `schemaVersion` 不是 `1` |
| 导入失败：当前平台不支持该插件 | `platforms` 不含当前系统（`win32` / `darwin`） |
| 导入失败：已存在同 ID 的插件（请先删除或改用更新覆盖） | `id` 与已有内置/本地插件冲突 |
| 导入失败：插件缺少入口文件或未导出 mount 函数 | 缺少 `main.js`，或入口没有命名导出 `mount` |
| 所选插件的 ID 与要更新的插件不一致 | 更新时选错了文件夹 |

### 10.3 常用内置图标名

`puzzle`（默认）、`braces`、`image`、`list-todo`、`code`、`type`、`grid`、`star`、`clock`、`search`、`settings`、`boxes`、`info`、`wrench`、`shield`、`bell`、`volume`、`copy`、`check`、`trash`、`back`、`more`、`reset`、`folder`、`close`、`upload`、`download`、`warning`、`images`、`add`、`save`、`albums`、`apps`。未识别的名字会回退为拼图图标；推荐本地插件直接使用自己的图片文件。

---

*本指南随应用版本更新；如与界面文案不一致，以应用内实际提示为准。*

## 11. MCP 接入（双向）

Qizuo 工具箱同时扮演两个角色：

| 方向 | 说明 | 你的插件要做什么 |
| --- | --- | --- |
| **出站**（本机是 MCP Server） | 外部 MCP 客户端（Claude Desktop、Cursor、WorkBuddy 等）调用你的插件功能 | manifest 声明 `mcp.enabled` + 工具清单，并实现 `mcp.mjs` |
| **入站**（插件是 MCP 客户端） | 你的插件调用外部 MCP server 的工具 | manifest 的 `capabilities` 声明 `mcp`，运行时用 `ctx.mcp.callTool()` |

### 11.1 出站：实现 `mcp.mjs`

插件目录结构：

```
my-plugin/
  manifest.json     # 声明 mcp.enabled 与工具清单
  main.js           # 渲染层入口（照常写）
  mcp.mjs           # MCP 工具实现（纯 Node ESM，不能用 DOM API）
```

`mcp.mjs` 导出 `tools`（对象）或 `createTools(ctx)`（工厂）：

```js
export const tools = {
  'sample-note-read': async (args, ctx) => {
    const note = await ctx.storage.get('sample-note')
    return `当前便签：${note?.text ?? '（空）'}`
  }
}
```

处理器签名是 `(args, ctx) => ...`：

- `args`：MCP 客户端传来的入参对象（原始值，宿主不做类型转换）；
- `ctx`：`{ pluginId, storage, logger }`，其中 `storage` 与插件界面里的 `ctx.storage` 是同一份数据。

返回值可以是字符串、内容块数组，或 `{ content, isError }`：

```js
return { content: [{ type: 'text', text: 'ok' }] }
```

抛出异常会被宿主转成 `isError: true` 的结果，不会中断 MCP 会话。

### 11.2 客户端如何接入

应用内「设置 → MCP」面板会给出可直接复制的配置：

```json
{
  "mcpServers": {
    "qizuo-toolbox": {
      "command": "node",
      "args": ["<安装目录>/resources/mcp/cli.mjs"]
    }
  }
}
```

也可以直接指向随包分发的启动器：`qizuo-mcp.cmd`（Windows）/ `qizuo-mcp.sh`（macOS）。

命令行自检：

```bash
node <安装目录>/resources/mcp/cli.mjs --list-tools        # 列出已登记的工具
node <安装目录>/resources/mcp/cli.mjs --data-dir=<数据目录>  # 指定数据目录
```

### 11.3 内置插件是怎么做的

内置插件的实现放在宿主的 `src/mcp/builtin/`，元数据（名称 / 说明 / schema）放在
`src/shared/mcp/builtin-tools.ts`，manifest 只负责声明：

```ts
import { CRYPTO_MCP_TOOLS } from '@shared/mcp/builtin-tools'

export const manifest: ToolManifest = {
  // …
  mcp: { enabled: true, tools: CRYPTO_MCP_TOOLS }
}
```

本地插件则是「manifest 声明 + `mcp.mjs` 实现」。两条路径最终汇总到同一个 MCP Server，
对外表现一致。

### 11.4 生效时机与调试要点

- **插件必须「已信任 + 已启用」** 才会参与 MCP：导入后默认是未信任、停用状态，需要在插件详情页勾选信任并启用；
- 插件的启停 / 信任状态一变，宿主会立即重建 MCP 工具注册表，设置页「已登记的 MCP 工具」清单随之刷新；
- **工具清单随插件启停实时变化，插件作者不需要做任何额外处理**：
  - 宿主内部的 MCP Server（设置页用）会在插件启停后立刻重建注册表；
  - 对外暴露的 stdio 服务（`cli.mjs`）是**长驻进程**，它会在每次 `tools/list` 与 `tools/call` 之前
    重新读取插件状态。被停用的插件其工具会立刻从清单中消失，调用也会被拒绝（返回 `-32602`）。
    你不需要在 `mcp.mjs` 里自己监听启停事件，也不需要重启 MCP 客户端；
  - 服务端还会**每 2 秒轮询一次**插件状态，一旦发现清单变化就主动给客户端推送
    `notifications/tools/list_changed`（客户端收到后应重新调用 `tools/list`）。
    这样即便客户端缓存了工具清单，也能第一时间知道工具已下线；
- **插件实现更新会被热加载**：宿主在计算工具清单指纹时会一并记录 `mcp.mjs` 的修改时间，
  你改完 `mcp.mjs` 保存后，下一次 `tools/list` / `tools/call` 就会加载新实现，无需重启 MCP 客户端。
  注意改的是**实现**时工具名不要变（变了会被当成新工具，旧名字消失）；
- `mcp.mjs` 用**纯 Node ESM** 编写，不能用 DOM API（`document` / `window` 不可用）；
- **manifest 是唯一真源**：只有 `manifest.json` 里 `mcp.tools` 声明过的工具会被注册，`mcp.mjs` 里多导出的工具会被忽略；
- 工具名需满足 `^[a-z][a-z0-9_-]{1,63}$`，且全局唯一（冲突时先注册者生效，后者在日志里给出告警）；
- 加载失败的常见原因（都会写进主进程日志 `main.log` 的 `mcp` 事件）：
  - 缺少 `mcp.mjs` → 「声明支持 MCP，但缺少 mcp.mjs 入口」；
  - `mcp.mjs` 没有导出 `tools` / `createTools` → 「未导出 tools 或 createTools」；
  - manifest 声明了工具但实现里没有 → 「未实现 MCP 工具 xxx」；
- `mcp.mjs` 里的处理器签名是 `(args, ctx)`，而 `manifest.mcp.tools[].inputSchema` 只用于向客户端声明入参结构，
  **宿主不会替你做入参校验**，需要在处理器里自行判断（例如 `args.text` 可能不存在）。
