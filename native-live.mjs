// Real CLI, HTTP pointer bridge and native LVGL, with only the provider mocked.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { demoProgram } from './renderer.mjs';

const data = (text, finish_reason=null) =>
  'data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason}]})+'\n\n';
const partial = demoProgram.split('\n').slice(0,4).join('\n')+'\n';
let requests=0, first;
const provider=createServer((req,res)=>{
  requests++;
  req.resume();
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(requests===1){first=res;res.write(data(partial));}
  else res.end(data(demoProgram.replace('airflow", 42','airflow", 15'),'stop')+'data: [DONE]\n\n');
});
provider.listen(0,'127.0.0.1');await once(provider,'listening');
const app=spawn(process.execPath,['demo.mjs','--live','Make an airflow panel'],{
  env:{...process.env, PORT:'0', SPECTRE_BASE_URL:'http://127.0.0.1:'+provider.address().port+'/v1',
       SPECTRE_MODEL:'local-mock', SPECTRE_API_KEY:''},stdio:['ignore','pipe','pipe']
});
const exit=once(app,'exit');
let log='',errors='';
app.stdout.on('data',s=>log+=s);
app.stderr.on('data',s=>errors+=s);
const until=async predicate=>{
  for(let i=0;i<150;i++){
    if(await predicate())return;
    if(app.exitCode!==null)break;
    await wait(40);
  }
  throw Error('Timed out: '+log+' '+errors);
};
try {
  await until(()=>log.includes('http://'));
  const base=log.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const state=async()=> (await fetch(base+'/stream')).json();
  const post=async (path,origin=base)=>(await fetch(base+path,{method:'POST',headers:{Origin:origin}})).status;
  const click=async (x,y)=>{
    for(const down of [1,0]){
      assert.equal(await post('/pointer?x='+x+'&y='+y+'&down='+down),204);
      await wait(80);
    }
  };
  await until(async()=> (await state()).source===partial);
  assert.equal(await post('/retry'),409); // cannot double-spend in flight
  assert.equal(await post('/replay'),409);
  await wait(150);
  await click(320,172); // 42 -> 70
  await click(164,215); // not armed yet
  first.end(); // deliberately cut transport before [DONE]
  await until(async()=> (await state()).canRetry);
  assert.match((await state()).mode,/Apply locked/);
  assert.match(errors,/without \[DONE\]/);
  await wait(120);
  await click(164,215); // failed frame remains locked
  assert.doesNotMatch(log,/APPLIED/);
  assert.equal(await post('/retry','https://example.com'),403);
  assert.equal(requests,1);
  assert.equal(await post('/retry'),204);
  await until(async()=> (await state()).canReplay);
  assert.equal(await post('/retry'),409);
  assert.match((await state()).source,/airflow", 15/);
  await wait(150);
  const frame=await (await fetch(base+'/frame')).arrayBuffer();
  assert.equal(frame.byteLength,480*360*3+15);
  await click(160,298);
  await until(()=>log.includes('APPLIED 70'));
  assert.deepEqual(log.match(/APPLIED \d+/g),['APPLIED 70']);
  assert.equal(await post('/replay'),204);
  await until(async()=> (await state()).mode==='Replay complete');
  assert.equal(requests,2);
  console.log('PASS: truncated SSE locked Apply; explicit retry preserved 70% over 15%; one click committed once; replay made no API request.');
}finally{
  app.kill('SIGTERM');await exit;
  provider.closeAllConnections();provider.close();
}
