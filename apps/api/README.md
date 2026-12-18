# Qizuo API（apps/api/Qizuo）

预留的后端服务，当前为 **ASP.NET Core 脚手架**（.NET 9），仅包含模板示例控制器，尚未承载业务功能。

## 定位

工具箱未来可能的后端能力预留位（如云同步、插件市场、账号体系）。桌面端当前完全离线运行，不依赖本服务。

## 技术栈

- .NET 9 / ASP.NET Core（Web API）
- OpenAPI（开发环境 `MapOpenApi`）
- 解决方案：`Qizuo.sln`，主项目 `Qizuo.csproj`

## 运行

```bash
# 在 apps/api/Qizuo 目录下
dotnet build
dotnet run                  # 按 Properties/launchSettings.json 启动（HTTPS 重定向）
# 开发环境 OpenAPI 文档：https://localhost:<port>/openapi/v1.json
```

## 目录结构

```
Controllers/    控制器（当前仅 WeatherForecast 模板示例）
Program.cs      入口：AddControllers + OpenAPI + UseAuthorization
appsettings*.json  配置
```
