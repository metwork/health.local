import {existsSync} from 'node:fs';
import {openAccess,setupLink} from '../access.mjs';

process.umask(0o077);
const file=process.env.DB_PATH??'health.sqlite';
if(!existsSync(file)) throw Error('Archive not found. Check DB_PATH.');
const reset=process.argv.includes('--reset');
const origin=process.argv.slice(2).find(arg=>arg!=='--reset')||process.env.HEALTH_ORIGIN||'http://localhost:8787';
const db=openAccess(file);
try {
  const link=setupLink(db,origin,reset);
  if(link) console.log('Private setup link (one hour, single use): '+link);
  else console.log('Already configured. Use --reset to remove the password, authenticator and all sessions.');
} finally {db.close();}
