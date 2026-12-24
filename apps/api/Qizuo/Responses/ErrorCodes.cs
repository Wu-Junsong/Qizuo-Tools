namespace Qizuo.Responses
{
  /// <summary>
  /// 业务错误码：前端按 code 做分支提示，HTTP 状态码仍按语义返回（两者不混用）。
  /// <para>
  /// 约定区间：1xxx 通用 / 2xxx 认证授权 / 3xxx 参数校验 / 4xxx 数据与状态 / 5xxx 文件与导入。
  /// 新增错误码只追加、不复用旧值，避免前端已上线的分支失效。
  /// </para>
  /// </summary>
  public static class ErrorCodes
  {

    /// <summary>成功（无错误）</summary>
    public const int Ok = 0;

    /// <summary>未细分的业务失败（历史 <c>throw new Exception("文案")</c> 走这里）</summary>
    public const int Unknown = 1000;

    /// <summary>服务端技术异常（对外只显示通用文案）</summary>
    public const int ServerError = 1001;

    /// <summary>请求本身不合法（缺参、格式错误）</summary>
    public const int RequestError = 1002;

    /// <summary>未登录 / 登录态失效</summary>
    public const int Unauthorized = 2001;

    /// <summary>无权限访问该资源</summary>
    public const int Forbidden = 2002;

    /// <summary>客户端请求头校验失败（/client 路由的 X-Encrypted-Data 等四头验证未通过）</summary>
    public const int ClientAuthFailed = 2101;

    /// <summary>参数校验失败（含字段级明细）</summary>
    public const int ValidationFailed = 3001;

    /// <summary>数据不存在</summary>
    public const int NotFound = 4001;

    /// <summary>数据冲突（重复键、并发冲突、重复提交）</summary>
    public const int Conflict = 4002;

    /// <summary>请求过于频繁</summary>
    public const int TooManyRequests = 4003;

    /// <summary>文件类型 / 大小 / 上传失败</summary>
    public const int FileError = 5001;

    /// <summary>Excel 导入失败（解析或入库）</summary>
    public const int ImportFailed = 5002;
  }
}
