# apps/desktop · 开发指引（AGENTS.md）

> 上层约定见根目录 [AGENTS.md](../../AGENTS.md)；产品介绍见 [README.md](./README.md)。

## 1. 目录速查

| 路径 | 职责 |
|------|------|
| `src/main/capabilities/index.ts` | `CapabilityDispatcher`：所有能力调用的唯一入口（先鉴权再分发） |
| `src/main/capabilities/electron-handlers.ts` | Electron 实现的能力处理器 |
| `src/main/capabilities/path-grants.ts` | 路径授权登记表（对话框选过的路径才能读写） |
| `src/main/capabilities/external-tools.ts` | 外部程序白名单（`7z.exe` / `es.exe`） |
| `src/main/capabilities/everything-sdk.ts` | Everything 官方 SDK 直连（koffi 驱动 Everything64.dll，按需加载） |
| `src/main/services/lan-transfer-service.ts` | 局域网共享/直传服务（Node http + dgram，零依赖） |
| `src/main/services/permission-service.ts` | 权限裁决（声明 → 方法白名单 → 权限表 → 敏感确认） |
| `src/main/app/lifecycle.ts` | 启动装配：数据库 → 服务 → 能力 → IPC → 窗口/托盘 |
| `src/renderer/src/plugins/builtin/<id>/` | 内置插件（`manifest.ts` + `index.ts` + `View.vue` 三件套） |
| `src/renderer/src/composables/useCapability.ts` | 渲染层 `ToolContext`（闭包绑定 pluginId） |
| `src/shared/toolkit/` | 纯函数工具库（可单测，不 import Electron） |
| `src/mcp/` | MCP stdio CLI 与工具登记 |

## 2. 新增内置插件（无需改注册代码）

新建 `src/renderer/src/plugins/builtin/<id>/{manifest.ts,index.ts,View.vue}`：

- `manifest.ts`：`ToolManifest` 类型，声明 `id/name/description/icon/category/version/capabilities/alias`；
- `index.ts`：`export default defineTool({ manifest, component: View })`；
- `BUILTIN_MANIFESTS` 与渲染层注册表用 `import.meta.glob` 自动收集。

**注意**：manifest 中声明的每个 `capability.method` 必须在 `src/shared/builtin-manifests.test.ts` 的方法白名单里登记，否则门禁失败。

## 3. 新增能力（CapabilityId）必须同步五处

1. SDK `packages/plugin-sdk/src/types.ts`：`CapabilityId` 联合类型 + **`CAPABILITY_IDS` 白名单**（漏登记会被 `isCapabilityId` 拒绝，历史踩过坑）
2. SDK `packages/plugin-sdk/src/errors.ts`：`CAPABILITY_LABELS` 中文名（权限弹窗展示）
3. SDK `packages/plugin-sdk/src/capability.ts`：API 接口类型 + `ToolContext` 字段；敏感能力登记 `SENSITIVE_CAPABILITIES`，只读探测方法登记 `SENSITIVE_METHOD_EXEMPTIONS`（豁免不等于授权，勿登记为已授权）
4. main：`capabilities/index.ts`（handlers 接口 + dispatcher 分支）+ `electron-handlers.ts` 实现 + `lifecycle.ts` 装配
5. renderer：`useCapability.ts` 补 `ctx.<capability>` 包装

## 4. 测试

- `node` project（main/shared/mcp，环境 node）：服务与纯函数测试放这里；
- `dom` project（renderer，环境 happy-dom）：组件与组合式函数测试；
- 运行：`pnpm -F @qizuo/desktop test`；测试临时目录放**系统临时目录**（工作区内的删除会被回收拦截延迟生效，`rmSync` 后 `existsSync` 可能仍为 true）。

## 5. 编码红线

- 渲染层不得直接 import `electron` / main 内部模块（边界检查会拦）；
- 插件路径必须来自系统对话框（PathGrant 校验），不得信任插件传入的任意路径；
- `require('koffi')` 等 main 内按需加载的原生模块保留 lazy 语义（带 eslint-disable 并注明原因）；
- Electron 45 API 注意：`clipboard.writeImage` 已移除，用异步 `ClipboardItem`（显式 `new Electron.ClipboardItem`）；
- 中文注释、中文 UI 文案与 `plugin-sdk` 的 `MSG` 单一真源对齐，不在组件里写死可复用文案。

## 6. 实机验证

改动能力/插件后除单测外建议跑一次真实窗口冒烟（`pnpm dev`），历史缺陷多为打包/真实 Electron 环境暴露（见 `docs/04-实施进度.md` §4 各节）。
