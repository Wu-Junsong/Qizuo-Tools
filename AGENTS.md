# Qizuo 工具箱 · 仓库级开发指引（AGENTS.md）

> 本文件是 AI 代理与开发者在**仓库根目录**工作时的工作约定。各子应用另有自己的 `AGENTS.md`，进入子目录工作前先读对应文件。

## 1. 项目定位

Qizuo 工具箱：**插件式本地桌面工具箱**（Windows / macOS）。核心形态是 Electron 桌面应用 + 内置/本地插件体系，内置工具通过统一的 SDK 能力模型与宿主交互，所有敏感能力经过权限裁决。

## 2. 工作区结构（pnpm workspace）

| 目录 | 内容 | 技术栈 |
|------|------|--------|
| `apps/desktop` | 桌面应用（主产品），内置 16 个工具 + 插件平台 | Electron 45 + Vite + Vue 3 + TypeScript |
| `apps/web` | Web 应用（预留，目前为空壳起始页） | Vite + Vue 3 + TypeScript |
| `apps/api/Qizuo` | 后端 API（预留，目前为脚手架） | .NET 9 / ASP.NET Core |
| `packages/ui` | 共享 UI 层（Naive UI + xicons 封装，`Qz` 组件） | Vue 3 + TypeScript |
| `packages/plugin-sdk` | 插件 SDK：类型契约、错误码、manifest 校验、能力定义（单一真源） | TypeScript |
| `docs/` | 插件开发指南 | Markdown |
| `deploy/` | 打包产物目录与示例插件（`deploy/examples/sample-plugin`） | — |
| `scripts/` | 仓库级脚本（边界检查、清理等） | Node.js |

## 3. 常用命令（根目录）

```bash
pnpm install
pnpm verify      # 质量门禁：typecheck + eslint + 边界检查 + 全部单测（提交前必须全绿）
pnpm dev         # 开发模式（electron-vite dev）
pnpm build       # 全量构建
pnpm dist:win    # Windows 安装包 → deploy/release/
pnpm dist:mac    # macOS 安装包
pnpm check:boundaries   # 模块边界检查
```

Node >= 22.12，包管理固定 pnpm（`packageManager: pnpm@10.18.0`）。

## 4. 全局约定

- **TypeScript 全栈**：apps/desktop、apps/web、packages/* 均为 TS；渲染层 Vue 组件用 `<script setup lang="ts">`。
- **组件统一用 Naive UI**：渲染层 UI 组件一律使用 Naive UI（优先走 `packages/ui` 的 `Qz` 封装与再导出）。组件 API 以官方为大模型/Agent 准备的 Markdown 文档为准（遵循 llms.txt 规范）：
  - 组件索引：https://www.naiveui.com/zh-CN/llms.txt
  - 全量文档（含各组件 Props/Slots/Events/方法与示例）：https://www.naiveui.com/zh-CN/llms-full.txt
  - 不确定某个组件的用法时先查上述文档再动手，不要凭记忆猜 API。
- **Naive UI 事件与受控约定**（来源：官方「常见问题 / 受控模式 / 样式冲突」文档）：
  - 事件监听：`@update:xxx` 与 `on-update:xxx` 在模板里等价（官方文档一律用 `on-update:xxx`；camelCase 可用 `onUpdate:xxx`，JSX 用 `onUpdateXxx`）。**但不要与 `v-model:xxx` 混搭 `on-update:xxx`**——两者都会生成 `:onUpdate:xxx`，后者运行时覆盖前者导致 `v-model` 失效；需要同时在 `v-model` 基础上额外处理时用 `@update:xxx`。
  - 受控/非受控：只传 `@update:xxx` 不传值 = 非受控；`:value` + `@update:value` = 受控，不更新值组件就不变。naive-ui 中 **`value` 为 `undefined`（或不传）即自动切回非受控**，清空值要用 `null` 而不是 `undefined`；任何 `xxx` / `@update:xxx` 属性对都遵循此规则。
  - 样式冲突：naive-ui 挂载组件时会在 head 注入全局 CSS；若引入了 tailwind reset 等可能覆盖它的样式，用 `<meta name="naive-ui-style" />` 控制注入位置（vueuc 样式对应 `meta name="vueuc-style"`），或在 app 挂载前 `document.head.appendChild(meta)`。禁止 preflight 全局样式用 `<n-config-provider preflight-style-disabled>`。
- **SDK 是单一真源**：错误码与文案（`plugin-sdk/src/errors.ts`）、通道常量（`channels.ts`）、能力类型（`capability.ts`）、manifest 校验（`validate.ts`）。改契约先改 SDK，再同步 main / renderer。
- **边界检查**：`pnpm check:boundaries` 会扫描跨层引用（如 renderer 不得直接 import main）；新增跨层依赖前先确认脚本规则。
- **文档同步**：踩到新坑回写 `docs/踩坑记录.md`，避免重复踩。
- **Git 约定**：所有改动默认**暂不提交、不推送**，等待用户明确要求；合并 main 后删除特性分支，保持提交线干净。
- **不要动**：`pnpm-lock.yaml`（由 pnpm 管理）。

## 5. 必读文档

1. `docs/踩坑记录.md` — 踩坑与绕过方案（动手前先扫一遍，能省大量排查时间）
2. `docs/plugin-dev-guide.md` — 插件开发指南
3. 子应用 `AGENTS.md` — 见各目录
