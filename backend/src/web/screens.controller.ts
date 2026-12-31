import { Controller, Get, Header, Query } from '@nestjs/common';
import { Public } from '../auth/guard';

/**
 * شاشات الويب للكاشيير والمطبخ والبار: صفحة واحدة بتشتغل من أي متصفح على الشبكة
 * من غير Flutter. الصفحة نفسها عامة (بتحمّل بس)، وكل اللي فيها بيتكلم مع الـAPI
 * بتوكن المستخدم بعد ما يسجّل دخوله، فكل صلاحية بتتحقق في السيرفر مش في الصفحة.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";

const PAGE = (tab: string) => `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>المروه — شاشات التشغيل</title>
<link rel="stylesheet" href="/app/app.css"></head>
<body data-tab="${tab}">
<div id="app"><div class="loading">بتحميل…</div></div>
<script src="/app/app.js"></script>
</body></html>`;

const CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f2f4f7;color:#1d2430}
header{display:flex;gap:10px;align-items:center;padding:10px 16px;background:#7b1f2b;color:#fff;position:sticky;top:0;z-index:9;flex-wrap:wrap}
header .shop{font-weight:800;font-size:19px;margin-inline-end:auto}
header .counters{display:flex;gap:8px;flex-wrap:wrap}
header .pill{background:#ffffff22;border:1px solid #ffffff44;border-radius:999px;padding:4px 10px;font-size:13px}
header .pill b{font-size:15px}
button{font:inherit;border:0;border-radius:10px;padding:10px 14px;background:#e6e9ef;color:#1d2430;cursor:pointer;font-weight:600}
button.primary{background:#1f7a4d;color:#fff}
button.navy{background:#1b3a5c;color:#fff}
button.ghost{background:#fff;border:1px solid #d5dae3}
button:disabled{opacity:.5;cursor:default}
.tabs{display:flex;gap:8px;flex-wrap:wrap}
.tabs button{background:#ffffff22;color:#fff;border:1px solid #ffffff44}
.tabs button.on{background:#fff;color:#7b1f2b}
main{padding:16px;max-width:1240px;margin:0 auto}
.login{max-width:380px;margin:10vh auto;background:#fff;padding:24px;border-radius:16px;box-shadow:0 8px 30px #00000014;border-top:6px solid #7b1f2b}
.login input{width:100%;padding:12px;margin:6px 0;border-radius:10px;border:1px solid #d5dae3;background:#fff;color:#1d2430;font:inherit}
.alert{background:#fdecec;border:1px solid #f3b4b4;color:#8a1c1c;padding:10px 14px;border-radius:12px;margin-bottom:12px;font-weight:600}
.areas{display:flex;gap:8px;overflow:auto;padding-bottom:8px;margin-bottom:14px}
.areas button{white-space:nowrap;background:#fff;border:1px solid #d5dae3;color:#1d2430}
.areas button.on{background:#1b3a5c;color:#fff;border-color:#1b3a5c}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
.t{position:relative;border-radius:16px;padding:14px;min-height:132px;display:flex;flex-direction:column;justify-content:space-between;cursor:pointer;background:#fff;border:2px solid #d5dae3;box-shadow:0 2px 6px #0000000d}
.t .n{font-size:34px;font-weight:900;line-height:1;color:#1b3a5c}
.t .s{font-size:13px;color:#5b6b80}
.t .amt{font-size:15px;font-weight:800;color:#7b1f2b}
.t.free{background:#fff;border-color:#cfd6e0}
.t.busy{background:#fff7f7;border-color:#7b1f2b}
.t.busy .n{color:#7b1f2b}
.t.ready{background:#f1fbf4;border-color:#1f7a4d}
.t.late{background:#fff4e5;border-color:#c97a10}
.t.sel{box-shadow:0 0 0 3px #1b3a5c}
.t .badge{position:absolute;top:10px;inset-inline-end:10px;background:#1b3a5c;color:#fff;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:700}
.t .badge.late{background:#c97a10}
.bill{background:#fff;border-radius:16px;padding:16px;margin-top:16px;box-shadow:0 2px 10px #0000000d}
.bill h2{margin:0 0 6px;font-size:20px;color:#1b3a5c}
.lines{width:100%;border-collapse:collapse;margin:10px 0}
.lines td{padding:8px 6px;border-bottom:1px solid #e6e9ef;font-size:14px}
.lines .q{width:56px;text-align:center;font-weight:700}
.lines .pr{width:110px;text-align:end;font-weight:700}
.draft{color:#c97a10;font-weight:700}
.total{font-size:22px;font-weight:900;margin:10px 0;color:#7b1f2b}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.picker{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;max-height:320px;overflow:auto;margin-top:12px}
.picker button{text-align:start;background:#f7f8fb;border:1px solid #d5dae3}
.picker .p{display:block;color:#7b1f2b;font-size:13px;font-weight:700}
.ticks{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.tick{background:#fff;border-radius:16px;padding:14px;border:2px solid #d5dae3;box-shadow:0 2px 6px #0000000d}
.tick.new{border-color:#c97a10}
.tick.ready{border-color:#1f7a4d;background:#f1fbf4}
.tick.late{border-color:#b3261e;background:#fdf0ef}
.tick .h{display:flex;justify-content:space-between;font-weight:900;margin-bottom:8px;font-size:17px;color:#1b3a5c}
.tick .m{font-variant-numeric:tabular-nums;color:#7b1f2b}
.tick ul{margin:8px 0;padding-inline-start:20px}
.tick li{margin:4px 0;font-size:15px}
.muted{color:#5b6b80;font-size:13px}
.err{background:#fdecec;border:1px solid #f3b4b4;color:#8a1c1c;padding:12px;border-radius:12px;margin:10px 0}
.ok{background:#f1fbf4;border:1px solid #b6e2c6;color:#155c37;padding:12px;border-radius:12px;margin:10px 0}
`;
const JS = `(function(){
var T=null, TAB=document.body.getAttribute('data-tab')||'tables', AREA=0, SESSION=null, TIMER=null;
function el(tag,cls,html){var d=document.createElement(tag);if(cls)d.className=cls;if(html!=null)d.innerHTML=html;return d;}
function money(p){return (Math.round(p)/100).toFixed(2)+' ج';}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
function api(path,opt){opt=opt||{};opt.headers=opt.headers||{};if(T){opt.headers.Authorization='Bearer '+T;opt.headers['x-activity']=localStorage.getItem('cofee_activity')||'1';}if(opt.body){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(opt.body);}
  return fetch(path,opt).then(function(r){return r.json().catch(function(){return {};}).then(function(j){if(!r.ok){var m=(j&&(j.message||j.error))||('خطأ '+r.status);throw new Error(Array.isArray(m)?m.join(' / '):m);}return j;});});}
function root(){return document.getElementById('app');}

function counters(){
  var box=document.getElementById('counters'); if(!box) return;
  Promise.all([api('/kitchen/tickets?station=KITCHEN'),api('/kitchen/tickets?station=DRINKS'),api('/kitchen/complaints')]).then(function(r){
    var k=r[0]||[],b=r[1]||[],c=r[2]||[];
    var late=function(list){return list.filter(function(t){return t.status!=='READY'&&t.minutes>=(t.station==='DRINKS'?10:15);}).length;};
    var open=function(list){return list.filter(function(t){return t.status!=='READY';}).length;};
    var ready=function(list){return list.filter(function(t){return t.status==='READY';}).length;};
    box.innerHTML=''+
      '<span class="pill">مطبخ <b>'+open(k)+'</b></span>'+
      '<span class="pill">بار <b>'+open(b)+'</b></span>'+
      '<span class="pill">جاهز <b>'+(ready(k)+ready(b))+'</b></span>'+
      (late(k)+late(b)>0?'<span class="pill" style="background:#c97a10">متأخر <b>'+(late(k)+late(b))+'</b></span>':'')+
      (c.length?'<span class="pill" style="background:#b3261e">شكاوى <b>'+c.length+'</b></span>':'');
  }).catch(function(){});
}
function render(n){var r=root();r.innerHTML='';r.appendChild(n);}

function login(msg){
  var box=el('div','login');
  box.innerHTML='<div style="font-weight:800;font-size:18px;margin-bottom:10px">المروه — شاشات التشغيل</div>'+
    (msg?'<div class="err">'+esc(msg)+'</div>':'')+
    '<input id="u" placeholder="اسم المستخدم" autocomplete="username">'+
    '<input id="p" type="password" placeholder="كلمة السر" autocomplete="current-password">'+
    '<button class="primary" id="go" style="width:100%;margin-top:8px">دخول</button>';
  render(box);
  var go=function(){var u=box.querySelector('#u').value.trim(),p=box.querySelector('#p').value;
    if(!u||!p)return login('اكتب اسم المستخدم وكلمة السر.');
    api('/auth/login',{method:'POST',body:{username:u,password:p}}).then(function(r){T=r.token;localStorage.setItem('cofee_token',T);boot();})
      .catch(function(e){login(e.message);});};
  box.querySelector('#go').onclick=go;
  box.querySelector('#p').onkeydown=function(ev){if(ev.key==='Enter')go();};
}

function shell(active){
  var h=el('header');
  h.innerHTML='<div class="shop">المروه للمطاعم والكافيهات</div>';
  [['tables','الترابيزات'],['kitchen','المطبخ'],['bar','البار']].forEach(function(x){
    var b=el('button',x[0]===active?'on':'',x[1]);b.onclick=function(){TAB=x[0];location.hash='#'+x[0];SESSION=null;boot();};h.appendChild(b);});
  // عدّادات المطبخ والبار والتنبيهات في الهيدر (بتتحدث مع كل تحديث للشاشة)
  var box=el('div','counters');box.id='counters';h.appendChild(box);
  var out=el('button','ghost','خروج');out.onclick=function(){localStorage.removeItem('cofee_token');T=null;login();};h.appendChild(out);
  return h;
}
function frame(active){var w=el('div');w.appendChild(shell(active));w.appendChild(el('main'));return w;}

// ===== الترابيزات =====
function tables(){
  var w=frame('tables'),m=w.querySelector('main');
  api('/dining/tables').then(function(areas){
    var bar=el('div','areas');
    if(!areas.length)m.appendChild(el('div','muted','مفيش أقسام ولا ترابيزات لسه. اعملها من شاشة إعداد الترابيزات.'));
    areas.forEach(function(a){var b=el('button',a.id===AREA?'on':'',esc(a.name)+' ('+a.tables.length+')');b.onclick=function(){AREA=a.id;tables();};bar.appendChild(b);});
    if(areas.length&&!areas.some(function(a){return a.id===AREA;}))AREA=areas[0].id;
    m.appendChild(bar);
    var alerts=el('div');alerts.id='alerts';m.appendChild(alerts);
    api('/kitchen/complaints').then(function(list){
      if(!list||!list.length)return;
      var a=el('div','alert','شكاوى مفتوحة: '+list.length+' — '+list.map(function(c){return 'ترابيزة '+c.tableNumber;}).slice(0,4).join(' · '));
      alerts.appendChild(a);
    }).catch(function(){});
    var g=el('div','grid');
    (areas.find(function(a){return a.id===AREA;})||{tables:[]}).tables.forEach(function(t){
      var state=t.busy?(t.late?'late':(t.ready?'ready':'busy')):'free';
      var cls='t '+state+(t.sessionId===SESSION?' sel':'');
      var sub=t.busy?(t.ready?'جاهز للتسليم':(t.inKitchen?'في المطبخ '+t.inKitchen+' · '+t.items+' صنف':t.items+' صنف · على الترابيزة')):'فاضية';
      var d=el('div',cls,'<div class="n">'+t.number+'</div><div class="s">'+sub+'</div>'+
        (t.busy?'<div class="amt">'+money(t.totalPiasters)+'</div>':''));
      if(t.late)d.appendChild(el('div','badge late','متأخر '+t.late));
      else if(t.ready)d.appendChild(el('div','badge','جاهز '+t.ready));
      d.onclick=function(){SESSION=t.sessionId;tables();};g.appendChild(d);});
    m.appendChild(g);
    if(SESSION)bill(m);
    counters();
  }).catch(function(e){m.appendChild(el('div','err',esc(e.message)));});
  render(w);
}

function bill(m){
  api('/dining/sessions/'+SESSION).then(function(b){
    var box=el('div','bill');
    var h=el('div','row');
    h.innerHTML='<h2>ترابيزة '+b.tableNumber+' — '+esc(b.area)+'</h2><div class="muted" style="margin-inline-start:auto">'+
      (b.guests?('عدد '+b.guests+' · '):'')+'مفتوحة من '+new Date(b.openedAt).toLocaleTimeString('ar-EG')+'</div>';
    box.appendChild(h);
    var tb=el('table','lines');
    b.lines.forEach(function(l){
      var tr=el('tr');
      tr.innerHTML='<td class="q">'+l.qty+'</td><td class="nm">'+esc(l.name)+(l.optionsText?' <span class="muted">('+esc(l.optionsText)+')</span>':'')+
        (l.status==='DRAFT'?' <span class="draft">مسودة</span>':'')+'</td><td class="pr">'+money(l.unitPricePiasters*l.qty)+'</td>';
      var del=el('button','ghost','إلغاء');del.onclick=function(){api('/dining/lines/'+l.id+'/cancel',{method:'POST',body:{}})
        .then(function(){bill(m);}).catch(function(e){alert(e.message);});};
      var td=el('td');td.appendChild(del);tr.appendChild(td);tb.appendChild(tr);});
    if(!b.lines.length)box.appendChild(el('div','muted','مفيش أصناف على الحساب لسه.'));
    else box.appendChild(tb);
    box.appendChild(el('div','total','الإجمالي: '+money(b.totalPiasters)+(b.unsent?' · '+b.unsent+' سطر لسه ما اتبعتش':'')));
    var row=el('div','row');
    var add=el('button','primary','+ طلب');add.onclick=function(){picker(m,b);};
    var send=el('button',b.unsent?'primary':'',b.unsent?('إرسال للمطبخ ('+b.unsent+')'):'إرسال للمطبخ');
    if(!b.unsent)send.disabled=true;
    send.onclick=function(){api('/dining/sessions/'+b.id+'/send',{method:'POST',body:{}}).then(function(){bill(m);}).catch(function(e){alert(e.message);});};
    var pay=el('button','primary','تحصيل');pay.onclick=function(){
      var v=prompt('المدفوع كاش (جنيه):',(b.totalPiasters/100).toFixed(2));if(v===null)return;
      var c=Math.round(parseFloat(v)*100);if(!isFinite(c))return alert('رقم غير صحيح.');
      api('/dining/sessions/'+b.id+'/settle',{method:'POST',body:{cashPiasters:c}}).then(function(r){SESSION=null;tables();
        alert('تم التحصيل'+(r&&r.saleNumber?(' — فاتورة '+r.saleNumber):''));}).catch(function(e){alert(e.message);});};
    row.appendChild(add);row.appendChild(send);row.appendChild(pay);
    box.appendChild(row);
    m.appendChild(box);
  }).catch(function(e){m.appendChild(el('div','err',esc(e.message)));});
}

function picker(m,b){
  var box=el('div','bill');
  box.innerHTML='<h2>أصناف المنيو</h2>';
  var search=el('input');search.placeholder='دوّر على صنف…';search.style.cssText='width:100%;padding:10px;border-radius:10px;border:1px solid #2c4062;background:#0f1724;color:#fff;font:inherit';
  var list=el('div','picker');
  var cart={};
  var cartBox=el('div','row');
  function paint(){
    cartBox.innerHTML='';
    var keys=Object.keys(cart);
    if(!keys.length){cartBox.appendChild(el('span','muted','اختار صنف، والكمية هتتجمع هنا.'));return;}
    keys.forEach(function(k){var q=cart[k];var c=el('button','',esc(q.name)+' × '+q.qty);
      c.onclick=function(){q.qty--;if(q.qty<=0)delete cart[k];paint();};cartBox.appendChild(c);});
    var add=el('button','primary','إضافة للحساب ('+keys.reduce(function(n,k){return n+cart[k].qty;},0)+')');
    add.onclick=function(){
      var lines=Object.keys(cart).map(function(k){return {itemId:Number(k),qty:cart[k].qty};});
      api('/dining/sessions/'+b.id+'/lines',{method:'POST',body:{lines:lines}}).then(function(){bill(m);}).catch(function(e){alert(e.message);});};
    cartBox.appendChild(add);
  }
  function load(q){
    api('/items'+(q?('?q='+encodeURIComponent(q)):'')).then(function(items){
      list.innerHTML='';
      (Array.isArray(items)?items:[]).filter(function(i){return i.kind!=='RAW';}).slice(0,60).forEach(function(i){
        var btn=el('button','',esc(i.name)+'<span class="p">'+money(i.pricePiasters)+'</span>');
        btn.onclick=function(){var k=String(i.id);cart[k]=cart[k]||{name:i.name,qty:0};cart[k].qty++;paint();};
        list.appendChild(btn);});
    });
  }
  search.oninput=function(){load(search.value.trim());};
  box.appendChild(search);box.appendChild(list);box.appendChild(cartBox);
  var back=el('button','ghost','رجوع');back.onclick=function(){bill(m);};box.appendChild(back);
  m.innerHTML='';m.appendChild(box);paint();load('');
}

// ===== المطبخ والبار =====
function station(kind){
  var w=frame(kind),m=w.querySelector('main');
  render(w);
  function draw(){
    api('/kitchen/tickets?station='+(kind==='bar'?'DRINKS':'KITCHEN')).then(function(list){
      var g=el('div','ticks');
      if(!list.length)g.appendChild(el('div','muted','مفيش طلبات دلوقتي.'));
      list.forEach(function(t){
        // الوقت المنقضي بيتحسب من وقت بدء التحضير (أو وقت الطلب لو لسه ما بدأش)
        var startedAt=new Date(t.startedAt||t.at||Date.now()).getTime();
        var mins=Math.max(0,Math.round((Date.now()-startedAt)/60000));
        var limit=t.station==='DRINKS'?10:15;
        var isLate=t.status!=='READY'&&mins>=limit;
        var box=el('div','tick '+(isLate?'late':(t.status==='READY'?'ready':(t.status==='NEW'?'new':''))));
        box.appendChild(el('div','h','<span>ترابيزة '+t.tableNumber+'</span><span class="m">'+mins+' د'+(isLate?' — متأخر':'')+'</span>'));
        box.appendChild(el('div','muted',esc(t.area)+' · '+(t.status==='NEW'?'جديد':(t.status==='PREPARING'?'قيد التحضير':'جاهز'))));
        var ul=el('ul');t.lines.forEach(function(l){ul.appendChild(el('li',null,l.qty+' × '+esc(l.name)+(l.options?' <span class="muted">('+esc(l.options)+')</span>':'')+(l.note?' <span class="muted">— '+esc(l.note)+'</span>':'')));});
        box.appendChild(ul);
        var row=el('div','row');
        if(t.status!=='READY'){var r=el('button','primary','جاهز');r.onclick=function(){api('/kitchen/tickets/'+t.id+'/ready',{method:'POST',body:{}}).then(draw).catch(function(e){alert(e.message);});};row.appendChild(r);}
        else {var s=el('button','','تم التسليم');s.onclick=function(){api('/kitchen/tickets/'+t.id+'/served',{method:'POST',body:{}}).then(draw).catch(function(e){alert(e.message);});};row.appendChild(s);
          var bk=el('button','ghost','رجوع');bk.onclick=function(){api('/kitchen/tickets/'+t.id+'/back',{method:'POST',body:{}}).then(draw).catch(function(e){alert(e.message);});};row.appendChild(bk);}
        box.appendChild(row);g.appendChild(box);});
      m.innerHTML='';m.appendChild(g);counters();
    }).catch(function(e){m.innerHTML='';m.appendChild(el('div','err',esc(e.message)));});
  }
  draw();
  if(TIMER)clearInterval(TIMER);
  TIMER=setInterval(function(){if(TAB===kind)draw();},10000);
}

function boot(){
  TAB=(location.hash||'#tables').slice(1);
  if(['tables','kitchen','bar'].indexOf(TAB)<0)TAB='tables';
  if(!T){login();return;}
  if(TAB==='tables')tables();else station(TAB);
}
document.addEventListener('visibilitychange',function(){if(!document.hidden&&T)boot();});
window.addEventListener('hashchange',boot);
var saved=localStorage.getItem('cofee_token');
if(saved){T=saved;boot();}else{login();}
})();`;

@Controller()
export class ScreensController {
  /** الصفحة نفسها: بتفتح على الترابيزات أو المطبخ أو البار من غير أي تسجيل في السيرفر. */
  @Public() @Get('app') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  page(@Query('tab') tab?: string) {
    const t = ['kitchen', 'bar'].includes(String(tab)) ? String(tab) : 'tables';
    return PAGE(t);
  }

  @Public() @Get('app/app.js') @Header('Content-Type', 'application/javascript; charset=utf-8') js() { return JS; }

  @Public() @Get('app/app.css') @Header('Content-Type', 'text/css; charset=utf-8') css() { return CSS; }
}
