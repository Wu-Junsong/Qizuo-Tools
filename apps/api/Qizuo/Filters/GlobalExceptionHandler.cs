using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Qizuo.Responses;
using System.Net;
using System.Text.Json;
using static Qizuo.Responses.ActionResultExtensions;

namespace Qizuo.Filters
{
  /// <summary>
  /// 全局异常处理器（<see cref="IExceptionHandler"/>，结构与 Loom 同款）。
  /// <para>统一输出 RFC 7807 <c>application/problem+json</c>，覆盖 MVC 管道与中间件抛出的异常：
  /// 可展示文案放 detail，业务码 / 字段明细 / TraceId 放扩展字段（见 <see cref="ApiProblem"/>）。</para>
  /// </summary>
  public sealed class GlobalExceptionHandler : IExceptionHandler
  {
    private readonly ILogger<GlobalExceptionHandler> _logger;

    public GlobalExceptionHandler(ILogger<GlobalExceptionHandler> logger)
    {
      _logger = logger;
    }

    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
      // 响应已开始写（如流式输出中途失败）时无法再改写状态码，交回框架处理
      if (httpContext.Response.HasStarted) return false;

      int status;
      string detail;
      int bizCode;
      List<ErrorDetail>? fields = null;

      // TODO: 引入业务异常类型（参照 Loom 的 BusinessException / ValidationException /
      // ForbiddenException 等）后，在此按类型分支补充：
      // 字段级校验 → 422 + fields，业务冲突 → 409，无权限 → 403。
      if (exception.GetType() == typeof(Exception))
      {
        // 项目惯例 throw new Exception("业务文案") 即业务提示；
        // 派生异常（NullReferenceException / SqlException 等）不会进这个分支
        status = (int)HttpStatusCode.BadRequest;
        bizCode = ErrorCodes.Unknown;
        detail = exception.Message;
      }
      else
      {
        // 技术异常：脱敏，详细堆栈只写服务端日志
        _logger.LogError(exception,
            "[未处理异常] {Method} {Path}",
            httpContext.Request.Method,
            httpContext.Request.Path);

        status = (int)HttpStatusCode.InternalServerError;
        bizCode = ErrorCodes.ServerError;
        detail = "服务器开小差了，请稍后重试";
      }

      var problem = ApiProblem.Create(httpContext, status, detail, bizCode, fieldErrors: fields);

      httpContext.Response.StatusCode = status;
      httpContext.Response.ContentType = "application/problem+json; charset=utf-8";
      await httpContext.Response.WriteAsync(JsonSerializer.Serialize(problem, ApiProblem.JsonOptions), cancellationToken);
      return true;
    }
  }
}
