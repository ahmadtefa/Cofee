#!/usr/bin/env node
/**
 * بيسجّل شكل ردود السيرفر الحقيقية اللي الشاشات بتقرا منها، ويحفظها في app/test/fixtures/.
 *
 * ليه؟ لأن أكتر من عيب طلع في البرنامج كان سببه تست بيخترع شكل رد مش موجود: الشاشة بتتكتب على
 * شكل من دماغ حد، والسيرفر بيرجّع شكل تاني، والشاشة بتطلع فاضية أو بتقع. الملف ده بيقفل الباب ده:
 * التستات بتقرا من نفس الملفات دي، والـCI بيشغّل السكريبت ده ويقارن — أي اختلاف في شكل الرد
 * بينجح كفشل، فمستحيل الشاشة تفضل متأكد عليها بشكل مش حقيقي.
 *
 * التشغيل:
 *   node tools/capture-contract.mjs           # يحدّث الملفات من السيرفر الحقيقي
 *   node tools/capture-contract.mjs --check    # يقارن ويطلع بكود 1 لو فيه اختلاف (اللي بيعمله الـCI)
 *
 * بيشغّل السيرفر بنفسه (قاعدة بيانات خاصة في مجلد مؤقت)، بيزرع محل مطعم كامل من القائمة الجاهزة،
 * وبعدين بيقرا الردود. مفيش أي اعتماد على بيانات جهاز حد.
 */
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = join(here, '..');
const fixturesDir = join(backendDir, '..', 'app', 'test', 'fixtures');
const check = process.argv.includes('--check');
const PORT = Number(process.env.CONTRACT_PORT ?? 3261);
const BASE = `http://localhost:${PORT}`;

// الردود اللي الشاشات بتقرا منها. المفتاح = اسم الملف، والقيمة = المسار.
const ENDPOINTS = {
  // ---- الإعدادات والعامة
  'settings': '/settings',
  'settings-brand': '/settings/brand',
  'license': '/license',
  'activities': '/activities',
  'network': '/network',
  'profile-photo': '/profile/photo',
  'users': '/users',
  'audit-status': '/audit/status',
  // ---- البيع والأصناف
  'items': '/items',
  'items-quick': '/items/quick?limit=12',
  'categories': '/categories',
  'item-recipe': '/items/{sold}/recipe',
  'sales-mine-last': '/sales/mine/last',
  // ---- الترابيزات والمطبخ والبار
  'dining-areas': '/dining/areas',
  'dining-tables': '/dining/tables',
  'dining-wifi': '/dining/wifi',
  'dining-session': '/dining/sessions/{session}',
  'kitchen-tickets': '/kitchen/tickets?station=KITCHEN',
  'kitchen-counter': '/kitchen/counter',
  // ---- المخزون والشراء
  'stock-low': '/stock/low',
  'stocktakes': '/stocktakes',
  'purchases': '/purchases',
  'expenses': '/expenses',
  'expenses-categories': '/expenses/categories',
  // ---- الحسابات والعملاء
  'accounts': '/accounts',
  'parties': '/parties?kind=CUSTOMER',
  'parties-suppliers': '/parties?kind=SUPPLIER',
  'parties-balances': '/parties/balances',
  'party-statement': '/parties/{party}',
  // ---- الوردية والتنبيهات والتقارير
  'shift': '/shift',
  'shift-summary': '/shift/summary',
  'shifts-current': '/shifts/open',
  'alerts': '/alerts',
  'alerts-history': '/alerts/history',
  'reports-by-day': '/reports/by-day',
  'reports-daily': '/reports/daily',
  'reports-items-summary': '/reports/items-summary?limit=5',
  'reports-pnl': '/reports/pnl',
  'reports-stock': '/reports/stock',
  'reports-dead-stock': '/reports/dead-stock',
  'reports-by-cashier': '/reports/by-cashier',
  'reports-by-item': '/reports/by-item',
  // ---- الكتالوج والقوائم
  'catalog-templates': '/catalog/templates',
  'catalog-needs-review': '/catalog/needs-review',
};


const dataDir = mkdtempSync(join(tmpdir(), 'almrest-contract-'));
let server;

