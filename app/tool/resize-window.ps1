# Resizes the running Almarwa Restaurants window to a given outer size, so the review can see
# the app on the laptop the shop actually uses (1366 x 768) and catch anything cut off there.
# With -Width 0 it just maximizes the window back to the full screen.
param(
  [int]$Width = 1366,
  [int]$Height = 768,
  [string]$Proc = 'almarwa_restaurants'
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ReWin {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process -Name $Proc -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { Write-Error "no visible window for process '$Proc'"; exit 1 }
$h = $p.MainWindowHandle
[ReWin]::ShowWindow($h, 9) | Out-Null
[ReWin]::SetForegroundWindow($h) | Out-Null
if ($Width -le 0) {
  [ReWin]::ShowWindow($h, 3) | Out-Null      # SW_MAXIMIZE
} else {
  # SWP_NOZORDER(4) | SWP_SHOWWINDOW(64)
  [ReWin]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, $Width, $Height, 68) | Out-Null
}
Start-Sleep -Milliseconds 900
$r = New-Object ReWin+RECT
[ReWin]::GetClientRect($h, [ref]$r) | Out-Null
Write-Host ("client {0} x {1}" -f ($r.Right - $r.Left), ($r.Bottom - $r.Top))
