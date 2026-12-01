# Drive the Flutter Windows client and capture the window via PrintWindow.
# ASCII-only on purpose: Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI.
#
# Usage (each call is a separate process; the app window stays open):
#   .\capture-windows-app.ps1 -Shot out.png
#   .\capture-windows-app.ps1 -Click "63,500"          # window-relative physical px
#   .\capture-windows-app.ps1 -Keys "13800138000"
#   .\capture-windows-app.ps1 -Shot out.png -ProcessId 23600
param(
  [string]$Shot,
  [string]$Click,
  [string]$Keys,
  [string]$Move,
  [int]$ProcessId = 0,
  [int]$WaitMs = 800,
  [switch]$Screen
)

Set-StrictMode -Version Latest
Add-Type -Namespace Win32 -Name Dpi -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
'@
try { [Win32.Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null }
catch {
  Add-Type -Namespace Win32 -Name DpiOld -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
'@
  [Win32.DpiOld]::SetProcessDPIAware() | Out-Null
}

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WinCap {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@

$procs = Get-Process mianyang_quiz -ErrorAction Stop |
  Where-Object { $_.MainWindowHandle -ne 0 }
$proc = if ($ProcessId -gt 0) {
  $procs | Where-Object { $_.Id -eq $ProcessId } | Select-Object -First 1
} else {
  $procs | Sort-Object StartTime -Descending | Select-Object -First 1
}
if (-not $proc) { throw "mianyang_quiz window not found (start the client first)" }
$h = $proc.MainWindowHandle
[WinCap]::ShowWindow($h, 9) | Out-Null
[WinCap]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 300

$r = New-Object WinCap+RECT
[WinCap]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top

if ($Click) {
  $xy = $Click.Split(',')
  $x = [int]$xy[0]
  $y = [int]$xy[1]
  [WinCap]::SetCursorPos($r.Left + $x, $r.Top + $y) | Out-Null
  Start-Sleep -Milliseconds 120
  [WinCap]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
  [WinCap]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds $WaitMs
}

if ($Keys) {
  [System.Windows.Forms.SendKeys]::SendWait($Keys)
  Start-Sleep -Milliseconds $WaitMs
}

if ($Move) {
  $xy = $Move.Split(',')
  [WinCap]::SetCursorPos($r.Left + [int]$xy[0], $r.Top + [int]$xy[1]) | Out-Null
  Start-Sleep -Milliseconds 600
}

if ($Shot) {
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  if ($Screen) {
    # GPU-backed surfaces often return white/black from PrintWindow; copy the
    # on-screen pixels instead (window must be foregrounded and unoccluded).
    $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $hh)))
  } else {
    $dc = $g.GetHdc()
    [WinCap]::PrintWindow($h, $dc, 2) | Out-Null
    $g.ReleaseHdc($dc)
  }
  $g.Dispose()
  $dir = Split-Path -Parent $Shot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "saved: $Shot ($w x $hh), pid=$($proc.Id)"
} else {
  Write-Output "window: $w x $hh, pid=$($proc.Id)"
}
