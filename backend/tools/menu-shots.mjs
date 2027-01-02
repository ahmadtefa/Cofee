#!/usr/bin/env node
/**
 * صور صفحة منيو العميل وصفحة كروت الترابيزات، من برنامج شغال (السورس أو المثبَّت).
 *
 *   SHOTS_BASE=http://localhost:3200 SHOTS_OUT=C:\proof BROWSER=<chrome.exe> \
 *   SHOTS_USER=admin SHOTS_PASS=Shop-Pass-2026! node tools/menu-shots.mjs
 *
 * بياخد: المنيو بمقاس موبايل (390×844)، وهو بتنزل (الشريط الثابت والتصنيف المتعلَّم)،
 * ورقة اختيار السكر، السلة بعد إضافة صنفين، البحث، وصفحة الكروت 1400×1000 + PDF A4.
 * بيرفع صورة لصنف واحد قبل التصوير عشان يثبت إن الصورة بتوصل للمنيو فعلًا.
 * مابيلمسش أي توكن ترابيزة (مايعملش rotate) — التوكن بيتقري من صفحة الكروت نفسها.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const BASE = (process.env.SHOTS_BASE ?? 'http://localhost:3200').replace(/\/$/, '');
const OUT = process.env.SHOTS_OUT ?? join(tmpdir(), 'menu-shots');
const BROWSER = process.env.BROWSER ?? process.env.SHOTS_BROWSER
  ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const USER = process.env.SHOTS_USER ?? 'admin';
const PASS = process.env.SHOTS_PASS ?? 'Shop-Pass-2026!';
const PORT = Number(process.env.SHOTS_CDP_PORT ?? 9333);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const rows = [];
const note = (what, ok, detail) => { rows.push({ what, ok, detail }); };

async function api(path, { token, activity, method = 'GET', body } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(activity ? { 'x-activity': String(activity) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await json(r);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${typeof data === 'string' ? data.slice(0, 160) : JSON.stringify(data).slice(0, 160)}`);
  return data;
}

/** PNG صغير بصورة حقيقية (مربع بلونين) عشان نثبت إن الصورة بتوصل للمنيو وبتترسم. */
function samplePng(size = 96) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  let p = 0;
  for (let y = 0; y < size; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const warm = (x + y) % (size * 2) < size;
      raw[p++] = warm ? 0xE8 : 0x20;
      raw[p++] = warm ? 0xA8 : 0x3B;
      raw[p++] = warm ? 0x4C : 0x60;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}
let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ -1;
}

/** عميل صغير لبروتوكول DevTools: كل أمر بيرجع promise، والأحداث بتتسجل. */
class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.waiting = new Map(); this.events = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.waiting.has(m.id)) {
        const { res, rej } = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) rej(new Error(m.error.message)); else res(m.result);
      } else if (m.method) {
        const list = this.events.get(m.method) ?? [];
        list.splice(0).forEach((fn) => fn(m.params));
      }
    };
  }
  send(method, params = {}, sessionId) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      this.waiting.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

