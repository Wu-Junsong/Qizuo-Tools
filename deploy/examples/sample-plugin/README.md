# 示例插件：示例便签（sample-note）

Qizuo 工具箱《插件开发指南》（`docs/plugin-dev-guide.md`）配套示例。纯 ESM 编写，**无需构建步骤**，可直接导入运行。

## 包含文件

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | 插件清单：`id = sample-note`，声明 `storage` 与 `notification` 能力，以及 MCP 工具清单 |
| `main.js` | 入口模块：导出 `mount(el, ctx)` 与 `unmount()` |
| `mcp.mjs` | MCP 工具实现：导出 `tools`，把便签读写暴露给外部 MCP 客户端 |
| `icon.svg` | 插件图标（本地插件 `icon` 可填相对路径） |
| `README.md` | 本文件 |

## 快速体验

1. 建议先把 `sample-plugin` 文件夹复制到其他位置并改名，按需修改 `manifest.json` 中的 `id`（全局唯一，小写字母开头，仅小写字母/数字/连字符，3~32 位）、`name`、`version`、`author`。
2. 打开 Qizuo 工具箱 →「工具管理」→「导入本地插件」→ 阅读风险提示 → 选择该插件文件夹。
3. 在「本地」列表点击「详情」→ 勾选「我已了解风险并信任该插件」→ 返回列表打开启用开关。
4. 在首页 / 收藏 / 最近使用中点击「示例便签」打开（默认独立窗口）。
5. 输入内容点「保存」，关闭重开仍可读回；点「发送测试通知」触发一次系统通知（受设置里「系统通知 / 提示音」开关控制）。

## MCP 接入体验

本示例同时演示「插件被 MCP 客户端调用」：

```bash
# 列出本机登记的全部 MCP 工具（含本示例的 sample-note-read / sample-note-write）
node <安装目录>/resources/mcp/cli.mjs --list-tools
```

配置到任意 MCP 客户端（Claude Desktop / Cursor / WorkBuddy 等）后，可直接让它读写便签：

```json
{
  "mcpServers": {
    "qizuo-toolbox": { "command": "node", "args": ["<安装目录>/resources/mcp/cli.mjs"] }
  }
}
```

## 数据存放

- 插件文件：`<数据目录>/plugins/sample-note/`（安装版的数据目录是安装目录下的 `data` 文件夹；开发模式是 `apps/desktop/data`）
- 便签内容：`<数据目录>/qizuo.db` 的 `plugin_kv` 表，由 `ctx.storage` 读写

## 注意

- 本地插件与宿主运行在同一个渲染进程中，**请只导入来自可信来源的插件**。
- 更多内容见应用内「工具管理 → 插件开发指南」，或仓库 `docs/plugin-dev-guide.md`。