async function waitPing(tries = 90) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${BASE}/ping`);
      if (r.ok && (await r.json()).app === 'almrest') return true;
    } catch { }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function call(method, path, { token, activity, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (activity) headers['x-activity'] = String(activity);
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${typeof data === 'string' ? data : JSON.stringify(data)}`);
  return data;
}

/** التواريخ بتتغير كل تشغيل؛ بنثبّتها عشان المقارنة تبقى عن الشكل مش عن الساعة. */
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/^(machineId|daysLeft|token|expiresAt|request|requestCode)$/i.test(k)) { out[k] = '<volatile>'; continue; }
      // عناوين الشبكة بتختلف من جهاز لجهاز وعددها بيختلف — الشكل بس اللي يهمنا.
      if (/^address(es)?$/i.test(k)) {
        const isIp = (x) => typeof x === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(x);
        if (Array.isArray(v) && v.every(isIp)) { out[k] = v.length ? ['<ip>'] : []; continue; }
        if (isIp(v)) { out[k] = '<ip>'; continue; }
      }
      out[k] = /(At|Date|date|time)$/i.test(k) && typeof v === 'string' ? '<date>' : normalize(v);
    }
    return out;
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return '<date>';
  // تاريخ يوم كامل («from»/«to» في التقارير الافتراضية = النهاردة): الشكل مش اليوم
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return '<date>';
  if (typeof value === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return '<ip>';
  return value;
}

async function seed() {
  const login = await call('POST', '/auth/login', { body: { username: 'admin', password: 'admin1234' } });
  let token = login.token;
  if (login.mustChangePassword) {
    await call('POST', '/auth/change-password', { token, body: { oldPassword: 'admin1234', newPassword: 'Contract-Pass-2026!' } });
    token = (await call('POST', '/auth/login', { body: { username: 'admin', password: 'Contract-Pass-2026!' } })).token;
  }
  const acts = await call('GET', '/activities', { token });
  const activity = acts.activities?.[0]?.id;
  if (!activity) throw new Error('مفيش نشاط بعد أول دخول');
  // القائمة الجاهزة: نفس اللي البرنامج بيحمّلها، فالتستات بتشتغل على بيانات حقيقية
  await call('POST', '/catalog/seed', { token, activity, body: { template: 'RESTAURANT' } });
  // أقسام وترابيزات زي محل مطعم
  for (const [name, count] of [['الصالة', 12], ['التراس', 8], ['الكافيه', 8]]) {
    const a = await call('POST', '/dining/areas', { token, activity, body: { name } });
    const areaId = a?.id ?? a?.area?.id;
    if (areaId) await call('POST', `/dining/areas/${areaId}/tables-count`, { token, activity, body: { count } });
  }
  // عميل ووردية عشان الشاشات اللي بتقرا منهم
  await call('POST', '/parties', { token, activity, body: { name: 'أحمد عبد الرحمن', phone: '01001234567', kind: 'CUSTOMER', code: 'C-1042' } });
  try { await call('POST', '/shifts/open', { token, activity, body: { openingFloat: 50000 } }); } catch { }
  return { token, activity };
}

