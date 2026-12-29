'use strict';
// Laeuft als eigener Prozess, damit das Fenster beim Rechnen fluessig bleibt.
const v = require('./video');
const Client = require('./kiclient');
const port = process.parentPort, tell = (ev, data) => port.postMessage({ ev, data });
let ai = null, ctl = null, chain = Promise.resolve();
const api = {
  init(a) { v.setFfmpeg(a.ffmpeg); if (ai) ai.kill(); ai = new Client(a.models, a.foxki, tell); return ai.init(a.noGpu, a.bad); },
  async open(a) { const i = await v.probe(a.file); let au = { bright: 0, contrast: 0, sat: 0 }; try { au = await v.auto(i); } catch (e) {} return { info: i, auto: au }; },
  still: a => v.still(a.info, a.opt, a.t, ai, a.dir, a.tag),
  render(a) { ctl = { stopped: false }; return v.render(a.info, a.opt, a.out, ai, p => tell('progress', p), ctl).finally(() => { ctl = null; }); }
};
port.on('message', e => {
  const { id, m, a } = e.data;
  if (m === 'stop') { if (ctl) { if (ctl.stop) ctl.stop(); else ctl.stopped = true; ai.cancel(); } port.postMessage({ id, r: {} }); return; }
  // eins nach dem anderen: Grafikkarte nicht doppelt belegen
  chain = chain.then(() => api[m](a)).then(r => port.postMessage({ id, r }), x => port.postMessage({ id, err: String((x && x.message) || x), stopped: !!(x && x.stopped) }));
});
process.on('exit', () => { if (ai) ai.kill(); });
