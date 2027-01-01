# يبني مولّد مفاتيح المطعم لنسخة ويندوز اللي بتتفتح بالدبل كليك:
#   - launcher.cs ← «مولّد مفاتيح المطعم.exe» (بيتصرّف مع المسافات والترميز أحسن من bat)
#   - node.exe جانب الملفات، فمافيش داعي إن العميل ينزّل Node
#   - run-generator.bat احتياطي، ASCII خالص وCRLF من غير BOM
#   - اقرأني.txt بالخطوات
# وبيطبع حجم الـzip والـsha256 عشان التسليم.
#
#   pwsh -File tools/license-generator/build-zip.ps1 -NodeExe C:\hostedtoolcache\...\node.exe
param(
  [string]$NodeExe = '',
  [string]$OutDir = 'dist',
  [string]$Version = 'v1'
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Resolve-Path (Join-Path $here '..\..')
$out = Join-Path $repo $OutDir
$stage = Join-Path $out 'license-generator'

if (-not $NodeExe) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $cmd) { throw 'node.exe not found: pass -NodeExe' }
  $NodeExe = $cmd.Source
}
if (-not (Test-Path $NodeExe)) { throw "node.exe not found at $NodeExe" }

Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# ---- المشغّل: csc من .NET Framework الموجود في كل نسخة ويندوز ----
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe (C# compiler) not found' }
$exeName = 'مولّد مفاتيح المطعم.exe'
& $csc /nologo /target:winexe /codepage:65001 /optimize+ `
  "/r:System.Windows.Forms.dll" "/r:System.Drawing.dll" `
  "/out:$stage\$exeName" (Join-Path $here 'launcher.cs')
if ($LASTEXITCODE -ne 0) { throw "csc failed with $LASTEXITCODE" }
if (-not (Test-Path (Join-Path $stage $exeName))) { throw 'launcher exe was not produced' }

# ---- ملفات المولّد + node.exe ----
foreach ($f in @('kayan-license.mjs', 'license-gui.mjs', 'cofee-license.mjs')) {
  Copy-Item (Join-Path $here $f) (Join-Path $stage $f) -Force
}
Copy-Item $NodeExe (Join-Path $stage 'node.exe') -Force

# ---- احتياطي: bat ASCII خالص، CRLF، من غير BOM ----
# أي حرف عربي في bat بيتقسم عند cmd ويطلع «'1' is not recognized»، فالمحتوى كله إنجليزي
# والعربي في صفحة المولّد بس.
$batLines = @(
  '@echo off',
  'chcp 65001 >nul',
  'setlocal',
  'cd /d "%~dp0"',
  'if not exist "%~dp0node.exe" goto nonode',
  'if not exist "%~dp0cofee-license.mjs" goto noscript',
  '"%~dp0node.exe" "%~dp0cofee-license.mjs" gui',
  'if errorlevel 1 goto failed',
  'exit /b 0',
  ':nonode',
  'echo node.exe is missing next to this file. Extract the whole zip into one folder and try again.',
  'pause',
  'exit /b 2',
  ':noscript',
  'echo cofee-license.mjs is missing next to this file. Extract the whole zip again.',
  'pause',
  'exit /b 3',
  ':failed',
  'echo.',
  'echo The generator stopped with an error. The message above says why.',
  'pause',
  'exit /b 1'
)
$batPath = Join-Path $stage 'run-generator.bat'
[System.IO.File]::WriteAllText($batPath, (($batLines -join "`r`n") + "`r`n"), (New-Object System.Text.ASCIIEncoding))

# ---- اقرأني ----
$readme = @"
مولّد مفاتيح «المروه للمطاعم والكافيهات» — ويندوز
=================================================

التشغيل
-------
1. فك ضغط الملف ده كله في مجلد واحد (مش تشغّله من جوه الـzip).
   لو ونزيك بيسأل، اختار «فك الضغط» Extract All.
2. دوس دبل كليك على:  مولّد مفاتيح المطعم.exe
3. المتصفح هيفتح لوحده على صفحة المولّد.
   لو مفتحش: افتح run-generator.bat، أو افتح المتصفح على العنوان اللي في
   %TEMP%\cofee-license-launcher.log

مهم
----
- المفتاح الخاص (اللي بيعمل التفعيل) في: %USERPROFILE%\.kayan-license-generator
  المولّد بيقراه من هناك. متعملش init ومتجددش المفاتيح: زوج جديد معناه إن كل
  المفاتيح القديمة تترفض على الأجهزة.
- البصمة المتوقعة للمفتاح العام: F932-38B0-CDC0-A81D-345F-160C-F8DC-DBB7
- بادئة كود الطلب: COFREQ1 — بادئة مفتاح التفعيل: COF1
- المولّد بيفتح على 127.0.0.1 بس، والرابط فيه توكن بيتغير كل مرة.

لو الـexe مفتحش
---------------
شوف السجل: %TEMP%\cofee-license-launcher.log
أو شغّل run-generator.bat — هيقول لك الغلط في نافذة سوداء.

$Version
"@
[System.IO.File]::WriteAllText((Join-Path $stage 'اقرأني.txt'), $readme, (New-Object System.Text.UTF8Encoding($true)))

# ---- الـzip ----
$zip = Join-Path $out 'Almarwa-Restaurants-License-Generator.zip'
Remove-Item $zip -Force -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
$item = Get-Item $zip
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
Write-Host ("zip  {0}" -f $zip)
Write-Host ("size {0} bytes" -f $item.Length)
Write-Host ("sha256 {0}" -f $hash)
Get-ChildItem $stage | Format-Table Name, Length
