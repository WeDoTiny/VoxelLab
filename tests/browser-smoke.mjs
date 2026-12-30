import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const port=5188;
const origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'ignore'});
let browser;
const results=[];
try {
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break;}catch{}await new Promise(r=>setTimeout(r,150));}
  browser=await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),headless:true,args:['--disable-webgl','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1366,height:900},acceptDownloads:true});
  const page=await context.newPage();
  const external=[],errors=[];
  page.on('request',req=>{if(!req.url().startsWith(origin)&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))external.push(req.url());});
  page.on('pageerror',err=>errors.push(err.message));
  // Persisted malware-like oversized input is rejected without running a large allocation.
  await page.addInitScript(()=>localStorage.setItem('wedotiny.voxellab:voxellab.config.v3',JSON.stringify({preset:'__proto__',resolution:1e9})));
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'VoxelLab öffnen'}).click({timeout:30000});
  await page.getByText('3D-Renderer nicht verfügbar').waitFor({timeout:30000});
  await page.getByText('FPS nicht verfügbar',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'PNG herunterladen'}).isDisabled(),true);
  results.push('fallback active; no fake FPS; PNG disabled when renderer unavailable');
  await page.getByRole('button',{name:'Speicher & Streaming'}).click();
  await page.getByText('Struktur-RAM',{exact:true}).waitFor();
  await fs.mkdir('docs/screenshots',{recursive:true});
  await page.screenshot({path:'docs/screenshots/analytics-headless.png'});
  results.push('CPU memory/compression workspace remains usable with disabled WebGL');
  await page.getByRole('button',{name:/Benchmarks/}).click();
  await page.getByRole('button',{name:'Snapshot erfassen'}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'JSON',exact:true}).click();
  const file=await download;
  const path=await file.path();
  const parsed=JSON.parse(await fs.readFile(path,'utf8'));
  assert.equal(parsed.tool,'VoxelLab');
  assert.equal(parsed.savedSnapshots.length,1);
  assert.equal(parsed.savedSnapshots[0].fps,null);
  await page.waitForTimeout(700);
  const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('wedotiny.voxellab:voxellab.snapshots.v2')??'[]'));
  assert.equal(stored.length,1);
  results.push('benchmark export downloaded locally; snapshot stored; unavailable FPS null');
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  results.push('no page errors and no external network requests in exercised paths');
  console.log(JSON.stringify({passed:true,scope:'headless Chromium with WebGL explicitly disabled; not physical GPU validation',results},null,2));
} finally {
  if(browser) await browser.close();
  server.kill();
}
