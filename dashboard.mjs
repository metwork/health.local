import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';

const files=new Map([['/','index.html','text/html'],['/app.js','app.js','text/javascript'],['/style.css','style.css','text/css']]
  .map(([url,name,mime])=>[url,[readFileSync(new URL(name,import.meta.url)),mime]]));
const DAY=86400000;
const berlin=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const day=ms=>berlin.format(ms);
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
export function summary(db,from,to) {
  const start=Date.parse(from), end=Date.parse(to);
  if(![from,to].every(d=>/^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0,10)===d) || start>end || end-start>=366*DAY) return null;
  const rows=new Map();
  for(let ms=start;ms<=end;ms+=DAY) {
    const date=new Date(ms).toISOString().slice(0,10);
    rows.set(date,{date,intervals:[],count:0,sum:0});
  }
  const query=db.prepare(`SELECT at_ms,end_ms,data FROM current_samples
    WHERE kind=? AND at_ms>=? AND at_ms<? ORDER BY at_ms,id`);
  for(const type of ['daily_totals','heart_rate','resting_heart_rate','weight','sleep']) {
    let hour,local;
    for(const entry of query.iterate(type,start-2*DAY,end+2*DAY)) {
      const o=JSON.parse(entry.data);
      const time=type==='sleep'?entry.end_ms:entry.at_ms;
      if(time==null) continue;
      const h=Math.floor(time/3600000);
      if(h!==hour) {hour=h;local=day(time);}
      const r=rows.get(type==='daily_totals'?o.date:local);
      if(!r) continue;
      if(type==='daily_totals') {
        if(Number.isFinite(o.steps)) r.steps=o.steps;
        if(Number.isFinite(o.distance_meters)) r.distance=o.distance_meters/1000;
        if(Number.isFinite(o.active_calories)) r.energy=o.active_calories;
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
    delete r.sum; delete r.intervals;
  }
  const last=db.prepare('SELECT received FROM deliveries ORDER BY id DESC LIMIT 1').get();
  return {last:last?last.received.replace(' ','T')+'Z':null,days:[...rows.values()]};
}

export function dashboard(db,token) {
  const sessions=new Map(), lifetime=8*3600;
  const cookie=(id,age)=>'__Host-health='+id+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
  return async(req,res,send)=>{
    const url=new URL(req.url,'http://localhost');
    const path=url.pathname;
    if(req.method==='GET' && files.has(path)) {
      const [body,mime]=files.get(path);
      res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
        'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
      res.end(body); return true;
    }
    if(!['/session','/dashboard'].includes(path)) return false;
    const reply=(status,data)=>{send(status,data);return true;};
    const now=Date.now();
    for(const [k,v] of sessions) if(v<=now) sessions.delete(k);
    const id=req.headers.cookie?.match(/(?:^|;\s*)__Host-health=([a-f0-9]{64})(?:;|$)/)?.[1];
    if(path==='/session' && ['POST','DELETE'].includes(req.method)) {
      if(req.headers['x-health-ui']!=='1'||req.headers['sec-fetch-site']==='cross-site') return reply(403,{});
      if(req.method==='DELETE') {
        sessions.delete(id);
        res.setHeader('Set-Cookie',cookie('',0));
        return reply(200,{});
      }
      const input=Buffer.from(req.headers.authorization??''), expected=Buffer.from('Bearer '+token);
      if(input.length!==expected.length || !timingSafeEqual(input,expected)) return reply(401,{});
      sessions.delete(id);
      if(sessions.size>=32) sessions.delete(sessions.keys().next().value);
      const key=randomBytes(32).toString('hex');
      sessions.set(key,now+lifetime*1000);
      res.setHeader('Set-Cookie',cookie(key,lifetime));
      return reply(200,{});
    }
    if(!sessions.has(id)) return reply(401,{});
    if(req.method!=='GET') return reply(405,{});
    if(path==='/session') return reply(200,{today:day(now),expires:sessions.get(id)});
    const result=summary(db,url.searchParams.get('from'),url.searchParams.get('to'));
    return result?reply(200,result):reply(400,{error:'range'});
  };
}