async function launchBrowser() {
  const profile = mkdtempSync(join(tmpdir(), 'shots-profile-'));
  for (const headless of ['--headless=new', '--headless']) {
    const child = spawn(BROWSER, [headless, '--disable-gpu', '--hide-scrollbars', '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--disable-dev-shm-usage',
      `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, 'about:blank'], { stdio: 'ignore' });
    for (let i = 0; i < 80; i++) {
      try {
        const v = await json(await fetch(`http://127.0.0.1:${PORT}/json/version`));
        if (v?.webSocketDebuggerUrl) return { child, wsUrl: v.webSocketDebuggerUrl, headless };
      } catch { /* لسه بيفتح */ }
      await sleep(250);
    }
    try { child.kill(); } catch { /* خلاص */ }
  }
  throw new Error(`المتصفح مافتحش منفذ التصحيح: ${BROWSER}`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  // ---- الدخول ولينك الكروت (ومنه بنجيب توكن الترابيزة، من غير ما نغيّره) ----
  const login = await api('/auth/login', { method: 'POST', body: { username: USER, password: PASS } });
  const token = login.token;
  if (!token) throw new Error('الدخول فشل: مفيش توكن');
  const acts = await api('/activities', { token });
  const activity = acts.current ?? acts.activities?.[0]?.id;
  if (!activity) throw new Error('مفيش نشاط');

  const link = await api('/dining/cards-link', { token, activity });
  const linkPath = new URL(link.url).pathname + new URL(link.url).search;
  const cardsHtml = await fetch(`${BASE}${linkPath}`).then((r) => r.text());
  const m = /data-cards='([\s\S]*?)'/.exec(cardsHtml);
  if (!m) throw new Error('صفحة الكروت مفيهاش بيانات الكروت');
  const cards = JSON.parse(m[1].replace(/&#39;/g, "'"));
  if (!cards.length) throw new Error('مفيش ترابيزات — اعمل قسم وترابيزات الأول');
  note('لينك الكروت', true, link.url);
  note('عدد الكروت', cards.length > 0, `${cards.length} كارت، أول عنوان ${new URL(cards[0].orderUrl).host}`);
  const menuPath = new URL(cards[0].orderUrl).pathname;
  const menuToken = menuPath.split('/').pop();

  // حساب مفتوح على الترابيزة (زي ما الكاشيير بيعمله) عشان طلب العميل ينزل على حسابها وتظهر حالته
  try {
    const grid = await api('/dining/tables', { token, activity });
    const area = grid.find((a) => a.name === cards[0].area);
    const table = area?.tables?.find((t) => t.number === cards[0].number);
    if (table && !table.busy) await api(`/dining/tables/${table.id}/open`, { token, activity, method: 'POST', body: { guests: 2 } });
    note('حساب مفتوح على الترابيزة', !!table, table ? `ترابيزة ${table.number} — ${table.busy ? 'كانت مفتوحة' : 'اتفتح'}` : 'الترابيزة مش موجودة في الشبكة');
  } catch (e) {
    note('حساب مفتوح على الترابيزة', false, String(e.message ?? e).slice(0, 140));
  }

  // ---- منيو الترابيزة زي ما الصفحة بتجيبه ----
  const readMenu = () => fetch(`${BASE}/menu/${menuToken}`).then(json);
  let menu = await readMenu();
  const flat = () => (menu.groups ?? []).flatMap((g) => g.items ?? []);
  const sugarIdx = () => flat().findIndex((it) => (it.optionGroups ?? []).some((g) => String(g.name).includes('سكر')));
  const plainIdx = () => flat().map((it, i) => ({ it, i })).filter(({ it }) => !(it.optionGroups ?? []).length).slice(0, 2).map(({ i }) => i);

  // صورة صنف + اسم إنجليزي: بنرفعهم قبل التصوير عشان الصورة تبان في أول صورة للمنيو
  const shotItem = flat().find((it) => it.pricePiasters > 0 && it.kind !== 'PLAY_TICKET') ?? flat()[0];
  if (shotItem) {
    try {
      await api(`/items/${shotItem.id}/image`, { token, activity, method: 'PUT', body: { data: samplePng() } });
      await api(`/items/${shotItem.id}`, {
        token, activity, method: 'PUT',
        body: { ...shotItem, nameEn: shotItem.nameEn || 'Iced Coffee Large' },
      });
      menu = await readMenu();
      const after = flat().find((it) => it.id === shotItem.id);
      note('صورة الصنف في المنيو', !!after?.imageV, after?.imageV ? `«${after.name}» لها صورة (نسخة ${after.imageV})` : 'الصورة مش واصلة للمنيو');
      note('الاسم الإنجليزي', !!after?.nameEn, after?.nameEn ? after.nameEn : 'مش واصل');
    } catch (e) {
      note('صورة الصنف في المنيو', false, String(e.message ?? e).slice(0, 160));
    }
  }

  // ---- المتصفح ----
  const { child, wsUrl, headless } = await launchBrowser();
  note('المتصفح', true, `${headless} — ${BROWSER}`);
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket مفتحش')); });
  const cdp = new Cdp(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: S } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, S);
  await cdp.send('Runtime.enable', {}, S);

  const viewport = (width, height, mobile) => cdp.send('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 2, mobile, screenWidth: width, screenHeight: height }, S);
  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, S);
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`.slice(0, 200));
    return r.result?.value;
  };
  const goto = async (url) => {
    await cdp.send('Page.navigate', { url }, S);
    for (let i = 0; i < 100; i++) {
      if (await evaluate('document.readyState').catch(() => '') === 'complete') break;
      await sleep(150);
    }
  };
  const shot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, S);
    writeFileSync(join(OUT, name), Buffer.from(data, 'base64'));
    note(name, true, 'صورة');
    return name;
  };

  try {
    // ---- المنيو بمقاس موبايل ----
    await viewport(390, 844, true);
    await goto(`${BASE}${menuPath}`);
    let items = 0;
    for (let i = 0; i < 60; i++) {
      items = await evaluate("document.querySelectorAll('.item').length").catch(() => 0);
      if (items > 0) break;
      await sleep(250);
    }
    if (!items) throw new Error('المنيو مافتحش: مفيش أصناف في الصفحة');
    const heading = await evaluate("document.getElementById('shop').textContent + ' | ' + document.getElementById('table').textContent");
    const cats = await evaluate("[].slice.call(document.querySelectorAll('main h3')).map(function(h){return h.textContent;}).join(' / ')");
    const pics = await evaluate("(function(){var i=document.querySelectorAll('.item img.th');var ok=0;i.forEach(function(x){if(x.naturalWidth>0)ok++;});return i.length+'|'+ok;})()");
    const [imgCount, imgLoaded] = String(pics).split('|');
    await shot('menu-mobile.png');
    note('المنيو', true, `${items} صنف ظاهر — ${heading}`);
    note('التصنيفات', cats.length > 0, cats.slice(0, 160));
    note('صور الأصناف في الصفحة', Number(imgLoaded) > 0, `${imgCount} صورة، اتحمّل منها ${imgLoaded}`);

    // ---- الشريط الثابت وهو بتنزل ----
    await evaluate("window.scrollTo(0, Math.min(1200, document.body.scrollHeight/3)); 'ok'");
    await sleep(500);
    const stuck = await evaluate(`(function(){
      var t=document.getElementById('tools'), r=t.getBoundingClientRect();
      var on=document.querySelector('#cats button.on');
      return (Math.abs(r.top) < 6 ? 'stuck' : 'top=' + Math.round(r.top)) + '|' + (on ? on.textContent : 'مفيش');
    })()`);
    const [stickState, activeChip] = String(stuck).split('|');
    await shot('menu-scrolled.png');
    note('شريط التصنيفات ثابت', stickState === 'stuck', `الحالة: ${stickState} — التصنيف المتعلَّم: ${activeChip}`);
    await evaluate("window.scrollTo(0,0); 'ok'");

    // ---- ورقة الاختيارات (السكر) ----
    const si = sugarIdx();
    let sheetName = '';
    if (si >= 0) {
      sheetName = await evaluate(`(function(){
        var rows=[].slice.call(document.querySelectorAll('.item'));
        var row=rows[${si}]; if(!row) return '';
        var b=row.querySelector('button'); if(!b) return '';
        b.click();
        var sh=document.getElementById('sheet');
        if(!sh || sh.hidden) return '';
        var h=sh.querySelector('h3');
        return (h?h.textContent:'?') + '|' + [].slice.call(sh.querySelectorAll('.gname')).map(function(x){return x.textContent;}).join(', ');
      })()`);
    }
    if (sheetName) {
      await sleep(400);
      await shot('menu-options.png');
      const [name, groups] = String(sheetName).split('|');
      note('ورقة الاختيارات', true, `${name} — ${groups}`);
      await evaluate("(function(){var sh=document.getElementById('sheet');var g=sh.querySelector('.ghost');if(g)g.click();return sh.hidden;})()");
    } else {
      note('ورقة الاختيارات', false, 'مفيش صنف بيفتح ورقة اختيارات (السكر/الحجم)');
    }

    // ---- السلة بعد إضافة صنفين (من غير اختيارات: ضغطة واحدة بتضيف) ----
    const pi = plainIdx();
    const cartText = await evaluate(`(function(){
      var rows=[].slice.call(document.querySelectorAll('.item'));
      ${JSON.stringify(pi)}.forEach(function(i){ var b=rows[i] && rows[i].querySelector('button'); if(b) b.click(); });
      var bar=document.getElementById('cartBar');
      return (bar && !bar.hidden ? document.getElementById('cartSum').textContent : '') + '|' + (bar && !bar.hidden);
    })()`);
    const [sum, visible] = String(cartText).split('|');
    await sleep(400);
    await shot('menu-cart.png');
    note('السلة', visible === 'true', sum || 'شريط السلة مش ظاهر');

    // ---- إرسال الطلب من الموبايل (زي العميل بالحرف) ----
    await evaluate("(function(){var b=document.getElementById('send'); if(b) b.click(); return 'ok';})()");
    let stage = '';
    for (let i = 0; i < 40; i++) {
      stage = await evaluate("(function(){var s=document.getElementById('status'); return (s && !s.hidden) ? document.getElementById('stage').textContent : '';})()").catch(() => '');
      if (stage) break;
      await sleep(250);
    }
    await sleep(400);
    await evaluate("(function(){var s=document.getElementById('status'); if(s && !s.hidden) s.scrollIntoView({block:'center'}); return 'ok';})()");
    await sleep(400);
    await shot('menu-sent.png');
    note('إرسال الطلب', !!stage, stage ? `حالة الطلب عند العميل: ${stage}` : 'شاشة الحالة مش ظاهرة بعد الإرسال');

    // ---- البحث (عربي وإنجليزي) ----
    const search = await evaluate(`(function(){
      var q=document.getElementById('q'); if(!q) return 'مفيش خانة بحث';
      function tryTerm(t){
        q.value=t; q.dispatchEvent(new Event('input',{bubbles:true}));
        return document.querySelectorAll('.item').length;
      }
      var ar=tryTerm('بيتزا');
      var en=tryTerm('coffee');
      q.value=''; q.dispatchEvent(new Event('input',{bubbles:true}));
      return ar+'|'+en;
    })()`);
    const [arHits, enHits] = String(search).split('|');
    await evaluate("(function(){var q=document.getElementById('q');q.value='بيتزا';q.dispatchEvent(new Event('input',{bubbles:true}));return 'ok';})()");
    await sleep(400);
    await shot('menu-search.png');
    await evaluate("(function(){var q=document.getElementById('q');q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));return 'ok';})()");
    note('البحث', Number(arHits) > 0 && Number(enHits) > 0, `«بيتزا»: ${arHits} نتيجة، «coffee»: ${enHits} نتيجة`);

    // ---- صفحة الكروت + PDF ----
    await viewport(1400, 1000, false);
    await goto(`${BASE}${linkPath}`);
    let drawn = 0;
    for (let i = 0; i < 60; i++) {
      drawn = await evaluate("document.querySelectorAll('.grid .card').length").catch(() => 0);
      if (drawn > 0) break;
      await sleep(250);
    }
    note('كروت مرسومة', drawn > 0, `${drawn} كارت على الصفحة`);
    const qrSizes = await evaluate(`(function(){
      var svg=document.querySelector('.grid .card .qrbig svg'); if(!svg) return 'مفيش QR';
      var r=svg.getBoundingClientRect(); var mm=Math.round(r.width/ (96/25.4));
      return Math.round(r.width)+'x'+Math.round(r.height)+'px (~'+mm+'mm)';
    })()`);
    note('مقاس كود QR', /\d+mm/.test(String(qrSizes)) && !String(qrSizes).includes('~0mm'), String(qrSizes));
    await sleep(500);
    await shot('cards-page.png');
    const pdf = await cdp.send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true }, S);
    writeFileSync(join(OUT, 'cards-print.pdf'), Buffer.from(pdf.data, 'base64'));
    note('cards-print.pdf', true, 'PDF بمقاس الصفحة (A4)');
  } finally {
    try { child.kill(); } catch { /* خلاص */ }
    writeFileSync(join(OUT, 'shots.json'), `${JSON.stringify({ base: BASE, menuPath, cardsLink: link.url, rows }, null, 2)}\n`);
  }

  const w = Math.max(...rows.map((r) => r.what.length), 6);
  console.log('\n' + 'الحاجة'.padEnd(w) + ' | النتيجة | التفاصيل');
  console.log('-'.repeat(w + 60));
  for (const r of rows) console.log(`${r.what.padEnd(w)} | ${r.ok ? '✔' : '✘'}      | ${r.detail}`);
  console.log(`\nالصور في: ${OUT}`);
  if (rows.some((r) => !r.ok)) process.exitCode = 1;
}

main().catch((e) => { console.error('فشل: ' + (e?.message ?? e)); process.exitCode = 1; });
