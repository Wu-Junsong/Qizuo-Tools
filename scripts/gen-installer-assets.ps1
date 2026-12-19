# 生成 Windows 安装器（自研 NSIS）所需的 UI 位图资源。
# NSIS 原生控件难以做品牌化外观，这里把品牌栏与按钮预渲染为 BMP，
# 安装器只负责布局与事件，视觉由图片保证。
# 用法：powershell -ExecutionPolicy Bypass -File scripts/gen-installer-assets.ps1

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $root 'apps\desktop\build'
$outDir = Join-Path $buildDir 'installer\ui'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$fontName = 'Microsoft YaHei'

function New-RoundPath {
  param([single]$X, [single]$Y, [single]$W, [single]$H, [single]$R)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $R * 2
  $path.AddArc($X, $Y, $d, $d, 180, 90)
  $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
  $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
  $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-Glow {
  param($G, [double]$Cx, [double]$Cy, [double]$Rw, [double]$Rh, [int]$R, [int]$Gr, [int]$B, [int]$Alpha)
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddEllipse([single]($Cx - $Rw / 2), [single]($Cy - $Rh / 2), [single]$Rw, [single]$Rh)
  $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($p)
  $pgb.CenterPoint = New-Object System.Drawing.PointF([single]$Cx, [single]$Cy)
  $pgb.CenterColor = [System.Drawing.Color]::FromArgb($Alpha, $R, $Gr, $B)
  $arr = New-Object 'System.Drawing.Color[]' 1
  $arr[0] = [System.Drawing.Color]::FromArgb(0, $R, $Gr, $B)
  $pgb.SurroundColors = $arr
  $pgb.SetSigmaBellShape(0.3)
  $G.FillPath($pgb, $p)
  $pgb.Dispose(); $p.Dispose()
}

function New-Canvas {
  param([int]$W, [int]$H, [System.Drawing.Color]$Back)
  $bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $g.Clear($Back)
  return @{ Bitmap = $bmp; G = $g }
}

# ---------------- 品牌栏 176x400 ----------------
function New-BrandPanel {
  param([string]$OutPath)
  $w = 176; $h = 400
  $c = New-Canvas -W $w -H $h -Back ([System.Drawing.Color]::FromArgb(255, 10, 13, 40))
  $g = $c.G

  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 8, 11, 36),
    [System.Drawing.Color]::FromArgb(255, 44, 26, 94),
    60.0)
  $g.FillRectangle($bg, $rect)
  $bg.Dispose()

  New-Glow -G $g -Cx 40 -Cy 320 -Rw 360 -Rh 300 -R 112 -Gr 78 -B 244 -Alpha 62
  New-Glow -G $g -Cx 170 -Cy 40 -Rw 260 -Rh 220 -R 47 -Gr 107 -B 255 -Alpha 40

  # 应用图标（圆角贴图）
  $icon = [System.Drawing.Image]::FromFile((Join-Path $buildDir 'icon.png'))
  $iconSize = 76
  $ix = [int](($w - $iconSize) / 2)
  $iy = 104
  $g.DrawImage($icon, $ix, $iy, $iconSize, $iconSize)
  $icon.Dispose()

  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center

  $f1 = New-Object System.Drawing.Font($fontName, 19, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $b1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $r1 = New-Object System.Drawing.RectangleF(0, 198, $w, 30)
  $g.DrawString('Qizuo', $f1, $b1, $r1, $fmt)
  $f1.Dispose(); $b1.Dispose()

  $f2 = New-Object System.Drawing.Font($fontName, 13, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $b2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 226, 222, 250))
  $r2 = New-Object System.Drawing.RectangleF(0, 228, $w, 22)
  $g.DrawString('工具箱', $f2, $b2, $r2, $fmt)
  $f2.Dispose(); $b2.Dispose()

  $f3 = New-Object System.Drawing.Font($fontName, 11, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $b3 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(190, 168, 160, 235))
  $r3 = New-Object System.Drawing.RectangleF(0, 256, $w, 20)
  $g.DrawString('让效率触手可及', $f3, $b3, $r3, $fmt)
  $f3.Dispose(); $b3.Dispose()

  $fmt.Dispose()
  $g.Dispose()
  $c.Bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $c.Bitmap.Dispose()
}

