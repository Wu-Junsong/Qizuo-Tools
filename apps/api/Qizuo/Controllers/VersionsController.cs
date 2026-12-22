using Microsoft.AspNetCore.Mvc;
using Qizuo.ControllerBases;
using System.ComponentModel.DataAnnotations;

namespace Qizuo.Controllers
{
  /// <summary>版本自检示例：GET /api/Versions/ok</summary>
  [Route("api/[controller]")]
  public class VersionsController : BaseApiController
  {
    /// <summary>连通性自检：返回服务版本信息（JSON 字段保持 PascalCase）</summary>
    [HttpGet("ok")]
    public IActionResult Ping()
    {
      return ApiOk(new
      {
        Version = "1.0.0",
        Environment = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? "Production",
        ServerTime = DateTimeOffset.Now,
      });
    }

    /// <summary>
    /// 回显示例：POST /api/Versions/echo，演示入参 PascalCase 绑定与校验失败形状
    /// （name 缺失或为空 → 422 problem+json + fields 明细）
    /// </summary>
    [HttpPost("echo")]
    public IActionResult Echo(EchoInput input)
    {
      return ApiOk(input);
    }
  }

  /// <summary>回显入参示例</summary>
  public class EchoInput
  {
    [Required(ErrorMessage = "name 不能为空")]
    public string Name { get; set; } = string.Empty;

    public int Age { get; set; }
  }
}
