# Original ContextGraph artwork. Rebuild the Windows icon using only .NET drawing APIs.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$iconRoot = Join-Path $PSScriptRoot '../apps/desktop/assets'
New-Item -ItemType Directory -Force -Path $iconRoot | Out-Null
$images = @()
foreach ($size in @(16, 24, 32, 48, 64, 128, 256)) {
  $bitmap = New-Object System.Drawing.Bitmap($size, $size)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.Clear([System.Drawing.Color]::FromArgb(18, 26, 38))
  $scale = $size / 256.0
  $graphics.ScaleTransform($scale, $scale)
  $edge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(112, 147, 178), 12)
  $graphics.DrawLines($edge, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF(59, 128)), (New-Object System.Drawing.PointF(128, 61)), (New-Object System.Drawing.PointF(196, 128)), (New-Object System.Drawing.PointF(128, 195)), (New-Object System.Drawing.PointF(59, 128))))
  $graphics.DrawLine($edge, 59, 128, 196, 128)
  foreach ($node in @(@(59,128,83,197,211), @(128,61,119,161,246), @(196,128,104,211,170), @(128,195,246,187,107))) {
    $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($node[2], $node[3], $node[4]))
    $graphics.FillEllipse($brush, $node[0]-21, $node[1]-21, 42, 42)
    $brush.Dispose()
  }
  $stream = New-Object System.IO.MemoryStream
  $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $images += ,$stream.ToArray()
  $stream.Dispose(); $edge.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
$output = [System.IO.File]::Create((Join-Path $iconRoot 'contextgraph.ico'))
$writer = New-Object System.IO.BinaryWriter($output)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$images.Count)
$offset = 6 + 16 * $images.Count
$sizes = @(16, 24, 32, 48, 64, 128, 256)
for ($index=0; $index -lt $images.Count; $index++) {
  $dimension = if ($sizes[$index] -eq 256) { 0 } else { $sizes[$index] }
  $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
  $writer.Write([byte]0); $writer.Write([byte]0)
  $writer.Write([uint16]1); $writer.Write([uint16]32)
  $writer.Write([uint32]$images[$index].Length); $writer.Write([uint32]$offset)
  $offset += $images[$index].Length
}
foreach ($bytes in $images) { $writer.Write([byte[]]$bytes) }
$writer.Dispose(); $output.Dispose()
Write-Output 'Created apps/desktop/assets/contextgraph.ico'
