#!/usr/bin/env node
/**
 * بيبني محل تجريبي كامل على سيرفر شغّال (أصناف جاهزة + مخزون + مشتريات + مبيعات أيام فاتت +
 * ورديات مقفولة + ترابيزات وطلبات مطبخ بحالات مختلفة + خزنة وبنك)، وبعدين بينزّل ملف
 * نسخة احتياطية (almarwa-a1-....json.gz) بالبيانات دي.
 *
 *   DEMO_BASE=http://localhost:3270 DEMO_USER=admin DEMO_PASS='Flow-Pass-2026!' node tools/demo-shop.mjs
 *
 * الملف اللي بيطلع هو اللي صاحب المحل بيرجّعه من شاشة «نسخة احتياطية ← استيراد ملف».
 * كل التواريخ بتتحوّل لأيام فاتت في الآخر (مفيش حاجة في المستقبل: حارس ساعة الترخيص بيفصل لو فيه).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.DEMO_BASE ?? 'http://localhost:3270').replace(/\/$/, '');
const USER = process.env.DEMO_USER ?? 'admin';
const PASS = process.env.DEMO_PASS ?? 'admin1234';
const NEWPASS = process.env.DEMO_NEWPASS ?? 'Demo-Pass-2026!';
const OUT = process.env.DEMO_OUT ?? join(here, '..', 'demo-out');
mkdirSync(OUT, { recursive: true });

let token = '', activityId = 0;
const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const req = (method, path, body) => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(token && activityId ? { 'x-activity': String(activityId) } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(j);
const must = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pi = (n) => Math.round(n * 100);

async function login() {
  const l = await req('POST', '/auth/login', { username: USER, password: PASS });
  token = l.token;
  must(token, `الدخول فشل: ${JSON.stringify(l).slice(0, 200)}`);
  if (l.mustChangePassword) {
    await req('POST', '/auth/change-password', { oldPassword: PASS, newPassword: NEWPASS });
    token = (await req('POST', '/auth/login', { username: USER, password: NEWPASS })).token;
    must(token, 'الدخول بعد تغيير كلمة المرور فشل');
  }
  const acts = await req('GET', '/activities');
  activityId = acts.current ?? acts.activities?.[0]?.id;
  must(activityId, 'مفيش نشاط');
}

// ---------------- نافذة الزمن لكل يوم (عشان نأخّر التواريخ في الآخر) ----------------
const windows = [];   // {from, to, dayBack}
let win = null;
const startWindow = (dayBack) => { win = { from: Date.now(), to: 0, dayBack }; windows.push(win); };
const endWindow = () => { if (win) win.to = Date.now(); win = null; };

async function main() {
  await login();
  console.log('دخلنا، النشاط', activityId);

  // ١) إعدادات المحل
  await req('PUT', '/settings', {
    shopName: 'المروه للمطاعم والكافيهات', shopAddress: 'شارع الجمهورية — ملوي، المنيا', shopPhone: '0862600000',
    receiptFooter: 'شكراً لزيارتكم — المروه للمطاعم والكافيهات', prepMinutesKitchen: '20', prepMinutesDrinks: '10',
    servicePct: '0', vatRegistered: '0', shiftCloseDeposits: '1', qrDupWindowSec: '120',
  });

  // ٢) الأقسام والترابيزات
  const areas = [];
  for (const [name, count] of [['الصالة', 10], ['الروف', 6], ['التراس', 4]]) {
    const a = await req('POST', '/dining/areas', { name });
    const id = a.id ?? a?.area?.id;
    must(id, `القسم ${name} ماتعملش: ${JSON.stringify(a).slice(0, 160)}`);
    await req('POST', `/dining/areas/${id}/tables-count`, { count });
    areas.push({ id, name, count });
  }
  console.log('الأقسام:', areas.map((a) => `${a.name} (${a.count})`).join(' / '));

  // ٣) المستخدمين والصلاحيات
  // البرنامج مالوش دور «كابتن» أو «مطبخ» منفصل: الكابتن = كاشير بصلاحية التسليم،
  // والمطبخ شاشة على الترابيزة من غير تسجيل دخول. أمين المخزن والمحاسب صلاحيات جاهزة.
  const users = [
    ['cashier', 'كاشير الصالة', 'CASHIER', ['sell', 'return', 'dining_order', 'dining_serve']],
    ['captain', 'كابتن الصالة', 'CASHIER', ['dining_order', 'dining_serve']],
    ['storekeeper', 'أمين المخزن', 'CASHIER', ['items_edit', 'stock_manage', 'stock_receive', 'stock_count', 'stock_writeoff', 'purchase', 'cost']],
    ['accountant', 'محاسب', 'CASHIER', ['reports', 'cost', 'shifts_all']],
  ];
  for (const [u, fullName, role, perms] of users) {
    const made = await req('POST', '/users', { username: u, password: 'Shop-Staff-2026!', fullName, role, perms });
    if (made?.message) console.log(`  مستخدم ${u}: ${made.message}`);
  }
  console.log('المستخدمين:', users.map((u) => u[1]).join(' / '));

  // ٤) عملاء وموردين
  const customers = [];
  for (const [name, phone] of [['أ. محمود عبد الرحمن', '01001234567'], ['أ. سارة إبراهيم', '01112345678'], ['شركة النور للاجتماعات', '01223456789']]) {
    const p = await req('POST', '/parties', { name, kind: 'CUSTOMER', phone });
    if (p?.id) customers.push(p.id);
  }
  const suppliers = [];
  for (const [name, phone] of [['مورد الخضار — الحاج سيد', '01099887766'], ['مورد اللحوم — شركة الوادي', '01188776655'], ['مورد المشروبات — النيل', '01277665544'], ['مورد التغليف — باك مصر', '01566554433']]) {
    const p = await req('POST', '/parties', { name, kind: 'SUPPLIER', phone });
    if (p?.id) suppliers.push(p.id);
  }
  console.log('عملاء', customers.length, 'موردين', suppliers.length);

  // ٥) الخزنة والبنك
  let accounts = (await req('GET', '/accounts'))?.accounts ?? [];
  if (!accounts.some((a) => a.type === 'SAFE')) await req('POST', '/accounts', { type: 'SAFE', name: 'خزنة المحل' });
  if (!accounts.some((a) => a.type === 'BANK')) await req('POST', '/accounts', { type: 'BANK', name: 'البنك' });
  accounts = (await req('GET', '/accounts'))?.accounts ?? [];
  const safe = accounts.find((a) => a.type === 'SAFE'), bank = accounts.find((a) => a.type === 'BANK');
  must(safe && bank, `الخزنة/البنك مش موجودين: ${JSON.stringify(accounts).slice(0, 200)}`);
  await req('PUT', '/settings', { shiftCloseSafeId: String(safe.id), shiftCloseBankId: String(bank.id) });

  // ٦) الأصناف: البيع والمواد الخام
  const items = await req('GET', '/items');
  const sold = items.filter((i) => i.kind === 'SOLD' && i.active !== false && i.pricePiasters > 0);
  const raw = items.filter((i) => i.kind === 'RAW' && i.active !== false);
  must(sold.length >= 20, `الأصناف الجاهزة مش متحمّلة (${sold.length} صنف بيع)`);
  must(raw.length >= 8, `المواد الخام ناقصة (${raw.length})`);
  console.log('أصناف بيع', sold.length, '— مواد خام', raw.length);

  // مخزون افتتاحي للمواد الخام
  for (const r of raw) {
    const qty = r.unitType === 'WEIGHT' ? 40000 : 60;      // جرام للموزون / قطعة
    await req('POST', '/stock/receive', { itemId: r.id, qty, costPiasters: r.costPiasters || 500 });
  }
  console.log('مخزون افتتاحي لـ', raw.length, 'مادة خام');

  const pick = (i) => sold[i % sold.length];
  const rnd = (n) => Math.floor(Math.random() * n);

  // ---------------- يوم شغل: وردية ← مبيعات ← (مصروف نقدي) ← قفل ----------------
  async function day(dayBack, plan) {
    startWindow(dayBack);
    const shift = await req('POST', '/shift/open', { floatPiasters: pi(plan.float) });
    must(!shift?.message, `فتح الوردية رفض: ${shift?.message}`);
    let cash = 0, card = 0;
    for (let i = 0; i < plan.sales.length; i++) {
      const spec = plan.sales[i];
      const picked = spec.lines.map(([idx, qty]) => ({ item: pick(idx), qty }));
      const lines = picked.map((x) => ({ itemId: x.item.id, qty: x.qty }));
      // الدفع لازم يساوي الإجمالي بالحرف: بنحسبه من أسعار الأصناف نفسها
      const total = picked.reduce((n, x) => n + x.item.pricePiasters * x.qty, 0);
      const pay = spec.pay ?? 'cash';
      const cashPi = pay === 'card' ? 0 : pay === 'split' ? Math.round(total / 2) : total;
      const cardPi = total - cashPi;
      const sale = await req('POST', '/sales', { lines, cashPiasters: cashPi, cardPiasters: cardPi, clientKey: `demo-${dayBack}-${i}` });
      must(sale?.number, `فاتورة ${i + 1} في يوم ${dayBack} ماتعملتش: ${JSON.stringify(sale).slice(0, 200)}`);
      cash += cashPi; card += cardPi;
      await sleep(30);
    }
    for (const out of plan.out ?? []) await req('POST', '/shift/drawer', { kind: 'OUT', amountPiasters: pi(out.amount), reason: out.reason });
    const summary = await req('GET', '/shift/summary');
    // العدّ = اللي المفروض يكون في الدرج (العهدة + النقدي - المسحوب) عشان الفرق صفر
    const counted = pi(plan.float) + cash - pi((plan.out ?? []).reduce((n, o) => n + o.amount, 0));
    const closed = await req('POST', '/shift/close', { countedPiasters: counted });
    must(!closed?.message, `قفل الوردية رفض: ${closed?.message}`);
    endWindow();
    console.log(`  يوم -${dayBack}: ${plan.sales.length} فاتورة، نقدي ${(cash / 100).toFixed(2)}، كارت ${(card / 100).toFixed(2)}، عدّ ${(counted / 100).toFixed(2)}`);
    return { shift, cash, card, counted };
  }

  // مشتريات: بضاعة من الموردين (بعضها مدفوع من الخزنة وبعضها على الحساب)
  async function purchase(dayBack, supplierId, lines, paid, paySource, accountId) {
    // من غير مبلغ مدفوع: البرنامج بيعتبر الفاتورة مدفوعة بالكامل (خارج الدرج)
    const body = { lines, paySource, supplierId };
    if (paySource === 'ACCOUNT') { body.paidFromAccountId = accountId; body.paidPiasters = paid; }
    if (paySource === 'CREDIT') body.paidPiasters = 0;
    const p = await req('POST', '/purchases', body);
    must(p?.number ?? p?.id, `فاتورة شراء رفضت: ${JSON.stringify(p).slice(0, 220)}`);
    return p;
  }

  const rawCost = (r) => (r.costPiasters && r.costPiasters > 0 ? r.costPiasters : 500);

  // ---------------- أربعة أيام شغل ----------------
  const d1 = await day(4, { float: 500, sales: [{ lines: [[0, 1], [12, 1]], pay: 'cash' }, { lines: [[3, 2]], pay: 'cash' }, { lines: [[20, 1], [30, 1]], pay: 'cash' }, { lines: [[41, 1]], pay: 'cash' }, { lines: [[50, 2], [55, 1]], pay: 'cash' }] });

  // مشتريات اليوم الأول (مدفوعة من الخزنة)
  const buy1 = await purchase(4, suppliers[0], [{ itemId: raw[0].id, qty: raw[0].unitType === 'WEIGHT' ? 20000 : 30, costPiasters: rawCost(raw[0]) }], 0, 'OUTSIDE');

  const d2 = await day(3, { float: 500, sales: [{ lines: [[1, 1], [4, 1]], pay: 'cash' }, { lines: [[21, 1]], pay: 'cash' }, { lines: [[31, 2], [40, 1]], pay: 'cash' }, { lines: [[60, 1]], pay: 'cash' }, { lines: [[10, 1], [11, 1]], pay: 'cash' }, { lines: [[44, 1], [45, 1]], pay: 'cash' }], out: [{ amount: 35, reason: 'مشتريات نقدية — خضار من السوق' }] });
  const buy2 = await purchase(3, suppliers[1], [{ itemId: raw[1].id, qty: raw[1].unitType === 'WEIGHT' ? 15000 : 20, costPiasters: rawCost(raw[1]) }], 500, 'ACCOUNT', safe.id);

  // تحويل من الخزنة للبنك (إيداع)
  await req('POST', '/accounts/transfer', { fromAccountId: safe.id, toAccountId: bank.id, amountPiasters: pi(1500), reason: 'إيداع تحصيل يومين' });

  const d3 = await day(2, { float: 600, sales: [{ lines: [[2, 1], [13, 1]], pay: 'cash' }, { lines: [[22, 1], [23, 1]], pay: 'cash' }, { lines: [[32, 1], [33, 1], [51, 1]], pay: 'cash' }, { lines: [[42, 1]], pay: 'cash' }, { lines: [[5, 1], [6, 1]], pay: 'cash' }, { lines: [[52, 2]], pay: 'cash' }, { lines: [[14, 1], [15, 1]], pay: 'cash' }, { lines: [[61, 1]], pay: 'cash' }], out: [{ amount: 120, reason: 'مصروف نظافة' }] });
  const buy3 = await purchase(2, suppliers[2], [{ itemId: raw[2].id, qty: raw[2].unitType === 'WEIGHT' ? 10000 : 24, costPiasters: rawCost(raw[2]) }], 0, 'OUTSIDE');

  const d4 = await day(1, { float: 600, sales: [{ lines: [[7, 1], [16, 1]], pay: 'cash' }, { lines: [[24, 1]], pay: 'cash' }, { lines: [[34, 1], [35, 1]], pay: 'cash' }, { lines: [[43, 1]], pay: 'cash' }, { lines: [[53, 1], [54, 1]], pay: 'cash' }, { lines: [[62, 1], [63, 1]], pay: 'cash' }, { lines: [[17, 1]], pay: 'cash' }] });
  const buy4 = await purchase(1, suppliers[3], [{ itemId: raw[3].id, qty: raw[3].unitType === 'WEIGHT' ? 8000 : 40, costPiasters: rawCost(raw[3]) }], 0, 'OUTSIDE');

  // ---------------- رصيد يغطي يوم شغل: كل صنف عليه كمية وتكلفة ----------------
  // كل صنف (خام أو جاهز للبيع) لازم يكون له رصيد فعلي أكبر من صفر وتكلفة أكبر من صفر،
  // والخامات تكفي يوم شغل كامل مش شوية جرامات.
  const nowItems = await req('GET', '/items');
  let topped = 0;
  for (const it of nowItems) {
    if (it.active === false) continue;
    if (it.kind === 'RAW') {
      const target = it.unitType === 'WEIGHT' ? 25000 : 150;
      if (it.stock < target) {
        await req('POST', '/stock/receive', { itemId: it.id, qty: target - it.stock, ...(it.costPiasters > 0 ? { costPiasters: it.costPiasters } : {}) });
        topped++;
      }
    } else if (it.stock < 12) {
      const cost = it.costPiasters > 0 ? it.costPiasters : Math.max(100, Math.round(it.pricePiasters / 2));
      await req('POST', '/stock/receive', { itemId: it.id, qty: 12 - it.stock, costPiasters: cost });
      topped++;
    }
  }
  const after = await req('GET', '/items');
  const stillZero = after.filter((i) => i.active !== false && (i.stock <= 0 || i.costPiasters <= 0));
  must(stillZero.length === 0, `أصناف لسه رصيدها أو تكلفتها صفر: ${stillZero.map((i) => i.name).join(', ')}`);
  console.log('رصيد اتظبط لـ', topped, 'صنف — كل الأصناف عليها كمية وتكلفة');

  // ---------------- طلبات مفتوحة على الترابيزات + حالات المطبخ ----------------
  startWindow(0);
  const grid = await req('GET', '/dining/tables');
  const freeTables = grid.flatMap((a) => a.tables.map((t) => ({ ...t, areaName: a.name }))).filter((t) => !t.busy);
  const kitchenItems = sold.filter((i) => i.station === 'KITCHEN');
  const drinkItems = sold.filter((i) => i.station && i.station !== 'KITCHEN');
  const openPlan = [
    { table: freeTables[0], guests: 3, lines: [kitchenItems[0] ?? sold[0], kitchenItems[1] ?? sold[1], drinkItems[0] ?? sold[2]], state: 'NEW' },
    { table: freeTables[1], guests: 2, lines: [kitchenItems[2] ?? sold[3], drinkItems[1] ?? sold[4]], state: 'PREPARING' },
    { table: freeTables[2], guests: 4, lines: [kitchenItems[3] ?? sold[5], kitchenItems[4] ?? sold[6], drinkItems[2] ?? sold[7]], state: 'READY' },
  ];
  for (const p of openPlan) {
    must(p.table, 'مفيش ترابيزة فاضية');
    const opened = await req('POST', `/dining/tables/${p.table.id}/open`, { guests: p.guests });
    const sid = opened?.id ?? opened?.session?.id;
    must(sid, `حساب الترابيزة ${p.table.number} ماتفتحش`);
    await req('POST', `/dining/sessions/${sid}/lines`, { lines: p.lines.map((i) => ({ itemId: i.id, qty: 1 })) });
    await req('POST', `/dining/sessions/${sid}/send`, {});
    const tickets = await req('GET', '/kitchen/tickets?station=KITCHEN');
    const mine = (Array.isArray(tickets) ? tickets : []).filter((t) => t.tableNumber == p.table.number && t.status !== 'SERVED').pop();
    must(mine, `تذكرة الترابيزة ${p.table.number} مش في المطبخ`);
    if (p.state === 'PREPARING') await req('POST', `/kitchen/tickets/${mine.id}/start`, {});
    if (p.state === 'READY') { await req('POST', `/kitchen/tickets/${mine.id}/start`, {}); await req('POST', `/kitchen/tickets/${mine.id}/ready`, {}); }
  }
  endWindow();
  console.log('طلبات مفتوحة على ٣ ترابيزات (جديد/شغال/جاهز)');

  // ---------------- نسخة احتياطية ----------------
  const made = await req('POST', '/backup/now', {});
  must(made?.file, `النسخة الاحتياطية ماتعملتش: ${JSON.stringify(made).slice(0, 200)}`);
  const file = await req('GET', `/backup/file/${encodeURIComponent(made.file)}`);
  const buf = Buffer.from(file.data, 'base64');
  const snap = JSON.parse(gunzipSync(buf).toString());

  // ---------------- تأخير التواريخ: مفيش أي تاريخ في المستقبل ----------------
  // كل يوم شغل بيبدأ بوردية، فالوردية هي علامة اليوم: أي صف بعد وردية بينتمي ليومها.
  // (التوقيتات كلها بتتولد في ثواني، فالمقارنة بالوردية أضمن من نافذة زمنية.)
  const DAY = 86400000;
  const dateFields = ['at', 'openedAt', 'closedAt', 'returnedAt', 'createdAt', 'updatedAt', 'voidedAt', 'priceChangedAt', 'postedAt', 'sentAt', 'startedAt', 'readyAt', 'servedAt', 'cancelledAt', 'paidAt', 'dueAt', 'dueDate', 'firstDueAt'];
  const shifts = (snap.data.Shift ?? []).slice().sort((a, b) => new Date(a.openedAt) - new Date(b.openedAt));
  must(shifts.length === 4, `عدد الورديات ${shifts.length} مش ٤`);
  const anchorHour = (back) => { const d = new Date(); d.setHours(12, 30, 0, 0); return d.getTime() - back * DAY; };
  const anchors = shifts.map((sh, i) => ({ at: new Date(sh.openedAt).getTime(), close: sh.closedAt ? new Date(sh.closedAt).getTime() : null, dayBack: 4 - i }));
  const lastClose = anchors[anchors.length - 1].close ?? anchors[anchors.length - 1].at;
  const STRETCH = 1200;          // ثانية في التوليد = ٢٠ دقيقة في الملف، عشان المبيعات تتوزّع على اليوم
  const stampOf = (row) => { for (const k of dateFields) if (row[k]) return new Date(row[k]).getTime(); return null; };
  let moved = 0, today = 0;
  for (const t of Object.keys(snap.data)) {
    for (const row of snap.data[t]) {
      const stamp = stampOf(row);
      if (stamp == null) continue;
      let newStamp;
      if (stamp > lastClose) {
        // اللي بعد آخر وردية = شغل النهارده (طلبات مفتوحة على الترابيزات وتذاكر المطبخ)
        newStamp = (Date.now() - 3 * 3600000) + (stamp - lastClose);
        today++;
      } else {
        const a = anchors.filter((x) => x.at <= stamp).pop();
        if (!a) continue;                 // بيانات أساسية اتعملت قبل أي وردية: تفضل زي ما هي
        // الوردية بتفتح ١٢:٣٠ الضهر، وأي حركة بعدها بتتوزّع على اليوم (الفروق × ٢٠ دقيقة)
        newStamp = anchorHour(a.dayBack) + (stamp - a.at) * STRETCH;
      }
      const delta = newStamp - stamp;
      for (const k of dateFields) if (row[k]) row[k] = new Date(new Date(row[k]).getTime() + delta).toISOString();
      moved++;
    }
  }
  // الوردية لازم تبان وردية حقيقية: من ١٢:٣٠ الضهر لحد ١١:٣٠ بالليل (مش ثانية واحدة)
  for (const sh of snap.data.Shift ?? []) {
    const open = new Date(sh.openedAt).getTime();
    const close = sh.closedAt ? new Date(sh.closedAt).getTime() : null;
    if (close != null) sh.closedAt = new Date(open + Math.max(3 * 3600000, (close - open) * STRETCH)).toISOString();
  }
  console.log('صفوف اتأخرت تواريخها:', moved, '— شغل النهارده:', today);

  // «سجل العمليات» البرنامج مش بيرجّعه من النسخة أصلاً، فمش بنحطه في الملف
  snap.data.AuditLog = [];
  // فحص: مفيش تاريخ في المستقبل
  const now = Date.now();
  const future = [];
  for (const t of Object.keys(snap.data)) for (const row of snap.data[t]) for (const k of dateFields) if (row[k] && new Date(row[k]).getTime() > now) future.push(`${t}.${k}=${row[k]}`);
  must(future.length === 0, `فيه ${future.length} تاريخ في المستقبل: ${future.slice(0, 5).join(', ')}`);

  const outName = `almarwa-a${snap.activityId}-demo-${new Date().toISOString().slice(0, 10)}.json.gz`;
  writeFileSync(join(OUT, outName), gzipSync(Buffer.from(JSON.stringify(snap))));
  console.log('الملف:', join(OUT, outName));
  const counts = Object.fromEntries(Object.entries(snap.data).map(([k, v]) => [k, v.length]).filter(([, n]) => n > 0));
  console.log(JSON.stringify(counts, null, 1));
}

main().catch((e) => { console.error('فشل:', e?.message ?? e); process.exit(1); });
