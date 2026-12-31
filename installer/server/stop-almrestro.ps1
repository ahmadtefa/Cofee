# Stops the restaurant program's own processes before the Setup replaces its files (upgrade) or removes them
# (uninstall), and answers two questions the Setup asks before it touches anything:
#
#   -Count    how many of the program's processes are running right now (the number comes back as the exit code)
#   -Locked   1 when one of the program's files is still held open by some process, 0 when all of them are free
#
# Why this exists: the app's database is a private PostgreSQL that runs from the program folder, and Windows keeps
# its files locked while it runs. Stopping only the node server leaves that database running, so the Setup cannot
# replace the files: it stops with "Setup was unable to automatically close all applications (PostgreSQL Server)",
# or "DeleteFile failed; code 5, Access is denied" on ...\@embedded-postgres\...\postgres.exe.
#
# Order matters: the database first (graceful stop, so it flushes and shuts down cleanly), then the node server,
# then the app window. The data itself is not touched: it stays in ProgramData\AlmarwaRestaurants and the upgraded
# server uses it again, so items and sales are all still there.
#
# This script only knows this program: its own folder (AlmarwaRestaurants), its own data folder, its own server
# image name (almrestro-node) and its own window (almarwa_restaurants). «المروه لايت» is a different program with
# its own folder, its own almrest-node.exe and its own almarwa_lite.exe, so nothing here can stop it - and that is
# checked in CI by the windows-coexist job, which keeps both installed and running at the same time.

param([string]$AppDir = '', [string]$DataDir = '', [switch]$Count, [switch]$Locked)

$ErrorActionPreference = 'SilentlyContinue'

if (-not $AppDir) { $AppDir = Join-Path $env:ProgramFiles 'AlmarwaRestaurants' }
if (-not $DataDir) { $DataDir = Join-Path $env:ProgramData 'AlmarwaRestaurants' }

function Is-Ours([string]$path) {
  if ([string]::IsNullOrEmpty($path)) { return $false }
  if ($AppDir -and $path.StartsWith($AppDir, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  if ($DataDir -and $path.StartsWith($DataDir, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  return $false
}

# كل عمليات البرنامج: السيرفر، النافذة، قاعدة البيانات اللي جوه مجلداته، وأيقونة تحت الساعة.
function Get-Ours {
  $found = @()
  foreach ($name in @('almrestro-node', 'almarwa_restaurants')) {
    $found += @(Get-Process -Name $name -ErrorAction SilentlyContinue)
  }
  foreach ($p in @(Get-Process -Name postgres -ErrorAction SilentlyContinue)) {
    $exe = ''
    try { $exe = $p.Path } catch { $exe = '' }
    if (Is-Ours $exe) { $found += $p }
  }
  try {
    foreach ($w in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like '*almrestro-tray.ps1*' })) {
      $tp = Get-Process -Id $w.ProcessId -ErrorAction SilentlyContinue
      if ($tp) { $found += $tp }
    }
  } catch { }
  return @($found | Where-Object { $_ })
}

# الملفات اللي ويندوز بيمنع استبدالها وهي مفتوحة. لو واحد منها مفتوح، التثبيت هيفشل بـ"code 5" من غير ما يقول السبب.
function Get-WatchedFiles {
  $files = @(
    (Join-Path $AppDir 'almarwa_restaurants.exe'),
    (Join-Path $AppDir 'server\almrestro-node.exe'),
    (Join-Path $AppDir 'server\backend\dist\main.js'),
    (Join-Path $AppDir 'server\backend\node_modules\prisma\client\query_engine-windows.dll.node')
  )
  $pg = Join-Path $AppDir 'server\backend\node_modules\@embedded-postgres\windows-x64'
  if (Test-Path $pg) {
    $files += @(Get-ChildItem $pg -Recurse -Include 'postgres.exe', 'pg_ctl.exe' -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty FullName)
  }
  return @($files | Where-Object { $_ -and (Test-Path $_) })
}

function Test-AnyLocked {
  foreach ($f in (Get-WatchedFiles)) {
    $fs = $null
    try {
      $fs = [System.IO.File]::Open($f, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    } catch {
      return $true
    } finally {
      if ($fs) { $fs.Dispose() }
    }
  }
  return $false
}

if ($Count) {
  $n = @(Get-Ours).Count
  if ($n -gt 100) { $n = 100 }
  exit $n
}

if ($Locked) {
  if (Test-AnyLocked) { exit 1 } else { exit 0 }
}

function Stop-One($p) {
  try { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } } catch { }
}

# Windows can take a moment to release the files of a process that has just exited; the Setup needs them gone.
function Wait-Exit($procs, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  foreach ($p in $procs) {
    while ((Get-Date) -lt $deadline) {
      try { $p.Refresh() } catch { break }
      if ($p.HasExited) { break }
      Start-Sleep -Milliseconds 300
    }
  }
}

try {
  $pgData = Join-Path $DataDir 'pgdata'

  # 1) the private database
  $db = @()
  foreach ($p in @(Get-Process -Name postgres -ErrorAction SilentlyContinue)) {
    $exe = ''
    try { $exe = $p.Path } catch { $exe = '' }
    if (Is-Ours $exe) { $db += $p }
  }
  if ($db.Count -gt 0) {
    $ctl = Join-Path (Split-Path $db[0].Path) 'pg_ctl.exe'
    if ((Test-Path $ctl) -and (Test-Path $pgData)) {
      # -m fast: roll back open transactions and shut down without waiting for clients (seconds, not minutes)
      & $ctl -D $pgData -m fast -w -t 60 stop | Out-Null
      Start-Sleep -Milliseconds 500
    }
    foreach ($p in $db) {
      try { $p.Refresh() } catch { }
      # still running after a clean stop (or pg_ctl missing): stop it hard. PostgreSQL recovers from its log next start.
      if (-not $p.HasExited) { Stop-One $p }
    }
    Wait-Exit $db 20
  }

  # 2) the node server and 3) the app window (by this program's own image names, never node.exe)
  $apps = @(Get-Ours)
  foreach ($p in $apps) { Stop-One $p }
  Wait-Exit $apps 15
} catch {
  # never fail the install or the uninstall from here: the Setup checks the files itself and says so in Arabic
}

exit 0
