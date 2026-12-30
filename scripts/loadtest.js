/**
 * اختبار حمل لمسارات المطعم: منيو العميل، إرسال الطلب بمفتاح إرسال، شاشات المطبخ/البار،
 * شبكة الترابيزات، والتحصيل المتزامن. بيشتغل على السيرفر المحلي بعد ما يتجهّز.
 *
 * التشغيل: BASE=http://127.0.0.1:3311 node scripts/loadtest.js
 * المخرجات: /tmp/loadtest-result.json (وبيتطبع ملخص على الشاشة).
 */
const http = require('http');
const fs = require('fs');

const BASE = process.env.BASE || 'http://127.0.0.1:3311';
const agent = new http.Agent({ keepAlive: true, maxSockets: 400 });
let TOKEN = '';

function call(method, path, body, extra) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const u = new URL(BASE + path);
    const t0 = process.hrtime.bigint();
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, agent,
      headers: Object.assign({}, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        TOKEN ? { Authorization: 'Bearer ' + TOKEN, 'x-activity': process.env.ACT || '1' } : {}, extra || {}),
    }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        let json = null; try { json = JSON.parse(buf); } catch { /* مش JSON */ }
        resolve({ status: res.statusCode, ms, json, text: buf });
      });
    });
    req.on('error', (e) => resolve({ status: 0, ms: Number(process.hrtime.bigint() - t0) / 1e6, error: e.code || e.message }));
    if (data) req.write(data);
    req.end();
  });
}

const pct = (arr, p) => { if (!arr.length) return 0; const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))]; };
const avg = (arr) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);
const r1 = (n) => Math.round(n * 10) / 10;

