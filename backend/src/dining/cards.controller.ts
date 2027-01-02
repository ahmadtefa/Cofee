import { Body, Controller, Get, Header, Post, Query, Req } from '@nestjs/common';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { isLocalAddress } from '../common/net';
import { isPrivateAddress } from '../common/exposure';
import { NeedAny, OwnerOnly, Public } from '../auth/guard';
import { fail } from '../common/errors';

/**
 * عنوان الشبكة الداخلية اللي الموبايل يقدر يوصله. لو الجهاز واخد أكتر من عنوان، 192.168 الأول
 * وبعده 10 وبعده 172.16-31، و169.254 (عنوان لينك محلي من غير راوتر) بيتشال.
 */
export function lanAddress(ifaces = networkInterfaces()): string | null {
  const rank = (a: string) => a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1
    : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3;
  const found: { address: string; rank: number }[] = [];
  for (const list of Object.values(ifaces)) for (const i of list ?? []) {
    if (i.internal) continue;
    if (`${i.family}` !== 'IPv4' && `${i.family}` !== '4') continue;
    const a = i.address;
    if (!isPrivateAddress(a) || a.startsWith('169.254.')) continue;
    found.push({ address: a, rank: rank(a) });
  }
  found.sort((x, y) => x.rank - y.rank);
  return found[0]?.address ?? null;
}

/**
 * العنوان اللي بيتحط في QR الكارت. الصفحة لما تتفتح من جهاز السيرفر نفسه الـHost بيبقى
 * «localhost»، والموبايل على الشبكة مش بيوصله — فبنجيب عنوان الشبكة الداخلية بدله.
 * (شاشة العرض في التطبيق بتعمل نفس الحاجة بلينك التلفزيون.)
 */
export function cardHost(hostHeader: string | undefined, ifaces = networkInterfaces()): string {
  const host = String(hostHeader ?? '').trim().split(':')[0] || 'localhost';
  return isLocalAddress(host) ? (lanAddress(ifaces) ?? host) : host;
}

/**
 * البورت اللي الكارت بيشاور عليه: http دايماً، عشان الموبايل يفتح من غير تحذير شهادة.
 * لو الصفحة نفسها اتفتحت على https (بورت البرنامج + 1)، الكارت بيرجع لبورت http.
 */
export function cardPort(hostHeader: string | undefined, protocol?: string): string {
  const raw = String(hostHeader ?? '');
  const fromHeader = raw.includes(':') ? raw.split(':').slice(-1)[0] : '';
  const fallback = process.env.PORT ?? '3200';
  if (!fromHeader || !/^\d+$/.test(fromHeader)) return fallback;
  return protocol === 'https' ? String(Math.max(1, Number(fromHeader) - 1)) : fromHeader;
}

/**
 * كارت الترابيزة المطبوع: QR الطلب كبير + QR الواي فاي صغير + رقم الترابيزة والقسم.
 * صفحة واحدة بتتطبع من أي متصفح على الشبكة، ومحمية بمفتاح الشاشة (displayKey) بتاع النشاط.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

const CSS = `@page{size:A4;margin:8mm}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#12233A}
/* المتصفح بيدي [hidden] واجهة المستخدم، وCSS بتاعنا بيعمل display على .grid/.card/.bar —
   فكان شريط السلة بيبان فاضي قبل ما العميل يضيف أي حاجة. القاعدة دي بترجع hidden تشتغل. */
