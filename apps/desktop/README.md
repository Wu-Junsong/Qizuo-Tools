# Qizuo 工具箱桌面应用（apps/desktop）

产品主体：**插件式本地桌面工具箱**，内置 14 个工具，支持本地插件导入、MCP 双向接入、托盘驻留、开机自启与全局快捷键。

## 技术栈

- Electron 45 + electron-vite（主进程 / preload / 渲染层全部 TypeScript）
- Vue 3（`<script setup>`）+ Pinia + Vue Router + Naive UI（经 `@qizuo/ui` 共享包封装）
- SQLite（`node:sqlite`）存储设置、插件、权限、最近使用等 6 张表
- 测试：Vitest（`node` 环境：main/shared/mcp；`happy-dom` 环境：renderer）

## 内置工具一览

| 分类 | 工具 | 插件 ID |
|------|------|---------|
| 文本 | Markdown 预览、JSON 格式化、URL 编解码、批量重命名 | `md-preview` `json-formatter` `url-codec` `batch-rename` |
| 开发 | Cron 表达式生成器、加密解密（AES/RSA/摘要） | `cron-builder` `crypto-box` |
| 多媒体 | 截图、颜色汲取、图片压缩、二维码/条形码 | `screenshot` `color-picker` `image-compressor` `code-scanner` |
| 系统 | 文件压缩（7-Zip）、文件快查（Everything SDK）、局域网传文件、待办便签 | `zip-tool` `file-search` `lan-transfer` `todo-notes` |

## 架构（三层进程模型）

```
src/
├── main/        主进程：能力分发、权限裁决、插件注册表、SQLite、LAN 共享服务、托盘/快捷键
│   ├── capabilities/   能力处理器（file/clipboard/process/everything/lan/screenColor…）+ PathGrant
│   ├── services/       权限服务、插件安装器/注册表、LAN 传输服务、系统服务
│   ├── db/ + repositories/ + ipc/ + mcp/ + app/
├── preload/     contextBridge 暴露 window.qizuo（CJS，sandbox 开启）
├── renderer/    Vue 应用：工具网格、工具宿主、设置页、命令面板；builtin/<id>/ 即内置插件
├── shared/      跨进程共享：BUILTIN_MANIFESTS 汇总、toolkit 纯函数库（everything/archive/crypto…）
└── mcp/         MCP server（stdio CLI）与插件 MCP 工具登记
```

## 插件能力模型（安全核心）

- 插件调用能力统一走 `qizuo:cap:invoke` → `CapabilityDispatcher` 鉴权（manifest 声明 → 方法白名单 → 权限表 → 敏感确认弹窗）。
- 敏感能力（`file` `process` `lan` `localHttp` `everything` `screenColor` `clipboard` `shell` `mcp`）首次使用弹窗；只读探测方法（如 `process.which`）豁免。
- **路径只能由主进程的系统对话框产生**（`PathGrantRegistry`）；外部程序只允许白名单（`7z.exe` / `es.exe`）；`localHttp` 仅回环地址。

## 运行与打包

```bash
pnpm dev                    # 开发
pnpm verify                 # 门禁（根目录执行）
pnpm -F @qizuo/desktop run dist:win   # Windows 安装包
```

## 数据目录

安装版为 `<安装目录>/data`（不可写时回退 AppData）；开发版为 `apps/desktop/data`（数据库、日志、lan-receive 收件目录）。
