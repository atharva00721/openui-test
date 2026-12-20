import { decoder, demoProgram, library } from './renderer.mjs';

const instructions = `${library.prompt()}

Target: a 480x360 native LVGL simulator. Generate only a short OpenUI program.
Use the exact five statements and reference names below, in the same order.
Adapt the title, labels and numerical values to the user's request. Use only
ASCII text. Limit title to 18 characters, labels to 24, units to 3, numbers
to 0-100 and history to 6-14 samples. Use simulated data only. No markdown,
variables, bindings, actions other than Apply, or extra commentary.
${demoProgram}`;

export function liveOptions(env) {
  const { SPECTRE_BASE_URL: base, SPECTRE_MODEL: model, SPECTRE_API_KEY: key } = env;
  if (!base || !model?.trim()) throw Error('Set SPECTRE_BASE_URL and SPECTRE_MODEL to use --live.');
  const url = new URL(base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw Error('Use an HTTPS API base URL without credentials or query parameters (HTTP is allowed on loopback).');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  return { url, model, key };
}

// Decode transport chunks separately from SSE events and OpenUI statements.
// An interrupted stream must never turn a partial panel into an armed one.
async function* deltas(response) {
  if (!response.ok) throw Error('Provider HTTP ' + response.status);
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream'))
    throw Error('Expected an SSE stream');
  let pending = '', stopped = false, bytes = 0;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    if ((bytes += Buffer.byteLength(chunk)) > 1024 * 1024) throw Error('SSE stream too large');
    pending += chunk;
    let boundary;
    while ((boundary = /\r?\n\r?\n/.exec(pending))) {
      const event = pending.slice(0, boundary.index);
      pending = pending.slice(boundary.index + boundary[0].length);
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart()).join('\n').trim();
      if (!data) continue;
      if (data === '[DONE]') {
        if (!stopped) throw Error('Missing normal stop');
        return;
      }
      let packet;
      try { packet = JSON.parse(data); } catch { throw Error('Invalid stream event'); }
      if (packet?.error || !Array.isArray(packet?.choices)) throw Error('Provider stream error');
      const choice = packet.choices[0];
      if (!choice) continue; // optional final usage statistics
      if (stopped || (choice.finish_reason != null && choice.finish_reason !== 'stop'))
        throw Error('Unexpected model completion');
      const text = choice.delta?.content;
      if (text != null && typeof text !== 'string') throw Error('Expected text-only output');
      if (text) yield text;
      stopped = choice.finish_reason === 'stop';
    }
  }
  throw Error('Stream ended without [DONE]');
}

export async function streamPanel({ url, model, key }, prompt, onFrame, signal) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(90000), ...(signal ? [signal] : [])]),
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
      ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({ model, stream: true, messages: [
      { role: 'system', content: instructions }, { role: 'user', content: prompt }
    ] })
  });
  return renderSSE(response,onFrame);
}

export async function renderSSE(response,onFrame) {
  const decode = decoder();
  let source = '', parsed = 0;
  for await (const delta of deltas(response)) {
    source += delta;
    if (source.length > 8192) throw Error('OpenUI response too large');
    let end;
    while ((end = source.indexOf('\n', parsed)) !== -1) {
      const prefix = source.slice(0, parsed = end + 1);
      const frame = decode(prefix, false);
      if (frame) onFrame(frame, prefix);
    }
  }
  onFrame(decode(source, true), source);
  return source;
}
