# يتأكد إن اللي هنبعته لأحمد بيفتح فعلًا على ويندوز، مش بس الملفات موجودة:
#   1. يفك الـzip في مسار فيه مسافات (زي سطح المكتب) — المسافات أكتر حاجة بتكسر bat
#   2. يشغّل «مولّد مفاتيح المطعم.exe» ويتأكد إنه طبع عنوان الصفحة وإن الصفحة بترد 200
#   3. يتأكد إن الصفحة فيها عنوان المولّد وإن الرابط على 127.0.0.1 بس
#   4. يتأكد إن التشغيل ماعملش زوج مفاتيح جديد (مفيش init) — ده اللي بيولّع كل المفاتيح
#   5. يشغّل run-generator.bat كمان ويتأكد إنه مابيرجعش أخطاء cmd زي «'1' is not recognized»
# وأي واحدة تفشل، الجوب بيفشل.
#
#   pwsh -File tools/license-generator/test-package.ps1 -Zip dist\Almarwa-Restaurants-License-Generator.zip
param(
  [Parameter(Mandatory = $true)][string]$Zip,
  [int]$WaitSeconds = 60
)
$ErrorActionPreference = 'Stop'
$zipPath = (Resolve-Path $Zip).Path
$work = Join-Path $env:RUNNER_TEMP ("lic test " + [guid]::NewGuid().ToString('N').Substring(0, 6))
$log = Join-Path $env:TEMP 'cofee-license-launcher.log'
$keyDir = Join-Path $env:USERPROFILE '.kayan-license-generator'

function Stop-Tree([int]$id) {
  try { & taskkill /T /F /PID $id 2>&1 | Out-Null } catch { }
}

function Wait-Url([string]$file, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path $file) {
      $m = Select-String -Path $file -Pattern 'KAYAN-GUI-URL=(\S+)' -AllMatches -ErrorAction SilentlyContinue
      if ($m) {
        foreach ($hit in $m.Matches) { if ($hit.Groups[1].Value) { return $hit.Groups[1].Value } }
      }
    }
    Start-Sleep -Milliseconds 500
  }
  return $null
}

function Check-Page([string]$url, [string]$label) {
  $base = ($url -split '#')[0]
  if ($base -notmatch '^http://127\.0\.0\.1:\d+/$') { throw "$label url is not loopback: $url" }
  $resp = Invoke-WebRequest -Uri $base -UseBasicParsing -TimeoutSec 20
  if ($resp.StatusCode -ne 200) { throw "$label page returned $($resp.StatusCode)" }
  if ($resp.Content -notmatch 'KAYAN') { throw "$label page does not look like the generator" }
  Write-Host "ok  $label page 200 on $base ($($resp.RawContentLength) bytes)"
}

Write-Host "== zip: $zipPath"
$hashBefore = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLower()
Write-Host "== sha256 $hashBefore"

# مفيش ملفات مفاتيح قبل التجربة
$keysBefore = @()
if (Test-Path $keyDir) { $keysBefore = @(Get-ChildItem $keyDir -File -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName) }
Write-Host "== key files before: $($keysBefore.Count)"

New-Item -ItemType Directory -Force -Path $work | Out-Null
Expand-Archive -Path $zipPath -DestinationPath $work -Force
Write-Host "== extracted to: $work"
Get-ChildItem $work | Format-Table Name, Length

$exe = Join-Path $work 'مولّد مفاتيح المطعم.exe'
foreach ($need in @($exe, (Join-Path $work 'node.exe'), (Join-Path $work 'cofee-license.mjs'), (Join-Path $work 'kayan-license.mjs'), (Join-Path $work 'license-gui.mjs'))) {
  if (-not (Test-Path $need)) { throw "missing from the zip: $need" }
}

# ---- ١) الـexe ----
if (Test-Path $log) { Remove-Item $log -Force }
$p = Start-Process -FilePath $exe -WorkingDirectory $work -PassThru
try {
  $url = Wait-Url $log $WaitSeconds
  if (-not $url) {
    $tail = if (Test-Path $log) { (Get-Content $log -Tail 25) -join "`n" } else { '(no log)' }
    throw "the exe never printed a GUI address. log:`n$tail"
  }
  Write-Host "ok  exe opened the generator: $url"
  Check-Page $url 'exe'
  if (-not (Test-Path $log)) { throw 'the exe wrote no log' }
  $logText = Get-Content $log -Raw
  if ($logText -match 'ERROR|Traceback|Error:') { throw "the exe log has an error:`n$logText" }
} finally {
  Stop-Tree $p.Id
  Start-Sleep -Seconds 2
}

# ---- ٢) مفيش زوج مفاتيح جديد ----
$keysAfter = @()
if (Test-Path $keyDir) { $keysAfter = @(Get-ChildItem $keyDir -File -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName) }
$new = @($keysAfter | Where-Object { $keysBefore -notcontains $_ })
if ($new.Count -gt 0) { throw "the run created key files (it must never init): $($new -join ', ')" }
Write-Host "ok  no keypair was created ($($keysAfter.Count) files, same as before)"

# ---- ٣) الـbat الاحتياطي: لازم يشتغل من غير أخطاء cmd ----
$bat = Join-Path $work 'run-generator.bat'
if (-not (Test-Path $bat)) { throw 'run-generator.bat missing from the zip' }
$bytes = [System.IO.File]::ReadAllBytes($bat)
if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { throw 'run-generator.bat starts with a UTF-8 BOM; cmd will choke on it' }
foreach ($b in $bytes) { if ($b -gt 127) { throw "run-generator.bat has a non-ASCII byte (0x$($b.ToString('X2'))); cmd would split the line" } }
$batText = [System.IO.File]::ReadAllText($bat)
if ($batText -notmatch "`r`n") { throw 'run-generator.bat is not CRLF' }
Write-Host "ok  run-generator.bat is ASCII, CRLF, no BOM ($($bytes.Length) bytes)"

$batOut = Join-Path $work 'bat-out.txt'
$batErr = Join-Path $work 'bat-err.txt'
$bp = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"$bat`"" -WorkingDirectory $work -PassThru -RedirectStandardOutput $batOut -RedirectStandardError $batErr
try {
  $batUrl = $null
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  while ((Get-Date) -lt $deadline -and -not $batUrl) {
    if (Test-Path $batOut) {
      $t = Get-Content $batOut -Raw -ErrorAction SilentlyContinue
      if ($t -match 'KAYAN-GUI-URL=(\S+)') { $batUrl = $Matches[1] }
    }
    Start-Sleep -Milliseconds 500
  }
  $out = if (Test-Path $batOut) { Get-Content $batOut -Raw } else { '' }
  $err = if (Test-Path $batErr) { Get-Content $batErr -Raw } else { '' }
  Write-Host "== bat output:`n$out"
  if ($err) { Write-Host "== bat stderr:`n$err" }
  foreach ($bad in @('is not recognized', 'was unexpected at this time', 'The system cannot find')) {
    if (($out + $err) -match [regex]::Escape($bad)) { throw "run-generator.bat printed '$bad' - the file is broken" }
  }
  if (-not $batUrl) { throw "run-generator.bat never printed a GUI address. output:`n$out`n$err" }
  Check-Page $batUrl 'bat'
} finally {
  Stop-Tree $bp.Id
  Start-Sleep -Seconds 2
}

Write-Host ''
Write-Host "ALL CHECKS PASSED — the package opens the generator on Windows from a path with spaces"
Write-Host "zip  $zipPath"
Write-Host "size $((Get-Item $zipPath).Length) bytes"
Write-Host "sha256 $hashBefore"
