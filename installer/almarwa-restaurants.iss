#define AppName "المروه للمطاعم والكافيهات"
#define AppVer GetEnv("APP_VERSION")

; ====================================================================================================
; هوية مستقلة تمامًا عن «المروه لايت».
;
; البرنامجين بيتثبتوا على نفس الجهاز عند نفس المحل، فلازم كل حاجة تكون باسم مختلف:
;   AppId (وده اللي بيحدد مدخل إزالة التثبيت ومفتاح الريجستري) — كان نفس AppId اللايت،
;     فالسيتاب كان بيتعامل مع اللايت على إنه «نسخة قديمة من نفس البرنامج»: بياخد مجلد اللايت
;     ({autopf}\AlmarwaLite، لأن Inno بيفتكر آخر مجلد للـAppId ده)، وبيمسح مدخل إزالة تثبيت
;     اللايت، وبيحاول يستبدل ملفاته وهو شغال، فبيطلع "DeleteFile failed; code 5. Access is denied".
;   مجلد التركيب        {autopf}\AlmarwaRestaurants          (اللايت: {autopf}\AlmarwaLite)
;   مجلد البيانات       {commonappdata}\AlmarwaRestaurants   (اللايت: {commonappdata}\AlmarwaLite)
;   برنامج الواجهة      almarwa_restaurants.exe              (اللايت: almarwa_lite.exe)
;   سيرفر البرنامج      almrestro-node.exe                   (اللايت: almrest-node.exe)
;   شورت كتات البداية   «Almarwa Restaurants Server» و«... Tray»  (اللايت: «Almarwa Server» و«Almarwa Server Tray»)
;   قاعدة البيانات      55442 أو أول بورت فاضي بعده         (واللايت نفس الفكرة، كل واحد بياخد بورت لوحده)
;   قاعدة الفايروول     "Almarwa Restaurants" على 3200-3209   (اللايت: "Almarwa Lite" على 3100-3109)
;
; أي مسار أو مفتاح أو اسم مشترك مع اللايت معناه إن تثبيت واحد يمسح التاني. الحارس على ده في
; installer\check-coexist.mjs (بيوقف الـCI)، والاختبار الحقيقي في وظيفة windows-coexist.
;
; ملاحظة ترقية: النسخة القديمة اللي نزلت بـAppId اللايت (build53017086820) مالهاش علاقة بالـAppId
; الجديد، فمش بتتحدّث لوحدها. أي جهاز كان عليه النسخة دي يتشال منه بالطريقة في docs\guides\4-troubleshooting-ar.md.
; ====================================================================================================

; ملفات تشغيل Visual C++ اللي البرنامج وقاعدة البيانات محتاجينها جنبهم. البرنامج بيحطها في مجلد البناء
; (app/windows/CMakeLists.txt) وبتتنسخ من نسخة الأداة اللي بنت البرنامج، مش من System32.
; جهاز ويندوز نضيف من غير الـredistributable بيفتح البرنامج ويقول VCRUNTIME140_1.dll مش موجود من غير الملفات دي.
#define VCRuntimeDir "..\app\build\windows\x64\runner\Release"

; حزمة من غير الملفات دي = برنامج مش بيفتح عند الناس. البناء بيقف هنا وبيقول السبب.
#if !FileExists(VCRuntimeDir + "\msvcp140.dll")
  #error "msvcp140.dll مش في مجلد بناء الويندوز (app\build\windows\x64\runner\Release). ملفات تشغيل Visual C++ لازم تكون جنب البرنامج قبل ما يتعمل الـSetup."
#endif
#if !FileExists(VCRuntimeDir + "\vcruntime140.dll")
  #error "vcruntime140.dll مش في مجلد بناء الويندوز. ملفات تشغيل Visual C++ لازم تكون جنب البرنامج قبل ما يتعمل الـSetup."
#endif
#if !FileExists(VCRuntimeDir + "\vcruntime140_1.dll")
  #error "vcruntime140_1.dll مش في مجلد بناء الويندوز. ملفات تشغيل Visual C++ لازم تكون جنب البرنامج قبل ما يتعمل الـSetup."
