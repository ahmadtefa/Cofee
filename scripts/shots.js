/**
 * تجهيز بيانات واقعية + صور شاشات الويب (/app) بالكامل.
 * التشغيل: BASE=http://127.0.0.1:3311 node shots.js
 */
const http = require('http');
const { execSync } = require('child_process');
const { chromium } = require('/tmp/shots/node_modules/playwright-core');

const BASE = process.env.BASE || 'http://127.0.0.1:3311';
const OUT = process.env.OUT || '/workspace/cofee/docs/screenshots';
const agent = new http.Agent({ keepAlive: true, maxSockets: 50 });
let TOKEN = '';

function call(method, path, body) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const u = new URL(BASE + path);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, agent,
      headers: Object.assign({}, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        TOKEN ? { Authorization: 'Bearer ' + TOKEN, 'x-activity': '1' } : {}) }, (res) => {
      let buf = ''; res.on('data', (c) => (buf += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch { /* */ } resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', () => resolve({ status: 0 }));
    if (data) req.write(data);
    req.end();
  });
}
const fs = require('fs');
const sql = (q) => {
  fs.writeFileSync('/tmp/q.sql', q + ';\n');
  return execSync('psql -h localhost -p 55442 -U almrest -d almrest -At -f /tmp/q.sql', { encoding: 'utf8' }).trim();
};

