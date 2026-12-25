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
  [switch]$Screen,
  [switch]$NoCrop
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
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern byte[] keybd_event(byte vk, byte scan, uint flags, IntPtr extra);

  // 抢前台：SetForegroundWindow 在别的进程持有焦点时会被系统拒绝，
  // 这里用 AttachThreadInput 把自己的线程挂到前台线程上再置前，
  // 否则合成点击会落到挡在上面的别的窗口上（截图却还是对的，看不出来）。
  public static void ForceForeground(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint fgThread = GetWindowThreadProcessId(fg, IntPtr.Zero);
    uint myThread = GetCurrentThreadId();
    AttachThreadInput(myThread, fgThread, true);
    ShowWindow(h, 9);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_TOPMOST, NOMOVE|NOSIZE|SHOWWINDOW
    SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_NOTOPMOST
    AttachThreadInput(myThread, fgThread, false);
  }

  // 在当前光标位置发一次左键按下+抬起
  public static void SendClick() {
    const uint INPUT_MOUSE = 0;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    var inputs = new INPUT[2];
    inputs[0].type = INPUT_MOUSE;
    inputs[0].U.mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTDOWN };
    inputs[1].type = INPUT_MOUSE;
    inputs[1].U.mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTUP };
    SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
  }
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
[WinCap]::ForceForeground($h) | Out-Null
Start-Sleep -Milliseconds 500

$r = New-Object WinCap+RECT
[WinCap]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top

if ($Click) {
  $xy = $Click.Split(',')
  $x = [int]$xy[0]
  $y = [int]$xy[1]
  [WinCap]::SetCursorPos($r.Left + $x, $r.Top + $y) | Out-Null
  Start-Sleep -Milliseconds 200
  # 用 SendInput 而不是 mouse_event：后者在新版 Windows 上对部分 GPU 渲染窗口不生效
  [WinCap]::SendClick() | Out-Null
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

  if (-not $NoCrop) {
    # PrintWindow 把 DWM 的窗口阴影也画了进来：左右各有一条会透出后面窗口的边。
    # 用 ClientRect 定位真正的客户区，把左右阴影裁掉（标题栏保留）。
    $cr = New-Object WinCap+RECT
    [WinCap]::GetClientRect($h, [ref]$cr) | Out-Null
    $pt = New-Object WinCap+POINT
    $pt.X = 0; $pt.Y = 0
    [WinCap]::ClientToScreen($h, [ref]$pt) | Out-Null
    $left = $pt.X - $r.Left
    $right = $pt.X - $r.Left + $cr.Right
    $bottom = $pt.Y - $r.Top + $cr.Bottom
    if ($left -gt 0 -and $right -lt $w -and $bottom -gt 0 -and $bottom -lt $hh) {
      $crop = New-Object System.Drawing.Bitmap ($right - $left), $bottom
      $cg = [System.Drawing.Graphics]::FromImage($crop)
      $cg.DrawImage($bmp, (New-Object System.Drawing.Rectangle 0, 0, ($right - $left), $bottom),
                            (New-Object System.Drawing.Rectangle $left, 0, ($right - $left), $bottom),
                            [System.Drawing.GraphicsUnit]::Pixel)
      $cg.Dispose()
      $bmp.Dispose()
      $bmp = $crop
    }
  }

  $dir = Split-Path -Parent $Shot
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
  $ow = $bmp.Width
  $oh = $bmp.Height
  $bmp.Save($Shot, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "saved: $Shot ($ow x $oh), pid=$($proc.Id)"
} else {
  Write-Output "window: $w x $hh, pid=$($proc.Id)"
}
