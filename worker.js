'use strict';
// Laeuft als eigener Prozess, damit das Fenster beim Rechnen fluessig bleibt.
const v = require('./video');
const port = process.parentPort;
let ai = null, ctl = null, chain = Promise.resolve();
const api = {
  async init(a) {
    v.setFfmpeg(a.ffmpeg); if (a.off) return { dev: 'aus', rate: 0, tile: 0, errors: [] };
    const step = s => port.postMessage({ ev: 'step', data: s }); step('KI laden'); require('onnxruntime-node'); step('KI geladen');
    ai = new v.AI(a.models); ai.onStep = step; ai.onSize = px => port.postMessage({ ev: 'size', data: px }); return ai.init(a.noGpu, a.limit);
  },
  async open(a) { const i = await v.probe(a.file); let au = { bright: 0, contrast: 0, sat: 0 }; try { au = await v.auto(i); } catch (e) {} return { info: i, auto: au }; },
  still: a => v.still(a.info, a.opt, a.t, ai, a.dir, a.tag),
  render(a) { ctl = { stopped: false }; return v.render(a.info, a.opt, a.out, ai, p => port.postMessage({ ev: 'progress', data: p }), ctl).finally(() => { ctl = null; }); }
};
port.on('message', e => {
  const { id, m, a } = e.data;
  if (m === 'stop') { if (ctl) { if (ctl.stop) ctl.stop(); else ctl.stopped = true; } port.postMessage({ id, r: {} }); return; }
  // eins nach dem anderen: Grafikkarte nicht doppelt belegen
  chain = chain.then(() => api[m](a)).then(r => port.postMessage({ id, r }), x => port.postMessage({ id, err: String((x && x.message) || x), stopped: !!(x && x.stopped) }));
});
