import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import {mkdtemp,readFile,rm,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {decoder,layoutPrograms} from './renderer.mjs';
const dir=await mkdtemp(join(tmpdir(),'spectre-layout-'));
const file=join(dir,'frame.ppm');
const n=spawn('./.build/panel',[file],{stdio:['pipe','pipe','inherit']});
const exit=once(n,'exit');
const lines=createInterface({input:n.stdout});
const send=async value=>{n.stdin.write(value);await wait(70);};
const query=async k=>{
  const r=new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{lines.off('line',f);reject(Error('No '+k));},1500);
    const f=line=>{if(line.startsWith(k+' ')){clearTimeout(timeout);lines.off('line',f);resolve(line.split(' ').slice(1).map(Number));}};
    lines.on('line',f);
  });
  await send(k+'\n');
  return r;
};
const point=(x,y,n)=>send('POINTER|'+x+'|'+y+'|'+n+'\n');
const click=async (x,y)=>{await point(x,y,1);await point(x,y,0);};
const render=(s,done=true)=>send(decoder()(s,done));
async function capture(name) {
  const frame=await readFile(file);
  assert.equal(frame.length,480*360*3+15);
  if(process.env.SPECTRE_CAPTURE_DIR)await copyFile(file,join(process.env.SPECTRE_CAPTURE_DIR,name+'.ppm'));
  return frame;
}
try {
  const src=layoutPrograms.focus;
  const first=src.split('\n').slice(0,-1).join('\n')+'\n';
  await render(first,false);
  const [left,right,sliderY,x0,y0]=await query('GEOMETRY');
  assert(right>left&&sliderY>0&&x0>0&&y0>0);
  assert.deepEqual(await query('STATE'),[42,0,-1,0]);
  await click(Math.round(left+.7*(right-left)),sliderY);
  const edit=(await query('STATE'))[0];
  assert(edit>=68&&edit<=72);
  await click(x0,y0);
  await send('FAIL\n');await click(x0,y0);
  assert.deepEqual(await query('STATE'),[edit,0,-1,0]);
  await capture('focus-interrupted');

  await send('RETRY\n');await render(src.replace('timer", 42','timer", 15'));
  const [, , , x1, y1]=await query('GEOMETRY');
  assert(x1>0&&y1>0&&y1!==y0,'the new chart changes the native layout');
  assert.deepEqual(await query('STATE'),[edit,1,-1,0]);
  await click(x1,y1);
  assert.deepEqual(await query('STATE'),[edit,1,edit,1]);
  const focus=await capture('focus-ready');

  await send('RESET\n');await render(layoutPrograms.overview);
  assert.deepEqual(await query('GEOMETRY'),[-1,-1,-1,-1,-1]);
  assert.deepEqual(await query('STATE'),[-1,1,-1,0]);
  const overview=await capture('overview');
  assert.notDeepEqual(focus,overview);
  await send('RESET\n');await render(layoutPrograms.overview.replace('DESK OVERVIEW','New ambient sensors').replace('260, " lx"','995, " lux"'));
  assert.notDeepEqual(overview,await capture('overview-edited'));
  console.log('PASS native nested layouts: changed ordering and edited labels/values paint different pixels; interrupted Focus cannot commit, retry preserves same-ID edit and geometry Apply commits once.');
} finally {
  n.stdin.end();await exit;await rm(dir,{recursive:true,force:true});
}
