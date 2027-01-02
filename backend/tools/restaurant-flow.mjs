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
// تمرين على برنامج مثبَّت (السيتاب) مش على السورس: FLOW_BASE يحدد العنوان،
// وساعتها مابنشغّلش سيرفر ومابنلمسش قاعدة بيانات — بنجرّب اللي قدامنا بالحرف.
const EXTERNAL_BASE = (process.env.FLOW_BASE ?? '').replace(/\/$/, '');
const BASE = EXTERNAL_BASE || `http://localhost:${PORT}`;
// حساب البرنامج المثبَّت: أول تشغيل بيغير كلمة المرور، فالتمرين بيدخل بالجديدة.
const LOGIN_USER = process.env.FLOW_USER ?? 'admin';
const LOGIN_PASS = process.env.FLOW_PASS ?? 'admin1234';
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


/** يفتح حساب على ترابيزة فاضية (ولو مفيش، يفضّي ترابيزة من حساب قديم) ويرجّع {table, sessionId}. */
async function openSomeTable(token) {
  let grid = await req('GET', '/dining/tables', { token });
  let table = grid.flatMap((a) => a.tables).find((t) => !t.busy);
  if (!table) {
    const busy = grid.flatMap((a) => a.tables).find((t) => t.busy && t.sessionId);
    if (busy) await req('POST', `/dining/sessions/${busy.sessionId}/cancel`, { token, body: { reason: 'تمرين' } });
    grid = await req('GET', '/dining/tables', { token });
    table = grid.flatMap((a) => a.tables).find((t) => !t.busy);
  }
  if (!table) {
    // كل الترابيزات مشغولة: بنضيف ترابيزة جديدة على أول قسم عشان نكمل التمرين
    const areas = await req('GET', '/dining/areas', { token });
    const area = areas.find((a) => a.active !== false);
    must(area, 'مفيش قسم نضيف عليه ترابيزة');
    const made = await req('POST', '/dining/tables', { token, body: { areaId: area.id, number: 900 + Math.floor(Math.random() * 90) } });
    must(made?.id, `الترابيزة ماتعملتش: ${JSON.stringify(made).slice(0, 120)}`);
    table = made;
  }
  const opened = await req('POST', `/dining/tables/${table.id}/open`, { token, body: { guests: 1 } });
  const sessionId = opened?.id ?? opened?.session?.id;
  must(sessionId, 'الحساب ماتفتحش');
  return { table, sessionId };
}

