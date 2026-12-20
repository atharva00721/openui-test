import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { liveOptions, streamPanel } from './live.mjs';
import { decoder, demoProgram } from './renderer.mjs';

const event = (text, finish_reason=null) => 'data: '+JSON.stringify({
  choices: [{delta: {content: text}, finish_reason}]
})+'\r\n\r\n';
const normalEnd = event('', 'stop')+'data: [DONE]\r\n\r\n';

async function mock(t, body) {
  const calls=[];
  const server=createServer(async (req,res)=>{
    let text='';
    for await (const chunk of req) text+=chunk;
    calls.push({url:req.url,headers:req.headers,body:JSON.parse(text)});
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'});
    const bytes=Buffer.from(': hello\r\n\r\n'+body);
    // Split an event across writes to exercise transport framing.
    res.write(bytes.subarray(0,37));
    setTimeout(()=>res.end(bytes.subarray(37)),10);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const options=liveOptions({SPECTRE_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1/',
    SPECTRE_MODEL:'test-model',SPECTRE_API_KEY:'fake-test-key'});
  return {options,calls};
}

test('mock SSE emits disabled input early and one final frame from the actual OpenUI parser',async t=>{
  const {options,calls}=await mock(t,event(demoProgram.slice(0,31))+event(demoProgram.slice(31))+normalEnd);
  const frames=[];
  const result=await streamPanel(options,'Make a fan',frame=>frames.push(frame));
  assert.equal(calls.length,1);
  const [req]=calls;
  assert.equal(req.url,'/v1/chat/completions');
  assert.equal(req.headers.authorization,'Bearer fake-test-key');
  assert.equal(req.body.stream,true);
  assert.equal(req.body.model,'test-model');
  assert.match(req.body.messages[0].content,/Panel\(title:/);
  assert.equal(req.body.messages[1].content,'Make a fan');
  assert.equal(result,demoProgram);
  assert.ok(frames.slice(0,-1).some(f=>f.includes('APPLY|')&&f.endsWith('END|0\n')));
  assert.equal(frames.filter(f=>f.endsWith('END|1\n')).length,1);
  assert.equal(frames.at(-1),decoder()(demoProgram,true));
});

for(const [name,body] of [
  ['transport EOF after a valid panel',event(demoProgram+'\n')+event('','stop')],
  ['invalid JSON after a valid panel',event(demoProgram+'\n')+'data: fail\n\n'],
  ['token limit after a valid panel',event(demoProgram+'\n')+event('','length')+'data: [DONE]\n\n'],
  ['unresolved widget with normal EOF',event(demoProgram.split('\n').slice(0,4).join('\n')+'\n')+normalEnd],
  ['missing finish reason',event(demoProgram+'\n')+'data: [DONE]\n\n']
])test(name+' never arms Apply',async t=>{
  const {options}=await mock(t,body);
  const frames=[];
  await assert.rejects(streamPanel(options,'Make a fan',frame=>frames.push(frame)));
  assert.ok(frames.some(f=>f.includes('APPLY|')));
  assert.ok(frames.every(f=>f.endsWith('END|0\n')));
});

test('no implicit provider and no cleartext external endpoint',()=>{
  assert.throws(()=>liveOptions({}));
  assert.throws(()=>liveOptions({SPECTRE_BASE_URL:'http://example.com/v1',SPECTRE_MODEL:'x'}));
});
