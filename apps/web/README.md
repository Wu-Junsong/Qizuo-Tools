# Qizuo Web（apps/web）

预留的 Web 前端应用，当前为**空壳起始页**（Vue 3 + Vite + TypeScript，仅一个欢迎页），尚未承载业务功能。

## 定位

与桌面端（`apps/desktop`）共用工作区的 Web 形态预留位。未来若做工具箱的 Web 版或配套站点（如插件市场、文档站），在此应用内开发。

## 技术栈

- Vue 3（`<script setup>`）+ TypeScript
- Vite + vue-tsc（build 前类型检查）
- 与仓库共享 ESLint / Prettier / 边界检查等门禁

## 命令

```bash
pnpm -F @qizuo/web dev        # 开发服务器
pnpm -F @qizuo/web build      # 类型检查 + 构建（dist/）
pnpm -F @qizuo/web typecheck  # vue-tsc + tsc
```

## 目录结构

```
src/
├── main.ts        入口
├── App.vue        欢迎页（当前唯一页面）
├── env.d.ts       Vite 客户端类型声明
└── style.css      全局样式
```
