import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import { Public } from '../auth/guard';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * صفحة منيو العميل اللي الـQR بيفتحها في المتصفح (مفيش تطبيق ولا حساب).
 * الصفحة بتقرا /menu/:token و /menu/:token/status، وبتستخدم نفس قواعد الـCSP بتاعة شاشة العرض.
 */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>المنيو</title><link rel="stylesheet" href="/m/app.css"></head>
<body>
<header><div id="shop">المنيو</div><div id="table" class="sub"></div></header>
<div id="offline" class="card warn" hidden>مش قادر أوصل للمطعم. اتأكد إنك على واي فاي المكان، وبعدها حدّث الصفحة.
<div id="wifi" class="wifi"></div></div>
<main id="menu"></main>
<div id="cartBar" class="bar" hidden><div id="cartSum"></div><button id="send">أرسل الطلب</button></div>
<section id="status" class="card" hidden>
  <div class="row"><b>طلبك</b><span id="stage"></span></div>
  <div id="expected" class="sub"></div>
  <button id="complain" class="ghost">طلبي اتأخر</button>
  <div id="complained" class="sub" hidden>وصلت شكوتك، الكاشيير جاي حالًا.</div>
</section>
<div id="note" class="toast" hidden></div>
<script src="/m/app.js"></script></body></html>`;

const CSS = `:root{--navy:#203B60;--blue:#1D5CD6;--bg:#F6F8FB;--ink:#12233A}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);padding-bottom:88px}
header{background:var(--navy);color:#fff;padding:14px 16px}header #shop{font-weight:700;font-size:18px}header .sub{opacity:.85;font-size:13px;margin-top:2px}
main{padding:12px 12px 0}h3{margin:16px 4px 8px;font-size:15px;color:var(--navy)}
.item{background:#fff;border-radius:12px;padding:12px;margin-bottom:8px;display:flex;align-items:center;gap:10px;box-shadow:0 1px 2px #0001}
.item .nm{flex:1}.item .pr{font-weight:700;color:var(--blue)}
.item button{border:0;background:var(--blue);color:#fff;border-radius:10px;width:36px;height:36px;font-size:20px;line-height:1}
.item .q{min-width:22px;text-align:center;font-weight:700}
.bar{position:fixed;inset-inline:0;bottom:0;background:#fff;border-top:1px solid #e5e9f0;padding:10px 14px;display:flex;align-items:center;gap:12px}
.bar #cartSum{flex:1;font-weight:700}.bar button{border:0;background:#12805c;color:#fff;border-radius:12px;padding:12px 20px;font-size:16px;font-weight:700}
.card{background:#fff;border-radius:12px;padding:12px;margin:12px;box-shadow:0 1px 2px #0001}
.card.warn{border:2px solid #E0A100;background:#FFF9E8}.card .row{display:flex;justify-content:space-between;align-items:center}
.sub{color:#5b6b80;font-size:13px}.wifi{margin-top:6px;font-weight:700;letter-spacing:1px}
button.ghost{border:1px solid var(--blue);color:var(--blue);background:#fff;border-radius:10px;padding:10px 14px;margin-top:10px}
.toast{position:fixed;inset-inline:16px;bottom:96px;background:#12233A;color:#fff;padding:12px 14px;border-radius:12px;text-align:center;font-size:14px}
@media print{.bar,.toast{display:none}}`;

const JS = `(function(){
var m=location.pathname.match(/^\\/m\\/([A-Za-z0-9]{6,64})/); if(!m) return; var token=m[1];
var cart={}, menu=null;
function q(id){return document.getElementById(id);}
function money(p){return (p/100).toFixed(2);}
function toast(t){var n=q('note');n.textContent=t;n.hidden=false;clearTimeout(n._t);n._t=setTimeout(function(){n.hidden=true;},2600);}
function render(){
  var main=q('menu'); main.innerHTML='';
  (menu.groups||[]).forEach(function(g){
    var h=document.createElement('h3'); h.textContent=g.name; main.appendChild(h);
    g.items.forEach(function(it){
      var d=document.createElement('div'); d.className='item';
      var nm=document.createElement('div'); nm.className='nm'; nm.textContent=it.name;
      var pr=document.createElement('div'); pr.className='pr'; pr.textContent=money(it.pricePiasters);
      var b=document.createElement('button'); b.textContent='+'; b.onclick=function(){cart[it.id]=(cart[it.id]||0)+1;sync();};
      d.appendChild(nm); d.appendChild(pr); d.appendChild(b);
      main.appendChild(d);
    });
  });
}
function sync(){
  var n=0,total=0;
  Object.keys(cart).forEach(function(k){var c=cart[k];n+=c;var it=find(+k);if(it)total+=it.pricePiasters*c;});
  q('cartBar').hidden=n===0; q('cartSum').textContent=n? (n+' صنف — '+money(total)) : '';
}
function find(id){var out=null;(menu.groups||[]).forEach(function(g){g.items.forEach(function(i){if(i.id===id)out=i;});});return out;}
function send(){
  var lines=Object.keys(cart).map(function(k){return {itemId:+k,qty:cart[k]};});
  if(!lines.length) return;
  var key=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random());
  q('send').disabled=true;
  fetch('/menu/'+token+'/order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:lines,clientKey:key})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(x){
      q('send').disabled=false;
      if(!x.ok){toast(x.j.message||'مش قادر أبعت الطلب');return;}
      cart={};sync();toast('وصل طلبك للمطبخ، استنى شوية.');q('status').hidden=false;poll();
    }).catch(function(){q('send').disabled=false;q('offline').hidden=false;});
}
function poll(){
  fetch('/menu/'+token+'/status').then(function(r){return r.json();}).then(function(s){
    if(!s.sessionOpen){q('status').hidden=true;return;}
    q('status').hidden=false;
    var st=s.stages||{}; var label=st.served?'اتقدم':st.ready?'جاهز':st.preparing?'بيتجهز':'اتسجل';
    q('stage').textContent=label;
    q('expected').textContent=(s.expectedMinutes?('الوقت المتوقع '+s.expectedMinutes+' دقيقة، عدّى '+s.waitedMinutes+' دقيقة'):'');
  }).catch(function(){});
}
function load(){
  fetch('/menu/'+token).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});}).then(function(x){
    if(!x.ok){q('offline').hidden=false;return;}
    menu=x.j; q('shop').textContent=menu.shopName||'المنيو';
    q('table').textContent='ترابيزة '+(menu.tableNumber||'')+(menu.area?(' — '+menu.area):'');
    q('offline').hidden=true; render(); sync(); if(menu.sessionOpen){q('status').hidden=false;poll();}
  }).catch(function(){q('offline').hidden=false;});
}
q('send').onclick=send;
q('complain').onclick=function(){
  fetch('/menu/'+token+'/complaint',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'الطلب اتأخر'})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(x){ if(x.ok){q('complain').hidden=true;q('complained').hidden=false;} else toast(x.j.message||''); })
    .catch(function(){q('offline').hidden=false;});
};
load(); setInterval(poll,5000);
})();`;

@Controller('m')
export class MenuPageController {
  /** صفحة المنيو نفسها. */
  @Public() @Get(':token') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  page(@Param('token') _t: string) { return PAGE; }

  @Public() @Get('app.js') @Header('Content-Type', 'application/javascript; charset=utf-8')
  js() { return JS; }

  @Public() @Get('app.css') @Header('Content-Type', 'text/css; charset=utf-8')
  css() { return CSS; }
}

/** مكتبة رسم الـQR (MIT، qrcode-generator) بتتقدم من نفس السيرفر عشان الصفحة تفضل بلا أي مصدر خارجي. */
@Controller('cards')
export class CardsAssetController {
  @Public() @Get('qr.js') @Header('Content-Type', 'application/javascript; charset=utf-8')
  qr() { return readFileSync(join(__dirname, '..', 'assets', 'qr.js'), 'utf8'); }
}
