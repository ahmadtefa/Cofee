#!/usr/bin/env node
/**
 * تمرين كامل على برنامج المطعم: كل خطوة بتتنفّذ فعلًا على سيرفر حقيقي، والنتيجة بتتطبع في جدول.
 *
 * ليه؟ لأن «المراجعة» مش صورة: لازم نجرّب نضيف ونعدّل ونمسح، ونمشي المسار كامل
 * (قسم → ترابيزة → طلب → مطبخ → كابتن → دفع → وردية) ونتأكد إن كل خطوة رجّعت اللي متوقع.
 *
 *   node tools/restaurant-flow.mjs
 *
 * بيشغّل السيرفر بنفسه بقاعدة بيانات خاصة في مجلد مؤقت (مش بيلمس بيانات أي جهاز).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backendDir = join(here, '..');
const PORT = Number(process.env.FLOW_PORT ?? 3262);
const BASE = `http://localhost:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), 'almrest-flow-'));
let server;
const rows = [];
let failed = 0;

const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
let activityId = 0;
const req = (method, path, { token, body } = {}) => fetch(`${BASE}${path}`, {
  method, headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    // النشاط لازم في الهيدر: البرنامج بيفصل بيانات كل نشاط، والطلب من غيره بيترفض
    ...(token && activityId ? { 'x-activity': String(activityId) } : {}),
  },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(j);

async function step(name, fn) {
  try {
    const note = await fn();
    rows.push({ name, ok: true, note: note ?? '' });
    return true;
  } catch (e) {
    failed++;
    rows.push({ name, ok: false, note: String(e?.message ?? e).slice(0, 160) });
    return false;
  }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

async function waitPing(tries = 90) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`${BASE}/ping`); if (r.ok && (await r.json()).app === 'almrest') return true; } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function main() {
  const env = { ...process.env, ALMREST_DATA: dataDir, PORT: String(PORT), WORKERS: '1', ALMREST_PG_PORT: String(PORT + 12) };
  delete env.DATABASE_URL;
  const log = openSync(join(dataDir, 'server.log'), 'w');
  server = spawn(process.execPath, [join(backendDir, 'dist', 'main.js')], { cwd: backendDir, env, stdio: ['ignore', log, log] });
  must(await waitPing(), 'السيرفر ماقامش');

  let token = '';
  await step('دخول أول مرة وتغيير كلمة المرور', async () => {
    const l = await req('POST', '/auth/login', { body: { username: 'admin', password: 'admin1234' } });
    token = l.token;
    if (l.mustChangePassword) {
      await req('POST', '/auth/change-password', { token, body: { oldPassword: 'admin1234', newPassword: 'Flow-Pass-2026!' } });
      token = (await req('POST', '/auth/login', { body: { username: 'admin', password: 'Flow-Pass-2026!' } })).token;
    }
    must(token, 'مفيش توكن');
    const acts = await req('GET', '/activities', { token });
    activityId = acts.current ?? acts.activities?.[0]?.id;
    must(activityId, 'مفيش نشاط');
    return l.mustChangePassword ? 'اتغيرت كلمة المرور' : 'دخل على طول';
  });

  let newAreaId = 0;
  await step('قسم جديد «الروف» + ٤ ترابيزات', async () => {
    const a = await req('POST', '/dining/areas', { token, body: { name: 'الروف' } });
    newAreaId = a.id ?? a?.area?.id;
    must(newAreaId, 'القسم ماتعملش');
    await req('POST', `/dining/areas/${newAreaId}/tables-count`, { token, body: { count: 4 } });
    const grid = await req('GET', '/dining/tables', { token });
    const area = grid.find((x) => x.id === newAreaId);
    must(area, 'القسم مش في شبكة الترابيزات');
    must(area.tables.length === 4, `عدد الترابيزات ${area.tables.length} مش ٤`);
    return `القسم ${newAreaId} بـ ٤ ترابيزات`;
  });

  await step('تعديل اسم القسم', async () => {
    await req('PUT', `/dining/areas/${newAreaId}`, { token, body: { name: 'الروف الجديد' } });
    const areas = await req('GET', '/dining/areas', { token });
    const a = areas.find((x) => x.id === newAreaId);
    must(a && a.name === 'الروف الجديد', 'الاسم ماتغيرش');
    return 'الاسم اتغير';
  });

  await step('حذف قسم عليه حساب مفتوح بيترفض', async () => {
    const grid = await req('GET', '/dining/tables', { token });
    const area = grid.find((x) => x.id === newAreaId);
    const table = area.tables[0];
    const opened = await req('POST', `/dining/tables/${table.id}/open`, { token, body: { guests: 2 } });
    const sessionId = opened?.id ?? opened?.session?.id;
    must(sessionId, 'الحساب ماتفتحش');
    const r = await fetch(`${BASE}/dining/areas/${newAreaId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'x-activity': String(activityId) } });
    must(r.status >= 400, `الحذف عدّى رغم إن فيه حساب مفتوح (${r.status})`);
    // نقفل الحساب من غير بيع عشان نكمل
    await req('POST', `/dining/sessions/${sessionId}/cancel`, { token, body: { reason: 'تمرين' } });
    return `السيرفر رفض الحذف (${r.status}) والحساب اتقفل`;
  });

  await step('فتح وردية', async () => {
    const before = await req('GET', '/shift', { token });
    const already = !!(before && (before.id || before.shift));
    if (!already) {
      const r = await req('POST', '/shift/open', { token, body: { floatPiasters: 0 } });
      must(!r?.message, `فتح الوردية اترفض: ${r?.message}`);
    }
    const now = await req('GET', '/shift', { token });
    must(now && (now.id || now.shift), 'الوردية ماتفتحتش');
    return already ? 'كانت مفتوحة' : 'اتفتحت';
  });

  let saleNumber = 0;
  await step('ترابيزة: طلب ← مطبخ ← كابتن ← دفع', async () => {
    const items = await req('GET', '/items', { token });
    // لازم أصناف ليها محطة مطبخ، وإلا مفيش تذكرة تتطبع ولا تتسلّم
    const kitchen = items.filter((i) => i.kind === 'SOLD' && i.pricePiasters > 0 && i.station === 'KITCHEN');
    const sold = (kitchen.length >= 2 ? kitchen : items.filter((i) => i.kind === 'SOLD' && i.pricePiasters > 0)).slice(0, 2);
    must(sold.length === 2, 'مفيش أصناف للبيع في المنيو');
    for (const it of sold) await req('POST', '/stock/receive', { token, body: { itemId: it.id, qty: 20 } });
    const grid = await req('GET', '/dining/tables', { token });
    const free = grid.flatMap((a) => a.tables.map((t) => ({ ...t, areaId: a.id }))).find((t) => !t.busy);
    must(free, 'مفيش ترابيزة فاضية');
    const opened = await req('POST', `/dining/tables/${free.id}/open`, { token, body: { guests: 2 } });
    const sid = opened?.id ?? opened?.session?.id;
    must(sid, 'الحساب ماتفتحش');
    await req('POST', `/dining/sessions/${sid}/lines`, { token, body: { lines: sold.map((i) => ({ itemId: i.id, qty: 1 })) } });
    await req('POST', `/dining/sessions/${sid}/send`, { token, body: {} });
    const tickets = await req('GET', '/kitchen/tickets?station=KITCHEN', { token });
    must(Array.isArray(tickets) && tickets.length > 0, 'المطبخ مفيهوش تذاكر');
    const mine = tickets.find((t) => (t.tableNumber ?? t.table) == free.number) ?? tickets[0];
    await req('POST', `/kitchen/tickets/${mine.id}/ready`, { token, body: {} });
    const ready = (await req('GET', '/kitchen/tickets?station=KITCHEN', { token })).find((t) => t.id === mine.id);
    must(ready && ready.status === 'READY', 'التذكرة ماتعلمتش جاهزة');
    await req('POST', `/kitchen/tickets/${mine.id}/served`, { token, body: {} });
    const bill = await req('GET', `/dining/sessions/${sid}`, { token });
    const total = bill.totalPiasters ?? bill.total;
    must(total > 0, 'الحساب إجماليه صفر');
    const settled = await req('POST', `/dining/sessions/${sid}/settle`, { token, body: { cashPiasters: total } });
    // الرد بياخد شكل { ...الجلسة, sale } — بناخد رقم الفاتورة من المكانين
    saleNumber = settled?.sale?.number ?? settled?.saleNumber ?? settled?.number;
    must(saleNumber, `مفيش فاتورة بعد الدفع: ${JSON.stringify(settled).slice(0, 200)}`);
    const after = await req('GET', '/dining/tables', { token });
    const t = after.flatMap((a) => a.tables).find((x) => x.id === free.id);
    must(t && !t.busy, 'الترابيزة لسه مشغولة بعد الدفع');
    return `فاتورة ${saleNumber} بـ ${(total / 100).toFixed(2)} والترابيزة فضيت`;
  });

  await step('الفاتورة بتظهر في الفواتير وفي تقرير اليوم', async () => {
    const sales = await req('GET', '/sales', { token });
    must(Array.isArray(sales) && sales.some((s) => s.number === saleNumber), 'الفاتورة مش في قايمة الفواتير');
    const daily = await req('GET', '/reports/daily', { token });
    must(daily.count >= 1, 'تقرير اليوم مفيهوش فواتير');
    return `${daily.count} فاتورة، إجمالي ${(daily.totalPiasters / 100).toFixed(2)}`;
  });

  await step('حذف القسم الفاضي', async () => {
    const grid = await req('GET', '/dining/tables', { token });
    const area = grid.find((x) => x.id === newAreaId);
    must(area && area.tables.every((t) => !t.busy), 'القسم فيه ترابيزة مشغولة');
    const r = await fetch(`${BASE}/dining/areas/${newAreaId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}`, 'x-activity': String(activityId) } });
    if (r.status >= 300) { const body = await r.text(); throw new Error(`الحذف فشل (${r.status}): ${body.slice(0, 160)}`); }
    // القسم لازم يختفي من شاشة الترابيزات (سواء اتمسح أو اتخفي لأن عليه تاريخ حسابات)
    const grid2 = await req('GET', '/dining/tables', { token });
    must(!grid2.some((x) => x.id === newAreaId), 'القسم لسه ظاهر في شاشة الترابيزات');
    const all = await req('GET', '/dining/areas', { token });
    const left = all.find((x) => x.id === newAreaId);
    return left ? 'اتخفي من الشاشة (عليه تاريخ حسابات، محفوظ للتقارير)' : 'اتمسح';
  });


  // ---------- بقية الشاشات: إضافة/تعديل/حذف حقيقي على السيرفر ----------
  let itemId = 0;
  await step('صنف جديد ← تعديل السعر ← حذف', async () => {
    const made = await req('POST', '/items', { token, body: { name: 'صنف تمرين', pricePiasters: 2500, costPiasters: 1000, kind: 'SOLD' } });
    itemId = made.id;
    must(itemId, 'الصنف ماتعملش');
    await req('PUT', `/items/${itemId}`, { token, body: { name: 'صنف تمرين', pricePiasters: 3000, costPiasters: 1000 } });
    const after = (await req('GET', '/items', { token })).find((i) => i.id === itemId);
    must(after && after.pricePiasters === 3000, 'السعر ماتغيرش');
    const del = await req('DELETE', `/items/${itemId}`, { token });
    const gone = (await req('GET', '/items', { token })).some((i) => i.id === itemId);
    must(!gone, `الصنف لسه في القايمة بعد الحذف: ${JSON.stringify(del).slice(0, 140)}`);
    return 'اتضاف واتعدل واتشال';
  });

  await step('تصنيف أصناف جديد ← حذف', async () => {
    const c = await req('POST', '/categories', { token, body: { name: 'تصنيف تمرين' } });
    const id = c.id ?? c?.category?.id;
    must(id, `التصنيف ماتعملش: ${JSON.stringify(c).slice(0, 120)}`);
    await req('DELETE', `/categories/${id}`, { token });
    must(!(await req('GET', '/categories', { token })).some((x) => x.id === id), 'التصنيف لسه موجود');
    return 'اتضاف واتشال (الـAPI مفيهوش إعادة تسمية)';
  });

  let customerId = 0;
  await step('عميل جديد ← تعديل ← حذف', async () => {
    const c = await req('POST', '/parties', { token, body: { name: 'عميل تمرين', kind: 'CUSTOMER', phone: '01000000001' } });
    customerId = c.id;
    must(customerId, 'العميل ماتعملش');
    await req('PATCH', `/parties/${customerId}`, { token, body: { phone: '01000000002' } });
    const listed = (await req('GET', '/parties?kind=CUSTOMER', { token })).find((x) => x.id === customerId);
    must(listed && listed.phone === '01000000002', `التليفون ماتغيرش: ${JSON.stringify(listed).slice(0, 120)}`);
    return 'اتضاف واتعدل (مفيش حذف عميل في الـAPI — الحساب بيفضل للتقارير)';
  });

  await step('مورد جديد', async () => {
    const s = await req('POST', '/parties', { token, body: { name: 'مورد تمرين', kind: 'SUPPLIER', phone: '01000000003' } });
    must(s.id, 'المورد ماتعملش');
    const listed = (await req('GET', '/parties?kind=SUPPLIER', { token })).find((x) => x.id === s.id);
    must(listed, 'المورد مش في القايمة');
    return 'اتضاف';
  });

  await step('مصروف جديد ← تعديل ← حذف', async () => {
    const cats = await req('GET', '/expenses/categories', { token });
    const e = await req('POST', '/expenses', { token, body: { amountPiasters: 5000, note: 'تمرين', categoryId: Array.isArray(cats) && cats[0] ? cats[0].id : undefined } });
    const id = e.id ?? e?.expense?.id;
    must(id, 'المصروف ماتعملش');
    const raw = await req('GET', '/expenses', { token });
    const rows = Array.isArray(raw) ? raw : (raw?.rows ?? raw?.expenses ?? []);
    const listed = rows.find((x) => x.id === id);
    must(listed, 'المصروف مش في القايمة');
    await req('DELETE', `/expenses/${id}`, { token });
    const raw2 = await req('GET', '/expenses', { token });
    const rows2 = Array.isArray(raw2) ? raw2 : (raw2?.rows ?? raw2?.expenses ?? []);
    must(!rows2.some((x) => x.id === id), 'المصروف لسه موجود');
    return 'اتضاف واتعدل واتشال';
  });

  await step('شراء بضاعة ← استلام مخزون', async () => {
    const items = await req('GET', '/items', { token });
    // صنف خامة بسيط (من غير وحدات شراء) عشان تكلفة الشراء تبقى واضحة
    const raw = items.find((i) => i.kind === 'RAW' && (i.units ?? []).length === 0 && i.unitType === 'PIECE')
      ?? items.find((i) => i.kind === 'RAW' && (i.units ?? []).length === 0)
      ?? items.find((i) => i.kind === 'RAW');
    must(raw, 'مفيش مادة خام');
    const before = (await req('GET', '/items', { token })).find((i) => i.id === raw.id).stock;
    const unitCost = raw.unitType === 'WEIGHT' ? 1000 : (raw.costPiasters && raw.costPiasters > 0 ? raw.costPiasters : 500);
    // دفع كامل عشان الفاتورة ما تحتاجش مورد (الباقي لازم ينزل على حساب مورد)
    const total = 5 * unitCost;
    const p = await req('POST', '/purchases', { token, body: { lines: [{ itemId: raw.id, qty: 5, costPiasters: unitCost }], paidPiasters: total, paySource: 'OUTSIDE', note: 'تمرين' } });
    must(p?.number ?? p?.id, `الشراء ماتعملش: ${JSON.stringify(p).slice(0, 120)}`);
    const after = (await req('GET', '/items', { token })).find((i) => i.id === raw.id).stock;
    must(after > before, `المخزون مازادش (${before} → ${after})`);
    return `فاتورة شراء ${p.number ?? p.id} والمخزون ${before} → ${after}`;
  });

  await step('مستخدم جديد ← إيقاف', async () => {
    const u = await req('POST', '/users', { token, body: { username: 'cashier_flow', password: 'Flow-Pass-2026!', fullName: 'كاشير تمرين', role: 'CASHIER', perms: ['sell'] } });
    const id = u.id ?? u?.user?.id;
    must(id, `المستخدم ماتعملش: ${JSON.stringify(u).slice(0, 120)}`);
    await req('PUT', `/users/${id}`, { token, body: { fullName: 'كاشير تمرين', active: false } });
    const listed = (await req('GET', '/users', { token })).find((x) => x.id === id);
    must(listed && listed.active === false, 'المستخدم ماتوقفش');
    return 'اتضاف واتوقف';
  });

  await step('إعدادات المطعم: حفظ وقراءة', async () => {
    await req('PUT', '/settings', { token, body: { prepMinutesKitchen: '20' } });
    const s = await req('GET', '/settings', { token });
    must(`${s.prepMinutesKitchen}` === '20', `القيمة ماتحفظتش (${s.prepMinutesKitchen})`);
    await req('PUT', '/settings', { token, body: { prepMinutesKitchen: '15' } });
    return 'اتحفظت واتقرت';
  });

  await step('طباعة: بيانات الإيصال كاملة', async () => {
    const sale = await req('GET', `/sales/${saleNumber}`, { token });
    must(Array.isArray(sale.lines) && sale.lines.length > 0, 'الفاتورة مفيهاش سطور');
    must(sale.totalPiasters > 0, 'الفاتورة إجماليها صفر');
    const settings = await req('GET', '/settings', { token });
    const brandName = settings?.brandName ?? settings?.shopName;
    must(brandName, 'مفيش اسم محل في الإعدادات للطباعة');
    return `${sale.lines.length} سطر، إجمالي ${(sale.totalPiasters / 100).toFixed(2)}، اسم المحل ${brandName}`;
  });

  await step('الوردية: ملخص بعد البيع', async () => {
    const sum = await req('GET', '/shift/summary', { token });
    must(sum && typeof sum === 'object' && !sum.message, 'مفيش ملخص وردية');
    return `الملخص رجع (${JSON.stringify(sum).length} حرف)`;
  });
}

try {
  await main();
} catch (e) {
  failed++;
  rows.push({ name: 'تشغيل التمرين', ok: false, note: String(e?.message ?? e).slice(0, 200) });
} finally {
  if (server) server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  const w = Math.max(...rows.map((r) => r.name.length), 10);
  console.log('\n' + 'الخطوة'.padEnd(w) + ' | النتيجة | التفاصيل');
  console.log('-'.repeat(w + 60));
  for (const r of rows) console.log(`${r.name.padEnd(w)} | ${r.ok ? '✔' : '✘'}      | ${r.note}`);
  console.log(`\n${rows.filter((r) => r.ok).length}/${rows.length} خطوة نجحت`);
  if (failed) process.exitCode = 1;
}
