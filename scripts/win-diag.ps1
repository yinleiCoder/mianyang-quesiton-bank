param([int]$X = 113, [int]$Y = 215)
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Diag {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
}
'@
$p = Get-Process mianyang_quiz | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
$h = $p.MainWindowHandle
$r = New-Object Diag+RECT
[Diag]::GetWindowRect($h, [ref]$r) | Out-Null
Write-Output ("window rect: L={0} T={1} R={2} B={3}  (w={4} h={5})" -f $r.Left, $r.Top, $r.Right, $r.Bottom, ($r.Right-$r.Left), ($r.Bottom-$r.Top))
$cr = New-Object Diag+RECT
[Diag]::GetClientRect($h, [ref]$cr) | Out-Null
$pt = New-Object Diag+POINT; $pt.X = 0; $pt.Y = 0
[Diag]::ClientToScreen($h, [ref]$pt) | Out-Null
Write-Output ("client origin screen: {0},{1}  client size {2}x{3}" -f $pt.X, $pt.Y, $cr.Right, $cr.Bottom)
[Diag]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 400
Write-Output ("foreground == target ? {0}" -f ([Diag]::GetForegroundWindow() -eq $h))
$tx = $r.Left + $X; $ty = $r.Top + $Y
[Diag]::SetCursorPos($tx, $ty) | Out-Null
Start-Sleep -Milliseconds 200
$cp = New-Object Diag+POINT
[Diag]::GetCursorPos([ref]$cp) | Out-Null
Write-Output ("target screen=({0},{1})  actual cursor=({2},{3})" -f $tx, $ty, $cp.X, $cp.Y)
