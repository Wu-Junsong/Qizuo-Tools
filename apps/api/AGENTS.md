# apps/api · 开发指引（AGENTS.md）

> 上层约定见根目录 [AGENTS.md](../../AGENTS.md)；应用介绍见 [README.md](./README.md)。

## 当前状态

.NET 9 脚手架，`WeatherForecastController` 为模板示例（当前 `Get()` 仅返回 `Ok()`）。开发前先与用户确认业务需求与是否有既有服务端约定（用户熟悉 .NET Core / C#，通常参考既有项目模板）。

## 约定

- **最小改动**：遵循 ASP.NET Core 官方文档与现有结构；控制器放 `Controllers/`，按需增加 `Services/` / `Repositories/` / `Models/` 分层。
- **OpenAPI**：新接口保证注解可生成正确的 OpenAPI 描述（开发环境已 `MapOpenApi`）。
- **配置**：环境相关配置放 `appsettings.Development.json`，不提交密钥与连接字符串明文。
- **与前端解耦**：桌面端（`apps/desktop`）当前完全离线，本服务的接口变更不影响桌面端门禁；两边联调前先确认契约。

## 常用命令

```bash
dotnet build        # 编译
dotnet run          # 启动（HTTPS）
dotnet test         # 如新增测试项目
```

## 注意

- `obj/`、`.vs/` 为构建/IDE 产物，不要手工修改；新增生成的临时文件不应提交。
- 改动 `Program.cs` 中间件顺序时注意：`UseHttpsRedirection` → `UseAuthorization` → `MapControllers` 的现有顺序。