async function main() {
  // قاعدة بيانات خاصة بالسكريبت في مجلد مؤقت: مش بناخد DATABASE_URL بتاع الـCI،
  // عشان السكريبت يشتغل بنفس الشكل على أي جهاز ومايتأثرش بقاعدة تست تانية فيها بيانات.
  const env = { ...process.env, ALMREST_DATA: dataDir, PORT: String(PORT), WORKERS: '1', ALMREST_PG_PORT: String(PORT + 12) };
  delete env.DATABASE_URL;
  delete env.PGDATABASE;
  const logPath = join(dataDir, 'server.log');
  const logFd = openSync(logPath, 'w');
  server = spawn(process.execPath, [join(backendDir, 'dist', 'main.js')], {
    cwd: backendDir,
    env,
    stdio: ['ignore', logFd, logFd],
  });
  server.on('exit', (code) => { if (code !== 0 && code !== null) console.error(`السيرفر قفل بكود ${code}`); });
  if (!(await waitPing())) {
    let tail = '';
    try { tail = readFileSync(logPath, 'utf8').split('\n').slice(-25).join('\n'); } catch { }
    throw new Error('السيرفر ماقامش على المنفذ ' + PORT + (tail ? '\nآخر اللي السيرفر طبعه:\n' + tail : ' (مفيش لوج)'));
  }
  const { token, activity } = await seed();

  // المسارات اللي فيها {..} بتاخد ids حقيقية من بيانات الزرع
  const items = await call('GET', '/items', { token, activity });
  const sold = (Array.isArray(items) ? items : []).find((i) => i.kind === 'SOLD');
  if (!sold) throw new Error('مفيش أصناف SOLD بعد تحميل القائمة الجاهزة');
  const parties = await call('GET', '/parties?kind=CUSTOMER', { token, activity });
  const partyId = Array.isArray(parties) && parties[0] ? parties[0].id : 0;
  const tables = await call('GET', '/dining/tables', { token, activity });
  const firstTable = Array.isArray(tables) && tables[0] && Array.isArray(tables[0].tables) ? tables[0].tables[0] : null;
  let sessionId = 0;
  if (firstTable) {
    try {
      const opened = await call('POST', `/dining/tables/${firstTable.id}/open`, { token, activity, body: { guests: 2 } });
      sessionId = opened?.id ?? opened?.session?.id ?? 0;
      if (sessionId) {
        await call('POST', `/dining/sessions/${sessionId}/lines`, { token, activity, body: { lines: [{ itemId: sold.id, qty: 2 }] } });
        await call('POST', `/dining/sessions/${sessionId}/send`, { token, activity, body: {} });
      }
    } catch { /* الشاشات لازم تشتغل حتى لو الحساب ما اتفتحش */ }
  }
  const fill = (path) => path
    .replace('{sold}', String(sold.id))
    .replace('{party}', String(partyId))
    .replace('{session}', String(sessionId));
  for (const k of Object.keys(ENDPOINTS)) ENDPOINTS[k] = fill(ENDPOINTS[k]);

  mkdirSync(fixturesDir, { recursive: true });
  const drift = [];
  for (const [name, path] of Object.entries(ENDPOINTS)) {
    const file = join(fixturesDir, `${name}.json`);
    let sample;
    try {
      sample = normalize(await call('GET', path, { token, activity }));
    } catch (e) {
      sample = { __error: String(e.message).slice(0, 200) };
    }
    const text = `${JSON.stringify(sample, null, 2)}\n`;
    if (check) {
      if (!existsSync(file)) drift.push(`${name}: الملف مش موجود (${path})`);
      else {
        const oldRaw = readFileSync(file, 'utf8');
        // الملف المحفوظ بيتطبع عليه نفس التطبيع، عشان التغيير في قواعد التطبيع نفسه ما يبقاش «انحراف»
        let old = oldRaw;
        try { old = `${JSON.stringify(normalize(JSON.parse(oldRaw)), null, 2)}\n`; } catch { /* ملف مكسور: بنقارن زي ما هو */ }
        if (old !== text) {
          const a = old.split('\n'), b = text.split('\n');
          const lines = [];
          for (let i = 0; i < Math.max(a.length, b.length) && lines.length < 6; i++) {
            if (a[i] !== b[i]) lines.push(`    سطر ${i + 1}: عندنا «${(a[i] ?? '').trim().slice(0, 120)}» / السيرفر «${(b[i] ?? '').trim().slice(0, 120)}»`);
          }
          drift.push(`${name}: شكل الرد اتغير (${path})\n${lines.join('\n')}`);
        }
      }
    } else {
      writeFileSync(file, text);
      console.log(`captured ${name} <- ${path}`);
    }
  }

  if (check) {
    if (drift.length) {
      console.error('ردود السيرفر اتغيرت والتستات لسه على الشكل القديم:\n- ' + drift.join('\n- '));
      console.error('شغّل: node backend/tools/capture-contract.mjs  وبعدين راجع التستات اللي بتقرا الملفات دي.');
      process.exitCode = 1;
    } else {
      console.log('شكل ردود السيرفر مطابق للملفات اللي التستات بتقرا منها');
    }
  }
}

try {
  await main();
} finally {
  if (server) server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { }
}
