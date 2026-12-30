import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {validPassword} from './shared/password-rule.mjs';
import {hashPassword,verifyPassword,newTotpSecret,checkTotp,pairing} from './credentials.mjs';

const random = () => randomBytes(32).toString('hex');
const digest = text => createHash('sha256').update(text).digest('hex');
const hour = 3600000;
const cookie = (id,age) => '__Host-health='+id+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;

export function openAccess(path) {
  // Keep the authenticator seed and sessions out of analytics snapshots.
  const db = new DatabaseSync(path===':memory:' ? path : path+'.auth');
  db.exec('PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;'+
    'CREATE TABLE IF NOT EXISTS account(id INTEGER PRIMARY KEY,link TEXT,until_ms INTEGER,pending TEXT,'+
    'pending_until INTEGER,password TEXT,seed TEXT,last_step INTEGER,language TEXT);'+
    'CREATE TABLE IF NOT EXISTS logins(hash TEXT PRIMARY KEY,expires INTEGER);'+
    'INSERT OR IGNORE INTO account(id) VALUES(1)');
  return db;
}

export function setupLink(db,origin,reset=false,now=Date.now()) {
  const base = new URL(origin);
  if(base.protocol!=='https:' && !(base.protocol==='http:' && ['localhost','127.0.0.1'].includes(base.hostname)))
    throw Error('Use an HTTPS origin or localhost');
  const key = random();
  db.exec('BEGIN IMMEDIATE');
  try {
    if(reset) db.exec('DELETE FROM logins; DELETE FROM account; INSERT INTO account(id) VALUES(1)');
    const updated=db.prepare('UPDATE account SET link=?,until_ms=?,pending=NULL,pending_until=NULL WHERE id=1 AND password IS NULL')
      .run(digest(key),now+hour).changes;
    db.exec('COMMIT');
    return updated ? base.origin+'/#setup='+key : null;
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}

export function access(db,clock=Date.now) {
  const account = () => db.prepare('SELECT * FROM account WHERE id=1').get();
  const sessionId = req=>digest(req.headers.cookie?.match(/(?:^|;\s*)__Host-health=([a-f0-9]{64})(?:;|$)/)?.[1]??'');
  function session(req) {
    return db.prepare('SELECT expires FROM logins WHERE hash=? AND expires>?').get(sessionId(req),clock());
  }
  let failures=0,blocked=0,busy=false;
  async function change(req,res,reply) {
    if(req.headers['x-health-ui']!=='1' || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))
      return reply(403,{error:'origin'});
    if(req.method==='DELETE') {
      db.prepare('DELETE FROM logins WHERE hash=?').run(sessionId(req));
      res.setHeader('Set-Cookie',cookie('',0));
      return reply(200,{});
    }
    const chunks=[];
    let size=0;
    for await(const part of req) {
      size+=part.length;
      if(size>4096) return reply(413,{error:'size'});
      chunks.push(part);
    }
    let body;
    try { body=JSON.parse(Buffer.concat(chunks).toString()); }
    catch {return reply(400,{error:'json'});}
    if(!body || !['start','finish','login'].includes(body.action)) return reply(400,{error:'action'});
    if(clock()<blocked || busy) {
      res.setHeader('Retry-After',Math.max(1,Math.ceil((blocked-clock())/1000)));
      return reply(429,{error:'wait'});
    }
    function reject(error='credentials') {
      failures++;
      if(failures>=5) blocked=clock()+Math.min(900000,1000*2**(failures-5));
      return reply(403,{error});
    }
    const a=account(), setup=body.action!=='login';
    if(setup) {
      if(!a.link || a.until_ms<=clock() || typeof body.key!=='string' ||
        !timingSafeEqual(Buffer.from(a.link),Buffer.from(digest(body.key)))) return reject('link');
      if(body.action==='start') {
        const seed=newTotpSecret();
        const changed=db.prepare('UPDATE account SET pending=?,pending_until=? WHERE link=?')
          .run(seed,clock()+15*60000,a.link).changes;
        return changed ? reply(200,pairing(seed)) : reject('link');
      }
      if(!a.pending || a.pending_until<=clock()) return reject('expired');
      if(!validPassword(body.password)) return reply(400,{error:'password'});
    } else if(!a.password) return reject();
    if(typeof body.code!=='string'||!/^\d{6}$/.test(body.code)) return reject(setup?'code':'credentials');

    busy=true;
    try {
      const result=setup?await hashPassword(body.password):await verifyPassword(body.password,JSON.parse(a.password));
      if(!result) return reject();
      const now=clock();
      const step=checkTotp(setup?a.pending:a.seed,body.code,now,setup?-1:a.last_step);
      if(step===null) return reject(setup?'code':'credentials');
      const age=body.remember===true?30*24*hour:12*hour;
      const id=random();
      // Compare and update under one write lock, even if a CLI reset ran during scrypt.
      db.exec('BEGIN IMMEDIATE');
      try {
        const updated=setup
          ? db.prepare('UPDATE account SET password=?,seed=pending,last_step=?,language=?,link=NULL,until_ms=NULL,'+
              'pending=NULL,pending_until=NULL WHERE link=? AND pending=? AND until_ms>? AND pending_until>?')
            .run(JSON.stringify(result),step,body.language==='en'?'en':'de',a.link,a.pending,now,now)
          : db.prepare('UPDATE account SET last_step=? WHERE password=? AND last_step<?').run(step,a.password,step);
        if(!updated.changes) {db.exec('ROLLBACK');return reject(setup?'link':'credentials');}
        db.prepare('DELETE FROM logins WHERE expires<=? OR hash=?').run(now,sessionId(req));
        db.exec('DELETE FROM logins WHERE rowid IN (SELECT rowid FROM logins ORDER BY rowid DESC LIMIT -1 OFFSET 31)');
        db.prepare('INSERT INTO logins VALUES(?,?)').run(digest(id),now+age);
        db.exec('COMMIT');
      } catch(e) {db.exec('ROLLBACK');throw e;}
      res.setHeader('Set-Cookie',cookie(id,age/1000));
      failures=blocked=0;
      return reply(200,{});
    } finally {busy=false;}
  }
  return {session,change,status:()=>db.prepare('SELECT password IS NULL AS setup,language FROM account').get()};
}
