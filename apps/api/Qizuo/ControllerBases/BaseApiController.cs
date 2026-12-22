using Microsoft.AspNetCore.Mvc;
using Qizuo.Responses;

namespace Qizuo.ControllerBases
{
  /// <summary>
  /// API 控制器基类，封装统一响应方法，子类可直接调用无需 this.
  /// <para>成功响应 = 2xx 直接返回资源本身（无数据 204）；失败响应 = RFC 7807 problem+json。</para>
  /// </summary>
  [ApiController]
  public class BaseApiController : ControllerBase
  {
    /// <summary>
    /// 成功响应：无数据返回 204，有数据直接返回资源本身（HTTP 200）。
    /// <para>msg 不进入响应体（标准 REST 不含提示文案），经 <c>X-Message</c> 响应头下发，供需要时读取。</para>
    /// </summary>
    protected IActionResult ApiOk(object? data = null, string? msg = null)
    {
      WriteMessageHeader(msg);
      return data is null ? NoContent() : Ok(data);
    }

    /// <summary>
    /// 创建成功：返回 201 Created，并在能确定资源地址时下发 Location 头。
    /// <para>无单一可寻址资源（如批量导入）时传 null，仅返回 201 与资源本身。</para>
    /// </summary>
    protected IActionResult ApiCreated(string? location, object? data = null, string? msg = null)
    {
      WriteMessageHeader(msg);
      return location is null ? StatusCode(StatusCodes.Status201Created, data) : Created(location, data);
    }

    /// <summary>
    /// 失败响应：RFC 7807 problem+json（真实 HTTP 状态 = code）
    /// </summary>
    protected IActionResult ApiErr(int code = 500, string? msg = null, List<string>? errors = null, int bizCode = 0)
    {
      return ApiEnvelope.Fail(HttpContext, code, msg , errors, null, bizCode);
    }

    /// <summary>
    /// 通用响应（成功 = 200/204 直出；失败 = RFC 7807）
    /// </summary>
    protected IActionResult ApiResult(bool success, int code = 200, string? msg = null, object? data = null, List<string>? errors = null, int bizCode = 0)
    {
      if (!success)
        return ApiEnvelope.Fail(HttpContext, code, msg ?? string.Empty, errors, data, bizCode);

      WriteMessageHeader(msg);
      return data is null ? NoContent() : Ok(data);
    }

    private void WriteMessageHeader(string? msg)
    {
      if (string.IsNullOrWhiteSpace(msg) || Response.HasStarted) return;
      Response.Headers["X-Message"] = Uri.EscapeDataString(msg);
    }
  }
}
