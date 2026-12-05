# Crop + upscale regions of a reference image so small details can be inspected.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\crop.ps1 -Src <image> -OutDir <dir>
param(
  [Parameter(Mandatory = $true)][string]$Src,
  [Parameter(Mandatory = $true)][string]$OutDir
)

Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

# name -> x0, y0, x1, y1 as fractions of the image size
$regions = [ordered]@{
  'qzl' = @(0.00, 0.21, 0.50, 0.67)
  'hyz' = @(0.46, 0.21, 1.00, 0.67)
  'tsq' = @(0.00, 0.56, 0.50, 1.00)
  'czy' = @(0.46, 0.55, 1.00, 1.00)
}

$img = [System.Drawing.Image]::FromFile((Resolve-Path $Src).Path)
$W = $img.Width
$H = $img.Height
Write-Output ("source size: {0} x {1}" -f $W, $H)

foreach ($name in $regions.Keys) {
  $r = $regions[$name]
  $x0 = [int]($r[0] * $W); $y0 = [int]($r[1] * $H)
  $x1 = [int]($r[2] * $W); $y1 = [int]($r[3] * $H)
  $rw = $x1 - $x0; $rh = $y1 - $y0
  $scale = [Math]::Min(3.0, 1300.0 / [Math]::Max($rw, $rh))
  $dw = [int]($rw * $scale); $dh = [int]($rh * $scale)

  $bmp = New-Object System.Drawing.Bitmap($dw, $dh)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $dst = New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)
  $srcRect = New-Object System.Drawing.Rectangle($x0, $y0, $rw, $rh)
  $g.DrawImage($img, $dst, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $out = Join-Path (Resolve-Path $OutDir).Path ("crop_{0}.png" -f $name)
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Output ("wrote {0}" -f $out)
}
$img.Dispose()
