<#
  الإثبات إن «المروه للمطاعم والكافيهات» و«المروه لايت» بيعيشوا على نفس الجهاز من غير ما واحد يمسح التاني.

  بيشتغل في الـCI (وظيفة windows-coexist في .github/workflows/ci.yml) على جهاز ويندوز نضيف:

    1. ينزّل سيتاب «المروه لايت» المنشور ويثبّته الأول — زي جهاز محل عنده اللايت أصلاً.
    2. يشغّل اللايت، يعمل صنف في بياناته، ويتأكد إنه بيقراه.
    3. ياخد بصمة لمجلد اللايت (عدد الملفات وحجمها وبصمة أهم الملفات) ومجلد بياناته.
    4. يثبّت سيتاب المطعم على نفس الجهاز.
    5. يتأكد إن مجلد اللايت ما اتغيرش ولا مليمتر، وإن اللايت لسه شغال وبياناته زي ما هي.
    6. يشغّل سيرفر المطعم في نفس الوقت: الاتنين بيجاوبوا (3100 للايت، 3200 للمطعم)،
       وكل واحد له عملياته وقاعدة بياناته.
    7. يشيل المطعم: اللايت بيفضل شغال بنفس العملية وبياناته زي ما هي.
    8. يرجّع المطعم ويشيل اللايت: المطعم بيفضل شغال وبياناته زي ما هي.
    9. يثبّت المطعم وهو شغال (الحالة اللي كانت بتطلع "DeleteFile failed; code 5"): التثبيت بينجح.
   10. يمسك ملف من ملفات المطعم مفتوح، ويشوف إن السيتاب بيقف برسالة عربية مفهومة بدل "code 5".

  أي فشل بيطلع بالعربي ومكتوب فيه المرحلة، وبيكتب بروتوكول كامل في C:\ProgramData\coexist\proof.json.
#>
param(
  [string]$LiteSetup = '',                                            # مسار سيتاب اللايت لو اتنزّل قبل كده
  [string]$OurSetup = 'dist\Almarwa-Restaurants-Setup.exe',            # السيتاب اللي بيتختبر
  [string]$LiteRepo = 'ahmadtefa/Almarwa'                              # مستودع اللايت (الريليزز بتاعته)
)

$ErrorActionPreference = 'Stop'

$LiteApp  = 'C:\Program Files\AlmarwaLite'
$LiteData = Join-Path $env:ProgramData 'AlmarwaLite'
$OursApp  = 'C:\Program Files\AlmarwaRestaurants'
$OursData = Join-Path $env:ProgramData 'AlmarwaRestaurants'
$StateDir = Join-Path $env:ProgramData 'coexist'
$LitePort = 3100
$OursPort = 3200

New-Item -ItemType Directory -Force $StateDir | Out-Null

$Proof = [ordered]@{ startedAt = (Get-Date).ToString('o'); phase = ''; checks = @(); failure = $null }

function Save-Proof {
  $Proof.finishedAt = (Get-Date).ToString('o')
  $Proof | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 (Join-Path $StateDir 'proof.json')
}

function Phase([string]$name) {
  $Proof.phase = $name
  Write-Host ""
  Write-Host "==== $name"
  Save-Proof
}

function Check([string]$name, [bool]$ok, [string]$detail = '') {
  $Proof.checks += [ordered]@{ name = $name; ok = $ok; detail = $detail; at = (Get-Date).ToString('o') }
  if ($ok) { Write-Host "ok   $name $detail" } else { Write-Host "FAIL $name $detail" }
  Save-Proof
  if (-not $ok) { throw "فشل الاختبار: $name $detail" }
}

function Wait-Ping([int]$port, [string]$app, [int]$tries = 60) {
  for ($i = 0; $i -lt $tries; $i++) {
    try {
      $r = Invoke-RestMethod "http://localhost:$port/ping" -TimeoutSec 2
      if ($r.app -eq $app) { return $true }
    } catch { }
    Start-Sleep 2
  }
  return $false
}

