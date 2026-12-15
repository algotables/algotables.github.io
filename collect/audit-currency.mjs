// Currency switch audit: opens built pages in headless Chrome at phone width and lists any dollar amount left in ALGO mode
// (or any "N ALGO" left in USD mode) outside the zones that are meant to stay as written.
// Usage: node collect/audit-currency.mjs <usd|algo> [pagePath ...]   (serves ./out or $SITE_DIR on a local port first)
import { spawn } from 'node:child_process';
const port=9338;const SITE=process.env.SITE_BASE||'http://localhost:8765';const chrome=spawn('google-chrome',['--headless=new','--no-sandbox','--disable-gpu',`--remote-debugging-port=${port}`,'about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const tabs=await(await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
let id=0;const pend=new Map();ws.onmessage=m=>{const d=JSON.parse(m.data);if(d.id&&pend.has(d.id)){pend.get(d.id)(d);pend.delete(d.id)}};
const send=(method,params={})=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});
const ev=async e=>(await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result?.result?.value;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:412,height:924,deviceScaleFactor:1,mobile:true});
const mode=process.argv[2];const paths=process.argv.slice(3);
const probe=`(()=>{
const skip='.nc, th, summary, details, h1, h2, h3, script, style, code, .promo, header, footer, nav, .updatebar, .chart-tip, .site-search, .cur, button';
const out=[];const w=document.createTreeWalker(document.querySelector('main'),NodeFilter.SHOW_TEXT);let n;
const re=${mode==='algo'?String.raw`/\$\d/`:String.raw`/\d[KMBT]? ALGO\b/`};
while(n=w.nextNode()){const t=n.nodeValue;if(!re.test(t))continue;const el=n.parentElement;if(el.closest(skip))continue;out.push((el.closest('svg')?'svg ':'')+el.tagName.toLowerCase()+'.'+String(el.className).slice(0,20)+' | '+t.trim().slice(0,90));}
return [...new Set(out)].slice(0,14).join('\\n');})()`;
let found=0;
for(const p of paths){
 await send('Page.navigate',{url:SITE+'/'});await sleep(500);
 await ev(`localStorage.setItem('algotables.currency','${mode}')`);
 await send('Page.navigate',{url:SITE+p});await sleep(1700);
 const r=await ev(probe);if(r)found++;console.log('== '+p+(r?'\n'+r:' ok'));
}
ws.close();chrome.kill();process.exitCode=found?1:0;

