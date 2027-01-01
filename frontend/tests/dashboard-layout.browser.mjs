import assert from 'node:assert/strict';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = join(root, 'qa-dashboard-layout.html');
const src = join(root, 'src/qa-dashboard-layout.tsx');
if (existsSync(html) || existsSync(src)) throw Error('Layout fixture already exists; refusing to overwrite');
writeFileSync(html, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/qa-dashboard-layout.tsx"></script></body></html>');
writeFileSync(src, `import React from 'react'; import {createRoot} from 'react-dom/client'; import {AppShell} from './App'; import './index.css'; createRoot(document.getElementById('root')!).render(<AppShell accountId="layout-test" username="Layout test" signedIn authLoaded hasClerk={false} onLogout={()=>{}}/>);`);
let server, browser;
const closeTo = (a,b,tolerance=2) => Math.abs(a-b) <= tolerance;
try {
  server=await createServer({root, server:{host:'127.0.0.1',port:0}, configFile:join(root,'vite.config.ts')});
  await server.listen();
  const port=server.httpServer.address().port;
  const executablePath=process.env.CHROME_EXECUTABLE || (process.platform==='darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
  browser=await chromium.launch({...(executablePath ? {executablePath} : {channel:'chrome'}),headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const errors=[];
  const book={lastUpdateId:100,bids:Array.from({length:8},(_,i)=>[(49999-i).toFixed(2),'1.25']),asks:Array.from({length:8},(_,i)=>[(50001+i).toFixed(2),'1.15'])};
  await context.routeWebSocket('wss://data-stream.binance.vision/**',ws=>ws.send(JSON.stringify(ws.url().includes('@depth10')?book:{s:'BTCUSDT',p:'50000'})));
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    const json=data=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    if(url.hostname==='127.0.0.1'||url.hostname==='fonts.googleapis.com'||url.hostname==='fonts.gstatic.com') return route.continue();
    if(url.hostname==='data-api.binance.vision'){
      if(url.pathname.endsWith('ticker/price'))return json({price:'50000'});
      if(url.pathname.endsWith('ticker/24hr'))return json({priceChangePercent:'1.1',volume:'12000',lowPrice:'49000',highPrice:'51000'});
      if(url.pathname.endsWith('depth'))return json(book);
      if(url.pathname.endsWith('klines'))return json(Array.from({length:40},(_,i)=>[Math.floor(Date.now()/300000)*300000-(40-i)*300000,'49900','50100','49800','50000']));
    }
    return route.abort();
  });
  const page=await context.newPage(); page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/qa-dashboard-layout.html`);
  await page.getByText('BINANCE LIVE DEPTH',{exact:true}).waitFor();
  await page.getByText('50,000.00 USDC',{exact:true}).waitFor();
  await page.evaluate(()=>document.fonts.ready);
  const measure=()=>page.evaluate(()=>{
    const rect=s=>{const el=document.querySelector(s);const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height,width:r.width};};
    return {viewport:{width:innerWidth,height:innerHeight},scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,main:rect('.supercoin-dashboard'),left:rect('.positions-card'),book:rect('.order-book-card'),ticket:rect('.order-ticket-card'),chart:rect('.chart-canvas-container'),chartInner:rect('.chart-canvas-container > div'),buy:rect('.submit-order-btn'),footer:rect('.supercoin-footer'),rows:document.querySelectorAll('.book-row').length,row:rect('.book-row')};
  });
  const resize=async (width,height)=>{await page.setViewportSize({width,height});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));return measure();};
  const checkHorizontal=(m,label)=>{
    assert.ok(m.scrollWidth<=m.viewport.width+1,`${label}: horizontal page overflow ${m.scrollWidth} > ${m.viewport.width}`);
    for(const name of ['left','book','ticket','chart','buy']) if(m[name].width>0)assert.ok(m[name].left>=-1&&m[name].right<=m.viewport.width+1,`${label}: ${name} clipped horizontally`);
  };
  const checkDesktop=(m,label)=>{
    checkHorizontal(m,label);
    assert.ok(closeTo(m.left.bottom,m.book.bottom)&&closeTo(m.left.bottom,m.ticket.bottom),`${label}: unaligned panel bottoms left=${m.left.bottom}, book=${m.book.bottom}, ticket=${m.ticket.bottom}`);
    assert.ok(closeTo(m.chart.height,m.chartInner.height,3),`${label}: chart inner doesn't fit`);
    assert.ok(m.buy.top>=m.ticket.top && m.buy.bottom<=m.ticket.bottom-4,`${label}: submit outside ticket`);
    assert.equal(m.rows,16);assert.ok(m.row.height>=18,`${label}: depth too cramped`);
  };
  let m=await resize(1440,900);checkDesktop(m,'1440x900');const normal=m.chart.height;
  if(process.env.LAYOUT_SCREENSHOT_DIR) await page.screenshot({path:join(process.env.LAYOUT_SCREENSHOT_DIR,'desktop-1440.png')});
  m=await resize(1440,1080);checkDesktop(m,'1440x1080');assert.ok(m.chart.height>normal+100,'chart does not expand on height increase');assert.ok(closeTo(m.footer.bottom,1080,3),'tall viewport not filled');
  for(const [w,h] of [[1180,700],[1280,720],[1920,1080],[2560,1440]]){m=await resize(w,h);checkDesktop(m,`${w}x${h}`);if(h>=1080||w===1280)assert.ok(closeTo(m.footer.bottom,h,3),`${w}x${h}: footer not at viewport bottom (actual ${m.footer.bottom})`);if(process.env.LAYOUT_SCREENSHOT_DIR && w===1280)await page.screenshot({path:join(process.env.LAYOUT_SCREENSHOT_DIR,'desktop-1280.png'),fullPage:true});console.log(`PASS ${w}x${h}: equal panel bottoms ${m.left.bottom.toFixed(1)}, chart ${m.chart.height.toFixed(1)}px`);}
  await resize(1440,900);
  await page.getByRole('button',{name:'Limit',exact:true}).click();await page.getByRole('button',{name:'Sell BTC',exact:true}).first().click();m=await measure();checkDesktop(m,'desktop limit/sell');
  await page.getByRole('tab',{name:'Trade history'}).click();m=await measure();checkDesktop(m,'desktop history');
  for(const [w,h] of [[1179,900],[1024,768],[768,1024]]){m=await resize(w,h);checkHorizontal(m,`${w}x${h}`);assert.ok(closeTo(m.book.top,m.ticket.top)&&closeTo(m.book.bottom,m.ticket.bottom),`${w}x${h}: tablet cards not aligned`);assert.ok(m.book.top>=m.left.bottom,`${w}x${h}: panels overlap`);console.log(`PASS ${w}x${h}: tablet book/ticket aligned`);}
  for(const [w,h] of [[767,900],[390,844],[320,568]]){m=await resize(w,h);checkHorizontal(m,`${w}x${h} all`);assert.ok(m.book.top>=m.left.bottom&&m.ticket.top>=m.book.bottom,'mobile panels overlap');assert.ok(closeTo(m.chart.height,m.chartInner.height,3),`${w}x${h}: mobile chart clipped`);for(const [tab,selector] of [['Chart','.chart-card'],['Positions','.positions-card'],['Book','.order-book-card'],['Ticket','.order-ticket-card']]){await page.getByRole('button',{name:tab,exact:true}).click();assert.ok(await page.locator(selector).isVisible(),`${tab} not visible`);checkHorizontal(await measure(),`${w}x${h} ${tab}`);}await page.getByRole('button',{name:'All',exact:true}).click();if(process.env.LAYOUT_SCREENSHOT_DIR&&w===390)await page.screenshot({path:join(process.env.LAYOUT_SCREENSHOT_DIR,'mobile-390.png'),fullPage:true});console.log(`PASS ${w}x${h}: stacked cards and four mobile tabs`);}
  await resize(1440,900);checkDesktop(await measure(),'return to desktop');
  // A long local trade history must scroll within its card, not force all
  // three columns into a very tall layout. This is isolated test data.
  await page.evaluate(()=>{const at=new Date().toISOString();const orders=Array.from({length:36},(_,i)=>({id:i+1,side:'BUY',type:'MARKET',status:'FILLED',qtySats:10000,limitCents:null,createdAt:at}));const fills=orders.map(o=>({id:o.id,side:o.side,type:o.type,qtySats:o.qtySats,priceCents:5000000,createdAt:at}));localStorage.setItem('supercoin:paper:v1:layout-test',JSON.stringify({version:1,cashCents:4982000,btcSats:360000,basisCents:18000,nextId:37,orders,fills}));});
  await page.reload();await page.getByRole('tab',{name:'Trade history'}).click();await page.locator('.data-table tbody tr').first().waitFor();
  m=await measure();checkDesktop(m,'desktop long history');
  const table=await page.locator('.responsive-table-wrapper').evaluate(el=>({scroll:el.scrollHeight,client:el.clientHeight}));assert.ok(table.scroll>table.client+100,'long trade history cannot scroll inside card');
  assert.equal(await page.locator('.data-table tbody tr').count(),36);console.log('PASS long history: 36 rows scroll inside aligned card');
  assert.deepEqual(errors,[]);console.log('PASS responsive dashboard: no clipped controls or page errors; real Chromium resize, limit/sell, history and mobile navigation.');
} finally {
  if(browser)await browser.close();if(server)await server.close();unlinkSync(html);unlinkSync(src);
}
