# 单平台示例插件：仅 Mac 示例（sample-mac-only）

演示「只支持一个平台」的插件怎么写。与 `../sample-plugin`（双平台）配套对照。

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | `"platforms": ["darwin"]` —— 仅 macOS |
| `main.js` | 运行时按 `ctx.systemInfo.get().platform` 判断，非 macOS 时给友好提示 |
| `icon.svg` | 插件图标 |

## 在不同系统上的表现

| 系统 | 导入 | 运行 |
| --- | --- | --- |
| macOS | 正常导入 | 正常打开，显示「已在 macOS 上启用」 |
| Windows | **导入被拒绝**：「导入失败：当前平台不支持该插件（仅支持 macOS）」，不会写入任何文件 | —— |

## 若只想支持 Windows

把 `manifest.json` 改成 `"platforms": ["win32"]`，并把 `main.js` 里的判断改为：

```js
if (platform !== 'win32') { /* 提示仅支持 Windows */ return }
```

## 若想同时支持两个平台

用 `"platforms": "all"`（或 `["win32", "darwin"]`），参考 `../sample-plugin`。

## 注意

- 单平台插件**必须**在运行时也做一次平台判断，避免在不支持的系统上白屏。
- 详见 `docs/plugin-dev-guide.md` §4.3「平台支持」。