# السيرفر بيقوم بنفس طريقة شورت كت البداية. الـrunner أدمن، وPostgreSQL بيرفض توكن إداري،
# فالسيرفر بيقوم بتوكن مستخدم عادي زي ما بيحصل على جهاز المحل.
function Start-ProgramServer([string]$appDir, [string]$dataDir, [int]$port, [string]$app) {
  # السيتاب بيدّي إشارة تشغيل للسيرفر في آخر التثبيت. لو جاوب خلاص، مفيش داعي نشغّل نسخة تانية.
  if (Wait-Ping $port $app 3) { return $true }
  $vbs = Join-Path $appDir 'server\start-server.vbs'
  icacls $dataDir /grant "Users:(OI)(CI)M" /T 2>$null | Out-Null
  Start-Process -FilePath 'runas.exe' -ArgumentList '/trustlevel:0x20000', "wscript.exe `"$vbs`""
  if (Wait-Ping $port $app 30) { return $true }
  $pw = ConvertTo-SecureString 'Almarwa-Ci-2026!' -AsPlainText -Force
  if (-not (Get-LocalUser -Name 'almarwaci' -ErrorAction SilentlyContinue)) {
    New-LocalUser -Name 'almarwaci' -Password $pw -PasswordNeverExpires | Out-Null
  }
  icacls $dataDir /grant "almarwaci:(OI)(CI)M" /T 2>$null | Out-Null
  $cred = New-Object System.Management.Automation.PSCredential('almarwaci', $pw)
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" -Credential $cred
  return (Wait-Ping $port $app 45)
}

# البرنامج بيطلب تغيير كلمة مرور المالك أول دخول، فبعد أول مرة الباسورد بيبقى الجديد.
# الاختبار بيدخل بأول واحد بيشتغل من الاتنين.
function Login([string]$base) {
  $l = $null
  $pass = $null
  foreach ($candidate in @('admin1234', 'Shop-Pass-2026!')) {
    try {
      $l = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body (@{ username = 'admin'; password = $candidate } | ConvertTo-Json -Compress)
      $pass = $candidate
      break
    } catch { }
  }
  if (-not $l) { throw "مش قادر أدخل على $base بكلمات المرور المعروفة" }
  if ($l.mustChangePassword -eq $true) {
    $h0 = @{ Authorization = "Bearer $($l.token)" }
    $newPass = 'Shop-Pass-2026!'
    Invoke-RestMethod -Method Post -Uri "$base/auth/change-password" -Headers $h0 -ContentType 'application/json' -Body (@{ oldPassword = $pass; newPassword = $newPass } | ConvertTo-Json -Compress) | Out-Null
    $l = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body (@{ username = 'admin'; password = $newPass } | ConvertTo-Json -Compress)
  }
  if (-not $l.token) { throw "مش قادر أدخل على $base" }
  $h = @{ Authorization = "Bearer $($l.token)" }
  $acts = @((Invoke-RestMethod "$base/activities" -Headers $h).activities)
  if ($acts.Count -eq 0) {
    $acts = @((Invoke-RestMethod -Method Post -Uri "$base/activities" -Headers $h -ContentType 'application/json' -Body '{"name":"المحل الرئيسي"}').activity)
  }
  $h['x-activity'] = "$($acts[0].id)"
  return $h
}

function Add-Item([string]$base, $h, [string]$name, [int]$price) {
  $body = @{ name = $name; pricePiasters = $price; costPiasters = ($price - 1000); minStock = 3; unitType = 'PIECE' } | ConvertTo-Json
  return (Invoke-RestMethod -Method Post -Uri "$base/items" -Headers $h -ContentType 'application/json' -Body $body).id
}

function Item-Names([string]$base, $h) {
  # GET /items بيرجّع قايمة أصناف مباشرة (مش ملفوفة في items)
  $list = @(Invoke-RestMethod "$base/items" -Headers $h)
  if ($list.Count -eq 1 -and $list[0].items) { $list = @($list[0].items) }
  return @($list | ForEach-Object { $_.name })
}

# العمليات اللي شغالة من مجلد برنامج معيّن. البحث بالمسار مش بالاسم، عشان ما نعتمدش على أسماء
# داخلية ممكن تتغير: اللايت المنشور بيشغّل node باسم almarwa-node، واحنا بنشغّل almrestro-node.
function Get-ProcessPath($p) {
  try { return $p.Path } catch { return '' }
}
function Get-ProgramProcesses([string]$dir) {
  $out = @()
  foreach ($p in @(Get-Process -ErrorAction SilentlyContinue)) {
    $exe = Get-ProcessPath $p
    if ($exe -and $exe.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) { $out += $p }
  }
  return $out
}
function Get-ProgramServer([string]$dir) {
  return @(Get-ProgramProcesses $dir | Where-Object { $_.ProcessName -like '*node*' })
}

# بصمة البرنامج: الملفات اللي ممنوع البرنامج التاني يستبدلها + عدد الملفات وحجمها.
function Get-Fingerprint([string]$dir) {
  if (-not (Test-Path $dir)) { return $null }
  # ملفات السجل بتتكتب وهي شغالة، فمش جزء من «ملفات البرنامج» اللي ممنوع تتغير
  $files = @(Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -ne '.log' -and $_.Name -notlike '*.log.*' })
  $watch = @('almarwa_lite.exe', 'almarwa_restaurants.exe', 'server\almrest-node.exe', 'server\almarwa-node.exe', 'server\almrestro-node.exe', 'server\backend\dist\main.js', 'server\backend\package.json')
  $hashes = [ordered]@{}
  foreach ($w in $watch) {
    $p = Join-Path $dir $w
    if (Test-Path $p) { $hashes[$w] = (Get-FileHash $p -Algorithm SHA256).Hash }
  }
  return [ordered]@{ count = $files.Count; bytes = ($files | Measure-Object Length -Sum).Sum; hashes = $hashes }
}

function Get-UninstallEntries {
  $root = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
  return @(Get-ChildItem $root | ForEach-Object {
      $p = Get-ItemProperty $_.PSPath
      if ($p.DisplayName -and ($p.DisplayName -match 'المروه' -or $p.DisplayName -match 'Almarwa')) {
        [pscustomobject]@{ key = $_.PSChildName; name = $p.DisplayName; dir = $p.InstallLocation }
      }
    })
}

function Get-StartupShortcuts {
  $dir = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Startup'
  return @(Get-ChildItem $dir -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
}

function Install-Setup([string]$exe, [string]$extra = '/TASKS=server', [string]$log = '', [int]$TimeoutMin = 15) {
  $a = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART $extra"
  if ($log) { $a = "$a /LOG=`"$log`"" }
  $p = Start-Process -FilePath $exe -ArgumentList $a -PassThru
  # -Wait بيستنى كمان عملية ابن (السيرفر) لسه ماسكة الـhandles، فبيعلّق
  if (-not $p.WaitForExit($TimeoutMin * 60000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; throw "السيتاب ماخلصش في $TimeoutMin دقيقة" }
  return $p.ExitCode
}

function Uninstall-Product([string]$appDir) {
  $unins = Join-Path $appDir 'unins000.exe'
  if (-not (Test-Path $unins)) { throw "مفيش unins000.exe في $appDir" }
  $p = Start-Process -FilePath $unins -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -PassThru
  if (-not $p.WaitForExit(900000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; throw 'إزالة التثبيت ماخلصتش في 15 دقيقة' }
  return $p.ExitCode
}

try {
  # ---- 0) سيتاب اللايت ---------------------------------------------------------------------------
  Phase '0) سيتاب «المروه لايت» المنشور'
  if (-not $LiteSetup) {
    $h = @{ 'User-Agent' = 'cofee-coexist' }
    if ($env:GH_TOKEN) { $h['Authorization'] = "Bearer $env:GH_TOKEN" }
    $rel = Invoke-RestMethod -Headers $h "https://api.github.com/repos/$LiteRepo/releases?per_page=30"
    $asset = $null
    foreach ($r in $rel) {
      foreach ($a in @($r.assets)) { if ($a.name -like 'Almarwa-Lite-Setup*.exe') { $asset = $a; break } }
      if ($asset) { break }
    }
    if (-not $asset) { throw "مفيش سيتاب لايت في ريليزز $LiteRepo" }
    New-Item -ItemType Directory -Force 'lite' | Out-Null
    $LiteSetup = Join-Path 'lite' $asset.name
    Invoke-WebRequest -Headers @{ 'User-Agent' = 'cofee-coexist' } -Uri $asset.browser_download_url -OutFile $LiteSetup
    Check 'نزّلنا سيتاب اللايت' ((Get-Item $LiteSetup).Length -eq $asset.size) "$($asset.name) $((Get-Item $LiteSetup).Length) بايت"
  } else {
    Check 'سيتاب اللايت موجود' (Test-Path $LiteSetup) $LiteSetup
  }
  Check 'سيتاب المطعم موجود' (Test-Path $OurSetup) $OurSetup

  # ---- 1) تثبيت اللايت ---------------------------------------------------------------------------
  Phase '1) تثبيت «المروه لايت» (جهاز فيه اللايت أصلاً)'
  Check 'تثبيت اللايت نجح' ((Install-Setup $LiteSetup) -eq 0)
  Check 'اللايت في مجلده' (Test-Path (Join-Path $LiteApp 'almarwa_lite.exe'))
  Check 'مجلد بيانات اللايت موجود' (Test-Path $LiteData)
  $entries = @(Get-UninstallEntries)
  Check 'اللايت له مدخل إزالة تثبيت' ($entries.Count -eq 1) (($entries | ForEach-Object { $_.name }) -join ', ')

  # ---- 2) اللايت شغال وله بيانات ------------------------------------------------------------------
  Phase '2) تشغيل اللايت وتسجيل صنف في بياناته'
  Check 'سيرفر اللايت قام على 3100' (Start-ProgramServer $LiteApp $LiteData $LitePort 'almarwa')
  $liteH = Login "http://localhost:$LitePort"
  $liteItem = Add-Item "http://localhost:$LitePort" $liteH 'صنف اللايت' 4200
  Check 'اللايت بيرجّع الصنف اللي اتسجل' ((Item-Names "http://localhost:$LitePort" $liteH) -contains 'صنف اللايت')

  # ---- 3) بصمة اللايت قبل تثبيت المطعم ------------------------------------------------------------
  Phase '3) بصمة «المروه لايت» قبل أي حاجة'
  $liteBefore = Get-Fingerprint $LiteApp
  $liteProc = @(Get-ProgramServer $LiteApp)
  Check 'سيرفر اللايت شغال من مجلده' ($liteProc.Count -ge 1) (($liteProc | ForEach-Object { "$($_.ProcessName)#$($_.Id)" }) -join ', ')
  $litePid = ($liteProc | Select-Object -First 1).Id
  $liteKeysBefore = @(Get-UninstallEntries | ForEach-Object { $_.key })
  $liteShortcutsBefore = @(Get-StartupShortcuts)
  Check 'اللايت عنده شورت كت بداية' ($liteShortcutsBefore -contains 'Almarwa Server.lnk') ($liteShortcutsBefore -join ', ')

  # ---- 4) تثبيت المطعم على نفس الجهاز -------------------------------------------------------------
  Phase '4) تثبيت «المروه للمطاعم والكافيهات» على نفس الجهاز'
  Check 'تثبيت المطعم نجح' ((Install-Setup $OurSetup) -eq 0)
  Check 'المطعم في مجلده هو' (Test-Path (Join-Path $OursApp 'almarwa_restaurants.exe'))
  Check 'مجلد بيانات المطعم موجود' (Test-Path $OursData)
  Check 'مجلد اللايت ما اتغيرش' ((Get-Fingerprint $LiteApp | ConvertTo-Json -Depth 6) -eq ($liteBefore | ConvertTo-Json -Depth 6)) 'عدد الملفات والبصمات زي ما هي'
  foreach ($ours in @('almarwa_restaurants.exe', 'server\almrestro-node.exe', 'server\almrestro-tray.ps1')) {
    Check "ملفات المطعم مش جوّه مجلد اللايت ($ours)" (-not (Test-Path (Join-Path $LiteApp $ours)))
  }
  Check 'اللايت لسه شغال بعد تثبيت المطعم' ((Get-Process -Id $litePid -ErrorAction SilentlyContinue) -ne $null) "pid $litePid"
  Check 'بيانات اللايت زي ما هي بعد تثبيت المطعم' ((Item-Names "http://localhost:$LitePort" $liteH) -contains 'صنف اللايت')
  $keys = @(Get-UninstallEntries)
  $oursKey = (@($keys | Where-Object { $_.key -ne $liteKeysBefore[0] }) | Select-Object -First 1).key
  Check 'مدخلين إزالة تثبيت مختلفين' ($keys.Count -eq 2) (($keys | ForEach-Object { "$($_.key)=$($_.name)" }) -join ' | ')
  Check 'مدخل إزالة تثبيت اللايت لسه موجود' ($keys.key -contains $liteKeysBefore[0])
  Check 'مفتاح الريجستري مختلف' ($keys[0].key -ne $keys[1].key)
  $sc = @(Get-StartupShortcuts)
  Check 'شورت كتات البداية الاتنين موجودين' (($sc -contains 'Almarwa Server.lnk') -and ($sc -contains 'Almarwa Restaurants Server.lnk')) ($sc -join ', ')
  Check 'شورت كت أيقونة الساعة للمطعم موجود' ($sc -contains 'Almarwa Restaurants Server Tray.lnk') ($sc -join ', ')

  # ---- 5) الاتنين شغالين في نفس الوقت -------------------------------------------------------------
  Phase '5) البرنامجين شغالين في نفس الوقت'
  Check 'سيرفر المطعم قام على 3200' (Start-ProgramServer $OursApp $OursData $OursPort 'almrest')
  $oursH = Login "http://localhost:$OursPort"
  $oursItem = Add-Item "http://localhost:$OursPort" $oursH 'صنف المطعم' 8800
  Check 'المطعم بيرجّع الصنف بتاعه' ((Item-Names "http://localhost:$OursPort" $oursH) -contains 'صنف المطعم')
  Check 'اللايت لسه بيجاوب على 3100' (Wait-Ping $LitePort 'almarwa' 10)
  Check 'اللايت لسه بيرجّع بياناته' ((Item-Names "http://localhost:$LitePort" $liteH) -contains 'صنف اللايت')
  $liteNode = @(Get-ProgramServer $LiteApp)
  $oursNode = @(Get-ProgramServer $OursApp)
  Check 'سيرفر اللايت شغال من مجلده' ($liteNode.Count -ge 1) (($liteNode | ForEach-Object { "$($_.ProcessName)#$($_.Id)" }) -join ', ')
  Check 'سيرفر المطعم شغال من مجلده' ($oursNode.Count -ge 1) (($oursNode | ForEach-Object { "$($_.ProcessName)#$($_.Id)" }) -join ', ')
  Check 'اسم العملية مختلف' ($liteNode[0].ProcessName -ne $oursNode[0].ProcessName) "$($liteNode[0].ProcessName) / $($oursNode[0].ProcessName)"
  Check 'العملية مختلفة' ($liteNode[0].Id -ne $oursNode[0].Id)
  $pgPaths = @(Get-Process -Name postgres -ErrorAction SilentlyContinue | ForEach-Object { Get-ProcessPath $_ })
  Check 'قاعدة بيانات اللايت شغالة من مجلده' (@($pgPaths | Where-Object { $_ -like "$LiteApp*" }).Count -ge 1)
  Check 'قاعدة بيانات المطعم شغالة من مجلده' (@($pgPaths | Where-Object { $_ -like "$OursApp*" }).Count -ge 1)

  # ---- 6) نشيل المطعم: اللايت يفضل شغال ----------------------------------------------------------
  Phase '6) إزالة تثبيت المطعم — اللايت لازم يفضل شغال ببياناته'
  $oursPid = $oursNode[0].Id
  Check 'إزالة تثبيت المطعم نجحت' ((Uninstall-Product $OursApp) -eq 0)
  Start-Sleep 3
  Check 'مجلد المطعم اتشال' (-not (Test-Path $OursApp))
  Check 'بيانات المطعم فضلت (مجلد البيانات)' (Test-Path $OursData)
  Check 'اللايت لسه شغال بنفس العملية' ((Get-Process -Id $litePid -ErrorAction SilentlyContinue) -ne $null) "pid $litePid"
  Check 'اللايت لسه بيجاوب' (Wait-Ping $LitePort 'almarwa' 10)
  Check 'بيانات اللايت زي ما هي' ((Item-Names "http://localhost:$LitePort" $liteH) -contains 'صنف اللايت')
  Check 'ملفات اللايت زي ما هي' ((Get-Fingerprint $LiteApp | ConvertTo-Json -Depth 6) -eq ($liteBefore | ConvertTo-Json -Depth 6))
  Check 'مدخل إزالة تثبيت المطعم اتشال' (-not (@(Get-UninstallEntries | ForEach-Object { $_.key }) -contains $oursKey)) "key $oursKey"
  Check 'شورت كت بداية المطعم اتشال' (-not ((Get-StartupShortcuts) -contains 'Almarwa Restaurants Server.lnk'))
  Check 'شورت كت بداية اللايت فضل' ((Get-StartupShortcuts) -contains 'Almarwa Server.lnk')

  # ---- 7) نرجّع المطعم ونشيل اللايت: المطعم يفضل شغال --------------------------------------------
  Phase '7) تثبيت المطعم تاني وإزالة «المروه لايت» — المطعم لازم يفضل شغال ببياناته'
  Check 'تثبيت المطعم تاني نجح' ((Install-Setup $OurSetup) -eq 0)
  Check 'سيرفر المطعم قام تاني' (Start-ProgramServer $OursApp $OursData $OursPort 'almrest')
  $oursH = Login "http://localhost:$OursPort"
  Check 'بيانات المطعم فضلت بعد إعادة التثبيت' ((Item-Names "http://localhost:$OursPort" $oursH) -contains 'صنف المطعم')
  $oursPid2 = (@(Get-ProgramServer $OursApp) | Select-Object -First 1).Id
  Check 'إزالة تثبيت اللايت نجحت' ((Uninstall-Product $LiteApp) -eq 0)
  Start-Sleep 3
  Check 'مجلد اللايت اتشال' (-not (Test-Path $LiteApp))
  Check 'المطعم لسه شغال بنفس العملية' ((Get-Process -Id $oursPid2 -ErrorAction SilentlyContinue) -ne $null) "pid $oursPid2"
  Check 'المطعم لسه بيجاوب على 3200' (Wait-Ping $OursPort 'almrest' 10)
  Check 'بيانات المطعم زي ما هي' ((Item-Names "http://localhost:$OursPort" $oursH) -contains 'صنف المطعم')
  Check 'مجلد بيانات المطعم موجود' (Test-Path $OursData)
  Check 'سيرفر المطعم لسه شغال من مجلده' (@(Get-ProgramServer $OursApp).Count -ge 1)

  # ---- 8) التثبيت على نسخة شغالة (الحالة اللي كانت بتطلع code 5) ---------------------------------
  Phase '8) تثبيت المطعم وهو شغال — من غير "DeleteFile failed; code 5"'
  $log8 = Join-Path $StateDir 'install-over-running.log'
  Check 'المطعم شغال قبل التثبيت' (@(Get-ProgramServer $OursApp).Count -ge 1)
  $code8 = Install-Setup $OurSetup '/TASKS=server' $log8
  Check 'التثبيت على نسخة شغالة نجح' ($code8 -eq 0) "exit $code8"
  $log8text = ''
  if (Test-Path $log8) { $log8text = Get-Content $log8 -Raw }
  Check 'مفيش "code 5" في سجل التثبيت' (-not ($log8text -match 'DeleteFile failed')) ''
  Check 'السيرفر رجع شغال بعد التثبيت' (Start-ProgramServer $OursApp $OursData $OursPort 'almrest')
  $oursH = Login "http://localhost:$OursPort"
  Check 'بيانات المطعم فضلت بعد التثبيت على نسخة شغالة' ((Item-Names "http://localhost:$OursPort" $oursH) -contains 'صنف المطعم')

  # ---- 9) ملف مقفول: رسالة عربية بدل code 5 ------------------------------------------------------
  Phase '9) ملف مفتوح في البرنامج — السيتاب بيقول بالعربي «اقفل البرنامج الأول»'
  $log9 = Join-Path $StateDir 'install-locked.log'
  # البرنامج بيتقفل الأول: الاختبار ده عن الملف المقفول، مش عن قفل البرنامج (اللي اتجرب في المرحلة 8)
  @(Get-ProgramServer $OursApp) | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
  Check 'البرنامج مقفول قبل اختبار الملف المقفول' (-not (Wait-Ping $OursPort 'almrest' 2))
  $exe = Join-Path $OursApp 'almarwa_restaurants.exe'
  $lock = [System.IO.File]::Open($exe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
  try {
    # التثبيت ده المفروض يقف بسرعة (الملف مقفول)، فمش مستنيينه 15 دقيقة
    $code9 = Install-Setup $OurSetup '/TASKS=server' $log9 5
  } finally {
    $lock.Dispose()
  }
  $log9text = ''
  if (Test-Path $log9) { $log9text = Get-Content $log9 -Raw }
  Check 'التثبيت وقف (مش نجح) والملف مقفول' ($code9 -ne 0) "exit $code9"
  Check 'السيتاب سجل إن الملفات مقفولة' ($log9text -match 'prepare-to-install: files still locked')
  Check 'مفيش "DeleteFile failed" في السجل' (-not ($log9text -match 'DeleteFile failed'))
  Check 'التثبيت ما غيّرش الملف المقفول' (Test-Path $exe)
  Check 'السيرفر رجع قام بعد ما فكينا القفل' (Start-ProgramServer $OursApp $OursData $OursPort 'almrest')
  $oursH = Login "http://localhost:$OursPort"
  Check 'بيانات المطعم زي ما هي' ((Item-Names "http://localhost:$OursPort" $oursH) -contains 'صنف المطعم')

  Phase 'تم'
  $Proof.ok = $true
  Save-Proof
  Write-Host ""
  Write-Host "كل الاختبارات نجحت: البرنامجين بيعيشوا على نفس الجهاز، وكل واحد بيتشال لوحده."
  exit 0
} catch {
  $Proof.ok = $false
  $Proof.failure = "$($_.Exception.Message)"
  Save-Proof
  Write-Host ""
  Write-Host "فشل في المرحلة: $($Proof.phase)"
  Write-Host $_.Exception.Message
  Write-Host '---- السيرفرات الشغالة دلوقتي'
  Get-Process | Where-Object { $_.Name -match 'almarwa|almrest|postgres' } | Format-Table Name, Id -AutoSize | Out-String | Write-Host
  exit 1
}
