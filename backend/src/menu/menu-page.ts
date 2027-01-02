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
<div id="tools" class="tools">
  <input id="q" type="search" placeholder="دوّر على صنف… (عربي أو إنجليزي)" autocomplete="off">
  <div id="cats" class="cats"></div>
</div>
<button id="billBtn" class="ghost" style="margin:0 12px 8px">شوف حسابي</button>
<section id="bill" class="card" hidden><div class="row"><b>حسابك</b><span id="billTable"></span></div><div id="billLines"></div><div id="billTotal" style="font-weight:900;margin-top:8px"></div></section>
<div id="offline" class="card warn" hidden>مش قادر أوصل للمطعم. اتأكد إنك على واي فاي المكان، وبعدها حدّث الصفحة.
<div id="wifi" class="wifi"></div></div>
<main id="menu"></main>
<div id="cartBar" class="bar" hidden><div id="cartSum"></div><button id="send">أرسل الطلب</button></div>
<section id="status" class="card" hidden>
  <div class="row"><b>طلبك</b><span id="stage"></span></div>
  <div id="expected" class="sub"></div>
  <div id="rounds" class="sub"></div>
  <button id="complain" class="ghost">طلبي اتأخر</button>
  <div id="complained" class="sub" hidden>وصلت شكوتك، الكاشيير جاي حالًا.</div>
</section>
<section id="rate" class="card" hidden>
  <div class="row"><b>قيّم تجربتك</b><span class="sub">نجمة من ٥</span></div>
  <div id="stars" style="display:flex;gap:8px;margin-top:10px">
    <button class="ghost star" data-v="1">★</button><button class="ghost star" data-v="2">★</button><button class="ghost star" data-v="3">★</button><button class="ghost star" data-v="4">★</button><button class="ghost star" data-v="5">★</button>
  </div>
  <button id="rateSend" class="ghost" hidden>إرسال التقييم</button>
  <div id="rated" class="sub" hidden>شكرًا لك، تقييمك وصل.</div>
