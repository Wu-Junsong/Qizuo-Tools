# Qizuo 工具箱

> 插件式本地桌面工具箱 · Electron + Vue 3 + TypeScript · 全离线可用

Qizuo 工具箱是一款本地优先的桌面效率应用：内置一组开箱即用的小工具，同时提供统一的插件体系——所有工具以「插件」形态存在，通过同一套 SDK 能力模型与宿主交互，敏感能力（文件读写、网络等）全部经过权限裁决。

## ✨ 特性

- **插件化架构**：内置 16 个工具即 16 个插件，第三方插件按同一套 Manifest 契约接入，无需改动宿主注册代码（`import.meta.glob` 自动收集）
- **权限裁决**：所有敏感能力走「声明 → 方法白名单 → 权限表 → 敏感确认」的统一裁决链，插件路径必须来自系统对话框选择
- **完全离线**：数据全部保存在本地（SQLite + localStorage），不依赖任何云端服务
- **模块边界约束**：主进程 / 渲染层 / SDK 分层清晰，仓库自带边界检查脚本，跨层引用会被门禁拦截
- **单一真源契约**：错误码文案、通道常量、能力类型、Manifest 校验全部收敛在 `@qizuo/plugin-sdk`

## 🧰 内置工具

| 分类 | 工具 |
|------|------|
| 效率与桌面 | 桌面日历（含桌面胶囊挂件与到点提醒）、待办便签、截图、屏幕录制、颜色汲取 |
| 文件与数据 | 文件压缩、数据备份、批量重命名、局域网传文件、图片压缩 |
| 开发者工具 | JSON 格式化、URL 编解码、Cron 生成器、Markdown 预览、加密解密、二维码条码 |

## 📦 目录结构

```
Qizuo工具箱/
├── apps/
│   ├── desktop/        # 桌面应用（主产品，Electron 45 + Vite + Vue 3）
│   ├── web/            # Web 应用（预留）
│   └── api/Qizuo/      # 后端 API（预留，.NET 9 / ASP.NET Core）
├── packages/
│   ├── ui/             # 共享 UI 层（Naive UI + xicons 封装，Qz 组件）
│   └── plugin-sdk/     # 插件 SDK：类型契约、错误码、manifest 校验、能力定义
├── docs/               # 插件开发指南、踩坑记录
├── deploy/             # 打包产物目录与示例插件
└── scripts/            # 仓库级脚本（边界检查、清理等）
```

## 🚀 快速开始

环境要求：**Node ≥ 22.12**，包管理固定 **pnpm 10**。

```bash
pnpm install        # 安装依赖
pnpm dev            # 开发模式（electron-vite dev）
pnpm build          # 全量构建
pnpm dist:win       # 打 Windows 安装包 → deploy/release/
pnpm dist:mac       # 打 macOS 安装包
```

## 🧪 质量门禁

提交前必须全绿：

```bash
pnpm verify         # typecheck + eslint + 边界检查 + 全部单测
pnpm check:boundaries   # 单独跑模块边界检查
```

## 🔌 插件开发

内置插件三件套位于 `apps/desktop/src/renderer/src/plugins/builtin/<id>/`：

- `manifest.ts` — 工具声明（id / 名称 / 图标 / 分类 / 所需能力）
- `index.ts` — 注册入口
- `View.vue` — 工具界面

第三方插件开发请阅读 [docs/plugin-dev-guide.md](docs/plugin-dev-guide.md)；动手前建议先扫一遍 [docs/踩坑记录.md](docs/踩坑记录.md)，能省大量排查时间。

## 🛠 技术栈

| 层 | 技术 |
|----|------|
| 桌面端 | Electron 45 · electron-vite · Vue 3 · TypeScript |
| UI | Naive UI（`@qizuo/ui` 统一封装） |
| 插件契约 | `@qizuo/plugin-sdk`（TypeScript 单一真源） |
| 后端（预留） | .NET 9 / ASP.NET Core |

## 🤝 参与贡献

欢迎通过 [Issues](https://github.com/Wu-Junsong/Qizuo-Tools/issues) 反馈 bug、通过 [Discussions](https://github.com/Wu-Junsong/Qizuo-Tools/discussions) 发起讨论。代码贡献请 fork 后提交 PR（当前仓库暂未开放直接推送权限）。
