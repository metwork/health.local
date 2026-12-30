import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {build} from './server.mjs';

const key='a'.repeat(48), token='b'.repeat(48);
const date='2026-07-12', time=date+'T05:30:00Z';
const data=(sequence,x,minute=sequence)=>({timestamp:new Date(Date.parse(time)+60000*minute).toISOString(),
  source:'healthkit_ios',app_version:'1.9.0',sequence,...x});
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'health-test-'));
  let s,base;
  async function open(){
    s=build(join(dir,'db'),key,token);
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
  return {base,get,post,read:async kind=>(await get('/records?type='+kind)).records,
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
