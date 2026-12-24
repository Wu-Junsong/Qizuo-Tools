using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Qizuo.Responses;

namespace Qizuo.Filters
{
  /// <summary>
  /// /client 路由必须携带的四个请求头（HTTP 头名不区分大小写，取值时按此常量名读取）。
  /// 注意：头名必须是纯 ASCII，不能混入不可见字符。
  /// </summary>
  public static class ClientHeaderNames
  {
    public const string EncryptedData = "X-Encrypted-Data";
    public const string DeviceMac = "X-Device-Mac";
    public const string DeviceUuid = "X-Device-UUID";
    public const string RequestNonce = "X-Request-Nonce";

    /// <summary>四个头的固定顺序（缺头提示与遍历都依赖这个顺序）</summary>
    public static readonly string[] All = [EncryptedData, DeviceMac, DeviceUuid, RequestNonce];
  }

  /// <summary>从请求里抽出的四个头原始值（null = 请求里没带这个头）</summary>
  public sealed class ClientRequestHeaders
  {
    public string? EncryptedData { get; init; }
    public string? DeviceMac { get; init; }
    public string? DeviceUuid { get; init; }
    public string? RequestNonce { get; init; }

    public static ClientRequestHeaders From(IHeaderDictionary headers) => new()
    {
      EncryptedData = headers[ClientHeaderNames.EncryptedData].FirstOrDefault(),
      DeviceMac = headers[ClientHeaderNames.DeviceMac].FirstOrDefault(),
      DeviceUuid = headers[ClientHeaderNames.DeviceUuid].FirstOrDefault(),
      RequestNonce = headers[ClientHeaderNames.RequestNonce].FirstOrDefault(),
    };
  }

  /// <summary>验证失败描述：Reason 只给 WriteFailureAsync 提示用，写什么响应由你自己决定</summary>
  public sealed record ClientValidationFailure(string Reason);

  /// <summary>
  /// /client 请求头验证器。中间件对每个 /client 开头的请求调用 <see cref="ValidateAsync"/>：
  /// 返回 null = 通过放行；返回 <see cref="ClientValidationFailure"/> = 短路，由
  /// <see cref="WriteFailureAsync"/> 写失败响应。
  /// <para>
  /// 替换实现：在 DI 里把 <see cref="DefaultClientHeaderValidator"/> 换成你的实现类即可，
  /// 中间件不用动。
  /// </para>
  /// </summary>
  public interface IClientHeaderValidator
  {
    /// <summary>验证请求头：null = 通过；非 null = 验证失败（Reason 供失败响应参考）</summary>
    Task<ClientValidationFailure?> ValidateAsync(HttpContext context, ClientRequestHeaders headers);

    /// <summary>验证失败时写响应；写完中间件即短路，不再进入后续管道</summary>
    Task WriteFailureAsync(HttpContext context, ClientValidationFailure failure);
  }

  /// <summary>
  /// X-Encrypted-Data 解密后的明文载荷（JSON，字段名大小写不敏感）：
  /// <c>{ "mac": "...", "uuid": "...", "nonce": "...", "timestamp": 1766... }</c>
  /// mac/uuid/nonce 必须与请求头一致，timestamp 为毫秒级 Unix 时间戳（秒级自动兼容）。
  /// </summary>
  public sealed record ClientEncryptedPayload(string? Mac, string? Uuid, string? Nonce, long Timestamp);

  /// <summary>
  /// 默认验证器：内置「四个头齐全」检查 + X-Encrypted-Data 完整验证链路：
  /// AES-256-CBC 解密（密钥配置 ClientAuth:AesKey）→ JSON 解析 →
  /// mac/uuid/nonce 与请求头逐项比对 → 时间戳 1 分钟窗口校验（可配置）。
  /// 失败响应默认 401 problem+json（可改）。
  /// </summary>
  public sealed class DefaultClientHeaderValidator(IConfiguration config) : IClientHeaderValidator
  {
    /// <summary>JSON 反序列化：字段名大小写不敏感（客户端 mac/MAC 都能接）</summary>
    private static readonly JsonSerializerOptions PayloadJsonOptions = new() { PropertyNameCaseInsensitive = true };

