using Microsoft.AspNetCore.Mvc;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Qizuo.Responses
{
  /// <summary>
  /// RFC 7807 ProblemDetails 构造器。
  /// <para>所有失败响应统一走这里，输出 <c>application/problem+json</c>：
  /// 标准字段 type / title / status / detail / instance，业务信息放扩展字段
  /// bizCode / errors / fields / traceId（序列化后平铺在顶层，与 RFC 7807 扩展约定一致）。</para>
  /// </summary>
  public static class ApiProblem
  {

    /// <summary>problem+json 专用序列化：标准字段用小写，中文不转义，null 字段省略</summary>
    internal static readonly JsonSerializerOptions JsonOptions = new()
    {
      PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
      DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
      Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>
    /// 构造 ProblemDetails。
    /// </summary>
    /// <param name="httpContext">用于补 instance 与 traceId；中间件场景必传</param>
    /// <param name="statusCode">真实 HTTP 状态码</param>
    /// <param name="detail">可展示给用户的文案（已按 X-Lang 本地化）</param>
    /// <param name="bizCode">业务错误码，见 <see cref="ErrorCodes"/>；0 表示不输出</param>
    /// <param name="errors">字符串错误明细</param>
    /// <param name="fieldErrors">字段级校验明细</param>
    public static ProblemDetails Create(
        HttpContext? httpContext,
        int statusCode,
        string? detail,
        int bizCode = 0,
        IEnumerable<string>? errors = null,
        IEnumerable<ActionResultExtensions.ErrorDetail>? fieldErrors = null)
    {
      var problem = new ProblemDetails
      {
        Status = statusCode,
        Title = TitleFor(statusCode),
        Detail = detail,
        Instance = httpContext?.Request.Path.Value,
        Type = $"https://httpstatuses.io/{statusCode}",
      };

      if (bizCode > 0) problem.Extensions["bizCode"] = bizCode;

      var errorList = errors?.Where(e => !string.IsNullOrWhiteSpace(e)).ToArray();
      if (errorList is { Length: > 0 }) problem.Extensions["errors"] = errorList;

      var fieldList = fieldErrors?.ToArray();
      if (fieldList is { Length: > 0 }) problem.Extensions["fields"] = fieldList;

      var traceId = httpContext?.TraceIdentifier;
      if (!string.IsNullOrEmpty(traceId)) problem.Extensions["traceId"] = traceId;

      return problem;
    }

    /// <summary>RFC 7807 推荐的标准标题（英文短语，给机器/客户端识别；用户可见文案在 detail）</summary>
    public static string TitleFor(int status) => status switch
    {
      400 => "Bad Request",
      401 => "Unauthorized",
      403 => "Forbidden",
      404 => "Not Found",
      405 => "Method Not Allowed",
      409 => "Conflict",
      415 => "Unsupported Media Type",
      422 => "Unprocessable Entity",
      429 => "Too Many Requests",
      500 => "Internal Server Error",
      502 => "Bad Gateway",
      503 => "Service Unavailable",
      _ => "Error",
    };

    /// <summary>写 problem+json 内容（ContentResult 形式，绕开全局 PascalCase JSON 配置）</summary>
    public static ContentResult ToContentResult(ProblemDetails problem, int statusCode)
    {
      return new ContentResult
      {
        StatusCode = statusCode,
        ContentType = "application/problem+json; charset=utf-8",
        Content = JsonSerializer.Serialize(problem, JsonOptions),
      };
    }
  }
}

