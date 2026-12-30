import {dashboard} from './dashboard.mjs';
import {createServer} from 'node:http';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {archive} from './archive.mjs';

const equal=(a,b)=> {
  const x=Buffer.from(a??''), y=Buffer.from(b);
  return x.length===y.length && timingSafeEqual(x,y);
};
export function build(path,secret,token,clock=Date.now) {
  if(!secret || !token || secret.length<32 || token.length<32 || secret===token)
    throw Error('Set distinct HMAC_SECRET and READ_TOKEN (32+ characters each)');
  const {db,ingest}=archive(path);
  const ui=dashboard(db,path,clock);
  const server=createServer({requestTimeout:60000,headersTimeout:15000},async(req,res)=>{
    const send=(code,data)=> {
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    try {
      if(req.method==='POST' && req.url==='/webhook') {
        const parts=[];
        let size=0;
        for await(const part of req) {
          size+=part.length;
          if(size>32*1024*1024) return send(413,{error:'size'});
          parts.push(part);
        }
        const raw=Buffer.concat(parts);
        const mac='sha256='+createHmac('sha256',secret).update(raw).digest('hex');
        if(!equal(req.headers['x-signature'],mac)) return send(401,{error:'signature'});
        let p;
        try { p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
        catch {return send(400,{error:'json'});}
        if(p?.test===true) return send(200,{test:true});
        if(typeof p?.timestamp!=='string'|| !Number.isFinite(Date.parse(p.timestamp)) ||
          (p.deleted_records!=null && !Array.isArray(p.deleted_records)))
          return send(422,{error:'payload'});
        return send(200,ingest(raw,p));
      }
      if(await ui(req,res,send)) return;
      if(req.method!=='GET') return send(404,{error:'route'});
      if(req.url==='/healthz') return send(200,{ok:true});
      if(!equal(req.headers.authorization,'Bearer '+token)) return send(401,{error:'auth'});
      const q=new URL(req.url,'http://localhost');
      if(q.pathname==='/stats') return send(200,{
        last:db.prepare('SELECT id,received,seq FROM deliveries ORDER BY id DESC LIMIT 1').get()??null,
        warnings:db.prepare("SELECT id,received,warnings FROM deliveries WHERE warnings!='[]' ORDER BY id DESC LIMIT 10").all(),
        types:db.prepare('SELECT kind,count(*) AS n,min(at_ms) AS first_ms,max(at_ms) AS last_ms FROM current_samples GROUP BY kind').all()
      });
      if(q.pathname==='/records') {
        const params=q.searchParams, kind=params.get('type');
        const after=Number(params.get('after')??0);
        const limit=Number(params.get('limit')??500);
        const from=Date.parse(params.get('from')??'0001-01-01');
        const until=Date.parse(params.get('until')??'9999-12-31');
        if(!kind||!Number.isSafeInteger(after)||after<0||!Number.isInteger(limit)||limit<1||
          limit>2000||!(from<until)) return send(400,{error:'parameters'});
        const filter=params.has('from')||params.has('until');
        const rows=db.prepare(`SELECT id,data FROM current_samples WHERE kind=? AND id>?
          AND (?=0 OR (at_ms>=? AND at_ms<?)) ORDER BY id LIMIT ?`)
          .all(kind,after,Number(filter),from,until,limit+1);
        const more=rows.length>limit;
        if(more) rows.pop();
        return send(200,{next:more?rows.at(-1).id:null,records:rows.map(r=>JSON.parse(r.data))});
      }
      send(404,{error:'route'});
    } catch(e) {
      console.error('Request failed',e.code??'internal');
      if(!res.headersSent) send(500,{error:'internal'});
    }
  });
  server.on('close',()=>{ui.close(); db.close();});
  server.setup=ui.setup;
  return server;
}
if(import.meta.main) {
  process.umask(0o077);
  const env=process.env;
  const server=build(env.DB_PATH??'health.sqlite',env.HMAC_SECRET,env.READ_TOKEN);
  server.listen(8080,env.HOST??'127.0.0.1',()=>{
    const link=server.setup(env.HEALTH_ORIGIN||'http://localhost:8080');
    if(link) console.log('Private setup link (one hour, single use): '+link);
  });
  for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close());
}