async function main() {
  // تمرين على برنامج مثبَّت: مافيش سيرفر بنشغّله، ومافيش منفذ بنحرسه.
  if (EXTERNAL_BASE) {
    const alive = await fetch(`${BASE}/ping`).then((r) => r.ok).catch(() => false);
    must(alive, `البرنامج المثبَّت مش بيرد على ${BASE}/ping`);
    console.log(`التمرين على برنامج مثبَّت: ${BASE}\n`);
  } else {
    // لو فيه سيرفر قديم على نفس المنفذ، الاختبار هيشتغل على قاعدة بيانات تانية ومش هيبان.
    // بنفشل بصوت عالي بدل ما نصدّق نتيجة مش من السيرفر اللي إحنا شغلناه.
    try {
      const ping = await fetch(`${BASE}/ping`);
      if (ping.ok) throw new Error(`المنفذ ${PORT} مشغول بسيرفر شغال — اقفله الأول (التمرين محتاج سيرفر نضيف)`);
    } catch (e) {
      if (String(e.message).includes('مشغول')) throw e;
    }
    const env = { ...process.env, ALMREST_DATA: dataDir, PORT: String(PORT), WORKERS: '1', ALMREST_PG_PORT: String(PORT + 12) };
    delete env.DATABASE_URL;
    const log = openSync(join(dataDir, 'server.log'), 'w');
    server = spawn(process.execPath, [join(backendDir, 'dist', 'main.js')], { cwd: backendDir, env, stdio: ['ignore', log, log] });
    must(await waitPing(), 'السيرفر ماقامش');
  }

  let token = '';
  await step('دخول أول مرة وتغيير كلمة المرور', async () => {
    const l = await req('POST', '/auth/login', { body: { username: LOGIN_USER, password: LOGIN_PASS } });
    token = l.token;
    if (l.mustChangePassword) {
      await req('POST', '/auth/change-password', { token, body: { oldPassword: LOGIN_PASS, newPassword: 'Flow-Pass-2026!' } });
      token = (await req('POST', '/auth/login', { body: { username: LOGIN_USER, password: 'Flow-Pass-2026!' } })).token;
    }
    must(token, `مفيش توكن — الدخول بـ${LOGIN_USER} فشل`);
    const acts = await req('GET', '/activities', { token });
    activityId = acts.current ?? acts.activities?.[0]?.id;
    must(activityId, 'مفيش نشاط');
    return l.mustChangePassword ? 'اتغيرت كلمة المرور' : 'دخل على طول';
  });

  await step('تجهيز قسم أساسي للترابيزات', async () => {
    let areas = await req('GET', '/dining/areas', { token });
    if (!Array.isArray(areas)) areas = areas?.areas ?? [];
    let base = areas.find((a) => a.active !== false);
    if (!base) {
      const made = await req('POST', '/dining/areas', { token, body: { name: 'الصالة' } });
      base = { id: made.id ?? made?.area?.id };
      await req('POST', `/dining/areas/${base.id}/tables-count`, { token, body: { count: 6 } });
      return 'اتعمل قسم «الصالة» بـ٦ ترابيزات';
    }
    const grid = await req('GET', '/dining/tables', { token });
    const area = grid.find((a) => a.id === base.id);
    if (!area || !area.tables.length) {
      await req('POST', `/dining/areas/${base.id}/tables-count`, { token, body: { count: 6 } });
      return 'القسم كان من غير ترابيزات، اتعملوا ٦';
    }
    return `القسم موجود بـ${area.tables.length} ترابيزة`;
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
    return 'اتضاف واتشال';
  });

  await step('تصنيف جديد ← إعادة تسمية ← حذف', async () => {
    const c = await req('POST', '/categories', { token, body: { name: 'تصنيف تمرين' } });
    const id = c.id ?? c?.category?.id;
    must(id, `التصنيف ماتعملش: ${JSON.stringify(c).slice(0, 120)}`);
    const ren = await req('PUT', `/categories/${id}`, { token, body: { name: 'تصنيف تمرين ٢' } });
    must(!ren?.message, `إعادة التسمية فشلت: ${ren?.message}`);
    must((await req('GET', '/categories', { token })).some((x) => x.id === id && x.name === 'تصنيف تمرين ٢'), 'الاسم ماتغيرش');
    await req('DELETE', `/categories/${id}`, { token });
    must(!(await req('GET', '/categories', { token })).some((x) => x.id === id), 'التصنيف لسه موجود');
    return 'اتضاف واتسمى من جديد واتشال';
  });

  let customerId = 0;
  await step('عميل جديد ← تعديل ← حذف', async () => {
    const c = await req('POST', '/parties', { token, body: { name: 'عميل تمرين', kind: 'CUSTOMER', phone: '01000000001' } });
    customerId = c.id;
    must(customerId, 'العميل ماتعملش');
    await req('PATCH', `/parties/${customerId}`, { token, body: { phone: '01000000002' } });
    const listed = (await req('GET', '/parties?kind=CUSTOMER', { token })).find((x) => x.id === customerId);
    must(listed && listed.phone === '01000000002', `التليفون ماتغيرش: ${JSON.stringify(listed).slice(0, 120)}`);
    // الأرشفة: الحساب يختفي من القوايم والاختيار، وفواتيره تفضل في التقارير
    const arch = await req('PATCH', `/parties/${customerId}`, { token, body: { active: false } });
    must(!arch?.message, `الأرشفة فشلت: ${arch?.message}`);
    must(!(await req('GET', '/parties?kind=CUSTOMER', { token })).some((x) => x.id === customerId), 'العميل لسه في القايمة بعد الأرشفة');
    return 'اتضاف واتعدل واتأرشف (اختفى من القايمة)';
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
    const catId = Array.isArray(cats) && cats[0] ? cats[0].id : undefined;
    const e = await req('POST', '/expenses', { token, body: { amountPiasters: 5000, note: 'تمرين', categoryId: catId } });
    const id = e.id ?? e?.expense?.id;
    must(id, `المصروف ماتعملش: ${JSON.stringify(e).slice(0, 160)}`);
    const listOf = async () => {
      const r = await req('GET', '/expenses', { token });
      return Array.isArray(r) ? r : (r?.rows ?? r?.expenses ?? []);
    };
    must((await listOf()).some((x) => x.id === id), 'المصروف مش في القايمة بعد ما اتضاف');
    // التعديل: المبلغ والملاحظة، وبعدها القايمة لازم تقرا الجديد
    const edited = await req('PUT', `/expenses/${id}`, { token, body: { amountPiasters: 7500, note: 'بعد التعديل' } });
    must(edited?.amountPiasters === 7500, `التعديل مرجعش المبلغ الجديد: ${JSON.stringify(edited).slice(0, 160)}`);
    const after = (await listOf()).find((x) => x.id === id);
    must(after?.amountPiasters === 7500, 'القايمة لسه بالمبلغ القديم بعد التعديل');
    must(after?.note === 'بعد التعديل', 'الملاحظة ماتعدلتش');
    await req('DELETE', `/expenses/${id}`, { token });
    must(!(await listOf()).some((x) => x.id === id), 'المصروف لسه موجود بعد الحذف');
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


  await step('طلب QR من غير تسجيل دخول', async () => {
    const { table } = await openSomeTable(token);
    const tok = await req('POST', `/dining/tables/${table.id}/token`, { token, body: {} });
    const qrToken = tok?.token ?? tok?.menuToken;
    must(qrToken, `مفيش توكن QR: ${JSON.stringify(tok).slice(0, 120)}`);
    const menu = await fetch(`${BASE}/menu/${qrToken}`).then(j);           // من غير توكن دخول
    must(menu && !menu.message, `المنيو ما فتحش من غير دخول: ${menu?.message}`);
    const items = await req('GET', '/items', { token });
    const pick = items.find((i) => i.kind === 'SOLD' && i.pricePiasters > 0);
    const order = await fetch(`${BASE}/menu/${qrToken}/order`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines: [{ itemId: pick.id, qty: 1 }], clientKey: `flow-qr-${Date.now()}` }) }).then(j);
    must(!order?.message, `الطلب من QR اترفض: ${order?.message}`);
    return `المنيو اتفتح والطلب دخل (${order.lines ?? '؟'} سطر)`;
  });

  // كروت الترابيزات: الصفحة اللي بتطبع QR، واللينك اللي جواها لازم يوصل من موبايل على الشبكة.
  // الصفحة لما تتفتح من جهاز السيرفر الـHost بيبقى localhost، ولازم الكارت ما يطلعش بيه.
  let cardOrderUrl = '';
  await step('كروت QR: كارت لكل ترابيزة بعنوان شبكة مش localhost', async () => {
    const link = await req('GET', '/dining/cards-link', { token });
    must(link?.url && String(link.url).includes('/cards?k='), `مفيش لينك كروت: ${JSON.stringify(link).slice(0, 140)}`);
    const linkUrl = new URL(link.url);
    const loop = ['localhost', '127.0.0.1', '::1'].includes(linkUrl.hostname);
    // على جهاز ليه عنوان شبكة: الكارت لازم يشاور عليه. وعلى جهاز مفيهوش شبكة خالص
    // (زي جهاز مش متوصل براوتر): الصفحة لازم تنبّه إن الكروت مش هتفتح من موبايل.
    if (link.lan === false) must(loop, `البرنامج بيقول مفيش شبكة بس العنوان ${linkUrl.hostname}`);
    else must(!loop, `لينك الكروت عنوانه مش شبكة: ${link.url}`);
    const res = await fetch(`${BASE}${linkUrl.pathname}${linkUrl.search}`);
    must(res.ok, `صفحة الكروت ما فتحتش (${res.status})`);
    const html = await res.text();
    must(html.includes('data-cards'), 'الصفحة مفيهاش بيانات الكروت');
    must(html.includes('اطبع الكروت'), 'مفيش زرار طباعة في الصفحة');
    if (link.lan === false) must(html.includes('مش على شبكة محلية'), 'مفيش تنبيه إن الجهاز مش على شبكة في صفحة الكروت');
    // مكتبة الـQR ملف ثابت جنب الكود: لو ماتنسخش مع البناء، الصفحة بتفتح والكروت بتطلع من غير QR.
    const qrjs = await fetch(`${BASE}/cards/qr.js`);
    must(qrjs.ok, `مكتبة الـQR مش على السيرفر (${qrjs.status}) — الكروت هتطلع من غير كود`);
    must((await qrjs.text()).length > 1000, 'مكتبة الـQR فاضية');
    const m = /data-cards='([\s\S]*?)'/.exec(html);
    must(m, 'بيانات الكروت مش مقروءة من الصفحة');
    const cards = JSON.parse(m[1].replace(/&#39;/g, "'"));
    must(Array.isArray(cards) && cards.length > 0, 'مفيش ولا كارت في الصفحة');
    const grid = await req('GET', '/dining/tables', { token });
    const tableCount = grid.reduce((n, a) => n + ((a.tables ?? []).length), 0);
    must(cards.length === tableCount, `عدد الكروت ${cards.length} مش عدد الترابيزات ${tableCount}`);
    for (const c of cards) {
      must(c.number && c.area, 'كارت من غير رقم ترابيزة أو قسم');
      const cu = new URL(c.orderUrl);
      if (link.lan !== false) must(!['localhost', '127.0.0.1', '::1'].includes(cu.hostname), `QR الترابيزة ${c.number} عنوانه ${cu.hostname}`);
      must(cu.pathname.startsWith('/m/'), `QR الترابيزة ${c.number} مش على /m/: ${c.orderUrl}`);
    }
    cardOrderUrl = cards[0].orderUrl;
    return `${cards.length} كارت، أول عنوان ${new URL(cardOrderUrl).host}${link.lan === false ? ' (الجهاز مش على شبكة — الصفحة بتنبه)' : ''}`;
  });

  await step('QR الكارت بيفتح منيو الترابيزة من غير دخول', async () => {
    must(cardOrderUrl, 'مفيش لينك كارت من الخطوة اللي قبلها');
    const path = new URL(cardOrderUrl).pathname;
    const res = await fetch(`${BASE}${path}`);            // من غير توكن دخول
    must(res.ok, `منيو الكارت ما فتحتش (${res.status})`);
    const html = await res.text();
    must(html.includes('المنيو'), 'الصفحة اللي فتحت مش صفحة منيو');
    return `فتح ${path} من غير توكن`;
  });

  await step('صورة الصنف والاسم الإنجليزي بيوصلوا لمنيو العميل', async () => {
    must(cardOrderUrl, 'مفيش توكن ترابيزة من خطوة الكروت');
    const menuToken = new URL(cardOrderUrl).pathname.split('/').pop();
    // صنف مؤقت: بنجرّب المسار كامل وبعدين بنوقفه، عشان ما نوسخش قايمة المحل باسم ولا صورة تجريبية
    const made = await req('POST', '/items', { token, body: { name: 'صنف تجربة الصورة', nameEn: 'Photo test item', pricePiasters: 100, unitType: 'PIECE', kind: 'SOLD' } });
    const id = made?.id;
    must(id, `الصنف المؤقت ماتعملش: ${JSON.stringify(made).slice(0, 140)}`);
    // أصغر PNG صالح (1×1): السيرفر بيرفض أي حاجة مش PNG/JPG
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await req('PUT', `/items/${id}/image`, { token, body: { data: png } });
    const menu = await fetch(`${BASE}/menu/${menuToken}`).then(j);
    const inMenu = (menu.groups ?? []).flatMap((g) => g.items ?? []).find((x) => x.id === id);
    must(inMenu, 'الصنف المؤقت مش في منيو العميل');
    must(inMenu.imageV, 'صورة الصنف مش واصلة للمنيو (imageV فاضي)');
    must(inMenu.nameEn === 'Photo test item', `الاسم الإنجليزي مش واصل (${inMenu.nameEn})`);
    const img = await fetch(`${BASE}/menu/${menuToken}/image/${id}`);
    must(img.ok, `صورة المنيو مش بتترجع (${img.status})`);
    must(String(img.headers.get('content-type') ?? '').startsWith('image/'), `نوع الصورة غلط (${img.headers.get('content-type')})`);
    // نقفل الصنف المؤقت: ميفضلش في منيو المحل
    await req('PUT', `/items/${id}`, { token, body: { name: 'صنف تجربة الصورة', pricePiasters: 100, unitType: 'PIECE', active: false } });
    const after = await fetch(`${BASE}/menu/${menuToken}`).then(j);
    must(!(after.groups ?? []).flatMap((g) => g.items ?? []).some((x) => x.id === id), 'الصنف المؤقت فضل في المنيو بعد إيقافه');
    return `الصنف المؤقت اتشاف بصورة واسم إنجليزي، وبعدين اتوقف (${img.headers.get('content-type')})`;
  });

  await step('تذكرة لعب كصنف ← تقرير التذاكر', async () => {
    const items = await req('GET', '/items', { token });
    const ticket = items.find((i) => i.kind === 'PLAY_TICKET');
    must(ticket, 'مفيش صنف تذكرة لعب');
    await req('POST', '/stock/receive', { token, body: { itemId: ticket.id, qty: 5 } });
    const sale = await req('POST', '/sales', { token, body: { lines: [{ itemId: ticket.id, qty: 1 }], cashPiasters: ticket.pricePiasters || 1000 } });
    must(sale?.number, `بيع التذكرة فشل: ${JSON.stringify(sale).slice(0, 140)}`);
    const report = await req('GET', '/reports/play-tickets', { token });
    const rows = Array.isArray(report) ? report : (report?.rows ?? report?.items ?? []);
    must(rows.length > 0, `تقرير التذاكر فاضي: ${JSON.stringify(report).slice(0, 160)}`);
    return `اتبيعت تذكرة (فاتورة ${sale.number}) وظهرت في التقرير`;
  });

  await step('صنف بوصفة: الإرسال للمطبخ بيخصم الخامة', async () => {
    const items = await req('GET', '/items', { token });
    const sold = items.filter((i) => i.kind === 'SOLD' && i.pricePiasters > 0);
    let target = null, recipe = null;
    for (const it of sold) {
      const r = await req('GET', `/items/${it.id}/recipe`, { token });
      if (Array.isArray(r?.parts) && r.parts.length) { target = it; recipe = r; break; }
    }
    must(target, 'مفيش صنف بوصفة');
    const comp = recipe.parts[0];
    const compId = comp.componentId ?? comp.component?.id;
    const before = (await req('GET', '/items', { token })).find((i) => i.id === compId)?.stock ?? 0;
    await req('POST', '/stock/receive', { token, body: { itemId: target.id, qty: 5 } });
    const { sessionId: sid } = await openSomeTable(token);
    await req('POST', `/dining/sessions/${sid}/lines`, { token, body: { lines: [{ itemId: target.id, qty: 1 }] } });
    await req('POST', `/dining/sessions/${sid}/send`, { token, body: {} });
    const after = (await req('GET', '/items', { token })).find((i) => i.id === compId)?.stock ?? 0;
    must(after < before, `الخامة ماتخصمتش (${before} → ${after})`);
    await req('POST', `/dining/sessions/${sid}/cancel`, { token, body: { reason: 'تمرين' } });
    return `«${target.name}» خصم ${before - after} من «${comp.component?.name ?? compId}»`;
  });

  await step('تعديل وصفة: الاسم والمحطة ووقت التحضير من غير باقي الحقول', async () => {
    const items = await req('GET', '/items', { token });
    const target = items.find((i) => i.kind === 'SOLD' && i.pricePiasters > 0);
    must(target, 'مفيش صنف بيتباع');
    const r = await req('PUT', `/items/${target.id}`, { token, body: { name: target.name, station: target.station ?? 'NONE', prepMinutes: 3 } });
    must(!r?.message, `تعديل الوصفة اترفض: ${r?.message}`);
    must(r.prepMinutes === 3, `وقت التحضير ماتحفظش (${r.prepMinutes})`);
    must(r.pricePiasters === target.pricePiasters, 'السعر اتغير من غير ما نطلبه');
    return `«${target.name}»: وقت التحضير ${r.prepMinutes} دقيقة والسعر زي ما هو`;
  });

  await step('وصفة جديدة تعمل الصنف والوصفة مع بعض', async () => {
    const rawItems = (await req('GET', '/items', { token })).filter((i) => i.kind === 'RAW' && (i.stock ?? 0) > 0);
    must(rawItems.length >= 1, 'مفيش خامة فيها رصيد');
    const name = `طبق تمرين ${Date.now() % 100000}`;
    const made = await req('POST', '/items', { token, body: { name, pricePiasters: 4500, station: 'KITCHEN', prepMinutes: 7, kind: 'SOLD' } });
    must(made?.id, `الصنف الجديد ماتعملش: ${JSON.stringify(made).slice(0, 160)}`);
    const saved = await req('PUT', `/items/${made.id}/recipe`, { token, body: { parts: [{ componentId: rawItems[0].id, qtyPerUnit: 2 }] } });
    must(!saved?.message, `الوصفة ماتحفظتش: ${saved?.message}`);
    const got = await req('GET', `/items/${made.id}/recipe`, { token });
    must((got?.parts ?? []).length === 1, 'الوصفة الجديدة مش موجودة');
    await req('PUT', `/items/${made.id}`, { token, body: { active: false } });
    return `«${name}» اتعمل بوصفة من ${rawItems[0].name}`;
  });

  await step('تسجيل هالك من المخزون', async () => {
    const items = await req('GET', '/items', { token });
    const raw = items.find((i) => i.kind === 'RAW' && (i.stock ?? 0) > 10);
    must(raw, 'مفيش خامة فيها رصيد');
    const before = raw.stock;
    const w = await req('POST', '/stock/waste', { token, body: { itemId: raw.id, qty: 1, reason: 'تمرين' } });
    must(!w?.message, `الهالك اترفض: ${w?.message}`);
    const after = (await req('GET', '/items', { token })).find((i) => i.id === raw.id).stock;
    must(after < before, `الرصيد ماتغيرش (${before} → ${after})`);
    return `${before} → ${after}`;
  });

  // إلغاء صنف بعد ما اتصرف للمطبخ = هالك (مش رجوع مخزون)، ولازم سبب
  await step('إلغاء صنف بعد التصريف يسجّل هالك بسبب', async () => {
    const items = await req('GET', '/items', { token });
    const cooked = items.filter((i) => i.kind !== 'RAW' && i.pricePiasters > 0 && i.station === 'KITCHEN')[0];
    must(cooked, 'مفيش صنف مطبخ');
    // openSomeTable بيفتح الحساب بنفسه — مفيش فتح تاني
    const { sessionId: sid } = await openSomeTable(token);
    await req('POST', `/dining/sessions/${sid}/lines`, { token, body: { lines: [{ itemId: cooked.id, qty: 1 }] } });
    await req('POST', `/dining/sessions/${sid}/send`, { token, body: {} });
    const bill = await req('GET', `/dining/sessions/${sid}`, { token });
    const allLines = [
      ...((bill.rounds ?? []).flatMap((r) => r.lines ?? [])),
      ...((bill.lines ?? [])),
    ];
    const lineId = allLines.find((l) => l.status === 'SENT')?.id ?? allLines[0]?.id;
    must(lineId, `مفيش سطر في الحساب: ${Object.keys(bill ?? {}).join(',')}`);
    // المحطة بتبدأ التحضير الأول — بعد كده الإلغاء هالك (قبل البدء المواد بترجع للمخزن)
    const tickets = await req('GET', '/kitchen/tickets?station=KITCHEN', { token });
    const mine = (Array.isArray(tickets) ? tickets : []).find((t) => t.sessionId === sid) ?? tickets[0];
    if (mine) await req('POST', `/kitchen/tickets/${mine.id}/start`, { token, body: {} });
    const noReason = await req('POST', `/dining/lines/${lineId}/cancel`, { token, body: {} });
    must(noReason?.message, 'الإلغاء عدّى من غير سبب');
    const ok = await req('POST', `/dining/lines/${lineId}/cancel`, { token, body: { reason: 'العميل غيّر رأيه' } });
    must(!ok?.message, `الإلغاء بالسبب اترفض: ${ok?.message}`);
    const waste = await req('GET', '/reports/waste', { token });
    must((waste?.count ?? 0) > 0, 'تقرير الهالك فاضي بعد الإلغاء');
    const row = (waste.rows ?? []).find((r) => `${r.reason}`.includes('العميل غيّر رأيه'));
    must(row, 'الهالك مش مسجل بسبب الإلغاء');
    return `${waste.count} سطر هالك، السبب «${row.reason}»`;
  });

  // تحويل الترابيزة كلها لترابيزة تانية
  await step('تحويل الترابيزة كلها لترابيزة تانية', async () => {
    const { table, sessionId } = await openSomeTable(token);
    const grid = await req('GET', '/dining/tables', { token });
    const free = grid.flatMap((a) => a.tables.map((t) => ({ ...t }))).find((t) => !t.busy && t.id !== table.id);
    must(free, 'مفيش ترابيزة فاضية للتحويل');
    const moved = await req('POST', `/dining/sessions/${sessionId}/transfer`, { token, body: { toTableId: free.id } });
    must(!moved?.message, `التحويل اترفض: ${moved?.message}`);
    const after = await req('GET', '/dining/tables', { token });
    const old = after.flatMap((a) => a.tables).find((t) => t.id === table.id);
    const neu = after.flatMap((a) => a.tables).find((t) => t.id === free.id);
    must(!old.busy && neu.busy, `الترابيزات ما اتبدلتش (قديمة ${old.busy} / جديدة ${neu.busy})`);
    return `من ${moved.from} إلى ${moved.to}`;
  });

  await step('جرد: مسودة ← عدّ ← فروق', async () => {
    const st = await req('POST', '/stocktakes', { token, body: { note: 'تمرين' } });
    const number = st?.number ?? st?.id;
    must(number, `مسودة الجرد ماتعملتش: ${JSON.stringify(st).slice(0, 140)}`);
    const items = await req('GET', '/items', { token });
    const raw = items.find((i) => i.kind === 'RAW');
    await req('POST', `/stocktakes/${number}/lines`, { token, body: { itemId: raw.id, countedQty: (raw.stock ?? 0) + 3 } });
    const detail = await req('GET', `/stocktakes/${number}`, { token });
    const line = (detail?.lines ?? []).find((l) => (l.itemId ?? l.item?.id) === raw.id);
    must(line, 'السطر مش في مسودة الجرد');
    must(`${line.countedQty}` === `${(raw.stock ?? 0) + 3}`, `المعدود اتسجل غلط: ${line.countedQty}`);
    return `مسودة ${number} فيها سطر معدود`;
  });

  await step('الوردية: ملخص بعد البيع', async () => {
    const sum = await req('GET', '/shift/summary', { token });
    must(sum && typeof sum === 'object' && !sum.message, 'مفيش ملخص وردية');
    return `الملخص رجع (${JSON.stringify(sum).length} حرف)`;
  });

  await step('قفل الوردية: المتوقع = المعدود والخزنة اتزودت', async () => {
    const sum = await req('GET', '/shift/summary', { token });
    must(sum && !sum.message, 'مفيش ملخص وردية');
    const expected = sum.expectedPiasters ?? sum.expected ?? 0;
    const accBefore = (await req('GET', '/accounts', { token }))?.accounts ?? [];
    const safeBefore = accBefore.find((a) => a.type === 'SAFE')?.balancePiasters ?? 0;
    const closed = await req('POST', '/shift/close', { token, body: { countedPiasters: expected, confirmOpenTables: true } });
    must(!closed?.message, `قفل الوردية اترفض: ${closed?.message}`);
    must(closed.countedPiasters === closed.expectedPiasters, `الفرق مش صفر (${closed.countedPiasters} / ${closed.expectedPiasters})`);
    const accAfter = (await req('GET', '/accounts', { token }))?.accounts ?? [];
    const safeAfter = accAfter.find((a) => a.type === 'SAFE')?.balancePiasters ?? 0;
    must(safeAfter >= safeBefore, `الخزنة نقصت (${safeBefore} → ${safeAfter})`);
    return `متوقع ${(closed.expectedPiasters / 100).toFixed(2)} = معدود، الخزنة ${(safeBefore / 100).toFixed(2)} → ${(safeAfter / 100).toFixed(2)}`;
  });

  await step('نسخة احتياطية ← استرجاع والأرقام هي هي', async () => {
    const before = await req('GET', '/reports/stock-value', { token });
    const accBefore = (await req('GET', '/accounts', { token }))?.accounts ?? [];
    const salesBefore = (await req('GET', '/sales', { token }))?.length ?? 0;
    const made = await req('POST', '/backup/now', { token, body: {} });
    must(made?.file, `النسخة ماتعملتش: ${JSON.stringify(made).slice(0, 160)}`);
    const file = await req('GET', `/backup/file/${encodeURIComponent(made.file)}`, { token });
    must(file?.data, 'ملف النسخة فاضي');
    const imp = await req('POST', '/backup/import', { token, body: { data: file.data } });
    must(imp?.file, `الاستيراد رفض: ${JSON.stringify(imp).slice(0, 160)}`);
    const res = await req('POST', '/backup/restore', { token, body: { file: imp.file } });
    must(!res?.message, `الاسترجاع رفض: ${res?.message}`);
    const after = await req('GET', '/reports/stock-value', { token });
    must(after.stockValueAtCostPiasters === before.stockValueAtCostPiasters, `قيمة المخزون اتغيرت (${before.stockValueAtCostPiasters} → ${after.stockValueAtCostPiasters})`);
    const accAfter = (await req('GET', '/accounts', { token }))?.accounts ?? [];
    must(accAfter.length === accBefore.length, 'عدد الحسابات اتغير');
    for (const a of accBefore) {
      const b = accAfter.find((x) => x.id === a.id);
      must(b && b.balancePiasters === a.balancePiasters, `رصيد «${a.name}» اتغير`);
    }
    const salesAfter = (await req('GET', '/sales', { token }))?.length ?? 0;
    must(salesAfter === salesBefore, `عدد الفواتير اتغير (${salesBefore} → ${salesAfter})`);
    return `المخزون ${(after.stockValueAtCostPiasters / 100).toFixed(2)} والفواتير ${salesAfter} والحسابات زي ما هي`;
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
