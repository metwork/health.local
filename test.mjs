import {totpCode} from './credentials.mjs';
import {validPassword} from './shared/password-rule.mjs';
import {openAccess,setupLink} from './access.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {build} from './server.mjs';

const key='a'.repeat(48), token='b'.repeat(48);
const password='Only for tests 123!';
const date='2026-07-12', time=date+'T05:30:00Z';
const data=(sequence,x,minute=sequence)=>({timestamp:new Date(Date.parse(time)+60000*minute).toISOString(),
  source:'healthkit_ios',app_version:'1.9.0',sequence,...x});
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'health-test-'));
  let s,base,now=Date.parse('2026-12-30T12:00:00Z');
  const file=join(dir,'db');
  const issue=()=>s.setup('https://localhost')?.split('#setup=')[1];
  const ui=async body=>fetch(base+'/session',{method:'POST',
    headers:{'X-Health-UI':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  const otp=secret=>totpCode(secret,Math.floor(now/30000));
  const register=async(remember=true)=>{
    const key=issue();
    const start=await ui({action:'start',key});
    assert.equal(start.status,200);
    const {secret,matrix}=await start.json();
    assert.ok(matrix.length>20);
    const code=otp(secret);
    const auth=await ui({action:'finish',key,password,code,remember});
    assert.equal(auth.status,200);
    return {auth,key,secret,code,cookie:auth.headers.get('set-cookie').split(';')[0]};
  };
  const page=async cookie=>(await fetch(base+'/session',{headers:{cookie}})).json();
  async function open(){
    s=build(file,key,token,()=>now);
    s.listen(0,'127.0.0.1');
    await once(s,'listening');
    base='http://127.0.0.1:'+s.address().port;
  }
  async function close(){const done=once(s,'close'); s.close(); await done;}
  await open();
  t.after(async()=>{await close();rmSync(dir,{recursive:true});});
  const get=async path=>(await fetch(base+path,{headers:{authorization:'Bearer '+token}})).json();
  const post=async(p,status=200,secret=key)=>{
    const body=typeof p==='string'?p:JSON.stringify(p);
    const signature='sha256='+createHmac('sha256',secret).update(body).digest('hex');
    const res=await fetch(base+'/webhook',{method:'POST',body,headers:{'X-Signature':signature}});
    assert.equal(res.status,status);
    return res.json();
  };
  return {base,get,post,page,ui,register,issue,otp,file,advance:ms=>{now+=ms;},read:async kind=>(await get('/records?type='+kind)).records,
    restart:async()=>{await close();await open();}};
}
test('Authentication, ping, malformed input',async t=>{
  const {base,post,get}=await fixture(t);
  assert.equal((await fetch(base+'/stats')).status,401);
  await post({test:true},401,'wrong');
  await post('{',400);
  await post({},422);
  await post({test:true});
  assert.equal((await get('/stats')).last,null);
});
test('Retries, tombstones, late history and restart',async t=>{
  const {post,read,restart}=await fixture(t);
  const a={uuid:'a',time,bpm:66};
  const first=data(1,{heart_rate:[a]});
  await post(first);
  await post(data(3,{deleted_records:[{type:'heart_rate',uuid:'a'}]}));
  await restart();
  assert.ok((await post(first)).duplicate);
  await post(data(2,{backfill:true,heart_rate:[a,{...a,uuid:'b'}]}));
  assert.deepEqual(await read('heart_rate'),[{...a,uuid:'b'}]);
});
test('Daily totals, resets and independent record types',async t=>{
  const {post,read}=await fixture(t);
  await post(data(9,{daily_totals:[{date,steps:24,kcal:23}]}));
  await post(data(1,{daily_totals:[{date,steps:37}]},15));
  await post(data(10,{daily_totals:[{date,steps:4}],steps:[{uuid:'u'}],exercise:[{uuid:'u'}]}));
  assert.deepEqual(await read('daily_totals'),[{date,steps:37,kcal:23}]);
  assert.equal((await read('exercise')).length,1);
  assert.equal((await read('steps')).length,1);
});
test('Replace overlapping night and remove just one stage',async t=>{
  const {post,read}=await fixture(t);
  const night={uuid:'n',session_end_time:time,duration_seconds:1000,source:'Watch',
    stages:[{uuid:'a'},{uuid:'b'}]};
  await post(data(1,{sleep:[night]}));
  await post(data(2,{sleep:[{...night,uuid:'n2'}]}));
  await post(data(3,{deleted_records:[{type:'sleep',uuid:'a'}]}));
  assert.deepEqual(await read('sleep'),[{...night,uuid:'n2',stages:[{uuid:'b'}]}]);
});
test('10k measurements, warning, filter and pagination',async t=>{
  const {post,read,get}=await fixture(t);
  const rows=Array.from({length:10000},(_,i)=>({time,uuid:'item'+i,bpm:70}));
  const r=await post(data(1,{heart_rate:rows,deletions_unavailable:['sleep']}));
  assert.equal(r.changed,10000);
  assert.equal((await get('/stats')).warnings.length,1);
  const page=await get('/records?type=heart_rate&limit=2&from='+date);
  assert.deepEqual(await read('heart_rate&limit=2&after='+page.next),rows.slice(2,4));
  assert.deepEqual(await read('heart_rate&until='+date),[]);
});
test('Dashboard icons load before sign-in through the original proxy paths',async t=>{
  const {base}=await fixture(t);
  const html=await (await fetch(base+'/')).text();
  assert.match(html,/<link rel="apple-touch-icon"[^>]+href="\/\?icon=png"/);
  for(const [ext,mime] of [['svg','image/svg+xml'],['png','image/png']]) {
    assert.ok(html.includes('rel="icon" type="'+mime+'"'));
    const r=await fetch(base+'/?icon='+ext);
    assert.equal(r.status,200);
    assert.equal(r.headers.get('content-type'),mime);
    const data=Buffer.from(await r.arrayBuffer());
    if(ext==='svg') assert.match(data.toString(),/^<svg /);
    else assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  }
});
test('Dashboard sessions are separate from API auth, expire on logout and cannot expose samples',async t=>{
  const {base,register}=await fixture(t);
  const headers={'X-Health-UI':'1',authorization:'Bearer '+token};
  const page='/dashboard?from='+date+'&to='+date;
  for(const path of ['/','/app.js','/style.css']) {
    const r=await fetch(base+path);
    assert.equal(r.status,200);
    assert.equal((await r.text()).includes(token),false);
  }
  assert.equal((await fetch(base+page,{headers})).status,401);
  assert.equal((await fetch(base+'/session',{method:'POST',headers:{authorization:headers.authorization}})).status,403);
  assert.equal((await fetch(base+'/session',{method:'POST',headers})).status,400);
  const {auth}=await register();
  const set=auth.headers.get('set-cookie');
  assert.match(set,/HttpOnly; Secure; SameSite=Strict/);
  const cookie={cookie:set.split(';')[0]};
  assert.equal((await fetch(base+'/stats',{headers:cookie})).status,401);
  const dashboard=await fetch(base+page,{headers:cookie});
  assert.equal((await dashboard.json()).last,null);
  for(const range of ['','?from=2025-02-29&to=2025-03-01','?from=2023-01-01&to=2026-01-01','?from=2026-01-01&to=2025-01-01'])
    assert.equal((await fetch(base+'/dashboard'+range,{headers:cookie})).status,400);
  await fetch(base+'/session',{method:'DELETE',headers:{...cookie,'X-Health-UI':'1'}});
  assert.equal((await fetch(base+page,{headers:cookie})).status,401);
});
test('Berlin midnight, overlap, missing days and Apple totals',async t=>{
  const {post,base,register}=await fixture(t);
  const {auth}=await register();
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  const a='2026-07-11T22:00:00Z',b='2026-07-12T00:00:00Z',c='2026-07-12T01:00:00Z';
  await post(data(1,{
    steps:[{uuid:'1',start_time:a,count:200}],daily_totals:[{date,steps:150,distance_meters:1700,active_calories:20}],
    heart_rate:[{uuid:'x',time:a,bpm:58},{uuid:'y',time:b,bpm:72}],
    weight:[{uuid:'a',time:a,kilograms:71},{uuid:'b',time:b,kilograms:70}],
    resting_heart_rate:[{uuid:'a',time:b,bpm:54}],
    sleep:[{uuid:'n',session_end_time:time,duration_seconds:36000,stages:[
      {stage:'light',start_time:a,end_time:c},{stage:'deep',start_time:a,end_time:b},
      {stage:'in_bed',start_time:a,end_time:time}]}]
  }));
  const r=await fetch(base+'/dashboard?from=2026-07-11&to='+date,{headers:{cookie}});
  const {days}=await r.json();
  assert.equal(days.length,2);
  assert.equal(days[0].steps,undefined);
  assert.deepEqual(days[1],{date,count:2,steps:150,distance:1.7,energy:20,low:58,high:72,pulse:65,weight:70,rest:54,sleep:3,stages:[2,0,1,0]});
});

test('Piepen password requirements include Unicode and exclude spaces as symbols',()=>{
  for(const s of ['a1!','a'.repeat(16),'abcde12345      ','!'.repeat(20)+'a','9!'.repeat(12),'a'.repeat(199)+'1!'])
    assert.equal(validPassword(s),false);
  assert.equal(validPassword('Ä'.repeat(14)+'1🙂'),true);
  assert.equal(validPassword('b'.repeat(198)+'3!'),true);
  assert.equal(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',1,8),'94287082');
});
test('Setup requires a current private link, strong password and paired second factor',async t=>{
  const {issue,ui,advance,page}=await fixture(t);
  const old=issue(),key=issue();
  assert.equal((await ui({action:'start',key:old})).status,403);
  const {secret}=await (await ui({action:'start',key})).json();
  assert.ok(secret);
  assert.equal((await ui({action:'finish',key,password:'test',code:'123456'})).status,400);
  assert.equal((await ui({action:'finish',key,password,code:'bad'})).status,403);
  advance(16*60000);
  assert.equal((await ui({action:'finish',key,password,code:'123456'})).status,403);
  advance(45*60000);
  assert.equal((await ui({action:'start',key})).status,403);
  assert.equal((await page('')).setup,true);
});
test('30 days across restarts, one-use codes, 12-hour alternative and expiry',async t=>{
  const {register,restart,issue,page,otp,advance,ui}=await fixture(t);
  const {cookie,key,secret,code,auth}=await register();
  assert.match(auth.headers.get('set-cookie'),/Max-Age=2592000/);
  const end=(await page(cookie)).expires;
  assert.equal(issue(),undefined);
  assert.equal((await ui({action:'start',key})).status,403);
  await restart();
  assert.equal((await page(cookie)).expires,end);
  assert.equal((await ui({action:'login',password,code})).status,403);
  advance(90000);
  const login=await ui({action:'login',password,code:otp(secret),remember:false});
  assert.equal(login.status,200);
  assert.match(login.headers.get('set-cookie'),/Max-Age=43200/);
  const temporary=login.headers.get('set-cookie').split(';')[0];
  advance(12*3600000);
  assert.equal((await page(temporary)).expires,null);
  advance(29*86400000);
  assert.equal((await page(cookie)).expires,end);
  advance(12*3600000);
  assert.equal((await page(cookie)).expires,null);
});
test('Reset invalidates logged-in devices without clearing health data',async t=>{
  const {file,page,post,read,register}=await fixture(t);
  const {cookie}=await register();
  await post(data(1,{steps:[{uuid:'a',count:99}]}));
  const db=openAccess(file);
  assert.ok(setupLink(db,'https://example.org',true));
  db.close();
  assert.deepEqual(await read('steps'),[{uuid:'a',count:99}]);
  const s=await page(cookie);
  assert.equal(s.expires,null);
  assert.equal(s.setup,true);
});
test('Repeated sign-in failures trigger backoff',async t=>{
  const {ui}=await fixture(t);
  for(let i=0;i<5;i++) assert.equal((await ui({action:'login'})).status,403);
  assert.equal((await ui({action:'login'})).status,429);
});