    public Task<ClientValidationFailure?> ValidateAsync(HttpContext context, ClientRequestHeaders headers)
    {
      // ── 1. 齐全性检查（内置）：四个头必须都存在 ──
      foreach (var name in ClientHeaderNames.All)
      {
        var value = name switch
        {
          ClientHeaderNames.EncryptedData => headers.EncryptedData,
          ClientHeaderNames.DeviceMac => headers.DeviceMac,
          ClientHeaderNames.DeviceUuid => headers.DeviceUuid,
          ClientHeaderNames.RequestNonce => headers.RequestNonce,
          _ => null,
        };
        if (value is null)
        {
          return Fail($"缺少请求头 {name}");
        }
      }

      // ── 2. 读 AES 密钥（配置 ClientAuth:AesKey；真实密钥放 appsettings.Development.json，不提交明文）──
      var aesKey = config["ClientAuth:AesKey"];
      if (string.IsNullOrEmpty(aesKey))
      {
        return Fail("服务端未配置 ClientAuth:AesKey，无法解密 X-Encrypted-Data");
      }

      // ── 3. AES 解密 X-Encrypted-Data ──
      if (!TryDecryptAes(headers.EncryptedData!, aesKey, out var plain, out var cryptoError))
      {
        return Fail(cryptoError);
      }

      // ── 4. 解析明文 JSON ──
      ClientEncryptedPayload? payload;
      try
      {
        payload = JsonSerializer.Deserialize<ClientEncryptedPayload>(plain, PayloadJsonOptions);
      }
      catch (JsonException)
      {
        payload = null;
      }
      if (payload is null)
      {
        return Fail("X-Encrypted-Data 解密后的明文不是合法的 JSON 载荷");
      }

      // ── 5. mac / uuid / nonce 与请求头逐项比对（大小写不敏感）──
      if (!string.Equals(payload.Mac, headers.DeviceMac, StringComparison.OrdinalIgnoreCase))
      {
        return Fail("X-Device-Mac 与加密数据不一致");
      }
      if (!string.Equals(payload.Uuid, headers.DeviceUuid, StringComparison.OrdinalIgnoreCase))
      {
        return Fail("X-Device-UUID 与加密数据不一致");
      }
      if (!string.Equals(payload.Nonce, headers.RequestNonce, StringComparison.OrdinalIgnoreCase))
      {
        return Fail("X-Request-Nonce 与加密数据不一致");
      }

      // ── 6. 时间戳时效：|服务器时间 - 载荷时间| ≤ 窗口（ClientAuth:TimestampToleranceSeconds，默认 60 秒）──
      // 兼容秒级时间戳：< 1e12 的按秒处理换算成毫秒
      var payloadMs = payload.Timestamp < 1_000_000_000_000 ? payload.Timestamp * 1000 : payload.Timestamp;
      var windowMs = config.GetValue("ClientAuth:TimestampToleranceSeconds", 60) * 1000L;
      if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - payloadMs) > windowMs)
      {
        return Fail("X-Encrypted-Data 时间戳超出有效窗口");
      }

      return Task.FromResult<ClientValidationFailure?>(null);
    }

    /// <summary>
    /// AES-256-CBC 解密：密文 = Base64(前 16 字节 IV + 密文)，PKCS7 填充；
    /// 密钥为任意长度字符串 → SHA256 派生 32 字节。与客户端约定不同时改这里。
    /// </summary>
    private static bool TryDecryptAes(string cipherBase64, string key, out string plain, out string error)
    {
      plain = string.Empty;
      error = string.Empty;
      byte[] cipher;
      try
      {
        cipher = Convert.FromBase64String(cipherBase64.Trim());
      }
      catch (FormatException)
      {
        error = "X-Encrypted-Data 不是合法的 Base64 密文";
        return false;
      }
      if (cipher.Length <= 16)
      {
        error = "X-Encrypted-Data 密文过短（应为 Base64(IV + 密文)）";
        return false;
      }
      try
      {
        using var aes = Aes.Create();
        aes.Mode = CipherMode.CBC;
        aes.Padding = PaddingMode.PKCS7;
        aes.Key = SHA256.HashData(Encoding.UTF8.GetBytes(key));
        aes.IV = cipher[..16];
        using var decryptor = aes.CreateDecryptor();
        var raw = decryptor.TransformFinalBlock(cipher, 16, cipher.Length - 16);
        plain = Encoding.UTF8.GetString(raw);
        return true;
      }
      catch (CryptographicException)
      {
        error = "X-Encrypted-Data 解密失败（密钥不匹配或密文损坏）";
        return false;
      }
    }

    private static Task<ClientValidationFailure?> Fail(string reason)
        => Task.FromResult<ClientValidationFailure?>(new ClientValidationFailure(reason));

    public async Task WriteFailureAsync(HttpContext context, ClientValidationFailure failure)
    {
      // TODO: 验证失败的响应自己定义（状态码 / 文案 / 信封形状）。
      // 默认兜底：401 problem+json，bizCode=ClientAuthFailed，失败原因进 errors。
      await ApiEnvelope.WriteAsync(
          context.Response,
          StatusCodes.Status401Unauthorized,
          "客户端请求验证失败",
          errors: [failure.Reason],
          bizCode: ErrorCodes.ClientAuthFailed);
    }
  }

  /// <summary>
  /// /client 路由请求头验证中间件：Path 以 /client 开头的请求全部过验证器，
  /// 验证失败短路（不进入控制器）；其余路径直接放行。
  /// </summary>
  public sealed class ClientHeaderValidationMiddleware(RequestDelegate next)
  {
    public async Task InvokeAsync(HttpContext context, IClientHeaderValidator validator)
    {
      if (context.Request.Path.StartsWithSegments("/client"))
      {
        var headers = ClientRequestHeaders.From(context.Request.Headers);
        var failure = await validator.ValidateAsync(context, headers);
        if (failure is not null)
        {
          await validator.WriteFailureAsync(context, failure);
          return;
        }
      }
      await next(context);
    }
  }
}