# ---------------- 按钮 ----------------
function New-Button {
  param(
    [string]$OutPath, [int]$W, [int]$H, [string]$Text,
    [System.Drawing.Color]$Fill, [System.Drawing.Color]$TextColor,
    [System.Drawing.Color]$Border, [int]$FontSize
  )
  # 圆角外侧必须填「页面底色」：BMP 没有透明通道，填纯白会在灰色页面上露出白角
  $c = New-Canvas -W $W -H $H -Back $pageBack
  $g = $c.G

  $path = New-RoundPath -X 0.5 -Y 0.5 -W ($W - 1) -H ($H - 1) -R 7
  $brush = New-Object System.Drawing.SolidBrush($Fill)
  $g.FillPath($brush, $path)
  $brush.Dispose()
  if ($Border.A -gt 0) {
    $pen = New-Object System.Drawing.Pen($Border, 1)
    $g.DrawPath($pen, $path)
    $pen.Dispose()
  }
  $path.Dispose()

  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = [System.Drawing.StringAlignment]::Center
  $fmt.LineAlignment = [System.Drawing.StringAlignment]::Center
  $f = New-Object System.Drawing.Font($fontName, $FontSize, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $tb = New-Object System.Drawing.SolidBrush($TextColor)
  $r = New-Object System.Drawing.RectangleF(0, 0, $W, $H)
  $g.DrawString($Text, $f, $tb, $r, $fmt)
  $f.Dispose(); $tb.Dispose(); $fmt.Dispose()

  $g.Dispose()
  $c.Bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $c.Bitmap.Dispose()
}

$purple = [System.Drawing.Color]::FromArgb(255, 108, 76, 241)
$purpleHover = [System.Drawing.Color]::FromArgb(255, 95, 63, 228)
$white = [System.Drawing.Color]::White
$dark = [System.Drawing.Color]::FromArgb(255, 51, 51, 61)
$border = [System.Drawing.Color]::FromArgb(255, 214, 214, 226)
$red = [System.Drawing.Color]::FromArgb(255, 224, 62, 68)
$transparent = [System.Drawing.Color]::FromArgb(0, 0, 0, 0)
# 与 custom-setup.nsi 的 C_PAGE 保持一致（COLOR_BTNFACE = #F0F0F0）
$pageBack = [System.Drawing.Color]::FromArgb(255, 240, 240, 240)

New-BrandPanel -OutPath (Join-Path $outDir 'brand.bmp')

New-Button -OutPath (Join-Path $outDir 'btn-install.bmp') -W 126 -H 38 -Text '立即安装' -Fill $purple -TextColor $white -Border $transparent -FontSize 13
New-Button -OutPath (Join-Path $outDir 'btn-cancel.bmp') -W 84 -H 38 -Text '取消' -Fill $white -TextColor $dark -Border $border -FontSize 13
New-Button -OutPath (Join-Path $outDir 'btn-abort.bmp') -W 100 -H 38 -Text '取消安装' -Fill $white -TextColor $dark -Border $border -FontSize 13
New-Button -OutPath (Join-Path $outDir 'btn-finish.bmp') -W 126 -H 38 -Text '完成' -Fill $purple -TextColor $white -Border $transparent -FontSize 13
New-Button -OutPath (Join-Path $outDir 'btn-uninstall.bmp') -W 126 -H 38 -Text '卸载' -Fill $red -TextColor $white -Border $transparent -FontSize 13
New-Button -OutPath (Join-Path $outDir 'btn-browse.bmp') -W 62 -H 26 -Text '浏览' -Fill $white -TextColor $dark -Border $border -FontSize 12
New-Button -OutPath (Join-Path $outDir 'btn-back.bmp') -W 84 -H 38 -Text '返回' -Fill $white -TextColor $dark -Border $border -FontSize 13

Write-Output "installer ui assets -> $outDir"