(async () => {
  // ===== تسجيل دخول + بيانات =====
  // تسجيل دخول أول مرة + تغيير كلمة السر + تحميل القائمة
  let login = await call('POST', '/auth/login', { username: 'admin', password: 'admin1234' });
  TOKEN = login.json && login.json.token;
  await call('POST', '/auth/change-password', { oldPassword: 'admin1234', newPassword: 'newpass123' });
  const seeded = await call('POST', '/catalog/seed', { template: 'RESTAURANT' });
  console.log('seed', JSON.stringify(seeded.json));
  if (!TOKEN) { login = await call('POST', '/auth/login', { username: 'admin', password: 'newpass123' }); TOKEN = login.json && login.json.token; }
  if (!TOKEN) throw new Error('login failed: ' + JSON.stringify(login));
  const areas = ['الصالة', 'التراس', 'الكافيه'];
  const tables = [];
  for (const [i, name] of areas.entries()) {
    const a = (await call('POST', '/dining/areas', { name })).json;
    const made = (await call('POST', `/dining/areas/${a.id}/tables-count`, { count: i === 0 ? 12 : 8 })).json;
    for (const t of made.tables) tables.push({ ...t, area: name });
  }
  await call('POST', '/shift/open', { floatPiasters: 0 });
  const rows = sql('select id,name from "Item" where kind=\'SOLD\' and "pricePiasters">0 order by id limit 40').split('\n').map(l => l.split('|'));
  const pick = (n) => rows.filter(r => r[1].includes(n))[0];
  const drink = pick('شاي') || rows[0], coffee = pick('لاتيه') || rows[1], food = pick('ساندوتش تونة') || rows[2];
  const burger = pick('برجر') || rows[3], juice = pick('عصير مانجو') || rows[4], pizza = pick('بيتزا مارجريتا') || rows[5];
  const itemId = (r) => Number(r[0]);

  // ترابيزات فيها طلبات: واحدة في المطبخ، واحدة في البار، واحدة جاهزة، واحدة عليها شكوى
  const openTable = async (t) => (await call('POST', `/dining/tables/${t.id}/open`, {})).json;
  const add = async (sid, lines) => (await call('POST', `/dining/sessions/${sid}/lines`, { lines })).json;
  const send = async (sid, roundId) => (await call('POST', `/dining/sessions/${sid}/send`, roundId ? { roundId } : {})).json;

  // ١) ترابيزة ٢: أكل + مشروب في المطبخ والبار
  const s1 = await openTable(tables[1]);
  let r = await add(s1.id, [{ itemId: itemId(pizza), qty: 1 }, { itemId: itemId(burger), qty: 2 }]); await send(s1.id, r.roundId);
  r = await add(s1.id, [{ itemId: itemId(coffee), qty: 2 }, { itemId: itemId(juice), qty: 1 }]); await send(s1.id, r.roundId);
  // ٢) ترابيزة ٣: مشروبات بس
  const s2 = await openTable(tables[2]);
  r = await add(s2.id, [{ itemId: itemId(drink), qty: 3 }, { itemId: itemId(coffee), qty: 1 }]); await send(s2.id, r.roundId);
  // ٣) ترابيزة ٤: طلب جاهز
  const s3 = await openTable(tables[3]);
  r = await add(s3.id, [{ itemId: itemId(food), qty: 1 }]); await send(s3.id, r.roundId);
  const readyTicket = Number(sql(`select id from "KitchenTicket" where "sessionId"=${s3.id} order by id limit 1`));
  await call('POST', `/kitchen/tickets/${readyTicket}/ready`, {});
  // ٤) ترابيزة ٥: سطر لسه مسودة + شكوى
  const s4 = await openTable(tables[4]);
  r = await add(s4.id, [{ itemId: itemId(pizza), qty: 1 }, { itemId: itemId(drink), qty: 2 }]); await send(s4.id, r.roundId);
  await add(s4.id, [{ itemId: itemId(burger), qty: 1 }]); // مسودة
  const token4 = sql(`select token from "DiningTable" where id=${tables[4].id}`);
  await call('POST', `/menu/${token4}/complaint`, { reason: 'الطلب اتأخر' });
  // ٥) تذكرة متأخرة: نرجّع وقت بدء التحضير ٢٢ دقيقة
  // وقت التجهيز دقيقة واحدة، ونستنى شوية: التذكرة تبقى متأخرة بالكود الحقيقي مش بتعديل في القاعدة
  await call('PUT', '/settings', { prepMinutesKitchen: '1', prepMinutesDrinks: '1' });
  const lateTicket = Number(sql(`select id from "KitchenTicket" where "sessionId"=${s1.id} and station='KITCHEN' order by id limit 1`));
  sql(`update "KitchenTicket" set status='PREPARING', "startedAt"=(now() at time zone 'utc') - interval '22 minutes', "createdAt"=(now() at time zone 'utc') - interval '24 minutes' where id=${lateTicket}`);
  console.log('late ticket', lateTicket, sql(`select status, extract(epoch from (now()-"startedAt"))/60 from "KitchenTicket" where id=${lateTicket}`));
  const barTicket = Number(sql(`select id from "KitchenTicket" where "sessionId"=${s2.id} and station='DRINKS' order by id limit 1`));
  sql(`update "KitchenTicket" set status='PREPARING', "startedAt"=(now() at time zone 'utc') - interval '6 minutes', "createdAt"=(now() at time zone 'utc') - interval '7 minutes' where id=${barTicket}`);

  // ===== الصور =====
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--font-render-hinting=none'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'ar-EG' });
  await page.goto(BASE + '/app', { waitUntil: 'networkidle' });
  await page.fill('#u', 'admin'); await page.fill('#p', 'newpass123');
  await page.click('#go');
  await page.waitForSelector('.grid .t', { timeout: 20000 });
  await page.waitForTimeout(1200);
  const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false }); console.log('shot', name); };
  await shot('01-tables');

  // فاتورة ترابيزة: نضغط على ترابيزة ٥ (اللي عليها مسودة وشكوى)
  await page.locator('.grid .t').nth(4).click();
  await page.waitForSelector('.bill', { timeout: 20000 });
  await page.waitForTimeout(900);
  await shot('02-table-bill');

  // المطبخ
  await page.click('header button:has-text("المطبخ")');
  await page.waitForSelector('.ticks', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await shot('03-kitchen');

  // البار
  await page.click('header button:has-text("البار")');
  await page.waitForSelector('.ticks', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await shot('04-bar');

  await browser.close();
  console.log('done');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
