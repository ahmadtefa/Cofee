// CI guard: «المروه للمطاعم والكافيهات» must be installable on a PC that already has «المروه لايت».
//
// A shop can have both programs on one machine. They are two different products, so every identity they use to
// talk to Windows has to differ. On 2026-12-31 the restaurant Setup shipped with the *same* AppId as «المروه لايت»;
// Windows (and Inno Setup) then saw it as an upgrade of the Lite program: it offered Lite's folder
// (C:\Program Files\AlmarwaLite), it replaced Lite's uninstall entry, and it tried to overwrite Lite's files while
// Lite's server was running, so it stopped with "DeleteFile failed; code 5. Access is denied".
//
// This file is the cheap gate that stops that from coming back. The real proof (install both, run both, remove one,
// the other keeps running with its data) is the windows-coexist job in .github/workflows/ci.yml.
//
// Usage: node installer/check-coexist.mjs      (exit 0 = fine, 1 = the message says what is wrong)

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)); // works from any working directory
const read = (f) => readFileSync(f, 'utf8');

// ---- «المروه لايت»: هوية البرنامج التاني. القيم دي من مستودع ahmadtefa/Almarwa (installer/almarwa.iss).
// أي واحدة منها ظهرت في السيتاب بتاعنا على إنها بتاعتنا = العيب رجع تاني.
const LITE = {
  appId: '7B1E6C0A-3C58-4E55-9A4E-A1A2A3A4A5A6',
  dir: 'AlmarwaLite',
  dataDir: 'AlmarwaLite',
  appExe: 'almarwa_lite.exe',
  // المستودع بيسمّي سيرفر اللايت almrest-node.exe، والنسخة المنشورة (v0.1.433) بتشتغل باسم almarwa-node.
  nodeExes: ['almrest-node.exe', 'almarwa-node.exe'],
  startup: ['Almarwa Server', 'Almarwa Server Tray'],
  firewall: 'Almarwa Lite',
  ports: '3100-3109',
};
// ---- بتاعتنا
const OURS = {
  appId: 'C0FEE5A1-7D34-4B2E-9F1C-3A6D8E2B4C71',
  dir: 'AlmarwaRestaurants',
  appExe: 'almarwa_restaurants.exe',
  nodeExe: 'almrestro-node.exe',
  firewall: 'Almarwa Restaurants',
};
const KAYAN_GUID = 'D1B6074C-12D1-4B4A-9F2C-650A53F15D91';

const issFile = readdirSync(here).find((f) => f.endsWith('.iss'));
if (!issFile) throw new Error('installer: مفيش ملف .iss');
const iss = read(join(here, issFile));
// التعليقات في الـ.iss بتشرح الهوية القديمة بأسماء اللايت عن قصد، فالفحص بيتم على الكود من غير تعليقات.
const issCode = iss.split('\n').filter((l) => !/^\s*[;\/]{1,2}/.test(l)).join('\n');
const scripts = readdirSync(join(here, 'server')).map((f) => [f, read(join(here, 'server', f))]);
const all = [[issFile, issCode], ...scripts];

const bad = [];
const need = (ok, msg) => { if (!ok) bad.push(msg); };

