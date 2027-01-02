import { Body, Controller, Get, Header, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { Public, OwnerOnly } from '../auth/guard';
import { fail } from '../common/errors';
import { activityId as act, runInActivity } from '../common/activity-context';
import { KitchenService } from '../kitchen/kitchen.service';

const CSP = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:";

/**
 * شاشة المحطة على جهاز تاني في الشبكة: /kitchen و/bar.
 *
 * ليه؟ لأن شاشة المطبخ والبار لازم يقفوا قدام الطباخ على تابلت أو شاشة، مش تاب جوه البرنامج
 * على جهاز الكاشير. الصفحة بتتفتح بلينك فيه توكن المحطة (صاحب المحل بياخده من زرار في البرنامج)،
 * وبتحدّث نفسها كل ٥ ثواني، وبتضرب صوت لما تيجي تذكرة جديدة، وفيها زرار «جاهز».
 */
@Controller()
export class StationController {
  constructor(private db: PrismaService, private kitchen: KitchenService) {}

  private static readonly stations: Record<string, 'KITCHEN' | 'DRINKS'> = { kitchen: 'KITCHEN', bar: 'DRINKS' };

  /** لينك شاشة المحطة (لصاحب المحل): بيعمل توكن أول مرة وبيرجّعه مع المسار. */
  @OwnerOnly() @Get('station/link')
  async link(@Query('station') station?: string) {
    const st = String(station ?? 'KITCHEN') === 'DRINKS' ? 'DRINKS' : 'KITCHEN';
    // الإعدادات مش مربوطة بنشاط في الجدول، فالنشاط بيتكتب جوه اسم المفتاح نفسه
    const key = `stationToken:${act()}:${st}`;
    let row = await this.db.setting.findFirst({ where: { key } });
    if (!row) row = await this.db.setting.create({ data: { key, value: randomBytes(12).toString('hex') } });
    return { station: st, token: row.value, path: st === 'DRINKS' ? `/bar?k=${row.value}` : `/kitchen?k=${row.value}` };
  }

  /** توكن المحطة → النشاط صاحبه (الصفحة بتتفتح من غير تسجيل دخول). */
  private async activityOf(token: string): Promise<{ activityId: number; station: 'KITCHEN' | 'DRINKS' }> {
    if (!token) fail('اللينك ده ناقص التوكن.', 'خد اللينك من البرنامج: إعدادات المطعم ← شاشة المحطة.');
    const rows = await this.db.$queryRawUnsafe<any[]>(
      `SELECT "key" FROM "Setting" WHERE "key" LIKE 'stationToken:%' AND "value" = $1 LIMIT 1`, token);
    const hit = rows?.[0];
    if (!hit) fail('اللينك ده مش صحيح أو التوكن اتغير.', 'خد لينك جديد من البرنامج: إعدادات المطعم ← شاشة المحطة.', 401);
    const parts = String(hit.key).split(':');          // stationToken:<activityId>:<STATION>
    return { activityId: Number(parts[1]) || 1, station: parts[2] === 'DRINKS' ? 'DRINKS' : 'KITCHEN' };
  }

  @Public() @Get('kitchen') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  kitchenPage(@Query('k') k?: string) { return this.page('KITCHEN', k ?? ''); }

  @Public() @Get('bar') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  barPage(@Query('k') k?: string) { return this.page('DRINKS', k ?? ''); }

  /** التذاكر الحالية للمحطة (بتنادي عليها الصفحة كل ٥ ثواني). */
  @Public() @Get('station/tickets')
  async tickets(@Query('k') k: string) {
    const { activityId, station } = await this.activityOf(k ?? '');
    // كل تذاكر المحطة: الجاهز يفضل ظاهر عليها بعلامة «جاهز» لحد ما الكابتن يسلّمه،
    // عشان الكارت مايختفيش من قدام الطباخ وهو لسه بيبص عليه
    return runInActivity(activityId, async () => await this.kitchen.tickets(station));
  }

  /** «جاهز» من جهاز المحطة نفسه. */
  @Public() @Post('station/tickets/:id/ready')
  async ready(@Param('id', ParseIntPipe) id: number, @Body() b: { k?: string }) {
    const { activityId, station } = await this.activityOf(b?.k ?? '');
    return runInActivity(activityId, () => this.kitchen.ready(0, id));
  }

  private page(station: 'KITCHEN' | 'DRINKS', token: string): string {
    const title = station === 'DRINKS' ? 'البار' : 'المطبخ';
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — المروه</title>
<style>
 body{margin:0;font-family:system-ui,'Segoe UI',Tahoma,sans-serif;background:#0f172a;color:#f8fafc}
 header{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;background:#1e293b}
 h1{font-size:22px;margin:0}
 #state{font-size:14px;opacity:.8}
 .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;padding:16px}
 .card{background:#1e293b;border-radius:14px;padding:14px;border:2px solid #334155}
 .card.new{border-color:#f59e0b}
 .card.late{border-color:#ef4444}
 .card.ready{border-color:#22c55e;opacity:.75}
 .table{font-size:26px;font-weight:800}
 .mins{font-size:13px;opacity:.8}
 ul{margin:10px 0;padding-inline-start:18px;font-size:17px;line-height:1.6}
 button{width:100%;margin-top:10px;padding:14px;font-size:19px;font-weight:800;border:0;border-radius:10px;background:#22c55e;color:#052e16}
 .empty{padding:40px;text-align:center;font-size:20px;opacity:.7}
</style></head><body>
<header><h1>شاشة ${title}</h1><span id="state">بيحمّل…</span></header>
<div id="grid" class="grid"></div>
<div id="empty" class="empty" hidden>مفيش تذاكر دلوقتي — الشاشة بتحدّث لوحدها.</div>
<script>
const K=${JSON.stringify(token)};
let lastCount=-1,lastJson='';
function beep(){try{const a=new (window.AudioContext||window.webkitAudioContext)();const o=a.createOscillator();const g=a.createGain();o.connect(g);g.connect(a.destination);o.frequency.value=880;g.gain.value=.25;o.start();setTimeout(()=>{o.stop();a.close();},350);}catch(e){}}
async function load(){
  try{
    const r=await fetch('/station/tickets?k='+encodeURIComponent(K),{cache:'no-store'});
    if(!r.ok){document.getElementById('state').textContent='اللينك مش شغال — خد لينك جديد من البرنامج';return;}
    const list=await r.json();
    const json=JSON.stringify(list);
    if(json===lastJson){document.getElementById('state').textContent='آخر تحديث '+new Date().toLocaleTimeString('ar-EG');return;}
    lastJson=json;
    const grid=document.getElementById('grid');grid.innerHTML='';
    document.getElementById('empty').hidden=list.length>0;
    for(const t of list){
      const d=document.createElement('div');
      const ready=t.status==='READY';
      d.className='card '+(ready?'ready':(t.minutes>=15?'late':'new'));
      const lines=(t.lines||[]).map(l=>'<li>'+l.name+' × '+l.qty+'</li>').join('');
      d.innerHTML='<div class="table">ترابيزة '+t.tableNumber+'</div><div class="mins">من '+t.minutes+' دقيقة'+(ready?' · جاهز ✓':'')+'</div><ul>'+(lines||'<li>—</li>')+'</ul>';
      if(ready){grid.appendChild(d);continue;}
      const b=document.createElement('button');b.textContent='جاهز';
      b.onclick=async()=>{b.disabled=true;b.textContent='بيتحفظ…';
        await fetch('/station/tickets/'+t.id+'/ready',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:K})});load();};
      d.appendChild(b);grid.appendChild(d);
    }
    if(lastCount>=0&&list.length>lastCount)beep();
    lastCount=list.length;
    document.getElementById('state').textContent='آخر تحديث '+new Date().toLocaleTimeString('ar-EG');
  }catch(e){document.getElementById('state').textContent='مش قادر يوصل للسيرفر…';}
}
load();setInterval(load,5000);
</script></body></html>`;
  }
}
