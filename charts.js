// Labels, unit, decimals, display color and chart shape.
const metrics={
  steps:['Schritte|Steps','',0,'#70e1ba','bar'],
  sleep:['Schlaf|Sleep','h',1,'#b8a5ff','bar'],
  pulse:['Herzfrequenz|Heart rate','bpm',0,'#ff968a'],
  weight:['Gewicht|Weight','kg',2,'#7dcaff'],
  rest:['Ruhepuls|Resting heart rate','bpm',0,'#ffcf70'],
  hrv:['HRV · SDNN|HRV · SDNN','ms',1,'#75d7dc'],
  distance:['Distanz|Distance','km',2,'#70e1ba','bar'],
  energy:['Aktive Energie|Active energy','kcal',0,'#ffae79','bar'],
  training:['Trainingsring|Exercise ring','min',0,'#8edba3','bar'],
  breathing:['Atemfrequenz|Respiratory rate','/min',1,'#80bbff'],
  oxygen:['Sauerstoffsättigung|Oxygen saturation','%',1,'#82ded9'],
  fat:['Körperfett|Body fat','%',1,'#ffcf70'],
  vo2:['VO₂max|VO₂ max','ml/kg/min',1,'#beafff']
};
const phaseColors=['#816ae4','#daafff','#80bbff','#91a3b4'];
let days=[],report=null,key='steps',cursor=0,geometry;
const plot=el('plot');
const nameOf=k=>translate(metrics[k][0]);
const format=(k,v)=>!Number.isFinite(v)?'—':k==='sleep'?duration(v):(fmt(v,metrics[k][2])+' '+metrics[k][1]).trim();
function add(parent,tag,value,cls) {
  const node=document.createElement(tag);
  node.textContent=value;
  if(cls) node.className=cls;
  parent.append(node);
  return node;
}
function preset(n) {
  el('to').value=today;
  el('from').value=new Date(Date.parse(today)-(n-1)*86400000).toISOString().slice(0,10);
  load(n);
}
for(const button of all('[data-n]')) button.onclick=()=>preset(+button.dataset.n);
el('dates').onsubmit=e=>{e.preventDefault();load();};
el('refresh').onclick=async()=>{
  try {
    const s=await statusInfo();
    if(!s.expires) return location.reload();
    const active=document.querySelector('[data-n][aria-pressed=true]');
    if(active) preset(+active.dataset.n);
    else load();
  } catch {text('info',translate(messages.network));}
};
async function load(n) {
  const id=++attempt;
  const from=el('from').value,to=el('to').value;
  for(const b of all('[data-n]')) b.setAttribute('aria-pressed',+b.dataset.n===n);
  text('info',t('Lade Daten …','Loading records …'));
  show('report',false);
  report=null;
  try {
    const r=await fetch('/dashboard?'+new URLSearchParams({from,to}));
    if(id!==attempt) return;
    if(r.status===401) {clearPrivate();return start();}
    if(r.status===400) return text('info',t('Wähle einen gültigen Zeitraum von höchstens 366 Tagen.','Choose a valid range of up to 366 days.'));
    if(!r.ok) throw Error();
    const data=await r.json();
    if(id!==attempt) return;
    report=data;
    days=data.days;
    render();
  } catch {if(id===attempt) text('info',translate(messages.network));}
}
function render() {
  const keys=Object.keys(metrics);
  const available=keys.filter(k=>days.some(r=>Number.isFinite(r[k])));
  if(!available.includes(key)) key=available[0]||'steps';
  text('sync',report.last?t('Letzter Empfang · ','Last sync · ')+new Date(report.last).toLocaleString(locale(),{dateStyle:'short',timeStyle:'short'}):t('Noch kein Empfang','No deliveries yet'));
  text('info',available.length?'':t('Keine Messwerte im Zeitraum. Wähle andere Daten oder starte „Sync Now“ in Life Dashboard.','No data in range. Try other dates or run Sync Now in Life Dashboard.'));
  show('report',true);
  el('metrics').replaceChildren();
  for(const k of keys.slice(0,4)) {
    const values=days.map(r=>r[k]).filter(Number.isFinite);
    const last=k==='weight';
    const value=last?values.at(-1):values.reduce((a,b)=>a+b,0)/values.length;
    const btn=add(el('metrics'),'button','');
    btn.dataset.metric=k;
    add(btn,'span',nameOf(k));
    add(btn,'b',format(k,value));
    add(btn,'small',last?t('Letzte Messung','Latest reading'):t('Messtage: ','Days recorded: ')+values.length);
    btn.onclick=()=>choose(k);
  }
  el('measure').replaceChildren();
  for(const k of keys) add(el('measure'),'option',nameOf(k)+(available.includes(k)?'':' —')).value=k;
  el('head').replaceChildren();
  const head=add(el('head'),'tr','');
  add(head,'th',t('Datum','Date'));
  const columns=available.length?available:keys.slice(0,4);
  for(const k of columns) add(head,'th',nameOf(k));
  el('rows').replaceChildren();
  for(const r of [...days].reverse()) {
    const row=el('rows').insertRow();
    row.insertCell().textContent=localDate(r.date);
    for(const k of columns) row.insertCell().textContent=format(k,r[k]);
  }
  el('relations').replaceChildren();
  for(const {x,y,n,r,lag} of report.relations) {
    const row=add(el('relations'),'div','','pairRow');
    const label=add(row,'div',nameOf(x)+' × '+(lag?t('Schlaf der Folgenacht','next night’s sleep'):nameOf(y)));
    add(label,'small',n+t(' Wertepaare',' paired days'));
    add(row,'b',r==null?'—':(r>0?'+':'')+fmt(r,2));
  }
  choose(key);
}
function comparison() {
  const {period}=report;
  const panel=el('compare');
  panel.replaceChildren();
  text('coverage','');
  if(!period) return text('period',t('Noch keine abgeschlossenen Tage.','No completed days selected.'));
  text('period',nameOf(key)+t(' · abgeschlossene Tage',' · completed days'));
  const {current,previous}=report.comparison[key];
  const max=Math.max(current.mean||0,previous.mean||0,1);
  for(const [sample,a,b] of [[current,period.from,period.to],[previous,period.previousFrom,period.previousTo]]) {
    const row=add(panel,'div','','pairRow');
    const label=add(row,'div',localDate(a)+' – '+localDate(b));
    add(label,'small',sample.count+'/'+period.length+t(' Tage',' days'));
    add(row,'b',format(key,sample.mean));
    const meter=add(panel,'div','','track');
    add(meter,'i','').style.width=(sample.mean||0)/max*100+'%';
  }
  const delta=current.mean-previous.mean;
  const covered=Math.min(current.count,previous.count)>=Math.ceil(period.length/2);
  const amount=key==='sleep'?fmt(Math.abs(delta)*60)+' min':format(key,Math.abs(delta));
  text('coverage',covered?t('Änderung im Tagesmittel  ','Change in daily mean  ')+(delta<0?'−':delta>0?'+':'')+amount:
    t('Für die Differenz braucht es in beiden Zeiträumen Werte an mindestens der Hälfte der Tage.','A difference requires data on at least half the days in each period.'));
}
el('measure').onchange=()=>choose(el('measure').value);
function choose(k) {
  key=k;
  el('measure').value=k;
  all('[data-metric]').forEach(btn=>btn.setAttribute('aria-pressed',btn.dataset.metric===k));
  const count=days.filter(r=>r[k]!=null).length;
  text('title',nameOf(k));
  text('subtitle',localDate(days[0].date)+' – '+localDate(days.at(-1).date)+' · '+count+'/'+days.length+t(' Tage mit Messung',' days recorded'));
  cursor=days.findLastIndex(r=>r[k]!=null);
  if(cursor<0) cursor=days.length-1;
  plot.setAttribute('aria-label',nameOf(k)+t(' · Mit Pfeiltasten durch die Tage navigieren.',' · Use arrow keys to navigate days.'));
  comparison();
  draw();
}
function draw() {
  if(!days.length||!plot.clientWidth) return;
  const r=days[cursor],chart=metrics[key],bars=chart[4]==='bar';
  const w=plot.clientWidth,h=plot.clientHeight,dpr=window.devicePixelRatio||1;
  plot.width=w*dpr;plot.height=h*dpr;
  const c=plot.getContext('2d');c.scale(dpr,dpr);
  const left=54,bottom=h-32,step=(w-left-12)/days.length;
  geometry={left,step};
  const x=i=>left+step*(i+.5);
  const vals=days.flatMap(row=>[row[key],row.rolling?.[key],key==='pulse'?row.rest:null]).filter(Number.isFinite);
  const min=vals.length?Math.min(...vals):0,max=vals.length?Math.max(...vals):1;
  const pad=Math.max((max-min)*.12,chart[2]?0.2:1);
  const base=bars?0:Math.max(0,min-pad);
  const y=v=>bottom-(v-base)/(max+pad-base)*(bottom-15);
  c.font='12px system-ui';c.fillStyle='#a3b6be';c.textAlign='right';
  for(let i=0;i<=4;i++) {
    const v=base+(max+pad-base)*i/4;
    c.fillText(fmt(v,Math.max(chart[2],max+pad-base<4?2:0)),left-8,y(v)+4);
    c.fillStyle='#28363e';c.fillRect(left,y(v),w-left,1);c.fillStyle='#a3b6be';
  }
  c.textAlign='center';
  days.forEach((row,i)=>{
    if(i%Math.ceil(61/step)===0) c.fillText(localDate(row.date).slice(...(language==='de'?[0,5]:[5,10])),Math.min(w-22,x(i)),h-8);
  });
  function line(get,color,dashed=false) {
    c.strokeStyle=c.fillStyle=color;c.lineWidth=dashed?2:1.75;
    c.setLineDash(dashed?[5,4]:[]);
    let active=false;
    c.beginPath();
    days.forEach((row,i)=>{
      const v=get(row);
      if(v==null){active=false;return;}
      if(active)c.lineTo(x(i),y(v));
      else c.moveTo(x(i),y(v));
      active=true;
    });
    c.stroke();c.setLineDash([]);
    days.forEach((row,i)=>{
      const v=get(row);
      if(v==null || (dashed && i!==cursor))return;
      c.beginPath();c.arc(x(i),y(v),i===cursor?4:step>8?2.4:1.2,0,Math.PI*2);c.fill();
    });
  }
  c.fillStyle='#ffffff36';c.fillRect(x(cursor),7,1,bottom-7);
  if(bars) days.forEach((row,i)=>{
    let total=0;
    const bw=Math.min(46,Math.max(1,step*.68));
    (key==='sleep'?row.stages??[]:[row[key]]).forEach((v,j)=>{
      if(!Number.isFinite(v)) return;
      c.fillStyle=key==='sleep'?phaseColors[j]:chart[3];
      c.fillRect(x(i)-bw/2,y(total+v),bw,y(total)-y(total+v));total+=v;
    });
  });
  else line(row=>row[key],chart[3]);
  if(key==='pulse') line(row=>row.rest,metrics.rest[3]);
  const trend=days.some(item=>item.rolling?.[key]!=null);
  if(trend) line(row=>row.rolling?.[key],'#f4fbff',true);
  text('detail',localDate(r.date)+' · '+format(key,r[key]));
  el('detail').style.color=chart[3];
  el('legend').replaceChildren();
  const label=(title,value,color)=>{add(el('legend'),'span',title+' '+value).style.color=color;};
  if(key==='steps') for(const k of ['distance','energy']) label(nameOf(k),format(k,r[k]),metrics[k][3]);
  if(key==='sleep') ['Tief|Deep','REM|REM','Leicht|Light','Unbestimmt|Unspecified'].forEach((s,i)=>label(translate(s),duration(r.stages?.[i]),phaseColors[i]));
  if(key==='pulse') {
    label(nameOf('rest'),format('rest',r.rest),metrics.rest[3]);
    if(r.count) label(t('Spanne','Range'),r.low+'–'+r.high+' bpm · n = '+r.count,chart[3]);
  }
  if(trend) label(t('┄ 7-Tage-Mittel','┄ 7-day mean'),format(key,r.rolling?.[key]),'#eef5f9');
  const aggregation=['rest','weight','fat','vo2'].includes(key)?t('Letzte Messung des Tages.','Last reading of each day.'):
    bars?t('Tagessummen.','Daily totals.'):t('Tagesmittel.','Daily means.');
  text('rollingHint',aggregation+' '+t('Die gestrichelte Linie erscheint ab vier Messtagen in sieben abgeschlossenen Tagen.','The dashed line requires four recorded days within seven completed days.'));
}
function select(i) {cursor=Math.max(0,Math.min(days.length-1,i));draw();}
plot.onpointermove=plot.onpointerdown=e=>{if(geometry) select(Math.floor((e.offsetX-geometry.left)/geometry.step));};
plot.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();select(cursor+(e.key==='ArrowRight'?1:-1));}};
new ResizeObserver(draw).observe(plot);
start().catch(()=>{setLanguage('de');enter('login',translate(messages.network));});