// ---- 1) هوية إزالة التثبيت: GUID خاص بينا، ومش GUID اللايت ولا KAYAN
const appIdMatch = issCode.match(/^AppId=\{\{([0-9A-Fa-f-]{36})\}/m);
need(!!appIdMatch, `${issFile}: مفيش AppId بصيغة {{GUID}`);
if (appIdMatch) {
  const id = appIdMatch[1].toUpperCase();
  need(id === OURS.appId, `${issFile}: AppId لازم يكون ${OURS.appId} (اللي اتنشر بيه)؛ لقيت ${id}`);
  need(id !== LITE.appId, `${issFile}: AppId بتاع «المروه لايت» (${LITE.appId}) — البرنامجين هيتعاملوا كنسخة واحدة`);
  need(id !== KAYAN_GUID, `${issFile}: AppId بتاع KAYAN`);
}

// ---- 2) مجلدات التركيب والبيانات
need(new RegExp(`DefaultDirName=\\{autopf\\}\\\\${OURS.dir}\\b`).test(iss), `${issFile}: مجلد التركيب لازم يكون {autopf}\\${OURS.dir}`);
need(/UsePreviousAppDir=no/.test(issCode), `${issFile}: UsePreviousAppDir=no مطلوب — من غيره ويندوز بيفتكر مجلد تثبيت تاني لنفس الـAppId`);
need(new RegExp(`\\{commonappdata\\}\\\\${OURS.dir}`).test(iss), `${issFile}: مجلد البيانات لازم يكون {commonappdata}\\${OURS.dir}`);

// ---- 3) أسماء الشورت كتات: البداية على الأخص، لأنها اللي بتقوم السيرفر مع ويندوز
for (const s of LITE.startup) need(!issCode.includes(`{commonstartup}\\${s}"`), `${issFile}: شورت كت البداية «${s}» بتاع اللايت — تثبيت واحد هيستبدل التاني`);
need(/\{commonstartup\}\\Almarwa Restaurants Server"/.test(issCode), `${issFile}: شورت كت بداية السيرفر لازم يكون «Almarwa Restaurants Server»`);
need(/\{commonstartup\}\\Almarwa Restaurants Server Tray"/.test(issCode), `${issFile}: شورت كت أيقونة الساعة لازم يكون «Almarwa Restaurants Server Tray»`);

// ---- 4) أسماء العمليات: القتل بيحصل باسم برنامجنا هو، مش بأسماء اللايت ولا node.exe
for (const [f, t] of all) {
  if (/\/IM\s+node\.exe/i.test(t)) bad.push(`${f}: بيقتل كل node.exe (هيوقف KAYAN وغيره)؛ استخدم ${OURS.nodeExe}`);
  if (/\/IM\s+(almrest-node|almarwa_lite)\.exe/i.test(t)) bad.push(`${f}: بيقتل عملية «المروه لايت» بالاسم — ده بيمسح شغل البرنامج التاني`);
  if (new RegExp(`-Name\\s+'(almrest-node|almarwa_lite)'`, 'i').test(t)) bad.push(`${f}: بيدوّر على عمليات اللايت بالاسم (${'almrest-node'}/almarwa_lite)`);
  if (/Get-Process\s+-Name\s+postgres\b/.test(t) && !/Is-Ours/.test(t)) bad.push(`${f}: بيوقف كل postgres على الجهاز؛ لازم يفلتر بالمسار`);
  if (/ProgramData\\AlmarwaLite|Program Files\\AlmarwaLite/.test(t)) bad.push(`${f}: بيلمس مسار «المروه لايت»`);
  if (/\b5432\b/.test(t)) bad.push(`${f}: بيستخدم بورت PostgreSQL 5432`);
  if (/localport=3000\b/.test(t) || /PORT=3000\b/.test(t)) bad.push(`${f}: بيستخدم بورت 3000 (KAYAN)`);
  if (t.toUpperCase().includes(KAYAN_GUID)) bad.push(`${f}: بيستخدم AppId بتاع KAYAN`);
}
need(issCode.includes(OURS.nodeExe), `${issFile}: خطوة قفل السيرفر لازم تستهدف ${OURS.nodeExe} بس`);
need(issCode.includes(OURS.appExe), `${issFile}: شورت كتات البرنامج لازم تفتح ${OURS.appExe}`);
for (const liteNode of LITE.nodeExes) need(!issCode.includes(liteNode), `${issFile}: لسه فيه ${liteNode} (اسم سيرفر اللايت)`);

// ---- 5) قاعدة الفايروول: اسم مختلف، وبورتات مختلفة عن اللايت
need(issCode.includes(`name=""${OURS.firewall}""`), `${issFile}: قاعدة الفايروول لازم تكون «${OURS.firewall}»`);
need(!new RegExp(`localport=${LITE.ports}`).test(issCode), `${issFile}: بيستخدم بورتات اللايت (${LITE.ports})`);
need(/localport=3200-3209/.test(issCode), `${issFile}: بورتات السيرفر لازم تكون 3200-3209`);

// ---- 6) الرسالة العربية بدل "DeleteFile failed; code 5": السيتاب بيسأل ويقفل بنفسه
need(/CloseApplications=no/.test(issCode), `${issFile}: CloseApplications=no مطلوب — الرسالة الافتراضية بتطلع "code 5" من غير شرح`);
need(/function PrepareToInstall/.test(issCode), `${issFile}: مفيش PrepareToInstall`);
need(/' -Count'/.test(issCode) && /' -Locked'/.test(issCode), `${issFile}: لازم يسأل سكربت الإيقاف عن العمليات الشغالة والملفات المقفولة`);
need(/اقفل البرنامج الأول/.test(issCode) || /اقفل البرنامج أنا بنفسي/.test(issCode), `${issFile}: مفيش رسالة عربية بتقول للمستخدم يقفل البرنامج`);
need(/MB_YESNO/.test(issCode), `${issFile}: لازم يكون فيه اختيار إن السيتاب يقفل البرنامج بنفسه`);
need(/WizardSilent/.test(issCode), `${issFile}: التثبيت الصامت لازم يقفل البرنامج من غير سؤال (السكربتات الإدارية)`);

// ---- 7) مجلدات حذف بيانات اللايت ممنوعة في إزالة التثبيت
need(!/\{commonappdata\}\\AlmarwaLite/.test(issCode), `${issFile}: إزالة التثبيت بتمسح بيانات «المروه لايت»`);
need(!/\{userappdata\}\\AlmarwaLite|\{localappdata\}\\AlmarwaLite/.test(issCode), `${issFile}: إزالة التثبيت بتمسح إعدادات «المروه لايت»`);

// ---- 8) اسم برنامج الواجهة في الكود لازم يطابق اللي السيتاب بيفتحه
const cmake = read(join(here, '..', 'app', 'windows', 'CMakeLists.txt'));
const bin = (cmake.match(/set\(BINARY_NAME "([^"]+)"\)/) || [])[1];
need(bin === 'almarwa_restaurants', `app/windows/CMakeLists.txt: BINARY_NAME لازم يكون almarwa_restaurants (لقيت ${bin}) — وإلا العملية اسمها زي اللايت`);
need(bin === OURS.appExe.replace(/\.exe$/, ''), `app/windows/CMakeLists.txt: BINARY_NAME (${bin}) مش مطابق لـ${OURS.appExe} في السيتاب`);

// ---- 9) سكربت الإيقاف لازم يكون موجود بالاسم اللي السيتاب بيستخرجه
need(existsSync(join(here, 'server', 'stop-almrestro.ps1')), 'installer/server/stop-almrestro.ps1 مش موجود');
need(/Source: "server\\stop-almrestro\.ps1"; Flags: dontcopy/.test(issCode), `${issFile}: لازم يستخرج stop-almrestro.ps1`);

if (bad.length) {
  console.error('Coexistence check FAILED:\n- ' + bad.join('\n- '));
  process.exit(1);
}
console.log('Coexistence check OK: هوية مستقلة عن «المروه لايت» (AppId، مجلد، بيانات، أسماء عمليات، شورت كتات، فايروول) ورسالة عربية بدل code 5');
