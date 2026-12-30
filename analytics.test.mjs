import test from 'node:test';
import assert from 'node:assert/strict';
import {summary,correlate} from './summary.mjs';
import {archive} from './archive.mjs';
import {nextVersion,hashFiles} from './scripts/build.mjs';

test('Release increments only on changed program files',()=>{
  assert.equal(nextVersion('2026.12.30','2026.12.31'),'2026.12.31');
  assert.equal(nextVersion('2026.12.31','2026.12.31'),'2026.12.31-2');
  assert.equal(nextVersion('2026.12.31-2','2026.12.31'),'2026.12.31-3');
  assert.equal(hashFiles({'app.js':'a\n'}),hashFiles({'app.js':'a\r\n','README.md':'text','test.mjs':'foo'}));
  assert.notEqual(hashFiles({'app.js':'a'}),hashFiles({'app.js':'b'}));
});
test('Compare complete days, include true zeroes and ignore missing readings',()=>{
  const {db,ingest}=archive(':memory:');
  const date='2026-12-08',time=date+'T07:00:00Z';
  const p={timestamp:time,sequence:1,daily_totals:[1,2,3,4,5,7,8,9].map(n=>({date:'2026-12-0'+n,steps:n===5?0:n*100})),
    activity_rings:[{date,exercise_minutes:21}],
    heart_rate_variability:[{uuid:'a',time,heart_rate_variability_millis:20},{uuid:'b',time,method:'sdnn',heart_rate_variability_millis:30},
      {uuid:'c',time,method:'rmssd',heart_rate_variability_millis:70}],
    respiratory_rate:[{uuid:'d',time,rate:15}],
    oxygen_saturation:[{uuid:'e',time,percentage:98}],
    body_fat:[{uuid:'f',time,percentage:20}],
    vo2_max:[{uuid:'g',time,vo2_ml_per_min_per_kg:35}]};
  ingest(Buffer.from(JSON.stringify(p)),p);
  const result=summary(db,'2026-12-05','2026-12-09','2026-12-09');
  assert.deepEqual(result.comparison.steps,{current:{count:3,mean:500},previous:{count:4,mean:250}});
  const r=result.days[3];
  assert.deepEqual([r.hrv,r.breathing,r.oxygen,r.fat,r.vo2,r.training],[25,15,98,20,35,21]);
  assert.equal(r.rolling.steps,400);
  assert.equal(result.days[4].rolling,undefined);
  assert.equal(result.days[1].steps,undefined);
  db.close();
});
test('Correlations require variation and 14 complete pairs aligned by date',()=>{
  const days=Array.from({length:15},(_,i)=>({x:i,y:20-i,z:1}));
  assert.equal(correlate(days,'x','y',1).r,-1);
  assert.equal(correlate(days,'x','z',0).r,null);
  delete days[5].x;
  assert.deepEqual(correlate(days,'x','y',1),{x:'x',y:'y',lag:1,n:13,r:null});
});
