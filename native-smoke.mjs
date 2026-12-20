import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { readFile, mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {decoder,demoProgram} from './renderer.mjs';

const dir=await mkdtemp(join(tmpdir(),'spectre-smoke-'));
const file=join(dir,'frame.ppm');
const native=spawn('./.build/panel',[file],{stdio:['pipe','pipe','inherit']});
const exit=once(native,'exit');
const lines=createInterface({input:native.stdout});
let out=[];
lines.on('line',line=>out.push(line));
const send=async value=>{native.stdin.write(value);await new Promise(r=>setTimeout(r,100));};
async function pointer(x,y){
  await send(`POINTER|${x}|${y}|1\n`);
  await send(`POINTER|${x}|${y}|0\n`);
}
async function state(){
  await send('STATE\n');
  return out.filter(x=>x.startsWith('STATE ')).at(-1);
}
try{
  const capture=async n=>{if(process.env.SPECTRE_CAPTURE_DIR)await copyFile(file,join(process.env.SPECTRE_CAPTURE_DIR,n+'.ppm'));};
  const parse=decoder();
  const base=demoProgram.split('\n');
  await send(parse(base.slice(0,4).join('\n')+'\n'));
  assert.equal(await state(),'STATE 42 0 -1 0');await capture('01-default');
  await pointer(320,172);
  const before=+(await state()).split(' ')[1];
  assert.ok(before>=65&&before<=75,`native slider value ${before}`);
  await pointer(164,215);
  assert.equal(await state(),`STATE ${before} 0 -1 0`);await capture('02-touched');
  const final=demoProgram.replace('airflow", 42','airflow", 15');
  await send(parse(final,true));
  assert.equal(await state(),`STATE ${before} 1 -1 0`);await capture('03-completed');
  await pointer(160,298);
  assert.equal(await state(),`STATE ${before} 1 ${before} 1`);
  assert.equal(out.filter(x=>x.startsWith('APPLIED ')).length,1);await capture('04-applied');
  const framebuffer=await readFile(file);
  assert.ok(framebuffer.subarray(0,15).toString().startsWith('P6\n480 360\n255'));
  if(process.argv[2])await copyFile(file,process.argv[2]);
  console.log(`PASS: real LVGL input retained ${before} across streamed default 15; no early apply; one final apply.`);

  // An empty trailing unit must still reserve the readout row above the slider.
  // Keep dragging through two snapshots without lifting the pointer.
  await send('RESET\n');
  const drag=decoder();
  const unitless=demoProgram.replace('42, "%"','42, ""');
  await send(drag(unitless.split('\n').slice(0,3).join('\n')+'\n'));
  await send('POINTER|207|172|1\nPOINTER|320|172|1\n');
  assert.equal(await state(),'STATE 70 0 -1 0');
  await send(drag(unitless));
  await send(drag(unitless.replace('airflow", 42','airflow", 15'),true));
  await send('POINTER|399|172|1\nPOINTER|399|172|0\n');
  assert.equal(await state(),'STATE 90 1 -1 0');
  console.log('PASS: unitless readout kept its row; drag continued through two frames to 90%.');
}finally{
  native.stdin.end();await exit;await rm(dir,{recursive:true,force:true});
}
