import {readFileSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {access,openAccess,setupLink} from './access.mjs';
import {day,summary} from './summary.mjs';
import {version} from './shared/version.mjs';

const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
// Serve the shared password rules in the existing script route for older reverse proxies.
const files = new Map([
  ['/',[read('index.html'),'text/html']],
  ['/favicon.svg',[read('favicon.svg'),'image/svg+xml']],
  ['/favicon.png',[readFileSync(new URL('favicon.png',import.meta.url)),'image/png']],
  ['/app.js',["'use strict';\n"+read('shared/password-rule.mjs').replace(/^export /gm,'')+'\n'+read('app.js')+'\n'+read('charts.js'),'text/javascript']],
  ['/style.css',[read('style.css'),'text/css']]
]);

export function dashboard(db,file,clock) {
  const identity=openAccess(file);
  const auth=access(identity,clock);
  const pending=new Map();
  function report(from,to) {
    if(file===':memory:') return summary(db,from,to);
    // Keep long range queries off the event loop so signed uploads can still commit.
    const key=JSON.stringify([from,to]);
    if(pending.has(key)) return pending.get(key);
    if(pending.size>=3) return false;
    const job=new Promise((resolve,reject)=>{
      const worker=new Worker(new URL('./summary.mjs',import.meta.url),{workerData:{file,from,to}});
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',code=>{if(code) reject(Error('Summary worker exited'));});
    }).finally(()=>pending.delete(key));
    pending.set(key,job);
    return job;
  }
  async function handle(req,res,send) {
    const url=new URL(req.url,'http://localhost');
    const path=url.pathname;
    // Keep icons reachable through existing reverse proxies that allow only the original UI paths.
    const icon=path==='/' && url.searchParams.get('icon');
    const asset=files.get(icon==='svg'||icon==='png'?'/favicon.'+icon:path);
    if(req.method==='GET' && asset) {
      const [body,mime]=asset;
      res.writeHead(200,{'Content-Type':mime.startsWith('image/')?mime:mime+'; charset=utf-8','Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
        'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
      res.end(body); return true;
    }
    if(!['/session','/dashboard'].includes(path)) return false;
    const reply=(status,data)=>{send(status,data);return true;};
    if(path==='/session' && ['POST','DELETE'].includes(req.method)) return auth.change(req,res,reply);
    if(req.method!=='GET') return reply(405,{});
    const user=auth.session(req);
    if(path==='/session') {
      const {setup,language}=auth.status();
      return reply(200,{version,setup:Boolean(setup),language,expires:user?.expires??null,today:day(clock())});
    }
    if(!user) return reply(401,{});
    const result=await report(url.searchParams.get('from'),url.searchParams.get('to'));
    if(!auth.session(req)) return reply(401,{});
    if(result===false) return reply(503,{error:'busy'});
    return result?reply(200,result):reply(400,{error:'range'});
  }
  handle.close=()=>identity.close();
  handle.setup=origin=>setupLink(identity,origin,false,clock());
  return handle;
}
