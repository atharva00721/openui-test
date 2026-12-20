import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { renderSSE } from '../../live.mjs';

export const source = readFileSync(new URL('../../examples/renderer-judge/stream.oui',import.meta.url),'utf8');
const lines=source.trimEnd().split('\n');
const defaultLine='control = Level("Target airflow", 42)';
if(lines.length!==5||lines[2]!==defaultLine||!lines[4].startsWith('chart = History('))
  throw Error('Unexpected renderer judge fixture order');
const encode=new TextEncoder();
const event=(s,reason=null)=>'data: '+JSON.stringify({choices:[{delta:{content:s},finish_reason:reason}]})+'\n\n';

export async function playJudgeStream({retry=false,untilCut,onFrame,signal,interval=680}){
  if(!retry&&typeof untilCut!=='function')throw Error('The first stream requires an explicit cut gate');
  const body=new ReadableStream({
    async start(c){
      try{
        for(let i=0;i<(retry?lines.length:lines.length-1);i++){
          signal?.throwIfAborted();
          const line=retry&&i===2?'control = Level("Target airflow", 15)':lines[i];
          c.enqueue(encode.encode(event(line+'\n',retry&&i===4?'stop':null)));
          if(i<(retry?4:3))await delay(interval,undefined,{signal});
        }
        if(retry)c.enqueue(encode.encode('data: [DONE]\n\n'));
        else await untilCut(); // deliberately end without finishReason, [DONE], or the chart
        c.close();
      }catch(error){c.error(error)}
    }
  });
  return renderSSE(new Response(body,{headers:{'Content-Type':'text/event-stream'}}),onFrame);
}
