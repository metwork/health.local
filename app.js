const el=id=>document.getElementById(id);
const show=(id,visible)=>{el(id).hidden=!visible;};
const text=(id,value)=>{el(id).textContent=value;};
const all=selector=>[...document.querySelectorAll(selector)];
let language='de';
const t=(de,en)=>language==='en'?en:de;
const translate=value=>t(...value.split('|'));
const localDate=d=>language==='de'?d.split('-').reverse().join('.'):d;
const locale=()=>t('de-DE','en-GB');
const fmt=(n,d=0)=>Number.isFinite(n)?n.toLocaleString(locale(),{maximumFractionDigits:d}):'—';
const duration=n=>n==null?'—':Math.floor(Math.round(n*60)/60)+' h '+String(Math.round(n*60)%60).padStart(2,'0');
function setupCode(input) {
  const hash=input.indexOf('#');
  const value=hash<0?input:new URLSearchParams(input.slice(hash+1)).get('setup');
  if(value===null) return null;
  return /^[a-f0-9]{64}$/.test(value)?value:'';
}
function takeSetupFragment() {
  if(!location.hash) return null;
  const key=setupCode(location.hash);
  if(key!==null) history.replaceState(history.state,'',location.pathname+location.search);
  return key;
}
let setupKey=takeSetupFragment();
let mode='',password='',timer,expires=0,today,version,attempt=0;
const copy={
  unlock:['Einrichtung starten|Start setup','Öffne den privaten Link im Browser oder füge hier den Link oder den Code ein und wähle „Weiter“.|Open the private link in your browser or paste the link or code here and select Continue.','Weiter|Continue'],
  password:['Passwort festlegen|Create your password','Wähle oben deine Sprache und erstelle ein Passwort für dein Archiv.|Choose your language above and create a password for your archive.','Weiter|Continue'],
  pair:['Authenticator verbinden|Connect your authenticator','Scanne den QR-Code mit deiner Authenticator-App und gib den sechsstelligen Code ein.|Scan the QR code with your authenticator app and enter the six-digit code.','Einrichtung abschließen|Finish setup'],
  ready:['Dein Archiv ist bereit|Your archive is ready','Passwort und Authenticator sind eingerichtet.|Your password and authenticator are set up.','Zur Übersicht|Open dashboard'],
  login:['Willkommen zurück|Welcome back','Melde dich bei deinem Gesundheitsarchiv an.|Sign in to your health archive.','Anmelden|Sign in']
};
function describeMode() {
  const step=['password','pair','ready'].indexOf(mode)+1;
  show('progress',step>0);
  text('step',t('Schritt '+step+' von 3','Step '+step+' of 3'));
  all('#progress i').forEach((item,i)=>item.classList.toggle('filled',i<step));
  ['welcome','lead','submit'].forEach((key,i)=>text(key,translate(copy[mode][i])));
}
function setLanguage(lang) {
  language=lang==='en'?'en':'de';
  document.documentElement.lang=language;
  el('language').value=language;
  all('[data-t]').forEach(node=>{node.textContent=translate(node.dataset.t);});
  if(mode) describeMode();
  if(report) render();
}
el('language').onchange=()=>{
  try {localStorage.setItem('language',el('language').value);} catch {}
  setLanguage(el('language').value);
};
function clearPair() {
  text('seed','');
  el('qr').width=1;
  el('code').value='';
  el('pair').querySelector('details').open=false;
}
function enter(next,message='') {
  mode=next;
  show('login',true);
  show('overview',false);
  show('account',false);
  const setup=next==='password',signin=next==='login',pair=next==='pair';
  show('passwordBox',setup||signin);
  show('newPassword',setup);
  show('back',pair);
  show('unlock',next==='unlock');
  show('ready',next==='ready');
  show('pair',pair);
  show('factor',pair||signin);
  el('password').autocomplete=setup?'new-password':'current-password';
  for(const [name,on] of Object.entries({link:next==='unlock',password:setup||signin,repeat:setup,code:pair||signin})) {
    el(name).disabled=!on||!window.isSecureContext;
    el(name).required=on;
  }
  el('submit').disabled=!window.isSecureContext;
  describeMode();
  text('error',window.isSecureContext?message:t('Bitte über HTTPS öffnen.','Open this site over HTTPS.'));
}
function clearPrivate() {
  clearTimeout(timer);
  attempt++;
  expires=0;
  report=null;
  days=[];
  password=setupKey='';
  clearPair();
  for(const id of ['password','repeat','link']) el(id).value='';
  for(const id of ['metrics','rows','detail','title','subtitle','sync','legend','relations','compare','coverage','period','measure','info','rollingHint','head'])
    el(id).replaceChildren();
  el('plot').width=1;
  show('report',false);
  el('remember').checked=true;
}
function expiry() {
  clearTimeout(timer);
  const left=expires-Date.now();
  if(left<=0) {
    clearPrivate();
    enter('login',t('Sitzung abgelaufen.','Session expired.'));
  } else timer=setTimeout(expiry,Math.min(left,3600000));
}
function rules() {
  for(const [key,ok] of Object.entries(passwordRules(el('password').value))) el(key).classList.toggle('met',ok);
}
el('password').oninput=rules;
el('back').onclick=()=>{clearPair();password='';enter('password');rules();};
function drawCode({matrix,secret}) {
  const canvas=el('qr'),size=matrix.length+8;
  canvas.width=canvas.height=size*6;
  const c=canvas.getContext('2d');
  c.fillStyle='white';c.fillRect(0,0,canvas.width,canvas.height);
  c.fillStyle='black';
  matrix.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)c.fillRect((x+4)*6,(y+4)*6,6,6);}));
  text('seed',secret);
}
async function statusInfo() {
  const res=await fetch('/session',{cache:'no-store'});
  if(!res.ok) throw Error();
  const data=await res.json();
  if(version && data.version!==version) {location.reload();return;}
  version=data.version;
  text('version',version);
  today=data.today;
  return data;
}
function showSetup(key) {
  setupKey=key||'';
  if(setupKey) el('link').value='';
  enter(setupKey?'password':'unlock',key===''?translate(messages.format):'');
  rules();
}
// A fragment-only navigation leaves the current document open.
window.addEventListener('hashchange',()=>{
  const key=takeSetupFragment();
  if(key===null) return;
  if(!version) setupKey=key;
  else if(mode==='unlock') showSetup(key);
});
async function start() {
  const data=await statusInfo();
  let selected;
  try {selected=localStorage.getItem('language');} catch {}
  setLanguage(selected||data.language||'de');
  if(data.setup) {
    showSetup(setupKey);
  } else if(data.expires) {
    setupKey='';
    expires=data.expires;
    openDashboard();
  } else {
    setupKey='';
    enter('login');
  }
}
function openDashboard() {
  mode='';
  show('login',false);
  show('account',true);
  show('overview',true);
  expiry();
  if(expires) preset(30);
}
const messages={
  format:'Prüfe den Einrichtungslink oder füge den vollständigen 64-stelligen Code ein.|Check the setup link or paste the full 64-character code.',
  link:'Link ungültig oder abgelaufen. Fordere einen neuen Link am Server an.|Link invalid or expired. Request a new link on the server.',
  password:'Prüfe die Passwortregeln.|Check the password requirements.',
  code:'Ungültiger Code. Prüfe die Uhrzeit und den Eintrag in der App.|Invalid code. Check your clock and authenticator entry.',
  credentials:'Passwort oder Code ungültig. Verwende einen frischen Code.|Invalid password or code. Use a fresh code.',
  expired:'QR-Code abgelaufen. Starte die Einrichtung erneut.|QR code expired. Restart setup.',
  wait:'Zu viele Versuche. Bitte warte kurz.|Too many attempts. Please wait.',
  network:'Server nicht erreichbar. Bitte erneut versuchen.|Unable to reach the server. Please try again.'
};
el('credentials').onsubmit=async event=>{
  event.preventDefault();
  if(!window.isSecureContext||el('submit').disabled) return;
  if(mode==='ready') return openDashboard();
  if(mode==='unlock') return showSetup(setupCode(el('link').value.trim())??'');
  const first=mode==='password',finish=mode==='pair';
  if(first) {
    if(!validPassword(el('password').value)) return text('error',translate(messages.password));
    if(el('password').value!==el('repeat').value) return text('error',t('Passwörter stimmen nicht überein.','Passwords do not match.'));
  }
  const body=first?{action:'start',key:setupKey}:{
    action:finish?'finish':'login',key:setupKey,password:finish?password:el('password').value,
    remember:el('remember').checked,code:el('code').value,language
  };
  const draft=el('password').value;
  el('submit').disabled=el('back').disabled=true;
  text('error','');
  try {
    const res=await fetch('/session',{method:'POST',headers:{'X-Health-UI':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();
    if(!res.ok) {
      const message=translate(messages[data.error]||messages.network);
      el('code').value='';
      if(data.error==='link') {clearPrivate();enter('unlock',message);}
      else if(data.error==='expired') {clearPair();password='';enter('password',message);rules();}
      else text('error',message+(res.status===429?' '+res.headers.get('Retry-After')+' s':''));
      return;
    }
    if(first) {
      password=draft;
      el('password').value=el('repeat').value='';
      drawCode(data);
      enter('pair');
      return;
    }
    clearPrivate();
    const current=await statusInfo();
    if(!current.expires) return enter('login',t('Bitte HTTPS und Cookies prüfen.','Check HTTPS and cookies.'));
    expires=current.expires;
    if(finish) {expiry();enter('ready');}
    else openDashboard();
  } catch {text('error',translate(messages.network));}
  finally {el('submit').disabled=el('back').disabled=false;}
};
el('logout').onclick=async()=>{
  clearPrivate();
  enter('login');
  try {
    const r=await fetch('/session',{method:'DELETE',headers:{'X-Health-UI':'1'}});
    if(!r.ok) throw Error();
  } catch {text('error',t('Abmeldung nicht bestätigt. Bitte Website-Daten löschen.','Sign-out failed. Clear site data.'));}
};
window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden||!expires) return;
  expiry();
  statusInfo().then(s=>{if(s&&!s.expires) location.reload();}).catch(()=>{});
});
