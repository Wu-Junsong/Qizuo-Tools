using Microsoft.AspNetCore.Mvc;
using Microsoft.OpenApi.Models;
using Qizuo.Filters;
using Qizuo.Responses;
using static Qizuo.Responses.ActionResultExtensions;

var builder = WebApplication.CreateBuilder(args);

// ─── /client 请求头验证──────────────────────────────
// /client 开头的每个请求都要过 IClientHeaderValidator（四个设备头齐全 + 解密/签名/nonce 校验）；
// 验证逻辑与失败响应都在 Filters/ClientHeaderValidationMiddleware.cs 里写，替换实现换 DI 注册即可。
builder.Services.AddSingleton<IClientHeaderValidator, DefaultClientHeaderValidator>();

// ─── 响应结构──────────────────────────────────
// RFC 7807：全局异常统一输出 application/problem+json（见 Filters/GlobalExceptionHandler）
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();

builder.Services.AddControllers()
  .ConfigureApiBehaviorOptions(options =>
  {
    // 模型验证失败不走框架默认的 ValidationProblemDetails（形状与失败信封不一致），
    // 统一改输出 problem+json：422 + bizCode=ValidationFailed + fields 字段级明细，
    options.InvalidModelStateResponseFactory = context =>
    {
      var fields = context.ModelState
          .Where(kv => kv.Value is { Errors.Count: > 0 })
          .SelectMany(kv => kv.Value!.Errors.Select(e => new ErrorDetail { Field = kv.Key, Message = e.ErrorMessage }))
          .ToList();
      var problem = ApiProblem.Create(
          context.HttpContext,
          StatusCodes.Status422UnprocessableEntity,
          "请求参数不合法",
          ErrorCodes.ValidationFailed,
          fieldErrors: fields);
      return ApiProblem.ToContentResult(problem, StatusCodes.Status422UnprocessableEntity);
    };
  })
  .AddJsonOptions(options =>
  {
    // 保持 JSON 字段名与 C# 属性名一致（PascalCase），对齐 Loom 的成功响应结构
    options.JsonSerializerOptions.PropertyNamingPolicy = null;
    // DateTimeInputCompatConverter / NullableDateTimeInputCompatConverter（日期空格格式入参兼容）、
    // NumberHandling = AllowReadingFromString + JavaScriptSafeLong(NullableLong)JsonConverter（雪花 Id 字符串化防 JS 精度丢失）
  });

// ─── Swagger / API UI（与 Loom 同款：Swashbuckle + Swagger UI）─────────
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    // 未分组的动作统一落到 "v1"（Swashbuckle 默认会把这些动作塞进每个文档，导致重复）
    c.DocInclusionPredicate((docName, apiDesc) =>
    {
        var group = string.IsNullOrEmpty(apiDesc.GroupName) ? "v1" : apiDesc.GroupName;
        return string.Equals(group, docName, StringComparison.OrdinalIgnoreCase);
    });

    c.SwaggerDoc("v1", new OpenApiInfo
    {
        Title = "Qizuo API",
        Version = "v1",
        Description = "Qizuo 服务端接口（脚手架阶段：版本 / 健康示例）"
    });

    // JWT Bearer：Swagger UI 右上角 Authorize 一次，后续「Try it out」自动带 Authorization 头
    c.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        In = ParameterLocation.Header,
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        Description = "填写登录接口返回的 access_token（不需要手动加 Bearer 前缀）"
    });
    c.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        [new OpenApiSecurityScheme
        {
            Reference = new OpenApiReference { Type = ReferenceType.SecurityScheme, Id = "Bearer" }
        }] = Array.Empty<string>()
    });
});

var app = builder.Build();

// 全局异常：异常统一由 GlobalExceptionHandler 输出 RFC 7807 problem+json。
// 必须放在管道最前，才能捕获后续所有中间件与 MVC 的异常。
app.UseExceptionHandler();

app.UseHttpsRedirection();

// /client 请求头验证：失败短路，直接写响应（见 Filters/ClientHeaderValidationMiddleware.cs）
app.UseMiddleware<ClientHeaderValidationMiddleware>();

// 接口文档：开发环境开启 Swagger UI（/swagger）；生产环境默认关闭，
// 需要时再参照 Loom 加 Swagger:Enabled / Swagger:Token 访问控制。
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.MapGet("/test", () => "0k");

app.UseAuthorization();

app.MapControllers();

// 兜底：未匹配路由统一返回 RFC 7807 404 problem+json（对齐 Loom）。
// Qizuo 无 SPA 合并部署，不需要 index.html 回退，所有未匹配请求一律 404 信封。
app.MapFallback(async (HttpContext ctx) =>
{
    await ApiEnvelope.WriteAsync(ctx.Response, StatusCodes.Status404NotFound, "请求的资源不存在");
});

app.Run();
