# apps/desktop · 开发指引（AGENTS.md）

> 上层约定见根目录 [AGENTS.md](../../AGENTS.md)；产品介绍见 [README.md](./README.md)。

## 1. 目录速查

| 路径 | 职责 |
|------|------|
| `src/main/capabilities/index.ts` | `CapabilityDispatcher`：所有能力调用的唯一入口（先鉴权再分发） |
| `src/main/capabilities/electron-handlers.ts` | Electron 实现的能力处理器 |
| `src/main/capabilities/path-grants.ts` | 路径授权登记表（对话框选过的路径才能读写） |
| `src/main/capabilities/external-tools.ts` | 外部程序白名单（`7z.exe`，优先用 `resources/7zip/` 内置版，免用户安装） |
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
- Electron 45 API 注意：`clipboard.writeImage` 已移除，用异步 `ClipboardItem`（显式 `new Electron.ClipboardItem`）；
- 中文注释、中文 UI 文案与 `plugin-sdk` 的 `MSG` 单一真源对齐，不在组件里写死可复用文案。

## 6. 按钮与操作布局约定（渲染层 UX）

依据 NN/g 扫读研究与 Material Design / Apple HIG 惯例提炼（本项目仅桌面端，移动端拇指热区/FAB 等规则不适用）：

- **主操作在右**：确认弹窗/表单里主按钮（确定/保存/提交）放右侧，次操作（取消/返回）在左——Naive UI 弹窗默认顺序即如此，勿手动调换。注意与 Ant Design / Element Plus「主在左」相反，参考国内 B 端截图时留意。
- **接近性（格式塔）**：按钮贴近它作用的对象——提交按钮贴最后一个输入框；行内删除放条目内，不聚到远处工具栏。
- **操作层级**：实心/高对比 = 主操作，描边 = 次操作，文字链接 = 弱操作；同屏主按钮唯一，图标按钮需配 tooltip。
- **位置一致性**：同类操作全应用固定同一位置（如保存永远在右下）；一致性优先于「永远右侧」。
- **破坏性操作**（删除/退订）：与确认按钮拉开间距、用 error 红色类型、需二次确认，不与主操作并排。
- **表单动线**：线性任务（向导/表单）的按钮放动线终点——Z 型扫读终点即右下角。
- **键盘可达性**：Tab 焦点顺序 = 左→右、上→下；不得删除焦点环（outline）。
- **对比度**：文字/背景 ≥ WCAG 4.5:1；禁用态不能只靠灰色区分，加透明度或图标差异。
- **点击目标**：桌面鼠标场景最小可点击区域 ≥ 24px，小图标按钮外扩热区。

## 7. 实机验证

改动能力/插件后除单测外建议跑一次真实窗口冒烟（`pnpm dev`），历史缺陷多为打包/真实 Electron 环境暴露；踩坑与绕过方案见 `docs/踩坑记录.md`。
