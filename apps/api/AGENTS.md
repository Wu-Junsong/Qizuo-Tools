# apps/api · 开发指引（AGENTS.md）

> 上层约定见根目录 [AGENTS.md](../../AGENTS.md)；应用介绍见 [README.md](./README.md)。

## 当前状态

.NET 9 脚手架，`VersionsController` 为示例（`GET /api/Versions/ok`）。响应结构、异常处理、Swagger UI 已与基础项目 Loom（`E:\项目文件\基础项目\apps\api\Loom`）对齐；开发前先与用户确认业务需求与是否有既有服务端约定（用户熟悉 .NET Core / C#，通常参考既有项目模板）。

## 约定

- **最小改动**：遵循 ASP.NET Core 官方文档与现有结构；控制器放 `Controllers/`，按需增加 `Services/` / `Repositories/` / `Models/` 分层。
- **返回结构**（与 Loom 同款）：成功 = 2xx 直接返回资源本身（无数据 204，提示文案走 `X-Message` 响应头，控制器统一继承 `BaseApiController`）；失败 = RFC 7807 `application/problem+json`（`ApiProblem` 构造，未处理异常由 `Filters/GlobalExceptionHandler` 统一兜底）。JSON 保持 PascalCase（`PropertyNamingPolicy = null`）。未匹配路由由 `Program.cs` 的 `MapFallback` 兜底为 404 problem+json（「请求的资源不存在」）。
- **OpenAPI / API UI**：Swashbuckle（与 Loom 同款 8.0.0），开发环境 `/swagger` 出 Swagger UI（含 Bearer Authorize）；新接口保证注解可生成正确的 OpenAPI 描述。生产环境默认不启用，需要时参照 Loom 加 `Swagger:Enabled` / `Swagger:Token` 访问控制。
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
