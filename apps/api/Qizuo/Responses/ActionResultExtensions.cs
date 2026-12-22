using Microsoft.AspNetCore.Mvc;
using System.Text.Json.Serialization;

namespace Qizuo.Responses
{
  /// <summary>
  /// 统一 API 响应扩展方法（扩展方法版，保留供兼容）。
  /// 推荐做法：控制器继承 <see cref="ControllerBases.BaseApiController"/>，直接调用 ApiOk/ApiErr，无需 this.
  /// <para>成功响应 = 2xx 直接返回资源本身（无数据 204）；失败响应 = RFC 7807 problem+json（与 BaseApiController 同步）。</para></summary>
  public static class ActionResultExtensions
  {
    public static IActionResult ApiResult(this ControllerBase controller, bool success, int code = 200, string? msg = null, object? data = null, List<string>? errors = null, int bizCode = 0)
    {
      if (!success)
        return ApiEnvelope.Fail(controller.HttpContext, code, msg ?? string.Empty, errors, data, bizCode);

      if (!string.IsNullOrWhiteSpace(msg) && !controller.Response.HasStarted)
        controller.Response.Headers["X-Message"] = Uri.EscapeDataString(msg);
      return data is null ? controller.NoContent() : controller.Ok(data);
    }

    public static IActionResult ApiOk(this ControllerBase controller, object? data = default, string? msg = null)
    {
      if (!string.IsNullOrWhiteSpace(msg) && !controller.Response.HasStarted)
        controller.Response.Headers["X-Message"] = Uri.EscapeDataString(msg);
      return data is null ? controller.NoContent() : controller.Ok(data);
    }

    public static IActionResult ApiCreated(this ControllerBase controller, string? location, object? data = null, string? msg = null)
    {
      if (!string.IsNullOrWhiteSpace(msg) && !controller.Response.HasStarted)
        controller.Response.Headers["X-Message"] = Uri.EscapeDataString(msg);
      return location is null
          ? controller.StatusCode(StatusCodes.Status201Created, data)
          : controller.Created(location, data);
    }

    public static IActionResult ApiErr(this ControllerBase controller, int code = 500, object? data = null, string? msg = null, List<string>? errors = null, int bizCode = 0)
    {
      return ApiEnvelope.Fail(controller.HttpContext, code, msg, errors, data, bizCode);
    }

    /// <summary>历史信封结构：仅供仍在引用的兼容代码使用，失败响应已不再返回该结构。</summary>
    public class Message
    {
      public Guid id { get; set; } = Guid.NewGuid();
      public bool success { get; set; } = true;
      public int code { get; set; } = 200;
      /// <summary>业务错误码：成功为 0；失败时前端可据此分支，取代对文案做字符串匹配</summary>
      public int bizCode { get; set; } = 0;
      public object data { get; set; } = new { };
      public string message { get; set; } = string.Empty;
      public List<string> errors { get; set; } = new List<string>();
      public long timestamp { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    public class ErrorDetail
    {
      // problem+json 的序列化选项用 camelCase，会递归作用到扩展字段内的对象；
      // 前端两端按 PascalCase 读取（v.Message），此处显式固定属性名，避免字段明细静默丢失。
      [JsonPropertyName("Field")]
      public string Field { get; set; }

      [JsonPropertyName("Message")]
      public string Message { get; set; }
    }
  }
}
