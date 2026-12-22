using Microsoft.AspNetCore.Mvc;
using System.Text.Json;

namespace Qizuo.Responses
{
  /// <summary>
  /// 统一失败响应构建：所有"写失败响应"的地方（控制器/过滤器/中间件）统一走这里，
  /// 输出 RFC 7807 <c>application/problem+json</c>，保证形状一致、可被标准客户端识别。
  /// <para>成功响应不再经过信封，直接返回资源本身（见 <c>BaseApiController.ApiOk</c>）。</para>
  /// </summary>
  public static class ApiEnvelope
  {

    /// <summary>控制器/过滤器使用：返回带真实 HTTP 状态的 problem+json</summary>
    /// <param name="bizCode">业务错误码，见 <see cref="ErrorCodes"/>；0 表示未细分</param>
    public static IActionResult Fail(int statusCode, string message, List<string>? errors = null, object? data = null, int bizCode = 0)
        => Fail(null, statusCode, message, errors, data, bizCode);

    /// <summary>带 HttpContext 的重载：补充 instance 与 traceId，便于跨服务排查</summary>
    public static IActionResult Fail(HttpContext? httpContext, int statusCode, string message, List<string>? errors = null, object? data = null, int bizCode = 0)
    {
      var problem = ApiProblem.Create(httpContext, statusCode, message, bizCode, errors);
      if (data != null) problem.Extensions["data"] = data;
      return ApiProblem.ToContentResult(problem, statusCode);
    }

    /// <summary>中间件使用（无 IActionResult 上下文）：直接写入 HttpResponse</summary>
    public static Task WriteAsync(HttpResponse response, int statusCode, string message, List<string>? errors = null, int bizCode = 0)
    {
      var problem = ApiProblem.Create(response.HttpContext, statusCode, message, bizCode, errors);
      response.StatusCode = statusCode;
      response.ContentType = "application/problem+json; charset=utf-8";
      return response.WriteAsync(JsonSerializer.Serialize(problem, ApiProblem.JsonOptions));
    }
  }
}
