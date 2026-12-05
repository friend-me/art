# Minimal static file server for local preview (no Node / Python required).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\serve.ps1 -Port 8765
param(
  [int]$Port = 8765,
  [string]$Root = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path $Root).Path.TrimEnd('\')

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.woff' = 'font/woff'
  '.woff2' = 'font/woff2'
  '.ttf'  = 'font/ttf'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()
Write-Output ("Serving {0} at http://localhost:{1}/  (Ctrl+C to stop)" -f $root, $Port)

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  try {
    $res = $ctx.Response
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)

    # debug endpoint used by automated checks: POST {"name":"x.jpg","data":"data:...;base64,..."} -> saves into .tmp
    if ($ctx.Request.HttpMethod -eq 'POST' -and $path -eq '/__shot') {
      $body = (New-Object IO.StreamReader($ctx.Request.InputStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json
      $name = [IO.Path]::GetFileName($body.name)
      $data = $body.data -replace '^data:[^,]*,', ''
      [IO.File]::WriteAllBytes((Join-Path $root ".tmp\$name"), [Convert]::FromBase64String($data))
      $res.StatusCode = 200
      $bytes = [Text.Encoding]::UTF8.GetBytes('ok')
      $res.ContentType = 'text/plain; charset=utf-8'
    } else {
    if ($path -eq '/') { $path = '/index.html' }

    $rel = $path.TrimStart('/') -replace '/', '\'
    $file = [IO.Path]::GetFullPath((Join-Path $root $rel))
    $allowed = $file.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase) -or ($file -eq $root)

    if (-not $allowed -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
      $res.StatusCode = 404
      $bytes = [Text.Encoding]::UTF8.GetBytes('404 Not Found')
      $res.ContentType = 'text/plain; charset=utf-8'
    } else {
      $ext = [IO.Path]::GetExtension($file).ToLower()
      if ($types.ContainsKey($ext)) { $res.ContentType = $types[$ext] } else { $res.ContentType = 'application/octet-stream' }
      $bytes = [IO.File]::ReadAllBytes($file)
    }
    }
    $res.Headers.Add('Cache-Control', 'no-store')
    $res.ContentLength64 = $bytes.Length
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
  } catch {
    try { $ctx.Response.StatusCode = 500 } catch {}
  } finally {
    try { $ctx.Response.Close() } catch {}
  }
}