[hidden]{display:none!important}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:6mm;padding:4mm}
.card{border:2px solid #203B60;border-radius:6mm;padding:5mm;text-align:center;page-break-inside:avoid;height:125mm;display:flex;flex-direction:column;align-items:center;justify-content:center}
.shop{font-weight:800;font-size:18px;color:#203B60;margin-bottom:2mm}
.num{font-size:44px;font-weight:900;line-height:1;margin:1mm 0}
.area{font-size:15px;color:#5b6b80;margin-bottom:3mm}
.qrbig{margin:2mm 0}
/* SVG الـQR بيطلع بـviewBox من غير مقاس، ووسط flex بيموت لصفر — فبنحدد مقاسه هنا */
.qrbig svg{width:44mm;height:44mm;display:block}
.wifiwrap svg{width:16mm;height:16mm;display:block}
.qrhint{font-size:13px;color:#203B60;margin-top:2mm}
.wifiwrap{display:flex;align-items:center;gap:3mm;margin-top:auto;border-top:1px dashed #c9d3e0;padding-top:3mm;width:100%;justify-content:center}
.wifiwrap .t{font-size:12px;color:#5b6b80;text-align:start}
.wifiwrap .s{font-size:13px;font-weight:700}
@media print{.noprint{display:none}}
/* شريط الطباعة: مسافة فوق ومحاذاة في الوسط — الزرار كان بيتقطع من حد الشاشة */
.noprint{display:flex;align-items:center;gap:10px;padding:6mm 4mm 0}
.noprint button{font:700 16px system-ui;padding:10px 18px;border:0;border-radius:8px;background:#203B60;color:#fff;cursor:pointer}
.noprint span{color:#5b6b80;font-size:13px}
.warn{margin:0 4mm 4mm;border:2px solid #E0A100;background:#FFF9E8;color:#5b4500;border-radius:4mm;padding:4mm;font-size:14px;font-weight:700}
@media print{.warn{border-color:#000;background:#fff;color:#000}}`;

const PAGE = (cards: { number: number; area: string; orderUrl: string; wifi: string | null; ssid: string | null }[], shop: string, lan: boolean) => `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كروت الترابيزات</title>
<link rel="stylesheet" href="/cards/app.css"></head><body>
<div class="noprint"><button onclick="window.print()">اطبع الكروت</button><span>A4 — كروت الترابيزات وواي فاي المكان</span></div>
${lan ? '' : '<div class="warn">الجهاز ده مش على شبكة محلية (مفيش عنوان زي ١٩٢.١٦٨ أو ١٠) — الكروت دي مش هتفتح من الموبايل. وصّل الجهاز على راوتر المحل واطبعها تاني.</div>'}
<div class="grid" id="grid" data-cards='${JSON.stringify(cards).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}' data-shop="${attr(shop)}"></div>
<script src="/cards/qr.js"></script><script src="/cards/app.js"></script>
</body></html>`;

/** قيمة جوه خاصية HTML: لازم تتقفل بنفس علامة اللي فتحتها، وإلا المتصفح بياكل اللي بعدها. */
function attr(v: string): string {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const JS = `(function(){
var g=document.getElementById('grid'); if(!g) return;
var cards=JSON.parse(g.getAttribute('data-cards')||'[]'); var shop=g.getAttribute('data-shop')||'';
function qr(text,size){ var q=qrcode(0,'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize:size,margin:0,scalable:true}); }
cards.forEach(function(c){
  var d=document.createElement('div'); d.className='card';
  var html='<div class="shop">'+shop+'</div><div class="num">'+c.number+'</div><div class="area">'+c.area+'</div>';
  html+='<div class="qrbig">'+qr(c.orderUrl,4)+'</div><div class="qrhint">امسح الكود واطلب من موبايلك</div>';
  if(c.wifi){ html+='<div class="wifiwrap"><div>'+qr(c.wifi,2)+'</div><div class="t">واي فاي المكان<div class="s">'+(c.ssid||'')+'</div></div></div>'; }
  d.innerHTML=html; g.appendChild(d);
});
})();`;

@Controller()
export class CardsController {
  constructor(private db: PrismaService) {}

  /** حفظ بيانات واي فاي المكان (اسم الشبكة + الباسورد + نوع الحماية). */
  @OwnerOnly() @Post('dining/wifi') async saveWifi(@Body() b: any) {
    const ssid = String(b?.ssid ?? '').trim();
    const pass = String(b?.pass ?? '');
    const auth = ['WPA', 'WEP', 'nopass'].includes(b?.auth) ? b.auth : 'WPA';
    if (!ssid) fail('اسم شبكة الواي فاي فاضي.', 'اكتب اسم الشبكة اللي العميل بيتصل بيها.');
    for (const [key, value] of [['wifiSsid', ssid], ['wifiPass', pass], ['wifiAuth', auth]] as const)
      await this.db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    return { ok: true, payload: wifiPayload(ssid, pass, auth) };
  }

  /** بيانات الواي فاي الحالية + نص الـQR. */
  @NeedAny('settings', 'items_edit') @Get('dining/wifi') async wifi() {
    const rows = await this.db.setting.findMany({ where: { key: { in: ['wifiSsid', 'wifiPass', 'wifiAuth'] } } });
    const m = new Map(rows.map(r => [r.key, r.value]));
    const ssid = m.get('wifiSsid') ?? '', pass = m.get('wifiPass') ?? '', auth = m.get('wifiAuth') ?? 'WPA';
    return { ssid, auth, hasPass: pass.length > 0, payload: ssid ? wifiPayload(ssid, pass, auth) : null };
  }

  /** صفحة الكروت: بكل الترابيزات أو لقسم واحد، ومحمية بمفتاح الشاشة. */
  @Public() @Get('cards') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  async cards(@Query('k') key: string, @Query('areaId') areaId: string, @Req() req: any) {
    if (!key) fail('الرابط ده محتاج مفتاح الشاشة.', 'افتح الصفحة من زرار «كروت الترابيزات» في البرنامج.', 403);
    // العنوان اللي الموبايل هيوصله: عنوان الشبكة الداخلية، مش localhost اللي المتصفح فتح بيه الصفحة
    const hostHeader = String(req.headers?.host ?? '');
    const protocol = req.secure || req.protocol === 'https' ? 'https' : 'http';
    const host = cardHost(hostHeader);
    const port = cardPort(hostHeader, protocol);
    const shopRow = await this.db.setting.findUnique({ where: { key: 'shopName' } });
    const wifiRow = await this.db.setting.findMany({ where: { key: { in: ['wifiSsid', 'wifiPass', 'wifiAuth'] } } });
    const wm = new Map(wifiRow.map(r => [r.key, r.value]));
    const ssid = wm.get('wifiSsid') ?? null;
    const wifi = ssid ? wifiPayload(ssid, wm.get('wifiPass') ?? '', wm.get('wifiAuth') ?? 'WPA') : null;
    const tables = await this.db.diningTable.findMany({
      where: { active: true, ...(areaId ? { areaId: Number(areaId) } : {}) },
      include: { area: true }, orderBy: [{ areaId: 'asc' }, { number: 'asc' }],
    });
    // لو الجهاز نفسه مش على شبكة محلية، الكروت مش هتفتح من أي موبايل — بنقولها بوضوح فوق الصفحة
    const onLan = !isLocalAddress(host) || !!lanAddress();
    return PAGE(tables.map(t => ({ number: t.number, area: t.area.name,
      orderUrl: `http://${host}:${port}/m/${t.token}`, wifi, ssid })), shopRow?.value ?? 'المطعم', onLan);
  }

  /**
   * لينك صفحة الكروت جاهز للتطبيق: بعنوان الشبكة (مش localhost) وبمفتاح الشاشة بتاع النشاط.
   * من غير الزرار ده الصفحة مالهاش طريق من البرنامج، وصاحب المحل مش هيعرف يطبع الكروت.
   */
  @NeedAny('settings') @Get('dining/cards-link') async cardsLink(@Req() req: any) {
    const key = await this.displayKey();
    const hostHeader = String(req.headers?.host ?? '');
    const protocol = req.secure || req.protocol === 'https' ? 'https' : 'http';
    const host = cardHost(hostHeader);
    const port = cardPort(hostHeader, protocol);
    return { url: `http://${host}:${port}/cards?k=${key}`, host, port: Number(port), lan: !!lanAddress(),
      tables: await this.db.diningTable.count({ where: { active: true } }) };
  }

  /** مفتاح الشاشة بتاع النشاط: بيتولد لو مش موجود، ولو موجود بيتعاد زي ما هو (الشاشة والتلفزيون بيعتمدوا عليه). */
  private async displayKey(): Promise<string> {
    const k = `displayKey:${act()}`;
    const row = await this.db.setting.findUnique({ where: { key: k } });
    if (row?.value) return row.value;
    const value = randomBytes(16).toString('hex');
    await this.db.setting.upsert({ where: { key: k }, create: { key: k, value }, update: { value } });
    return value;
  }

  @Public() @Get('cards/app.js') @Header('Content-Type', 'application/javascript; charset=utf-8')
  js() { return JS; }

  @Public() @Get('cards/app.css') @Header('Content-Type', 'text/css; charset=utf-8')
  css() { return CSS; }
}

/** صيغة QR الواي فاي اللي أندرويد وآيفون بيدخلوا بيها الشبكة بضغطة. */
export function wifiPayload(ssid: string, pass: string, auth: string) {
  const esc = (v: string) => v.replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:${auth};S:${esc(ssid)};${auth === 'nopass' ? '' : `P:${esc(pass)};`};`;
}
