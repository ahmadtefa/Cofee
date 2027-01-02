#!/usr/bin/env node
/**
 * صور صفحة منيو العميل وصفحة كروت الترابيزات، من برنامج شغال (السورس أو المثبَّت).
 *
 *   SHOTS_BASE=http://localhost:3200 SHOTS_OUT=C:\proof BROWSER=<chrome.exe> \
 *   SHOTS_USER=admin SHOTS_PASS=Shop-Pass-2026! node tools/menu-shots.mjs
 *
 * بياخد: المنيو بمقاس موبايل (390×844)، ورقة اختيار السكر، السلة بعد إضافة صنفين،
 * وصفحة الكروت 1400×1000 + PDF بمقاس A4 من نفس الـ@page بتاعتها.
 * مابيلمسش أي توكن ترابيزة (مايعملش rotate) — التوكن بيتقري من صفحة الكروت نفسها.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  let token = login.token;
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

  // منيو الترابيزة زي ما الصفحة بتجيبه: بنختار منه صنف باختيار سكر (المشروبات) وصنفين
  // من غير اختيارات (للسلة)، بدل ما نضغط عشوائي ونلوّث السلة.
  const menu = await fetch(`${BASE}/menu/${menuPath.split('/').pop()}`).then(json);
  const flat = (menu.groups ?? []).flatMap((g) => g.items ?? []);
  const sugarIdx = flat.findIndex((it) => (it.optionGroups ?? []).some((g) => String(g.name).includes('سكر')));
  const plain = flat.map((it, i) => ({ it, i })).filter(({ it }) => !(it.optionGroups ?? []).length).slice(0, 2).map(({ i }) => i);
  note('اختيار السكر', sugarIdx >= 0, sugarIdx >= 0 ? `الصنف: ${flat[sugarIdx].name}` : 'مفيش صنف باختيار سكر في المنيو');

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
    await shot('menu-mobile.png');
    note('المنيو', true, `${items} صنف ظاهر — ${heading}`);
    note('التصنيفات', cats.length > 0, cats.slice(0, 160));

    // ---- ورقة الاختيارات (السكر) ----
    let sheetName = '';
    if (sugarIdx >= 0) {
      sheetName = await evaluate(`(function(){
        var rows=[].slice.call(document.querySelectorAll('.item'));
        var row=rows[${sugarIdx}]; if(!row) return '';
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
    const cartText = await evaluate(`(function(){
      var rows=[].slice.call(document.querySelectorAll('.item'));
      ${JSON.stringify(plain)}.forEach(function(i){ var b=rows[i] && rows[i].querySelector('button'); if(b) b.click(); });
      var bar=document.getElementById('cartBar');
      return (bar && !bar.hidden ? document.getElementById('cartSum').textContent : '') + '|' + (bar && !bar.hidden);
    })()`);
    const [sum, visible] = String(cartText).split('|');
    await sleep(400);
    await shot('menu-cart.png');
    note('السلة', visible === 'true', sum || 'شريط السلة مش ظاهر');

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