</section>
<div id="sheet" class="sheet" hidden></div>
<div id="note" class="toast" hidden></div>
<script src="/m/app.js"></script></body></html>`;

const CSS = `:root{--navy:#203B60;--blue:#1D5CD6;--bg:#F6F8FB;--ink:#12233A}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);padding-bottom:88px}
header{background:var(--navy);color:#fff;padding:14px 16px}header #shop{font-weight:700;font-size:18px}header .sub{opacity:.85;font-size:13px;margin-top:2px}
main{padding:12px 12px 0}h3{margin:16px 4px 8px;font-size:15px;color:var(--navy)}
/* المتصفح بيدي [hidden] واجهة المستخدم، وCSS بتاعنا بيعمل display على .bar/.sheet —
   فشريط «أرسل الطلب» كان بيبان فاضي قبل ما العميل يضيف أي صنف. */
[hidden]{display:none!important}
/* بحث + تصنيفات ثابتة فوق: العميل بيدور بسرعة والتصنيف الحالي متعلّم عليه */
.tools{position:sticky;top:0;z-index:5;background:var(--bg);padding:8px 12px 6px;box-shadow:0 2px 8px #12233a14}
.tools input{width:100%;border:1px solid #cfd8e6;border-radius:12px;padding:11px 14px;font-size:15px;background:#fff;color:var(--ink)}
.tools input::-webkit-search-cancel-button{-webkit-appearance:none}
.cats{display:flex;gap:8px;overflow-x:auto;margin-top:8px;padding-bottom:4px;scrollbar-width:none}
.cats::-webkit-scrollbar{display:none}
.cats button{border:1px solid #cfd8e6;background:#fff;color:var(--ink);border-radius:999px;padding:7px 14px;font-size:14px;white-space:nowrap}
.cats button.on{background:var(--navy);border-color:var(--navy);color:#fff;font-weight:700}
.item .th{width:56px;height:56px;border-radius:10px;object-fit:cover;flex:0 0 auto;background:#EEF2F8}
.item .th.empty{display:flex;align-items:center;justify-content:center;color:#B9C4D4;font-size:22px}
.item .nm .en{display:block;font-size:12px;color:#5b6b80;font-weight:400;margin-top:2px}
.none{color:#5b6b80;text-align:center;padding:24px 8px;font-size:14px}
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
@media print{.bar,.toast{display:none}}
.sheet{position:fixed;inset-inline:0;bottom:0;background:#fff;border-radius:16px 16px 0 0;padding:14px;box-shadow:0 -6px 24px #0002;max-height:80vh;overflow:auto}
.sheet .gname{font-weight:700;margin:10px 2px 6px;font-size:14px}
.sheet .opts{display:flex;flex-wrap:wrap;gap:8px}
.sheet .chip{border:1px solid #cfd8e6;background:#fff;color:#12233A;border-radius:999px;padding:8px 14px;font-size:14px}
.sheet .chip.on{background:var(--blue);border-color:var(--blue);color:#fff}
.sheet .ok{display:block;width:100%;margin-top:14px;border:0;background:#12805c;color:#fff;border-radius:12px;padding:14px;font-size:16px;font-weight:700}
.sheet button.ghost{display:block;width:100%;margin-top:8px}`;

const JS = `(function(){
var m=location.pathname.match(/^\\/m\\/([A-Za-z0-9]{6,64})/); if(!m) return; var token=m[1];
var cart=[], menu=null, pending=null;
function q(id){return document.getElementById(id);}
// الطلب من غير نت: السلة والطلب المستني بيتخزنوا على الموبايل، ومفتاح الإرسال بيفضل نفسه فمفيش تكرار
function store(k,v){try{localStorage.setItem('almr-'+token+'-'+k,JSON.stringify(v));}catch(e){}}
function fetchStored(k){try{var s=localStorage.getItem('almr-'+token+'-'+k);return s?JSON.parse(s):null;}catch(e){return null;}}
function drop(k){try{localStorage.removeItem('almr-'+token+'-'+k);}catch(e){}}
function money(p){return (p/100).toFixed(2);}
function toast(t){var n=q('note');n.textContent=t;n.hidden=false;clearTimeout(n._t);n._t=setTimeout(function(){n.hidden=true;},2600);}
function find(id){var out=null;(menu.groups||[]).forEach(function(g){g.items.forEach(function(i){if(i.id===id)out=i;});});return out;}
function optsOf(it){return (it.optionGroups||[]);}
function render(){
  var main=q('menu'); main.innerHTML='';
  var term=normText(q('q')?q('q').value:'');
  var shown=0;
  (menu.groups||[]).forEach(function(g){
    var items=g.items.filter(function(it){ return !term || hit(it,g,term); });
    if(!items.length) return;
    var h=document.createElement('h3'); h.textContent=g.name; h.id='cat-'+g.id; main.appendChild(h);
    items.forEach(function(it){
      shown++;
      var d=document.createElement('div'); d.className='item'; d.id='item-'+it.id;
      // الصورة: لو الصنف له صورة بنجيبها من السيرفر بنسختها، ولو مفيش بنحط مكان فاضي مرتب
      var th;
      if(it.imageV){
        th=document.createElement('img'); th.className='th'; th.alt=''; th.loading='lazy';
        th.src='/menu/'+token+'/image/'+it.id+'?v='+it.imageV;
        th.onerror=function(){ var p=document.createElement('div'); p.className='th empty'; p.textContent='🍽'; if(th.parentNode) th.parentNode.replaceChild(p,th); };
      } else { th=document.createElement('div'); th.className='th empty'; th.textContent='🍽'; }
      var nm=document.createElement('div'); nm.className='nm'; nm.textContent=it.name;
      if(it.nameEn){ var en=document.createElement('span'); en.className='en'; en.textContent=it.nameEn; nm.appendChild(en); }
      var pr=document.createElement('div'); pr.className='pr'; pr.textContent=money(it.pricePiasters);
      var b=document.createElement('button'); b.textContent='+';
      b.onclick=function(){ if(optsOf(it).length) openSheet(it); else add(it,[]); };
      d.appendChild(th); d.appendChild(nm); d.appendChild(pr); d.appendChild(b);
      main.appendChild(d);
    });
  });
  if(!shown){ var n=document.createElement('div'); n.className='none'; n.textContent='مفيش صنف بالاسم ده. جرّب كلمة تانية أو اختار من التصنيفات فوق.'; main.appendChild(n); }
  spy();
}
// بحث عربي وإنجليزي: تشكيل وتطويل وأشكال الحروف بتتشال، و«ا/أ/إ» و«ي/ى» و«ه/ة» واحد
function normText(s){
  return String(s||'').toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g,'')
    .replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي')
    .trim();
}
function hit(it,g,term){
  var hay=normText([it.name,it.nameEn,g.name].join(' '));
  return term.split(/\s+/).every(function(w){ return hay.indexOf(w)>=0; });
}
// شريط التصنيفات الثابت: الضغط بينزّل للقسم، والتصنيف الحالي بيتعلّم عليه وانت بتنزل
function buildChips(){
  var box=q('cats'); if(!box) return; box.innerHTML='';
  (menu.groups||[]).forEach(function(g){
    var b=document.createElement('button'); b.textContent=g.name; b.setAttribute('data-g',String(g.id));
    b.onclick=function(){
      var h=document.getElementById('cat-'+g.id); if(!h) return;
      var y=h.getBoundingClientRect().top+window.scrollY-((q('tools')?q('tools').offsetHeight:0)+8);
      window.scrollTo({top:y<0?0:y,behavior:'smooth'});
    };
    box.appendChild(b);
  });
}
function spy(){
  var heads=[].slice.call(document.querySelectorAll('main h3'));
  if(!heads.length) return;
  var top=(q('tools')?q('tools').offsetHeight:0)+10, cur=heads[0];
  heads.forEach(function(h){ if(h.getBoundingClientRect().top<=top+4) cur=h; });
  var id=String(cur.id||'').replace('cat-','');
  [].slice.call(document.querySelectorAll('#cats button')).forEach(function(b){ b.classList.toggle('on', b.getAttribute('data-g')===id); });
}
window.addEventListener('scroll', spy, {passive:true});
window.addEventListener('resize', spy);
function add(it,optionIds){
  var sig=it.id+':'+optionIds.slice().sort().join('.');
  var row=cart.filter(function(c){return c.sig===sig;})[0];
  if(row) row.qty++; else cart.push({sig:sig,itemId:it.id,qty:1,options:optionIds,base:it.pricePiasters});
  sync();
}
function delta(it,ids){var d=0;optsOf(it).forEach(function(g){(g.options||[]).forEach(function(o){if(ids.indexOf(o.id)>=0)d+=o.priceDeltaPiasters||0;});});return d;}
function sync(){
  var n=0,total=0;
  cart.forEach(function(c){n+=c.qty;var it=find(c.itemId);if(it)total+=(c.base+delta(it,c.options))*c.qty;});
  q('cartBar').hidden=n===0; q('cartSum').textContent=n?(n+' صنف — '+money(total)):'';
  store('cart',cart);
}
function openSheet(it){
  pending={item:it,sel:{}};
  optsOf(it).forEach(function(g){
    var def=(g.options||[]).filter(function(o){return o.isDefault;}).map(function(o){return o.id;});
    pending.sel[g.id]=def.slice();
  });
  var sheet=q('sheet'); sheet.innerHTML=''; sheet.hidden=false;
  var h=document.createElement('h3'); h.textContent=it.name; sheet.appendChild(h);
  optsOf(it).forEach(function(g){
    var t=document.createElement('div'); t.className='gname'; t.textContent=g.name+(g.required?' *':''); sheet.appendChild(t);
    var wrap=document.createElement('div'); wrap.className='opts';
    (g.options||[]).forEach(function(o){
      var chip=document.createElement('button'); chip.className='chip'+(pending.sel[g.id].indexOf(o.id)>=0?' on':'');
      chip.textContent=o.name+(o.priceDeltaPiasters?(' +'+money(o.priceDeltaPiasters)):'');
      chip.onclick=function(){
        var cur=pending.sel[g.id];
        if(g.multiple){ var i=cur.indexOf(o.id); if(i>=0)cur.splice(i,1); else cur.push(o.id); }
        else pending.sel[g.id]=[o.id];
        openSheetRefresh();
      };
      wrap.appendChild(chip);
    });
    sheet.appendChild(wrap);
  });
  var ok=document.createElement('button'); ok.className='ok'; ok.textContent='أضف للسلة';
  ok.onclick=function(){
    var ids=[]; Object.keys(pending.sel).forEach(function(k){ids=ids.concat(pending.sel[k]);});
    var miss=optsOf(it).filter(function(g){return g.required && !(pending.sel[g.id]||[]).length;});
    if(miss.length){ toast('اختار '+miss[0].name); return; }
    add(it,ids); q('sheet').hidden=true;
  };
  sheet.appendChild(ok);
  var close=document.createElement('button'); close.className='ghost'; close.textContent='إلغاء';
  close.onclick=function(){q('sheet').hidden=true;}; sheet.appendChild(close);
}
function openSheetRefresh(){ var it=pending.item, sel=pending.sel; openSheet(it); pending.sel=sel; }
function send(){
  if(!cart.length) return;
  var lines=cart.map(function(c){return {itemId:c.itemId,qty:c.qty,options:c.options};});
  var key=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random());
  // بنحفظ الطلب بمفتاحه قبل المحاولة: لو النت قطع، نفس الطلب بيتصرف بنفس المفتاح فمايتكررش
  store('pending',{lines:lines,clientKey:key,at:Date.now()});
  flush();
}
function flush(){
  var p=fetchStored('pending'); if(!p) return;
  q('send').disabled=true;
  fetch('/menu/'+token+'/order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({lines:p.lines,clientKey:p.clientKey})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(x){
      q('send').disabled=false;
      if(x.j&&x.j.duplicate){drop('pending');cart=[];sync();toast('طلبك وصل خلاص.');q('status').hidden=false;poll();return;}
      if(!x.ok){drop('pending');toast(x.j.message||'مش قادر أبعت الطلب');return;}
      drop('pending');cart=[];sync();
      // الرسالة بتقول اللي حصل فعلًا: المطبخ ولا البار، ولا الاتنين، ولا الطلب ما اترسلش لأي محطة
      const st=(x.j&&x.j.stations)||[];
      const has=(s)=>st.indexOf(s)>=0;
      toast(has('KITCHEN')&&has('DRINKS')?'طلبك اترسل للمطبخ والبار.'
        :has('KITCHEN')?'طلبك اترسل للمطبخ.'
        :has('DRINKS')?'طلبك اترسل للبار.'
        :(x.j&&x.j.tickets>0)?'طلبك اترسل.'
        :'طلبك اتسجل بس ما اترسلش لأي محطة — كلّم الكاشير.');
      q('status').hidden=false;poll();
    }).catch(function(){q('send').disabled=false;q('offline').hidden=false;toast('الطلب محفوظ على الموبايل، هيتصرف أول ما النت يرجع.');});
}
function poll(){
  fetch('/menu/'+token+'/status').then(function(r){return r.json();}).then(function(s){
    if(!s.sessionOpen){q('status').hidden=true;return;}
    q('status').hidden=false;
    var st=s.stages||{}; q('stage').textContent=st.served?'اتقدم':st.ready?'جاهز':st.preparing?'بيتجهز':'اتسجل';
    q('expected').textContent=(s.expectedMinutes?('الوقت المتوقع '+s.expectedMinutes+' دقيقة، عدّى '+s.waitedMinutes+' دقيقة'):'');
    // عدّاد لكل جولة: الأقرب للجاهزية فوق، وتحته سطر لكل جولة بحالتها
    var rs=s.rounds||[];
    if(!rs.length){ q('rounds').textContent=''; }
    else if(s.allReady){ q('rounds').textContent='كل طلباتك جاهزة.'; }
    else {
      var first=null; for(var i=0;i<rs.length;i++){ if(!rs[i].ready){ first=rs[i]; break; } }
      var head='';
      if(first){ head = first.status==='COUNTDOWN' ? ('طلبك جاهز خلال '+first.remainingMinutes+' دقيقة') : 'جارٍ التحضير، فاضل شوية'; }
      var lines=[];
      for(var j=0;j<rs.length;j++){
        var r=rs[j];
        var t=r.status==='READY' ? 'جاهز' : r.status==='COUNTDOWN' ? ('فاضل '+r.remainingMinutes+' دقيقة') : 'جارٍ التحضير، فاضل شوية';
        lines.push('الطلب '+(j+1)+': '+t);
      }
      q('rounds').innerHTML='<b>'+head+'</b><br>'+lines.join('<br>');
    }
  }).catch(function(){});
}
function load(){
  fetch('/menu/'+token).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});}).then(function(x){
    if(!x.ok){q('offline').hidden=false;return;}
    menu=x.j; q('shop').textContent=menu.shopName||'المنيو';
    q('table').textContent='ترابيزة '+(menu.tableNumber||'')+(menu.area?(' — '+menu.area):'');
    q('offline').hidden=true;
    var saved=fetchStored('cart'); if(saved&&saved.length){cart=saved;}
    render(); sync();
    buildChips(); spy();
    if(fetchStored('pending')) flush();
    if(menu.sessionOpen){q('status').hidden=false;poll();}
    checkRated();
  }).catch(function(){q('offline').hidden=false;});
}
// البحث بيفلتر على طول وهو بيكتب
q('q').oninput=function(){ render(); };
// «شوف حسابي»: الإجمالي للعميل هو بس، في أي وقت، من غير أي موافقة من الكاشيير
q('billBtn').onclick=function(){
  fetch('/menu/'+token+'/bill').then(function(r){return r.json();}).then(function(b){
    var box=q('billLines'); box.innerHTML='';
    (b.lines||[]).forEach(function(l){
      var d=document.createElement('div'); d.className='row';
      var n=document.createElement('span'); n.textContent=l.qty+' × '+l.name+(l.options?(' ('+l.options+')'):'');
      var p=document.createElement('span'); p.textContent=money(l.unitPricePiasters*l.qty);
      d.appendChild(n); d.appendChild(p); box.appendChild(d);
    });
    q('billTotal').textContent='الإجمالي: '+money(b.totalPiasters);
    q('bill').hidden=false;
  }).catch(function(){ toast('مش قادر أجيب الحساب، جرّب تاني.'); });
};
var myStars=0;
Array.prototype.forEach.call(document.querySelectorAll('.star'),function(btn){
  btn.onclick=function(){
    myStars=Number(btn.getAttribute('data-v'));
    Array.prototype.forEach.call(document.querySelectorAll('.star'),function(b2){
      b2.style.color=Number(b2.getAttribute('data-v'))<=myStars?'#E0A100':'';
    });
    q('rateSend').hidden=false;
  };
});
q('rateSend').onclick=function(){
  if(!myStars) return;
  fetch('/menu/'+token+'/rating',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({stars:myStars})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(x){ if(x.ok){q('rate').hidden=true;q('rated').hidden=false;} else toast(x.j.message||'مش قادر أسجل التقييم'); })
    .catch(function(){ toast('مش قادر أسجل التقييم، جرّب لما النت يرجع.'); });
};
q('send').onclick=send;
// أول ما النت يرجع، أو كل ربع دقيقة، بنحاول نصرف الطلب المستني
window.addEventListener('online',function(){flush();});
setInterval(function(){ if(fetchStored('pending')) flush(); },15000);
q('complain').onclick=function(){
  fetch('/menu/'+token+'/complaint',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:'الطلب اتأخر'})})
    .then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});})
    .then(function(x){ if(x.ok){q('complain').hidden=true;q('complained').hidden=false;} else toast(x.j.message||''); })
    .catch(function(){q('offline').hidden=false;});
};
function checkRated(){
  fetch('/menu/'+token+'/status').then(function(r){return r.json();}).then(function(s){
    if(s.settled && !s.rated) q('rate').hidden=false;
  }).catch(function(){});
}
load(); setInterval(poll,5000);
})();`;

@Controller('m')
export class MenuPageController {
  // ملفات الصفحة بتتسجل قبل :token، وإلا «app.js» و«app.css» كانوا بيتفسّروا كأنهم كود ترابيزة
  // والصفحة كانت بتستلم HTML مكان السكربت والستايل، فالمنيو مايشتغلش على الموبايل.
  @Public() @Get('app.js') @Header('Content-Type', 'application/javascript; charset=utf-8')
  js() { return JS; }

  @Public() @Get('app.css') @Header('Content-Type', 'text/css; charset=utf-8')
  css() { return CSS; }

  /** صفحة المنيو نفسها. */
  @Public() @Get(':token') @Header('Content-Security-Policy', CSP) @Header('Content-Type', 'text/html; charset=utf-8')
  page(@Param('token') _t: string) { return PAGE; }
}

/** مكتبة رسم الـQR (MIT، qrcode-generator) بتتقدم من نفس السيرفر عشان الصفحة تفضل بلا أي مصدر خارجي. */
@Controller('cards')
export class CardsAssetController {
  @Public() @Get('qr.js') @Header('Content-Type', 'application/javascript; charset=utf-8')
  qr() { return readFileSync(join(__dirname, '..', 'assets', 'qr.js'), 'utf8'); }
}
