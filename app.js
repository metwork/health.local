'use strict';
const el=id=>document.getElementById(id);
const fmt=(n,d=0)=>n==null?'—':n.toLocaleString('de-DE',{maximumFractionDigits:d});
const duration=n=>n==null?'—':Math.floor(Math.round(n*60)/60)+' h '+String(Math.round(n*60)%60).padStart(2,'0');
const date=d=>d.split('-').reverse().join('.');
const colors=['#70e1ba','#b8a5ff','#ff968a','#7dcaff'];
const phases=['#816ae4','#daafff','#80bbff','#91a3b4'];
const metrics=[
  ['steps','Schritte','Ø pro Tag',n=>fmt(n)],
  ['sleep','Schlaf','Ø pro Schlaftag',duration],
  ['pulse','Herzfrequenz','Ø der Tagesmittel',n=>fmt(n)+' bpm'],
  ['weight','Gewicht','Letzter Messwert',n=>fmt(n,2)+' kg']
];
let days=[],index=0,cursor=0,today,timer,request=0,geometry;
const plot=el('plot');
function signedOut(message='') {
  clearTimeout(timer);
  request++;
  days=[];
  el('overview').hidden=el('account').hidden=true;
  el('login').hidden=false;
  if(!window.isSecureContext) {
    el('token').disabled=true;
    message='Bitte über HTTPS öffnen.';
  }
  el('error').textContent=message;
  for(const name of ['rows','metrics','detail','subtitle','sync','legend']) el(name).replaceChildren();
  plot.width=1;
}
async function session() {
  const r=await fetch('/session');
  if(!r.ok) return signedOut();
  const data=await r.json();
  today=data.today;
  timer=setTimeout(()=>signedOut('Sitzung abgelaufen.'),Math.max(0,data.expires-Date.now()));
  el('login').hidden=true;
  el('overview').hidden=el('account').hidden=false;
  preset(30);
}
el('credentials').onsubmit=async e=>{
  e.preventDefault();
  const token=el('token').value.trim();
  el('token').value='';
  if(!window.isSecureContext) return signedOut('Bitte über HTTPS öffnen.');
  try {
    const r=await fetch('/session',{method:'POST',headers:{'X-Health-UI':'1',Authorization:'Bearer '+token}});
    if(!r.ok) return signedOut('Anmeldung fehlgeschlagen. Prüfe deinen READ_TOKEN.');
    await session();
    if(!el('login').hidden) signedOut('Sitzung konnte nicht gestartet werden. Prüfe HTTPS und Cookies.');
  } catch { signedOut('Server nicht erreichbar.'); }
};
el('logout').onclick=async()=>{
  signedOut();
  try {
    const r=await fetch('/session',{method:'DELETE',headers:{'X-Health-UI':'1'}});
    if(!r.ok) throw Error();
  } catch {signedOut('Abmeldung nicht bestätigt. Bitte Website-Daten löschen.');}
};
function preset(n) {
  el('to').value=today;
  el('from').value=new Date(Date.parse(today)-(n-1)*86400000).toISOString().slice(0,10);
  load(n);
}
for(const button of document.querySelectorAll('[data-n]')) button.onclick=()=>preset(+button.dataset.n);
el('dates').onsubmit=e=>{e.preventDefault();load();};
el('refresh').onclick=()=>load();
async function load(n) {
  const id=++request;
  const from=el('from').value,to=el('to').value;
  for(const b of document.querySelectorAll('[data-n]')) b.setAttribute('aria-pressed',+b.dataset.n===n);
  el('info').textContent='Lade Daten …';
  for(const node of document.querySelectorAll('article,#metrics')) node.hidden=true;
  try {
    const r=await fetch('/dashboard?'+new URLSearchParams({from,to}));
    if(id!==request) return;
    if(r.status===401) return signedOut('Bitte erneut anmelden.');
    if(r.status===400) {el('info').textContent='Wähle einen gültigen Zeitraum von höchstens 366 Tagen.';return;}
    if(!r.ok) throw Error();
    const data=await r.json();
    if(id!==request) return;
    days=data.days;
    el('sync').textContent=data.last?'Letzter Empfang · '+new Date(data.last).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'Noch kein Empfang';
    el('info').textContent=days.some(r=>r.pulse!=null||r.rest!=null||r.steps!=null||r.weight!=null||r.sleep!=null||r.energy!=null||r.distance!=null)?'':'Keine Messwerte im Zeitraum. Prüfe den Zeitraum oder starte „Sync Now“ in Life Dashboard.';
    for(const node of document.querySelectorAll('article,#metrics')) node.hidden=false;
    el('rows').replaceChildren();
    for(const r of [...days].reverse()) {
      const row=el('rows').insertRow();
      for(const value of [date(r.date),fmt(r.steps),fmt(r.distance,2),fmt(r.energy),duration(r.sleep),fmt(r.pulse),fmt(r.rest),fmt(r.weight,2)])
        row.insertCell().textContent=value;
    }
    el('metrics').replaceChildren();
    metrics.forEach(([key,name,caption,format],i)=>{
      const values=days.map(r=>r[key]).filter(Number.isFinite);
      const value=i===3?values.at(-1):values.reduce((a,b)=>a+b,0)/values.length;
      const btn=document.createElement('button');
      for(const [tag,text] of [['span',name],['b',values.length?format(value):'—'],['small',caption]]) {
        const node=document.createElement(tag);node.textContent=text;btn.append(node);
      }
      btn.onclick=()=>show(i);
      el('metrics').append(btn);
    });
    show(index);
  } catch {if(id===request) el('info').textContent='Daten konnten nicht geladen werden. Versuche es erneut.';}
}
function show(i) {
  index=i;
  [...el('metrics').children].forEach((b,j)=>b.setAttribute('aria-pressed',i===j));
  const [key,name]=metrics[i];
  const count=days.filter(r=>r[key]!=null).length;
  el('title').textContent=name;
  el('subtitle').textContent=date(days[0].date)+' – '+date(days.at(-1).date)+' · '+count+'/'+days.length+' Tage mit Messung';
  cursor=days.findLastIndex(r=>r[key]!=null);
  if(cursor<0) cursor=days.length-1;
  draw();
}
function draw() {
  if(!days.length||!plot.clientWidth) return;
  const [key,, ,format]=metrics[index],r=days[cursor];
  const w=plot.clientWidth,h=plot.clientHeight,dpr=window.devicePixelRatio||1;
  plot.width=w*dpr;plot.height=h*dpr;
  const c=plot.getContext('2d');c.scale(dpr,dpr);
  const left=49,bottom=h-32,step=(w-left-12)/days.length;
  geometry={left,step};
  const x=i=>left+step*(i+.5);
  const series=index===2?['pulse','rest']:[key];
  const vals=days.flatMap(row=>series.map(k=>row[k])).filter(Number.isFinite);
  const min=vals.length?Math.min(...vals):0,max=vals.length?Math.max(...vals):1;
  const pad=Math.max((max-min)*.12,index===3 ? 0.2 : 1);
  const base=index<2?0:Math.max(0,min-pad);
  const y=v=>bottom-(v-base)/(max+pad-base)*(bottom-15);
  c.font='12px system-ui';c.fillStyle='#a3b6be';c.textAlign='right';
  for(let i=0;i<=4;i++) {
    const v=base+(max+pad-base)*i/4;
    c.fillText(fmt(v,index===3?2:index===1?1:0),left-8,y(v)+4);
    c.fillStyle='#28363e';c.fillRect(left,y(v),w-left,1);c.fillStyle='#a3b6be';
  }
  c.textAlign='center';
  days.forEach((row,i)=>{
    if(i%Math.ceil(61/step)===0) c.fillText(date(row.date).slice(0,5),Math.min(w-20,x(i)),h-8);
  });
  c.fillStyle='#ffffff36';c.fillRect(x(cursor),7,1,bottom-7);
  const lineColors=[colors[index],'#ffcf70'];
  if(index<2) days.forEach((row,i)=>{
    let total=0;
    const bw=Math.min(46,Math.max(1,step*.68));
    (index===1?row.stages??[]:[row.steps]).forEach((v,j)=>{
      if(!Number.isFinite(v)) return;
      c.fillStyle=index===1?phases[j]:colors[0];
      c.fillRect(x(i)-bw/2,y(total+v),bw,y(total)-y(total+v));total+=v;
    });
  });
  else series.forEach((k,j)=>{
    c.strokeStyle=c.fillStyle=lineColors[j];c.lineWidth=2;
    days.forEach((row,i)=>{
      if(row[k]==null) return;
      const prev=days[i-1]?.[k];
      if(prev!=null){c.beginPath();c.moveTo(x(i-1),y(prev));c.lineTo(x(i),y(row[k]));c.stroke();}
      c.beginPath();c.arc(x(i),y(row[k]),i===cursor?4:step>8?2.6:1.3,0,Math.PI*2);c.fill();
    });
  });
  el('detail').textContent=date(r.date)+' · '+(r[key]==null?'—':format(r[key]));
  const labels=[
    ['Distanz '+fmt(r.distance,2)+' km','Aktive Energie '+fmt(r.energy)+' kcal'],
    ['Tief','REM','Leicht','Nicht klassifiziert'].map((s,i)=>s+' '+duration(r.stages?.[i])),
    ['Tagesmittel '+fmt(r.pulse)+' bpm','Ruhepuls '+fmt(r.rest)+' bpm',r.count?'Spanne '+r.low+'–'+r.high+' bpm':''],
    ['Letzte Messung des Tages']
  ][index];
  el('legend').replaceChildren();
  labels.forEach((s,i)=>{
    const span=document.createElement('span');
    span.textContent=s;
    if(index===1||index===2) span.style.color=(index===1?phases:lineColors)[i]??'';
    el('legend').append(span);
  });
}
function select(i) {cursor=Math.max(0,Math.min(days.length-1,i));draw();}
plot.onpointermove=plot.onpointerdown=e=>{if(geometry) select(Math.floor((e.offsetX-geometry.left)/geometry.step));};
plot.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();select(cursor+(e.key==='ArrowRight'?1:-1));}};
new ResizeObserver(draw).observe(plot);
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload();});
session().catch(()=>signedOut('Server nicht erreichbar.'));
