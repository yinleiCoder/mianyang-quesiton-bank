# 用 UI Automation 驱动 Flutter Windows 客户端：按元素名查找并点击。
#
# 用法：
#   powershell -File scripts/uia-win.ps1 -List
#   powershell -File scripts/uia-win.ps1 -Click "题库"
#   powershell -File scripts/uia-win.ps1 -Click "题库" -Shot "out.png"
param(
  [string]$Click,
  [string]$Shot,
  [switch]$List,
  [int]$WaitMs = 2500
)

Set-StrictMode -Version Latest
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing

$proc = Get-Process mianyang_quiz -ErrorAction Stop |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Sort-Object StartTime -Descending | Select-Object -First 1
if (-not $proc) { throw "mianyang_quiz window not found" }

$root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker

function Get-Descendants($el) {
  $out = New-Object System.Collections.ArrayList
  $child = $walker.GetFirstChild($el)
  while ($child) {
    [void]$out.Add($child)
    $child = $walker.GetNextSibling($child)
  }
  return $out
}

$all = @()
$stack = New-Object System.Collections.Stack
$stack.Push($root)
while ($stack.Count -gt 0) {
  $node = $stack.Pop()
  foreach ($c in Get-Descendants $node) {
    $all += $c
    $stack.Push($c)
  }
}

if ($List) {
  Write-Output "elements: $($all.Count)"
  foreach ($e in $all) {
    $n = $e.Current.Name
    $t = $e.Current.ControlType.ProgrammaticName -replace 'ControlType\.', ''
    $r = $e.Current.BoundingRectangle
    if ($n -or $t -ne 'Custom') {
      Write-Output ("[{0}] name='{1}' rect=({2},{3},{4},{5})" -f $t, $n, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
    }
  }
  exit 0
}

if ($Click) {
  $target = $null
  foreach ($e in $all) {
    if ($e.Current.Name -eq $Click) { $target = $e; break }
  }
  if (-not $target) {
    Write-Error "找不到元素：$Click"
    exit 2
  }
  $r = $target.Current.BoundingRectangle
  $x = [int]($r.X + $r.Width / 2)
  $y = [int]($r.Y + $r.Height / 2)
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
}
'@
  [M]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
  [M]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 250
  [M]::SetCursorPos($x, $y) | Out-Null
  Start-Sleep -Milliseconds 150
  [M]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 60
  [M]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
  Write-Output "clicked '$Click' at ($x,$y)"
  Start-Sleep -Milliseconds $WaitMs
}

if ($Shot) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class W {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
}
'@
  $h = $proc.MainWindowHandle
  $rr = New-Object W+RECT
  [W]::GetWindowRect($h, [ref]$rr) | Out-Null
  $w = $rr.Right - $rr.Left
  $hh = $rr.Bottom - $rr.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [W]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc)
  $g.Dispose()
  $dir = Split-Path -Parent $Shot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "saved: $Shot ($w x $hh)"
}
