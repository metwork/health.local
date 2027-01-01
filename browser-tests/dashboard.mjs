// Run against a temporary in-memory archive. Never use a deployed account or real health records.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {randomBytes,createHmac} from 'node:crypto';
import {once} from 'node:events';
import {build} from '../server.mjs';
import {totpCode} from '../credentials.mjs';
import {version} from '../shared/version.mjs';

const secret=randomBytes(32).toString('hex');
const browser=await chromium.launch({channel:'chrome'});
try {
  for(const width of [375,1280]) {
    let now=Date.now();
    const server=build(':memory:',secret,randomBytes(32).toString('hex'),()=>now);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    const context=await browser.newContext({viewport:{width,height:820}});
    try {
      const page=await context.newPage();
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      page.setDefaultTimeout(8000);
      const timestamp=new Date(now).toISOString();
      const payload={timestamp,daily_totals:[],heart_rate_variability:[],resting_heart_rate:[]};
      for(let i=1;i<=35;i++) {
        const date=new Date(now-86400000*i).toISOString().slice(0,10);
        const sample={uuid:String(i),time:date+'T12:00:00Z'};
        payload.daily_totals.push({date,steps:3500+i*50});
        payload.heart_rate_variability.push({...sample,heart_rate_variability_millis:30+i});
        payload.resting_heart_rate.push({...sample,bpm:51+i});
      }
      const body=JSON.stringify(payload);
      const signature='sha256='+createHmac('sha256',secret).update(body).digest('hex');
      const upload=await fetch(base+'/webhook',{method:'POST',body,headers:{'X-Signature':signature}});
      assert.equal(upload.status,200);
      const password=randomBytes(24).toString('hex')+'a1!';
      const fits=async label=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+' overflows at '+width);
      const link=server.setup(base);
      if(width===375) {
        await page.goto(base);
        await page.waitForSelector('#link');
        await page.goto(base+'/#setup=short');
        await page.waitForSelector('#error:not(:empty)');
        assert.ok(await page.isVisible('#link'));
        assert.equal(page.url(),base+'/');
        // Change just the fragment in the open wizard, without a document load.
        await page.evaluate(hash=>{location.hash=hash;},new URL(link).hash);
      } else {
        const fragment=new URL(link).hash;
        for(const value of [link,fragment,fragment.slice('#setup='.length)]) {
          await page.goto(base);
          await page.fill('#link',value);
          await page.click('#submit');
          await page.waitForSelector('#repeat');
          assert.equal(await page.inputValue('#link'),'');
        }
        await page.goto('about:blank');
        await page.goto(link);
      }
      await page.waitForSelector('#repeat');
      assert.equal(page.url(),base+'/');
      assert.equal(await page.textContent('#error'),'');
      const icons=await page.locator('link[rel="icon"]').evaluateAll(links=>Promise.all(links.map(async link=>{
        const image=new Image();
        image.src=link.href;
        await image.decode();
        return [image.naturalWidth,image.naturalHeight];
      })));
      assert.deepEqual(icons,[[180,180],[40,40]]);
      await fits('password');
      if(width>500) await page.selectOption('#language','en');
      await page.fill('#password',password);
      await page.fill('#repeat',password);
      assert.equal(await page.locator('#rules .met').count(),4);
      await page.click('#submit');
      await page.waitForSelector('#qr');
      await fits('authenticator');
      const seed=await page.textContent('#seed');
      assert.ok(seed.length===32);
      assert.ok(await page.isChecked('#remember'));
      const code=()=>totpCode(seed,Math.floor(now/30000));
      await page.fill('#code',code());
      await page.click('#submit');
      await page.waitForSelector('#ready');
      await page.click('#submit');
      await page.waitForSelector('#plot');
      assert.equal(await page.textContent('#version'),version);
      assert.equal(await page.locator('#rows tr').count(),30);
      await fits('report');
      await page.selectOption('#measure','hrv');
      assert.match(await page.textContent('#title'),/HRV/);
      await page.click('[data-n="7"]');
      await page.locator('#rows tr').nth(6).waitFor();
      await page.waitForFunction(()=>document.querySelectorAll('#rows tr').length===7);
      await page.reload();
      await page.waitForSelector('#plot');
      await page.click('#logout');
      await page.waitForSelector('#password');
      await page.waitForFunction(async()=>!(await (await fetch('/session')).json()).expires);
      // Reusing a setup link must leave an enrolled account at sign-in.
      await page.goto(link);
      await page.waitForFunction(()=>!location.hash);
      await page.waitForSelector('#code');
      assert.ok(await page.isHidden('#repeat'));
      now+=90000;
      await page.fill('#password',password);
      await page.fill('#code',code());
      await page.uncheck('#remember');
      await page.click('#submit');
      await page.waitForSelector('#plot');
      const session=await page.evaluate(async()=>await (await fetch('/session')).json());
      assert.equal(session.expires-now,12*3600*1000);
      assert.deepEqual(errors,[]);
      console.log('Passed setup, chart selection, session restore and fresh sign-in at '+width+'px');
    } finally {
      await context.close();
      server.closeAllConnections();
      server.close();
    }
  }
} finally {await browser.close();}
