import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { playJudgeStream } from './stream.mjs';

test('judge fixture uses the production SSE parser and cuts before both the chart and final gate',async()=>{
  const first=[];
  await assert.rejects(playJudgeStream({untilCut:async()=>{},interval:1,onFrame:(f,s)=>first.push({f,s})}),/without \[DONE\]/);
  assert.ok(first.length>=3);
  assert.ok(first.some(({f})=>f.includes('READOUT|AIRFLOW|42|%')&&!f.includes('LEVEL|')));
  assert.ok(first.some(({f})=>f.includes('LEVEL|control|Target airflow|42')));
  assert.ok(first.every(({f,s})=>!s.includes('chart =')&&f.endsWith('END|0\n')));
  const retry=[];
  await playJudgeStream({retry:true,interval:1,onFrame:(f,s)=>retry.push({f,s})});
  assert.match(retry.at(-1).s,/control = Level\("Target airflow", 15\)/);
  assert.match(retry.at(-1).f,/LEVEL\|control\|Target airflow\|15/);
  assert.match(retry.at(-1).f,/HISTORY\|RECENT READINGS/);
  assert.match(retry.at(-1).f,/END\|1\n$/);
  assert.ok(retry.slice(0,-1).every(({f})=>f.endsWith('END|0\n')));
});

const built=await access('./.build/panel',constants.X_OK).then(()=>true,()=>false);
test('loopback fault demo edits native 70%, locks Apply, keeps the edit after retry 15%, commits once',
 {skip:built?false:'Build the real desktop LVGL renderer with make deps && make -j4',timeout:30000},async()=>{
  const app=spawn(process.execPath,['demo.mjs','--fault-demo'],{
    env:{...process.env,PORT:'0'},stdio:['ignore','pipe','pipe']
  });
  let transcript='',errors='';
  app.stdout.setEncoding('utf8').on('data',s=>{transcript+=s});
  app.stderr.setEncoding('utf8').on('data',s=>{errors+=s});
  const end=once(app,'exit');
  async function until(read,good,label){
    const end=Date.now()+9000;
    while(Date.now()<end){
      if(app.exitCode!==null)break;
      const value=await read();
      if(good(value))return value;
      await delay(50);
    }
    throw Error('No '+label+'. Native stdout: '+transcript+' stderr: '+errors);
  }
  try{
    const url=await until(()=>/Spectre panel: (http:\/\/127\.0\.0\.1:\d+)/.exec(transcript)?.[1],Boolean,'loopback URL');
    const state=()=>fetch(url+'/stream').then(r=>r.json());
    const step=async()=>assert.equal((await fetch(url+'/step',{method:'POST',headers:{origin:url}})).status,204);
    const click=async(x,y)=>{
      for(const down of [1,0]){
        assert.equal((await fetch(url+`/pointer?x=${x}&y=${y}&down=${down}`,{method:'POST',headers:{origin:url}})).status,204);
      }
    };
    const pixels=async()=>{
      const response=await fetch(url+'/frame');if(!response.ok)return;
      const img=Buffer.from(await response.arrayBuffer());
      return img.subarray(0,15).toString()==='P6\n480 360\n255\n'?createHash('sha256').update(img).digest('hex'):undefined;
    };
    await step();
    const initial=await until(state,s=>s.phase==='cuttable'&&s.level===42&&s.geometry?.length===5,'native first gate');
    assert.equal(initial.ready,false);assert.equal(initial.commits,0);assert.doesNotMatch(initial.source,/chart =/);
    const rejectApply=initial.geometry.slice(3);
    assert.ok(rejectApply.every(n=>n>=0),'native disabled Apply has real coordinates');
    const [lo,hi,y]=initial.geometry;
    await click(lo+Math.floor((hi-lo)*.7),y);
    await until(state,s=>s.level===70,'actual native local edit');
    await click(...rejectApply);
    const edited=await state();assert.equal(edited.commits,0);assert.equal(edited.ready,false);
    const preview=await until(pixels,Boolean,'real edited PPM');
    await step();
    await until(state,s=>s.phase==='interrupted','interruption');
    await click(...rejectApply);
    const cut=await state();assert.equal(cut.level,70);assert.equal(cut.ready,false);assert.equal(cut.commits,0);
    await step();
    const ready=await until(state,s=>s.phase==='ready'&&s.ready&&s.geometry[3]>=0,'finished retry');
    assert.equal(ready.commits,0);assert.equal(ready.level,70);assert.match(ready.source,/airflow", 15\)/);assert.match(ready.source,/chart = History/);
    await until(pixels,value=>Boolean(value)&&value!==preview,'changed native pixels after retry');
    await click(...ready.geometry.slice(3));
    const applied=await until(state,s=>s.phase==='applied'&&s.commits===1,'native local Apply');
    assert.equal(applied.applied,70);assert.equal(applied.level,70);
    assert.equal(applied.terminal.filter(l=>l==='APPLIED 70').length,1);
    assert.equal(transcript.match(/^APPLIED 70$/gm)?.length,1);
  }finally{
    app.kill('SIGTERM');await end;
  }
});
