import {DatabaseSync} from 'node:sqlite';
import {parentPort,workerData} from 'node:worker_threads';
const DAY=86400000;
const berlin=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
export const day=ms=>berlin.format(ms);
const stages=['deep','rem','light','sleeping'];

// Sweep overlapping intervals once, retaining the most specific sleep stage.
function sleep(intervals) {
  const events=[];
  for(const [a,b,i] of intervals) events.push([a,i,1],[b,i,-1]);
  const active=stages.map(()=>0), hours=stages.map(()=>0);
  let prev=0;
  for(const [at,index,delta] of events.sort((a,b)=>a[0]-b[0])) {
    const i=active.findIndex(n=>n>0);
    if(i>=0) hours[i]+=(at-prev)/3600000;
    active[index]+=delta;
    prev=at;
  }
  return hours;
}
const averages={
  heart_rate_variability:['hrv','heart_rate_variability_millis'],
  oxygen_saturation:['oxygen','percentage'],
  respiratory_rate:['breathing','rate']
};
const latest={
  body_fat:['fat','percentage'],
  vo2_max:['vo2','vo2_ml_per_min_per_kg'],
  activity_rings:['training','exercise_minutes']
};
const metrics=['steps','distance','energy','sleep','rest','weight','pulse',
  ...Object.values({...averages,...latest}).map(([key])=>key)];
function describe(rows,key) {
  const values=rows.map(r=>r[key]).filter(Number.isFinite);
  const sum=values.reduce((a,b)=>a+b,0);
  return {count:values.length,mean:values.length?sum/values.length:null};
}

// A missing calendar day must not change the lag.
export function correlate(days,x,y,lag) {
  const pairs=days.map((r,i)=>[r[x],days[i+lag]?.[y]]).filter(pair=>pair.every(Number.isFinite));
  const n=pairs.length;
  const result={x,y,lag,n,r:null};
  if(n<14) return result;
  const mean=i=>pairs.reduce((s,p)=>s+p[i],0)/n;
  const mx=mean(0),my=mean(1);
  let xx=0,yy=0,xy=0;
  for(const [a,b] of pairs) {
    xx+=(a-mx)**2;
    yy+=(b-my)**2;
    xy+=(a-mx)*(b-my);
  }
  if(xx>1e-10 && yy>1e-10) result.r=Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy)));
  return result;
}

export function summary(db,from,to,today=day(Date.now())) {
  const start=Date.parse(from), end=Date.parse(to);
  if(![from,to].every(d=>/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0,10)===d && d>='1900-01-01' && d<='9998-12-31') || start>end || end-start>=366*DAY) return null;
  const closedEnd=Math.min(end,Date.parse(today)-DAY);
  const length=Math.max(0,1+(closedEnd-start)/DAY);
  const offset=Math.max(6,length);
  const first=start-offset*DAY;
  const rows=new Map();
  for(let ms=first;ms<=end;ms+=DAY) {
    const date=new Date(ms).toISOString().slice(0,10);
    rows.set(date,{date,intervals:[],count:0,sum:0,series:{}});
  }
  const query=db.prepare(`SELECT at_ms,end_ms,data FROM current_samples
    WHERE kind=? AND at_ms>=? AND at_ms<? ORDER BY at_ms,id`);
  for(const type of ['daily_totals','heart_rate','resting_heart_rate','weight','sleep',...Object.keys(averages),...Object.keys(latest)]) {
    let hour,local;
    for(const entry of query.iterate(type,first-2*DAY,end+2*DAY)) {
      const o=JSON.parse(entry.data);
      const time=type==='sleep'?entry.end_ms:entry.at_ms;
      if(time==null) continue;
      const h=Math.floor(time/3600000);
      if(h!==hour) {hour=h;local=day(time);}
      const r=rows.get((type==='daily_totals'||type==='activity_rings')?o.date:local);
      if(!r) continue;
      if(type==='daily_totals') {
        if(Number.isFinite(o.steps)) r.steps=o.steps;
        if(Number.isFinite(o.distance_meters)) r.distance=o.distance_meters/1000;
        if(Number.isFinite(o.active_calories)) r.energy=o.active_calories;
      }
      if(latest[type]) {
        const [key,field]=latest[type];
        if(Number.isFinite(o[field])) r[key]=o[field];
      }
      if(averages[type]) {
        const [key,field]=averages[type];
        if(key==='hrv' && o.method && o.method!=='sdnn') continue;
        if(!Number.isFinite(o[field])) continue;
        const series=r.series[key]??={sum:0,count:0};
        series.sum+=o[field];
        series.count++;
      }
      if(type==='weight' && Number.isFinite(o.kilograms)) r.weight=o.kilograms;
      if(type==='resting_heart_rate' && Number.isFinite(o.bpm)) r.rest=o.bpm;
      if(type==='heart_rate' && Number.isFinite(o.bpm)) {
        r.count++; r.sum+=o.bpm;
        r.low=Math.min(r.low??Infinity,o.bpm);
        r.high=Math.max(r.high??-Infinity,o.bpm);
      }
      if(type==='sleep' && Array.isArray(o.stages)) for(const s of o.stages) {
        const i=stages.indexOf(s?.stage);
        if(i<0 || (s.source && o.source && s.source!==o.source)) continue;
        const a=Date.parse(s.start_time),b=Date.parse(s.end_time);
        if(b>a) r.intervals.push([a,b,i]);
      }
    }
  }
  for(const r of rows.values()) {
    if(r.count) r.pulse=r.sum/r.count;
    if(r.intervals.length) {
      r.stages=sleep(r.intervals);
      r.sleep=r.stages.reduce((a,b)=>a+b,0);
    }
    for(const [key,{sum,count}] of Object.entries(r.series)) r[key]=sum/count;
    delete r.series;
    delete r.sum; delete r.intervals;
  }
  const all=[...rows.values()];
  const days=all.slice(offset),closed=days.slice(0,length),before=all.slice(offset-length,offset);
  const comparison={};
  for(const key of metrics) {
    comparison[key]={current:describe(closed,key),previous:describe(before,key)};
    for(let i=offset;i<all.length;i++) {
      if(all[i][key]==null || all[i].date>=today) continue;
      const window=describe(all.slice(i-6,i+1),key);
      if(window.count>=4) (all[i].rolling??={})[key]=window.mean;
    }
  }
  const relations=[correlate(closed,'sleep','rest',0),correlate(closed,'sleep','hrv',0),
    correlate(closed,'steps','sleep',1)];
  const last=db.prepare('SELECT received FROM deliveries ORDER BY id DESC LIMIT 1').get();
  return {last:last?last.received.replace(' ','T')+'Z':null,days,comparison,relations,
    period:length?{from,to:closed.at(-1).date,previousFrom:before[0].date,previousTo:before.at(-1).date,length}:null};
}

if(parentPort && workerData?.file) {
  const db=new DatabaseSync(workerData.file,{readOnly:true});
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN');
    parentPort.postMessage(summary(db,workerData.from,workerData.to));
  } finally {db.close();}
}
