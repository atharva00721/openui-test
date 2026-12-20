import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { playJudgeStream } from './stream.mjs';

try{await access('./.build/panel')}
catch{throw Error('Build the native LVGL renderer first: make deps && make -j4');}
const dir=await mkdtemp(join(tmpdir(),'spectre-renderer-judge-'));
const pixels=join(dir,'frame.ppm');
const panel=spawn('./.build/panel',[pixels],{stdio:['pipe','pipe','inherit'],env:{}});
const stop=new AbortController();
const view={phase:'idle',source:'',level:-1,ready:false,applied:-1,commits:0,geometry:[],terminal:[]};
let releaseStream=null,closing=false;
function send(line){if(panel.stdin.writable)panel.stdin.write(line);}
panel.stdin.on('error',()=>{});
const state=()=>send('STATE\nGEOMETRY\n');
const lines=createInterface({input:panel.stdout});
lines.on('line',line=>{
  // Mirror literal native stdout, not an imitation or a claimed callback.
  console.log(line);
  const m=/^STATE (-?\d+) ([01]) (-?\d+) (\d+)$/.exec(line);
  if(m){
    const [,level,ready,applied,commits]=m.map(Number);
    Object.assign(view,{level,ready:ready===1,applied,commits});
    if(view.phase==='ready'&&commits>0)view.phase='applied';
  }
  const g=/^GEOMETRY ((?:-?\d+)(?: -?\d+)*)$/.exec(line);
  if(g)view.geometry=g[1].split(' ').map(Number);
  if(m||/^APPLIED \d+$/.test(line)){
    if(view.terminal.at(-1)!==line)view.terminal.push(line);
    if(view.terminal.length>10)view.terminal.shift();
  }
});
const copy={
 idle:['Start stream','The renderer is waiting for the sample OpenUI.'],
 streaming:['Receiving…','Widgets are arriving as their OpenUI is resolved.'],
 cuttable:['Cut stream','Set the slider to 70%. Then cut the stream before the chart arrives.'],
 interrupted:['Retry stream','The transport ended early. Apply is locked; the local setting is still there.'],
 retrying:['Retrying…','The replacement stream proposes 15%.'],
 ready:['Apply on the display','The complete stream unlocked Apply. Your local edit won.'],
 applied:['Restart demonstration','The terminal received the native Apply callback.'],
 error:['Unavailable','The native renderer stopped. Reload after checking the terminal.']
};
async function start(retry){
  view.phase=retry?'retrying':'streaming';
  view.source='';
  if(!retry)view.terminal=[];
  send(retry?'RETRY\n':'RESET\n');state();
  try{
    await playJudgeStream({retry,signal:stop.signal,onFrame(frame,text){
      view.source=text;send(frame);state();
    },untilCut(){
      view.phase='cuttable';
      return new Promise((resolve,reject)=>{
        const cancel=()=>{releaseStream=null;reject(stop.signal.reason)};
        if(stop.signal.aborted){cancel();return}
        stop.signal.addEventListener('abort',cancel,{once:true});
        releaseStream=()=>{releaseStream=null;stop.signal.removeEventListener('abort',cancel);resolve();};
      });
    }});
    view.phase='ready';state();
  }catch(error){
    if(stop.signal.aborted)return;
    send('FAIL\n');state();
    if(!retry&&/without \[DONE\]/.test(error.message))view.phase='interrupted';
    else {view.phase='error';console.error('Judge stream:',error.message);}
  }
}
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spectre Panel · Renderer proof</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#101119;color:#f1f1f2;font:16px/1.5 system-ui}
main{width:min(1320px,calc(100% - 56px));margin:auto;padding:42px 0 28px}
p,h1,h2,pre{margin:0}header>p{color:#b8bdcf}
header>small,.tag{font:600 11px/1.4 ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;color:#a5dcca}
h1{font-size:clamp(36px,4.6vw,72px);line-height:1;letter-spacing:-.07em;font-weight:540;margin:9px 0 13px}
.proof{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,1.4fr) minmax(0,.8fr);gap:17px;margin-top:29px;align-items:start}
.pane{min-width:0;background:#171a26;border:1px solid #35394b;border-radius:6px;padding:13px}
h2{font:600 11px/1.4 ui-monospace,monospace;color:#e1ddea;text-transform:uppercase;letter-spacing:.09em;border-bottom:1px solid #393d51;padding-bottom:9px}
pre{font:500 clamp(11px,.96vw,15px)/1.6 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:10px;color:#d6dbeb;min-height:150px}
.terminal pre {color:#d0d8dc}.terminal .apply-line{display:block;color:#aef0d1;font-weight:750;font-size:clamp(13px,1.3vw,18px)}
canvas{display:block;width:100%;height:auto;touch-action:none;background:#101723;margin-top:8px}
.actions{display:flex;gap:13px;align-items:center;margin-top:16px;flex-wrap:wrap}
button{border:1px solid #c5e7dd;border-radius:5px;background:#daeee7;color:#142927;font:600 15px system-ui;padding:9px 13px;min-height:44px;cursor:pointer}
button:disabled{opacity:.5;cursor:default}:focus-visible{outline:2px solid #edc3a3;outline-offset:4px}
#hint{color:#c6c9d7;font-size:15px}body[data-phase=interrupted] #hint{color:#ffc299}
#progress{display:flex;gap:14px;list-style:none;margin:17px 0 0;padding:0;color:#c4c6d5;flex-wrap:wrap}
#progress li{border-top:1px solid #4e5263;padding-top:5px;font-size:12px}
#progress [aria-current=step]{color:white;border-color:#a5dcca}body[data-phase=interrupted] #progress [aria-current=step]{border-color:#ffc299}
#native-state{color:#c9d0dd;font:500 13px ui-monospace,monospace;margin-top:10px}
@media(max-width:950px){.proof{grid-template-columns:1fr 1fr}.terminal{grid-column:1/-1}.terminal pre{min-height:72px}}
@media(max-width:620px){main{width:calc(100% - 32px);padding-top:24px}.proof{grid-template-columns:1fr;margin-top:19px;gap:14px}.terminal{grid-column:1}.source pre{min-height:70px}}
</style><main>
<header><small>Renderer proof / local SSE fixture</small><h1>OpenUI → Native LVGL</h1><p>Real pixels and native stdout. No account, model key, board, or network service.</p></header>
<div class="actions"><button id="step-action" type="button">Start stream</button><p id="hint" aria-live="polite"></p></div>
<ol id="progress" aria-label="Proof steps"><li>01 · Stream widgets</li><li>02 · Interrupt</li><li>03 · Retry</li><li>04 · Apply locally</li></ol>
<div class="proof">
<section class="pane source" aria-label="Incoming OpenUI"><h2>Incoming OpenUI</h2><pre id="source"></pre></section>
<section class="pane" aria-label="Native renderer"><h2>Native LVGL framebuffer</h2><canvas width="480" height="360" tabindex="0" aria-label="LVGL display. Use left/right arrows to adjust; Enter applies only when native Apply is enabled."></canvas><output id="native-state"></output></section>
<section class="pane terminal" aria-label="Native process stdout"><h2>Terminal · Native stdout</h2><pre id="terminal"></pre></section>
</div></main>
<script>
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),im=ctx.createImageData(480,360);
const button=document.querySelector('button'),hint=document.querySelector('#hint'),source=document.querySelector('#source'),terminal=document.querySelector('#terminal'),label=document.querySelector('#native-state');
const copy=${JSON.stringify(copy)};
const steps=[...document.querySelectorAll('#progress li')];
let shown='',view,down=null,write=Promise.resolve(),fingerprint='';
const set=(n,text)=>{if(n.textContent!==text)n.textContent=text};
async function status(){try{
 view=await (await fetch('/stream',{cache:'no-store'})).json();
 document.body.dataset.phase=view.phase;
 const [title,info]=copy[view.phase]??copy.error;
 set(button,title);set(hint,info);
 button.disabled=!['idle','cuttable','interrupted','applied'].includes(view.phase)||(view.phase==='cuttable'&&view.level<0);
 set(source,view.source||'Waiting for the first OpenUI line…');
 set(label,'Local '+(view.level<0?'—':view.level+'%')+' · Apply '+(view.ready?'ready':'locked')+' · '+view.commits+' commits');
 const i=['idle','streaming'].includes(view.phase)?0:['cuttable','interrupted'].includes(view.phase)?1:view.phase==='retrying'?2:3;
 steps.forEach((n,j)=>{if(i===j)n.setAttribute('aria-current','step');else n.removeAttribute('aria-current');});
 const key=view.terminal.join('\\n');
 if(shown!==key){shown=key;terminal.replaceChildren();for(const line of view.terminal){
   const node=document.createElement('span');node.textContent=line+'\\n';
   if(/^APPLIED /.test(line))node.className='apply-line';
   terminal.append(node);
 }}
}catch{}setTimeout(status,120);}
status();
async function paint(){try{
 const response=await fetch('/frame',{cache:'no-store'});
 const id=response.headers.get('etag');
 if(response.ok&&id!==fingerprint){
   const bytes=new Uint8Array(await response.arrayBuffer()),offset=bytes.length-480*360*3;
   if(offset>0){for(let i=0,j=offset;i<im.data.length;i+=4,j+=3){im.data[i]=bytes[j];im.data[i+1]=bytes[j+1];im.data[i+2]=bytes[j+2];im.data[i+3]=255;}ctx.putImageData(im,0,0);fingerprint=id;}
 }
}catch{}setTimeout(paint,90);}
paint();
button.onclick=async()=>{button.disabled=true;await fetch('/step',{method:'POST'}).catch(()=>{});};
const send=(x,y,on)=>{write=write.then(()=>fetch('/pointer?x='+x+'&y='+y+'&down='+Number(on),{method:'POST'})).catch(()=>{});};
const point=(event,on)=>{const box=canvas.getBoundingClientRect();send(Math.max(0,Math.min(479,Math.round((event.clientX-box.left)*480/box.width))),Math.max(0,Math.min(359,Math.round((event.clientY-box.top)*360/box.height))),on);};
canvas.onpointerdown=e=>{if(down!==null||e.button!==0)return;down=e.pointerId;canvas.setPointerCapture(down);point(e,true);};
canvas.onpointermove=e=>{if(e.pointerId===down)point(e,true);};
canvas.onpointerup=e=>{if(e.pointerId===down){down=null;point(e,false);}};
canvas.onpointercancel=e=>{if(e.pointerId===down){down=null;send(0,0,false);}};
canvas.onkeydown=e=>{
 const g=view?.geometry;if(!g||g.length!==5)return;
 if(e.key==='Enter'&&view.ready&&g[3]>=0){e.preventDefault();send(g[3],g[4],true);send(g[3],g[4],false);}
 if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&view.level>=0&&g[0]>=0){
   e.preventDefault();const level=Math.min(100,Math.max(0,view.level+(e.key==='ArrowLeft'?-5:5)));
   const x=Math.round(g[0]+(g[1]-g[0])*level/100);send(x,g[2],true);send(x,g[2],false);
 }
};
</script>`;

import { stat } from 'node:fs/promises';
const server=createServer(async(req,res)=>{
  try{
    const host=req.headers.host;
    if(!['127.0.0.1','localhost'].some(name=>host===name+':'+server.address().port)){res.writeHead(403).end();return;}
    const url=new URL(req.url,'http://localhost');
    if(req.method==='GET'&&url.pathname==='/'){
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}).end(html);return;
    }
    if(req.method==='GET'&&url.pathname==='/stream'){
      res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(view));return;
    }
    if(req.method==='GET'&&url.pathname==='/frame'){
      const meta=await stat(pixels);
      res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store',etag:'"'+meta.mtimeMs+'"'});
      const body=createReadStream(pixels);body.on('error',()=>res.destroy());body.pipe(res);return;
    }
    if(req.method==='POST'&&req.headers.origin==='http://'+host){
      if(url.pathname==='/step'){
        if(view.phase==='idle'||view.phase==='applied')void start(false);
        else if(view.phase==='cuttable'&&view.level>=0&&releaseStream){view.phase='streaming';releaseStream();}
        else if(view.phase==='interrupted')void start(true);
        else {res.writeHead(409).end();return;}
        res.writeHead(204).end();return;
      }
      if(url.pathname==='/pointer'){
        const a=url.searchParams,x=Number(a.get('x')),y=Number(a.get('y')),down=a.get('down');
        if(!a.has('x')||!a.has('y')||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||x>=480||y<0||y>=360||!['0','1'].includes(down)){
          res.writeHead(400).end();return;
        }
        send(`POINTER|${x}|${y}|${down}\n`);state();res.writeHead(204).end();return;
      }
    }
    res.writeHead(404).end();
  }catch{if(!res.headersSent)res.writeHead(503);res.end();}
});
async function finish(){
  if(closing)return;closing=true;stop.abort(Error('Desktop closed'));server.close();lines.close();panel.stdin.end();
  await rm(dir,{recursive:true,force:true});
}
process.once('SIGINT',finish);process.once('SIGTERM',finish);
panel.once('error',error=>{console.error(error.message);process.exitCode=1;void finish();});
panel.once('exit',code=>{if(!closing&&code)process.exitCode=1;void finish();});
server.listen(Number(process.env.PORT??4173),'127.0.0.1');await once(server,'listening');
console.log('Spectre panel: http://127.0.0.1:'+server.address().port);
state();
