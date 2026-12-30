import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

export function archive(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS deliveries(
      id INTEGER PRIMARY KEY, digest TEXT UNIQUE, received TEXT DEFAULT CURRENT_TIMESTAMP,
      sent INTEGER, seq INTEGER, warnings TEXT, body BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS samples(
      id INTEGER PRIMARY KEY, kind TEXT, uid TEXT, at_ms INTEGER, end_ms INTEGER,
      origin TEXT, data TEXT, sent INTEGER, seq INTEGER, delivery INTEGER,
      UNIQUE(kind,uid));
    CREATE INDEX IF NOT EXISTS timeline ON samples(kind,at_ms);
    CREATE INDEX IF NOT EXISTS sessions ON samples(kind,origin,end_ms);
    CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY, high INTEGER, stamp INTEGER, epoch INTEGER);
    INSERT OR IGNORE INTO clock VALUES(1,-1,0,0);
    CREATE VIEW IF NOT EXISTS current_samples AS SELECT * FROM samples
      WHERE data IS NOT NULL AND kind <> '_stage';
  `);
  const query = sql => db.prepare(sql);
  const find = query('SELECT * FROM samples WHERE kind=? AND uid=?');
  const save = query(`INSERT INTO samples(kind,uid,at_ms,end_ms,origin,data,sent,seq,delivery)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(kind,uid) DO UPDATE SET
    at_ms=excluded.at_ms,end_ms=excluded.end_ms,origin=excluded.origin,data=excluded.data,
    sent=excluded.sent,seq=excluded.seq,delivery=excluded.delivery`);
  const overlaps = query(`SELECT * FROM samples WHERE kind=? AND origin=? AND end_ms>?
    AND at_ms<? AND delivery<>? AND data IS NOT NULL`);
  const sleepWith = query(`SELECT * FROM current_samples WHERE kind='sleep'
    AND EXISTS(SELECT 1 FROM json_each(current_samples.data,'$.stages') WHERE value->>'uuid'=?)`);
  function ingest(raw, p) {
    const sent = Date.parse(p.timestamp);
    let seq = Number.isSafeInteger(p.sequence) && p.sequence>=0 ? p.sequence : null;
    const digest = createHash('sha256').update(raw).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      const insert = query('INSERT OR IGNORE INTO deliveries(digest,sent,seq,warnings,body) VALUES(?,?,?,?,?)')
        .run(digest,sent,seq,JSON.stringify(p.deletions_unavailable ?? []),raw);
      if (!insert.changes) { db.exec('COMMIT'); return {duplicate:true}; }
      const batch = insert.lastInsertRowid;
      const c = query('SELECT * FROM clock').get();
      const prior = seq!==null && sent<c.epoch;
      if (prior) seq=null;
      else if (seq!==null && seq<c.high && sent>c.stamp) {
        db.exec('UPDATE samples SET seq=NULL');
        query('UPDATE clock SET high=?,stamp=?,epoch=?').run(seq,sent,sent);
      } else if (seq!==null && seq>=c.high) {
        query('UPDATE clock SET high=?,stamp=?').run(seq,sent);
      }
      const newer = row => row && (seq!==null && row.seq!==null ? row.seq>seq :
        (prior || row.data===null || row.sent<c.epoch) && row.sent>sent);
      let changed=0, skipped=0;
      function put(kind,uid,obj) {
        if(typeof uid!=='string'||!uid) { skipped++; return; }
        const old=find.get(kind,uid);
        if(newer(old)) return;
        const previous=old?.data ? JSON.parse(old.data) : {};
        if(obj && kind==='daily_totals') obj={...previous,...obj};
        if(obj && kind==='exercise') for(const k of ['kcal','meters'])
          if(obj[k]==null && previous[k]!=null) obj[k]=previous[k];
        if(obj && kind==='sleep' && Array.isArray(obj.stages) && obj.stages.length) {
          obj.stages=obj.stages.filter(s=>!s.uuid || !newer(find.get('_stage',s.uuid)));
          if(!obj.stages.length) obj=null;
        }
        const end=Date.parse(obj?.session_end_time ?? obj?.end_time);
        const start=kind==='sleep' && Number.isFinite(end) && Number.isFinite(obj.duration_seconds)
          ? end-obj.duration_seconds*1000 : Date.parse(obj?.time ?? obj?.start_time ?? obj?.date);
        if(obj && ['sleep','menstruation_period','menstruation_periods'].includes(kind)
            && obj.source && Number.isFinite(start) && Number.isFinite(end)) {
          const rows=overlaps.all(kind,obj.source,start,end,batch);
          if(rows.some(newer)) return;
          for(const row of rows) if(row.uid!==uid) put(kind,row.uid,null);
        }
        save.run(kind,uid,Number.isFinite(start)?start:null,Number.isFinite(end)?end:null,
          typeof obj?.source==='string'?obj.source:null,obj?JSON.stringify(obj):null,sent,seq,batch);
        changed++;
      }
      for(const d of p.deleted_records??[]) {
        if(typeof d?.type!=='string'||typeof d.uuid!=='string') { skipped++; continue; }
        if(d.type==='sleep') {
          put('_stage',d.uuid,null);
          for(const row of sleepWith.all(d.uuid)) {
            if(newer(row)) continue;
            const night=JSON.parse(row.data);
            night.stages=night.stages.filter(s=>s.uuid!==d.uuid);
            put('sleep',row.uid,night.stages.length?night:null);
          }
        } else put(d.type,d.uuid,null);
      }
      for(const [kind,items] of Object.entries(p)) {
        if(!Array.isArray(items)||['deleted_records','deletions_unavailable','_stage'].includes(kind)) continue;
        for(const item of items) {
          put(kind,['daily_totals','activity_rings'].includes(kind)?item?.date:item?.uuid,item);
        }
      }
      db.exec('COMMIT');
      return {delivery:batch,changed,archive_only:skipped};
    } catch(e) { db.exec('ROLLBACK'); throw e; }
  }
  return {db,ingest};
}
