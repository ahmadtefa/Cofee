import { Body, Controller, Get, Header, Post, Query, Req } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { NeedAny, OwnerOnly, Public } from '../auth/guard';
import { fail } from '../common/errors';

/**
 * كارت الترابيزة المطبوع: QR الطلب كبير + QR الواي فاي صغير + رقم الترابيزة والقسم.
 * صفحة واحدة بتتطبع من أي متصفح على الشبكة، ومحمية بمفتاح الشاشة (displayKey) بتاع النشاط.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";

const CSS = `@page{size:A4;margin:8mm}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#12233A}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:6mm;padding:4mm}
.card{border:2px solid #203B60;border-radius:6mm;padding:5mm;text-align:center;page-break-inside:avoid;height:125mm;display:flex;flex-direction:column;align-items:center;justify-content:center}
.shop{font-weight:800;font-size:18px;color:#203B60;margin-bottom:2mm}
.num{font-size:44px;font-weight:900;line-height:1;margin:1mm 0}
.area{font-size:15px;color:#5b6b80;margin-bottom:3mm}
.qrbig{margin:2mm 0}
.qrhint{font-size:13px;color:#203B60;margin-top:2mm}
.wifiwrap{display:flex;align-items:center;gap:3mm;margin-top:auto;border-top:1px dashed #c9d3e0;padding-top:3mm;width:100%;justify-content:center}
.wifiwrap .t{font-size:12px;color:#5b6b80;text-align:start}
.wifiwrap .s{font-size:13px;font-weight:700}
@media print{.noprint{display:none}}`;

const PAGE = (cards: { number: number; area: string; orderUrl: string; wifi: string | null; ssid: string | null }[], shop: string) => `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كروت الترابيزات</title>
<link rel="stylesheet" href="/cards/app.css"></head><body>
<div class="noprint" style="padding:4mm 4mm 0"><button onclick="window.print()" style="font:700 16px system-ui;padding:10px 18px;border:0;border-radius:8px;background:#203B60;color:#fff">اطبع الكروت</button><span style="margin-inline-start:10px;color:#5b6b80;font-size:13px">A4 — كروت الترابيزات وواي فاي المكان</span></div>
<div class="grid" id="grid" data-cards='${JSON.stringify(cards).replace(/'/g, '&#39;')}' data-shop="${shop.replace(/"/g, '&quot;')}'></div>
<script src="/cards/qr.js"></script><script src="/cards/app.js"></script>
</body></html>`;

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
    // العنوان اللي المتصفح فتح بيه الصفحة (بالبورت) هو نفسه اللي بيتحط في الـQR
    const host = String(req.headers?.host ?? '').split(':')[0];
    const port = String(req.headers?.host ?? '').includes(':') ? String(req.headers.host).split(':')[1] : '3200';
    const shopRow = await this.db.setting.findUnique({ where: { key: 'shopName' } });
    const wifiRow = await this.db.setting.findMany({ where: { key: { in: ['wifiSsid', 'wifiPass', 'wifiAuth'] } } });
    const wm = new Map(wifiRow.map(r => [r.key, r.value]));
    const ssid = wm.get('wifiSsid') ?? null;
    const wifi = ssid ? wifiPayload(ssid, wm.get('wifiPass') ?? '', wm.get('wifiAuth') ?? 'WPA') : null;
    const tables = await this.db.diningTable.findMany({
      where: { active: true, ...(areaId ? { areaId: Number(areaId) } : {}) },
      include: { area: true }, orderBy: [{ areaId: 'asc' }, { number: 'asc' }],
    });
    return PAGE(tables.map(t => ({ number: t.number, area: t.area.name,
      orderUrl: `http://${host}:${port}/m/${t.token}`, wifi, ssid })), shopRow?.value ?? 'المطعم');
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
