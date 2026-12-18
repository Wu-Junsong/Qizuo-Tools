# apps/web · 开发指引（AGENTS.md）

> 上层约定见根目录 [AGENTS.md](../../AGENTS.md)；应用介绍见 [README.md](./README.md)。

## 当前状态

空壳起始页，无业务逻辑、无路由、无状态管理。开发前先与用户确认本次需求落在本应用还是桌面端（`apps/desktop`）。

## 约定

- **TypeScript**：入口、组件、配置均为 TS；组件用 `<script setup lang="ts">`，不用 `lang="js"`。
- **UI 组件**：如需与桌面端视觉一致，优先使用 `@qizuo/ui`（Naive UI 封装），不要直接引入 naive-ui。
- **类型检查**：`pnpm -F @qizuo/web typecheck` 必须过；`tsconfig.app.json`（渲染层）与 `tsconfig.node.json`（vite.config）分开。
- **门禁**：根目录 `pnpm verify` 包含本应用的 typecheck；新增页面后确保 lint 与边界检查通过。
- **边界**：不得 import 桌面端（`apps/desktop`）与主进程专用模块；与 SDK 交互只能通过 `@qizuo/plugin-sdk` 的类型（Web 端无能力调用通道，仅可复用纯类型/纯函数）。

## 常用命令

```bash
pnpm -F @qizuo/web dev        # 开发
pnpm -F @qizuo/web build      # 构建到 dist/
pnpm -F @qizuo/web typecheck  # 类型检查
```