/** مستوى حمل واحد: عدد ثابت من العمال بيلفوا لمدة محددة، وكل عامل بينفّذ المهمة مرة ورا مرة. */
async function level(name, concurrency, seconds, task) {
  const lat = [], statuses = {}, started = Date.now();
  let done = 0;
  const worker = async (id) => {
    while (Date.now() - started < seconds * 1000) {
      const res = await task(id, done++);
      lat.push(res.ms);
      const k = res.status === 0 ? 'error' : String(res.status);
      statuses[k] = (statuses[k] || 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
  const wall = (Date.now() - started) / 1000;
  return { name, concurrency, seconds: r1(wall), requests: lat.length, rps: r1(lat.length / wall),
    avgMs: r1(avg(lat)), p50Ms: r1(pct(lat, 50)), p95Ms: r1(pct(lat, 95)), p99Ms: r1(pct(lat, 99)), maxMs: r1(Math.max(...lat, 0)), statuses };
}

(async () => {
  const out = { at: new Date().toISOString(), base: BASE, phases: [], checks: {} };
  // ===== تجهيز =====
  const login = await call('POST', '/auth/login', { username: 'admin', password: 'admin1234' });
  TOKEN = login.json.token;
  await call('POST', '/auth/change-password', { oldPassword: 'admin1234', newPassword: 'newpass123' });
  const seeded = await call('POST', '/catalog/seed', { template: 'RESTAURANT' });
  out.setup = { seed: seeded.json };
  // ٥٠ ترابيزة على ٤ أقسام
  const tokens = [];
  for (const [i, name] of ['الصالة', 'التراس', 'الكافيه', 'الحديقة'].entries()) {
    const area = (await call('POST', '/dining/areas', { name })).json;
    const made = await call('POST', `/dining/areas/${area.id}/tables-count`, { count: i === 3 ? 8 : 14 });
    for (const t of made.json.tables ?? []) tokens.push({ id: t.id, number: t.number, token: t.token, area: name });
  }
  // التوكن بياخده العميل من كارت الترابيزة، فبنقراه من قاعدة البيانات مباشرة (شاشة الترابيزات مش بترجّعه)
  {
    const { execSync } = require('child_process');
    const outSql = execSync(`psql -h localhost -p 55442 -U almrest -d almrest -At -F '|' -c 'select id,number,token from "DiningTable" where active order by id'`,
      { env: Object.assign({}, process.env, { PGPASSWORD: '' }), encoding: 'utf8' });
    const rows = outSql.trim().split('\n').filter(Boolean);
    tokens.length = 0;
    for (const line of rows) { const [id, number, token] = line.split('|'); tokens.push({ id: Number(id), number: Number(number), token }); }
  }
  out.setup.tables = tokens.length;
  // رصيد كبير للمواد الخام: الاختبار بيقيس السيرفر مش المخزون (المخزون بيخلص في أول ٢٠ ثانية)
  {
    const raw = ((await call('GET', '/items?kind=RAW')).json || []);
    const raws = Array.isArray(raw) ? raw.filter((i) => i.kind === 'RAW') : [];
    let topped = 0;
    for (const m of raws) { const r = await call('POST', '/stock/receive', { itemId: m.id, qty: 100000 }); if (r.status === 201) topped++; }
    out.setup.toppedUpRaw = topped;
  }
  await call('POST', '/shift/open', { floatPiasters: 0 });
  const itemsRaw = (await call('GET', '/items')).json;
  const items = Array.isArray(itemsRaw) ? itemsRaw : (itemsRaw.items || itemsRaw.rows || []);
  const sellable = items.filter((i) => i.kind !== 'RAW' && i.pricePiasters > 0).slice(0, 20);
  out.setup.items = sellable.length;

  // ===== ١) منيو العميل =====
  for (const n of [50, 100, 200]) {
    out.phases.push(await level(`منيو العميل (${n} متزامن)`, n, 8, (id) => {
      const t = tokens[id % tokens.length];
      return call('GET', `/menu/${t.token}`);
    }));
  }

  // ===== ٢) إرسال الطلب بمفتاح إرسال =====
  let keySeq = 0;
  for (const n of [50, 100, 200]) {
    out.phases.push(await level(`إرسال طلب من العميل (${n} متزامن)`, n, 8, (id) => {
      const t = tokens[id % tokens.length];
      const it = sellable[(id + keySeq) % sellable.length];
      const body = { clientKey: `lt-${process.pid}-${Date.now()}-${keySeq++}-${id}`, lines: [{ itemId: it.id, qty: 1 }] };
      return call('POST', `/menu/${t.token}/order`, body);
    }));
  }

  // ===== إعادة نفس المفتاح مرتين في نفس اللحظة: لازم يتحسب طلب واحد =====
  const dupTable = tokens[0];
  const dupKey = `dup-${Date.now()}`;
  const dupBody = { clientKey: dupKey, lines: [{ itemId: sellable[0].id, qty: 2 }] };
  const dup = await Promise.all([call('POST', `/menu/${dupTable.token}/order`, dupBody), call('POST', `/menu/${dupTable.token}/order`, dupBody),
    call('POST', `/menu/${dupTable.token}/order`, dupBody)]);
  out.checks.duplicateKey = {
    statuses: dup.map((d) => d.status),
    duplicatesReported: dup.filter((d) => d.json && d.json.duplicate).length,
    sessionIds: [...new Set(dup.map((d) => d.json && d.json.sessionId).filter(Boolean))],
  };

  // ===== ٣) شاشات المطبخ/البار والعدّاد كل ثانية أثناء الحمل =====
  const pollers = [];
  const pollStats = { kitchen: [], counter: [], ready: [] };
  let polling = true;
  const poll = (path, bucket) => (async () => { while (polling) { const r = await call('GET', path); pollStats[bucket].push(r.ms); await new Promise((s) => setTimeout(s, 1000)); } })();
  for (let i = 0; i < 3; i++) pollers.push(poll('/kitchen/tickets?station=KITCHEN', 'kitchen'));
  for (let i = 0; i < 2; i++) pollers.push(poll('/kitchen/counter', 'counter'));
  pollers.push(poll('/kitchen/ready', 'ready'));
  out.phases.push(await level('شبكة الترابيزات مع ٥٠ ترابيزة وطلبات شغالة (٥٠ متزامن)', 50, 8, () => call('GET', '/dining/tables')));
  out.phases.push(await level('تحميل مشترك: طلبات + شاشات المطبخ (١٠٠ متزامن)', 100, 8, (id) => {
    const t = tokens[id % tokens.length];
    const it = sellable[(id * 3 + keySeq) % sellable.length];
    return call('POST', `/menu/${t.token}/order`, { clientKey: `mix-${process.pid}-${Date.now()}-${keySeq++}-${id}`, lines: [{ itemId: it.id, qty: 1 }] });
  }));
  polling = false;
  await Promise.all(pollers);
  out.checks.kitchenPolling = Object.fromEntries(Object.entries(pollStats).map(([k, v]) => [k,
    { samples: v.length, avgMs: r1(avg(v)), p95Ms: r1(pct(v, 95)), maxMs: r1(Math.max(...v, 0)) }]));

  // ===== ٥) تحصيل متزامن على ترابيزات مختلفة =====
  const settleTargets = [];
  const grid = (await call('GET', '/dining/tables')).json;
  const flat = (grid || []).flatMap((a) => a.tables || []);
  for (const t of flat.slice(0, 20)) {
    let sid = t.sessionId;
    if (!sid) { const open = await call('POST', `/dining/tables/${t.id}/open`, {}); sid = open.json && open.json.id; }
    if (!sid) continue;
    await call('POST', `/dining/sessions/${sid}/lines`, { lines: [{ itemId: sellable[settleTargets.length % sellable.length].id, qty: 1 }] });
    await call('POST', `/dining/sessions/${sid}/send`, {});
    // المدفوع = إجمالي الحساب بالظبط (الحساب فيه مئات الأصناف بعد حمل الطلبات)
    const bill = (await call('GET', `/dining/sessions/${sid}`)).json || {};
    settleTargets.push({ sid, total: bill.totalPiasters || 0 });
  }
  const settles = await Promise.all(settleTargets.map((s) => call('POST', `/dining/sessions/${s.sid}/settle`, { cashPiasters: Math.max(100, s.total) })));
  const numbers = settles.map((s) => s.json && s.json.saleNumber).filter((n) => typeof n === 'number');
  const sorted = [...numbers].sort((a, b) => a - b);
  out.checks.settle = {
    attempted: settleTargets.length,
    ok: settles.filter((s) => s.status === 201).length,
    statuses: settles.reduce((m, s) => (m[s.status] = (m[s.status] || 0) + 1, m), {}),
    saleNumbers: numbers.length,
    unique: new Set(numbers).size,
    sequential: sorted.every((n, i) => i === 0 || n === sorted[i - 1] + 1),
    firstLast: numbers.length ? [sorted[0], sorted[sorted.length - 1]] : null,
    avgMs: r1(avg(settles.map((s) => s.ms))), p95Ms: r1(pct(settles.map((s) => s.ms), 95)),
  };

  fs.writeFileSync('/tmp/loadtest-result.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
})();
