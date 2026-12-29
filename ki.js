'use strict';
// Eigener Prozess nur fuer die KI. Setzt Windows den Grafiktreiber zurueck, wird nur dieser Prozess neu gestartet, das Video laeuft weiter.
const say = d => { if (process.connected) process.send(d); };
try { process.dlopen({ exports: {} }, process.env.FOX_HOOK); } catch (e) {}
let ai = null, chain = Promise.resolve();
const api = {
  async start(a) {
    say({ ev: 'step', data: 'KI laden' }); require('onnxruntime-node'); say({ ev: 'step', data: 'KI geladen' });
    const { AI } = require('./video'); ai = new AI(a.models); ai.onSize = d => say({ ev: 'size', data: d }); ai.onStep = d => say({ ev: 'step', data: d });
    if (a.dev === undefined) return ai.init(a.noGpu, a.limit);
    ai.dev = a.dev; ai.maxPx = a.tile; return {};
  },
  async frame(a) { const b = await ai.frame(Buffer.from(a.buf.buffer, a.buf.byteOffset, a.buf.byteLength), a.p); return { buf: b, tile: ai.maxPx }; }
};
process.on('message', ({ id, m, a }) => { chain = chain.then(() => api[m](a)).then(r => say({ id, r }), e => say({ id, err: String((e && e.message) || e) })); });
process.on('disconnect', () => process.exit(0));
