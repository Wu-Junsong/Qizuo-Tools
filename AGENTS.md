# Qizuo 工具箱 · 仓库级开发指引（AGENTS.md）

> 本文件是 AI 代理与开发者在**仓库根目录**工作时的工作约定。各子应用另有自己的 `AGENTS.md`，进入子目录工作前先读对应文件。

## 1. 项目定位

Qizuo 工具箱：**插件式本地桌面工具箱**（Windows / macOS）。核心形态是 Electron 桌面应用 + 内置/本地插件体系，内置工具通过统一的 SDK 能力模型与宿主交互，所有敏感能力经过权限裁决。

## 2. 工作区结构（pnpm workspace）

| 目录 | 内容 | 技术栈 |
|------|------|--------|
| `apps/desktop` | 桌面应用（主产品），内置 14 个工具 + 插件平台 | Electron 45 + Vite + Vue 3 + TypeScript |
| `apps/web` | Web 应用（预留，目前为空壳起始页） | Vite + Vue 3 + TypeScript |
| `apps/api/Qizuo` | 后端 API（预留，目前为脚手架） | .NET 9 / ASP.NET Core |
| `packages/ui` | 共享 UI 层（Naive UI + xicons 封装，`Qz` 组件） | Vue 3 + TypeScript |
| `packages/plugin-sdk` | 插件 SDK：类型契约、错误码、manifest 校验、能力定义（单一真源） | TypeScript |
| `docs/` | PRD、技术方案（02/03）、实施进度与实测记录（04）、插件开发指南 | Markdown |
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
- **SDK 是单一真源**：错误码与文案（`plugin-sdk/src/errors.ts`）、通道常量（`channels.ts`）、能力类型（`capability.ts`）、manifest 校验（`validate.ts`）。改契约先改 SDK，再同步 main / renderer。
- **边界检查**：`pnpm check:boundaries` 会扫描跨层引用（如 renderer 不得直接 import main）；新增跨层依赖前先确认脚本规则。
- **文档同步**：功能落地后回写 `docs/04-实施进度.md`；`docs/02、03` 为技术方案，行为变更需同步。
- **Git 约定**：所有改动默认**暂不提交、不推送**，等待用户明确要求；合并 main 后删除特性分支，保持提交线干净。
- **不要动**：`apps/desktop/resources/sdk/Everything64.dll`（官方 SDK 组件）、`pnpm-lock.yaml`（由 pnpm 管理）。

## 5. 必读文档

1. `docs/01-PRD.md` — 产品需求与红线（§7.7 文案表等）
2. `docs/02-技术方案与开发步骤.md` / `docs/03-项目落地方案.md` — 架构与阶段任务
3. `docs/04-实施进度.md` — 当前进度、实测结论、踩坑记录（新会话先读 §4 末尾几节）
4. `docs/plugin-dev-guide.md` — 插件开发指南
5. 子应用 `AGENTS.md` — 见各目录
