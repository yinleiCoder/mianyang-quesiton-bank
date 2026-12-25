# 批量驱动 Flutter Windows 客户端并截图（省赛效果图）。
#
# 依赖 scripts/capture-windows-app.ps1 里那套 Win32 辅助类，这里自己再带一份，
# 免得每个动作都起一次 powershell 进程。
#
# 用法：powershell -ExecutionPolicy Bypass -File scripts/capture-windows-shots.ps1
param(
  [string]$OutDir = "docs\产品效果图\windows软件效果图",
  [string]$Only = ""
)

Set-StrictMode -Version Latest
Add-Type -Namespace Win32 -Name Dpi -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
'@
try { [Win32.Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch { }

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class WinCap {
  const uint INPUT_MOUSE = 0;
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

  public static void SendClick() {
    var inputs = new INPUT[2];
    inputs[0].type = INPUT_MOUSE;
    inputs[0].U.mi = new MOUSEINPUT { dwFlags = 0x0002 };
    inputs[1].type = INPUT_MOUSE;
    inputs[1].U.mi = new MOUSEINPUT { dwFlags = 0x0004 };
    SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  // 滚轮：delta 为负表示向下滚
  public static void SendWheel(int delta) {
    var inputs = new INPUT[1];
    inputs[0].type = INPUT_MOUSE;
    inputs[0].U.mi = new MOUSEINPUT { mouseData = (uint)delta, dwFlags = 0x0800 };
    SendInput(1, inputs, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void ForceForeground(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint fgThread = GetWindowThreadProcessId(fg, IntPtr.Zero);
    uint myThread = GetCurrentThreadId();
    AttachThreadInput(myThread, fgThread, true);
    ShowWindow(h, 9);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
    AttachThreadInput(myThread, fgThread, false);
  }
}
'@

$proc = Get-Process mianyang_quiz -ErrorAction Stop |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Sort-Object StartTime -Descending | Select-Object -First 1
if (-not $proc) { throw "mianyang_quiz window not found" }
$h = $proc.MainWindowHandle

# 截图后的图是按客户区裁过的：PNG 坐标 = 窗口物理坐标 - 左边框（9px）
$FRAME = 9

function Get-WindowRect {
  $r = New-Object WinCap+RECT
  [WinCap]::GetWindowRect($h, [ref]$r) | Out-Null
  return $r
}

function Focus-App {
  [WinCap]::ForceForeground($h) | Out-Null
  Start-Sleep -Milliseconds 400
}

function Invoke-Click([int]$pngX, [int]$pngY, [int]$waitMs = 2500) {
  # 每次点击前重新抢一次前台：上一��动作可能把焦点弄丢，
  # 那样合成点击会落到别的窗口上（截图却还是对的，看不出来）。
  [WinCap]::ForceForeground($h) | Out-Null
  Start-Sleep -Milliseconds 250
  $r = Get-WindowRect
  $sx = $r.Left + $pngX + $FRAME
  $sy = $r.Top + $pngY
  [WinCap]::SetCursorPos($sx, $sy) | Out-Null
  Start-Sleep -Milliseconds 180
  [WinCap]::SendClick() | Out-Null
  Start-Sleep -Milliseconds $waitMs
}

function Save-Shot([string]$file) {
  $r = Get-WindowRect
  $w = $r.Right - $r.Left
  $hh = $r.Bottom - $r.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc()
  [WinCap]::PrintWindow($h, $dc, 2) | Out-Null
  $g.ReleaseHdc($dc)
  $g.Dispose()
  $cr = New-Object WinCap+RECT
  [WinCap]::GetClientRect($h, [ref]$cr) | Out-Null
  $pt = New-Object WinCap+POINT; $pt.X = 0; $pt.Y = 0
  [WinCap]::ClientToScreen($h, [ref]$pt) | Out-Null
  $left = $pt.X - $r.Left
  $right = $pt.X - $r.Left + $cr.Right
  $bottom = $pt.Y - $r.Top + $cr.Bottom
  $crop = New-Object System.Drawing.Bitmap ($right - $left), $bottom
  $cg = [System.Drawing.Graphics]::FromImage($crop)
  $cg.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, ($right - $left), $bottom),
                        (New-Object System.Drawing.Rectangle $left, 0, ($right - $left), $bottom),
                        [System.Drawing.GraphicsUnit]::Pixel)
  $cg.Dispose(); $bmp.Dispose()
  $dir = Split-Path -Parent $file
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $crop.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $crop.Dispose()
  Write-Output "saved: $file"
}

function Do-Step([string]$name, [scriptblock]$body) {
  if ($Only -and $name -notlike "*$Only*") { return }
  Write-Output "== $name =="
  Focus-App
  & $body
}

# 滚轮滚动（delta 为负 = 向下）
function Scroll([int]$notches = -5, [int]$x = 900, [int]$y = 500) {
  $r = Get-WindowRect
  [WinCap]::SetCursorPos($r.Left + $x + $FRAME, $r.Top + $y) | Out-Null
  Start-Sleep -Milliseconds 120
  $step = -120
  if ($notches -gt 0) { $step = 120 }
  for ($i = 0; $i -lt [Math]::Abs($notches); $i++) {
    [WinCap]::SendWheel($step) | Out-Null
    Start-Sleep -Milliseconds 80
  }
  Start-Sleep -Milliseconds 700
}

# 侧栏只在首页有；进到子页面后要先点左上角返回箭头退回来。
# 最多两层（考试 → 排行榜），所以连点两次；已经在首页时这两次落在 logo 上，无副作用。
function Go-Home {
  Invoke-Click 35 73 1500
  Invoke-Click 35 73 1500
}

# 侧栏坐标（PNG 坐标）
$NAV_HOME = @(95, 150)
$NAV_BANK = @(95, 215)
$NAV_PRACTICE = @(105, 279)
$NAV_EXAM = @(105, 345)
$NAV_AI = @(100, 410)
$NAV_WRONG = @(95, 477)
$NAV_ME = @(90, 541)

Do-Step "题库" {
  Go-Home
  Invoke-Click $NAV_BANK[0] $NAV_BANK[1] 3000
  Save-Shot (Join-Path $OutDir "题库.png")
}

Do-Step "开始练习" {
  Go-Home
  Invoke-Click $NAV_PRACTICE[0] $NAV_PRACTICE[1] 3000
  Save-Shot (Join-Path $OutDir "开始练习.png")
}

Do-Step "参加考试" {
  Go-Home
  Invoke-Click $NAV_EXAM[0] $NAV_EXAM[1] 3000
  Save-Shot (Join-Path $OutDir "考试.png")
}

Do-Step "错题本" {
  Go-Home
  Invoke-Click $NAV_WRONG[0] $NAV_WRONG[1] 3000
  Save-Shot (Join-Path $OutDir "错题本.png")
}

Do-Step "AI答疑" {
  Go-Home
  Invoke-Click $NAV_AI[0] $NAV_AI[1] 3000
  Save-Shot (Join-Path $OutDir "AI答疑.png")
}

Do-Step "我的" {
  Go-Home
  Invoke-Click $NAV_ME[0] $NAV_ME[1] 3000
  Save-Shot (Join-Path $OutDir "我的.png")
}

Do-Step "排行榜" {
  Go-Home
  Invoke-Click $NAV_EXAM[0] $NAV_EXAM[1] 3000
  Invoke-Click 1483 238 4000
  Invoke-Click 172 163 4000
  Save-Shot (Join-Path $OutDir "排行榜.png")
}

Do-Step "调试练习页" {
  Go-Home
  Invoke-Click $NAV_PRACTICE[0] $NAV_PRACTICE[1] 3000
  Scroll -18 900 500
  Save-Shot "$env:TEMP\win-practice.png"
}

Do-Step "练习页" {
  Go-Home
  Invoke-Click $NAV_PRACTICE[0] $NAV_PRACTICE[1] 3000
  Scroll -18 900 500
  Invoke-Click 790 801 8000
  Save-Shot (Join-Path $OutDir "练习页.png")
}

Do-Step "调试考试页" {
  Go-Home
  Invoke-Click $NAV_EXAM[0] $NAV_EXAM[1] 3000
  Invoke-Click 150 213 2500
  Save-Shot "$env:TEMP\win-exam-confirm.png"
}

Do-Step "考试页" {
  Go-Home
  Invoke-Click $NAV_EXAM[0] $NAV_EXAM[1] 3000
  Invoke-Click 150 213 2500
  Invoke-Click 790 747 12000
  Save-Shot (Join-Path $OutDir "考试页.png")
}

Do-Step "退出练习" {
  Invoke-Click 622 836 1500
  Invoke-Click 30 68 1500
  Invoke-Click 760 672 2500
  Save-Shot "$env:TEMP\win-exit.png"
}

Do-Step "退出考试" {
  Invoke-Click 30 68 2000
  Invoke-Click 790 747 3000
  Save-Shot "$env:TEMP\win-exam-exit.png"
}

Do-Step "调试退出登录" {
  Go-Home
  Invoke-Click $NAV_ME[0] $NAV_ME[1] 3000
  Scroll -25 900 500
  Save-Shot "$env:TEMP\win-profile-bottom.png"
}

Do-Step "退出登录" {
  Go-Home
  Invoke-Click $NAV_ME[0] $NAV_ME[1] 3000
  Scroll -25 900 500
  Invoke-Click 437 825 2000
  Save-Shot "$env:TEMP\win-signout-dialog.png"
}

Write-Output "done"