#endif
[Setup]
; هوية إزالة التثبيت: GUID خاص بالمطعم والكافيهات. ممنوع يتساوى مع {7B1E6C0A-3C58-4E55-9A4E-A1A2A3A4A5A6} (بتاع اللايت).
AppId={{C0FEE5A1-7D34-4B2E-9F1C-3A6D8E2B4C71}
AppName={#AppName}
AppVersion={#AppVer}
AppVerName={#AppName} {#AppVer}
DefaultDirName={autopf}\AlmarwaRestaurants
DefaultGroupName={#AppName}
; مجلد التثبيت بيتحدد من الـDefaultDirName بس: مفيش «آخر مجلد استخدمته» يتوارث من برنامج تاني على الجهاز.
UsePreviousAppDir=no
AllowNoIcons=yes
OutputDir=..\dist
OutputBaseFilename=Almarwa-Restaurants-Setup
SetupIconFile=..\app\windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\app_icon.ico
UninstallDisplayName={#AppName}
VersionInfoCompany=com.almarwa.restaurants
VersionInfoProductName={#AppName}
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
; الرسالة اللي كانت بتطلع "DeleteFile failed; code 5. Access is denied" بتاعة Inno لما يلاقي ملف مشغول.
; اتقفلت عن قصد: الـSetup بيسأل بنفسه بالعربي (شوف PrepareToInstall تحت) ويقفل البرنامج لو صاحبه وافق،
; أو يقول «اقفل البرنامج الأول» برسالة مفهومة بدل رقم الكود.
CloseApplications=no
[Tasks]
Name: "server"; Description: "تثبيت السيرفر على هذا الجهاز (اتركه مفعّل على جهاز المحل الرئيسي فقط)"; GroupDescription: "نوع التثبيت"

[Dirs]
Name: "{commonappdata}\AlmarwaRestaurants"; Permissions: users-modify; Tasks: server
[Files]
Source: "..\app\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\app\windows\runner\resources\app_icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "stage\server\*"; DestDir: "{app}\server"; Excludes: "public-key.pem"; Flags: recursesubdirs ignoreversion; Tasks: server
; the vendor public key is always rewritten, also on an upgrade, so an older key can never stay behind
Source: "stage\server\backend\public-key.pem"; DestDir: "{app}\server\backend"; Flags: ignoreversion; Tasks: server
; ملفات التشغيل جنب سيرفر البرنامج وجنب برامج قاعدة البيانات: جهاز نضيف من غير الـredistributable بيقف هنا كمان.
; سطر لكل ملف: Inno بيقرا الـSource كمسار واحد لو مفيش wildcard، فالقوايم المفصولة بفاصلة مش بتنفع هنا.
Source: "{#VCRuntimeDir}\msvcp140.dll"; DestDir: "{app}\server"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\vcruntime140.dll"; DestDir: "{app}\server"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\vcruntime140_1.dll"; DestDir: "{app}\server"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\concrt140.dll"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_1.dll"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_2.dll"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_atomic_wait.dll"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_codecvt_ids.dll"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\vcruntime140.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\vcruntime140_1.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion; Tasks: server
Source: "{#VCRuntimeDir}\concrt140.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_1.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_2.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_atomic_wait.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
Source: "{#VCRuntimeDir}\msvcp140_codecvt_ids.dll"; DestDir: "{app}\server\backend\node_modules\@embedded-postgres\windows-x64\native\bin"; Flags: ignoreversion skipifsourcedoesntexist; Tasks: server
; used from [Code] before the old server is stopped (never installed from here; the copy under server\ is the installed one)
Source: "server\stop-almrestro.ps1"; Flags: dontcopy
; أمر إعادة تعيين كلمة مرور المالك في فولدر التثبيت (محلي بس، بيسأل عن كلمة المرور وهي مستخبية)
Source: "server\reset-owner.cmd"; DestDir: "{app}"; Flags: ignoreversion; Tasks: server
[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\almarwa_restaurants.exe"; IconFilename: "{app}\app_icon.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\almarwa_restaurants.exe"; IconFilename: "{app}\app_icon.ico"
; أسماء شورت كتات البداية مختلفة عن اللايت («Almarwa Server» / «Almarwa Server Tray»)،
; وإلا تثبيت واحد بيستبدل شورت كت التاني وسيرفر واحد بس اللي بيقوم مع ويندوز.
Name: "{commonstartup}\Almarwa Restaurants Server"; Filename: "wscript.exe"; Parameters: """{app}\server\start-server.vbs"""; Tasks: server
; الأيقونة تحت الساعة: نفس أمر إعادة التعيين من غير ما تفتح البرنامج
Name: "{commonstartup}\Almarwa Restaurants Server Tray"; Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\server\almrestro-tray.ps1"""; Tasks: server
[Run]
Filename: "{sys}\ie4uinit.exe"; Parameters: "-show"; Flags: runhidden skipifdoesntexist; StatusMsg: "تحديث أيقونات ويندوز..."
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""Almarwa Restaurants"" dir=in action=allow protocol=TCP localport=3200-3209 profile=private"; Flags: runhidden; Tasks: server
Filename: "wscript.exe"; Parameters: """{app}\server\start-server.vbs"""; Flags: nowait runhidden runasoriginaluser; Tasks: server
Filename: "{app}\almarwa_restaurants.exe"; Description: "تشغيل البرنامج"; Flags: nowait postinstall skipifsilent
[UninstallRun]
; The uninstall removes the program completely. Same order as an upgrade: the firewall rule, then the app's own
; server (its database first), so nothing is left running and no file is held when Windows starts deleting.
; كل أمر هنا بيخص برنامج المطعم بس: قاعدة الفايروول بتاعته، وسيرفر باسمه هو (almrestro-node.exe).
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""Almarwa Restaurants"""; Flags: runhidden; RunOnceId: "delfw"
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\server\stop-almrestro.ps1"" ""{app}"" ""{commonappdata}\AlmarwaRestaurants"""; Flags: runhidden; RunOnceId: "stopsrv"
Filename: "taskkill"; Parameters: "/F /T /IM almrestro-node.exe"; Flags: runhidden; RunOnceId: "stopnode"

[UninstallDelete]
; Everything the installer put in the program folder goes, including files an update left behind (logs, an old
; server build). The shop's data is not here: it lives in ProgramData\AlmarwaRestaurants and is removed only when the
; owner answers «نعم» to the question in [Code] below. «المروه لايت» له مجلده ومجلد بياناته، ومش من هنا.
Type: filesandordirs; Name: "{app}"

[Code]
// كل ملفات التشغيل اللي البرنامج محتاجها. اللستة دي صريحة عن قصد: أي ملف ناقص معناه برنامج مش بيفتح.
function MissingRuntimeFiles(): String;
var
  names: array of String;
  dirs: array of String;
  i, j: Integer;
begin
  Result := '';
  names := ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
  SetArrayLength(dirs, 1);
  dirs[0] := ExpandConstant('{app}');
  if IsTaskSelected('server') then
  begin
    SetArrayLength(dirs, 2);
    dirs[1] := ExpandConstant('{app}\server');
  end;
  for i := 0 to GetArrayLength(dirs) - 1 do
    for j := 0 to GetArrayLength(names) - 1 do
      if not FileExists(AddBackslash(dirs[i]) + names[j]) then
        Result := Result + #13#10 + AddBackslash(dirs[i]) + names[j];
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    if MissingRuntimeFiles() <> '' then
      MsgBox('التثبيت خلص بس البرنامج ناقصه ملفات تشغيل من ويندوز، ومش هيفتح من غيرها:' + #13#10 +
        MissingRuntimeFiles() + #13#10 + #13#10 +
        'شغّل مثبت المروه للمطاعم والكافيهات تاني «Run as administrator». لو الرسالة رجعت تاني، ابعت الصورة دي للدعم الفني.',
        mbError, MB_OK);
end;

// ---- البرنامج شغال؟ -------------------------------------------------------------------------------
// الأوامر تحت بتشتغل على عمليات البرنامج ده بس (مجلداته هو، واسم السيرفر بتاعه almrestro-node.exe).
// «المروه لايت» عنده مجلداته واسم سيرفره (almrest-node.exe)، فمفيش أمر هنا بيقدر يقفله.
function RunStopScript(extra: String; var rc: Integer): Boolean;
var
  ps, psArgs: String;
begin
  ExtractTemporaryFile('stop-almrestro.ps1');
  ps := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  if not FileExists(ps) then
    ps := 'powershell.exe';
  psArgs := '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\stop-almrestro.ps1') + '" "' +
            ExpandConstant('{app}') + '" "' + ExpandConstant('{commonappdata}\AlmarwaRestaurants') + '"' + extra;
  Result := Exec(ps, psArgs, '', SW_HIDE, ewWaitUntilTerminated, rc);
end;

// عدد عمليات البرنامج اللي شغالة دلوقتي (بيرجع في كود الخروج).
function CountRunning(): Integer;
var rc: Integer;
begin
  Result := 0;
  if RunStopScript(' -Count', rc) then Result := rc;
end;

procedure StopRunning();
var rc: Integer;
begin
  RunStopScript('', rc);
  // احتياط لو PowerShell متقفل بسياسة على الجهاز: السيرفر باسمه هو بس، مش node.exe
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM almrestro-node.exe', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Sleep(1500);
end;

// ملف من ملفات البرنامج لسه مفتوح من عملية تانية؟ (1 = مقفول)
function FilesStillLocked(): Boolean;
var rc: Integer;
begin
  Result := False;
  if RunStopScript(' -Locked', rc) then Result := rc <> 0;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  running: Integer;
begin
  Result := '';
  running := CountRunning();
  if running > 0 then
  begin
    // التثبيت الصامت (سكربت إداري) مالوش حد يسأله: بيقفل البرنامج ويكمّل، زي أي مثبّت تاني.
    if not WizardSilent then
      if MsgBox('برنامج «{#AppName}» شغال على الجهاز دلوقتي.' + #13#10#13#10 +
                'علشان نثبّت النسخة الجديدة، البرنامج لازم يقفل الأول. تحب السيتاب يقفله بنفسه ويكمّل؟' + #13#10#13#10 +
                '«نعم» = اقفل البرنامج وأكمل التثبيت (البيانات والفواتير مش هتتأثر).' + #13#10 +
                '«لا» = أوقف التثبيت، وأقفل البرنامج أنا بنفسي وأشغّل السيتاب تاني.',
                mbConfirmation, MB_YESNO) <> IDYES then
      begin
        Log('prepare-to-install: the program is running and the user chose not to close it');
        Result := 'التثبيت مش هيكمّل: برنامج «{#AppName}» شغال على الجهاز.' + #13#10#13#10 +
                  'اقفل البرنامج الأول (زرار الإغلاق في نافذة البرنامج، أو من أيقونته تحت الساعة: كليك يمين ← خروج)، ' +
                  'وبعدين شغّل السيتاب تاني. مفيش أي حاجة اتغيرت على الجهاز.';
        exit;
      end;
    StopRunning();
  end;
  // البرنامج مش شغال بس فيه ملف لسه مفتوح (مثلاً نسخة اتقفلت من شوية): بنستنى ثانية وبنسأل تاني،
  // وبعدين بنقول للمستخدم بالعربي بدل "DeleteFile failed; code 5".
  if FilesStillLocked() then
  begin
    Sleep(2000);
    StopRunning();
  end;
  if FilesStillLocked() then
  begin
    Log('prepare-to-install: files still locked after stopping the program');
    Result := 'ملفات برنامج «{#AppName}» لسه مفتوحة من عملية شغالة، فالتثبيت مش هيكمّل.' + #13#10#13#10 +
              'اقفل البرنامج (والمفكرة أو أي برنامج فاتح مجلد المروه) وأعد تشغيل السيتاب. لو المشكلة فضلت، ' +
              'اعمل إعادة تشغيل للجهاز وشغّل السيتاب تاني — مفيش أي حاجة اتغيرت على الجهاز.';
  end;
end;

// ---- Removing the program completely ---------------------------------------------------------------
// The uninstall asks one question in Arabic: keep the shop's data or delete it with the program. The default is
// keep, because deleting items and invoices can never be undone. A silent uninstall (an administrator script)
// never deletes data: it has nobody to ask, so it takes the safe answer.
var
  DeleteShopData: Boolean;

function InitializeUninstall(): Boolean;
begin
  Result := True;
  DeleteShopData := False;
  if UninstallSilent then exit;
  if MsgBox('هتحذف المروه للمطاعم والكافيهات من الجهاز دلوقتي.' + #13#10#13#10 +
            'تحب تحذف معاه بيانات المحل كمان (الأصناف، الفواتير، العملاء، الورديات، النسخ الاحتياطية)؟' + #13#10#13#10 +
            '«لا» = البيانات هتفضل زي ما هي في C:\ProgramData\AlmarwaRestaurants. لو ثبّت البرنامج تاني هتلاقي كل حاجة زي ما هي. (ده الاختيار الافتراضي)' + #13#10 +
            '«نعم» = البيانات هتتمسح خالص ومش هينفع ترجعها.' + #13#10#13#10 +
            'لو مش متأكد: اختار «لا»، ولو عايز تحذفها بعدين اعمل نسخة احتياطية الأول من داخل البرنامج.',
          mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    DeleteShopData := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var p: String;
begin
  if CurUninstallStep = usPostUninstall then begin
    if DeleteShopData then begin
      // the shop's data: database, backups, log and the saved secret
      p := ExpandConstant('{commonappdata}\AlmarwaRestaurants');
      if DirExists(p) then DelTree(p, True, True, True);
      // the app's own saved settings on this Windows account (server address, light/dark, text size)
      p := ExpandConstant('{userappdata}\AlmarwaRestaurants');
      if DirExists(p) then DelTree(p, True, True, True);
      p := ExpandConstant('{localappdata}\AlmarwaRestaurants');
      if DirExists(p) then DelTree(p, True, True, True);
    end;
  end;
end;
