'use strict';
// Startet den KI-Prozess und faengt Aussetzer der Grafikkarte ab: neu starten, kleinere Stuecke, selbes Bild nochmal.
const { fork } = require('child_process');
const path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Client {
  constructor(models, foxki, tell) { this.models = models; this.foxki = foxki; this.no = new Set(); this.weg = ''; this.tell = tell || (() => {}); this.kid = null; this.seq = 0; this.wait = new Map(); this.dev = null; this.tile = 1e6; this.bad = 0; this.good = 0; this.px = 0; this.step = '-'; }
  child() {
    if (this.kid) return this.kid;
    const k = this.kid = fork(path.join(__dirname, 'ki.js'), [], { serialization: 'advanced', windowsHide: true, execArgv: [], env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }), stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    k.on('message', d => {
      if (d.ev === 'size') { this.px = d.data; return; } if (d.ev === 'step') { this.step = d.data; return; }
      const w = this.wait.get(d.id); if (!w) return; this.wait.delete(d.id); clearTimeout(w.t); if (d.err) w.rej(new Error(d.err)); else w.res(d.r);
    });
    const gone = c => { if (this.kid === k) this.kid = null; for (const [id, w] of this.wait) if (w.k === k) { this.wait.delete(id); clearTimeout(w.t); w.rej(new Error('KI-Prozess beendet, Code ' + c)); } };
    k.on('exit', (c, s) => gone(c === null ? s : '0x' + (c >>> 0).toString(16))); k.on('error', e => gone(e.message));
    return k;
  }
  ask(m, a, ms) {
    return new Promise((res, rej) => {
      const id = ++this.seq, k = this.child(), w = { res, rej, k, t: setTimeout(() => { this.wait.delete(id); rej(new Error('KI antwortet nicht')); this.kill(); }, ms) };
      this.wait.set(id, w); k.send({ id, m, a }, e => { if (e && this.wait.delete(id)) { clearTimeout(w.t); rej(e); } });
    });
  }
  kill() { const k = this.kid; this.kid = null; if (k) try { k.kill('SIGKILL'); } catch (e) {} }
  /** Abbrechen: nicht auf eine haengende Grafikkarte warten. */
  cancel() { for (const w of this.wait.values()) { clearTimeout(w.t); w.rej(Object.assign(new Error('Abgebrochen'), { cancel: true })); } this.wait.clear(); }
  /** Besten Weg suchen: Vulkan, dann DirectML, dann Prozessor. bad: Wege, die auf diesem PC schon haengen geblieben sind. */
  async init(noGpu, bad) {
    (bad || []).forEach(x => this.no.add(x)); const errors = []; let r = null;
    const test = async weg => {
      try { return await this.ask('start', { models: this.models, foxki: this.foxki, weg }, process.env.FOX_SOFTGPU ? 150000 : 60000); }
      catch (e) {
        errors.push(weg + ': ' + e.message.slice(0, 250)); this.tell('log', 'Test ' + weg + ' fehlgeschlagen: ' + e.message.slice(0, 300) + ' · ' + this.step);
        if (weg !== 'cpu' && weg !== 'ort' && /887A|Vulkan-Fehler|beendet|antwortet nicht/i.test(e.message)) { this.block(weg); await sleep(3000); }
        return null;
      } finally { this.kill(); }
    };
    if (!noGpu) for (const weg of ['vulkan', 'dml']) if (!r && !this.no.has(weg)) r = await test(weg);
    if (!r || !process.env.FOX_SOFTGPU) { const c = (await test('cpu')) || (r ? null : await test('ort')); if (c && (!r || c.rate > r.rate * 0.8)) r = c; } // fast gleich schnell: Prozessor, der bleibt nicht haengen
    if (!r) r = { weg: 'aus', dev: 'aus', rate: 0, tile: 0, errors: [] };
    r.errors = errors.concat(r.errors || []); this.dev = r.dev; this.weg = r.weg; this.tile = r.tile; this.par = r.par || 1; this.bad = this.good = 0; return r;
  }
  block(weg) { this.no.add(weg); this.tell('bad', weg); }
  async frame(buf, p) {
    let own = 0;
    if (this.dev === 'aus' || this.dev === null) throw new Error('Die KI läuft auf diesem PC nicht.');
    for (;;) {
      const cpu = this.dev === 'cpu' || this.dev === 'ort';
      try {
        if (!this.kid) this.begin = this.ask('start', { models: this.models, foxki: this.foxki, dev: this.dev, tile: this.tile }, 60000);
        await this.begin;
        const r = await this.ask('frame', { buf, p }, cpu ? 600000 : 60000);
        this.tile = r.tile; if (++this.good >= 200) this.bad = 0;
        return Buffer.from(r.buf.buffer, r.buf.byteOffset, r.buf.byteLength);
      } catch (e) {
        if (e.cancel) throw e;
        if (!cpu) this.kill(); // auf dem Prozessor rechnen mehrere Bilder zugleich, dort startet nur der abgestuerzte Teil neu
        this.good = 0; this.bad++;
        this.tell('log', 'Aussetzer ' + this.bad + ' (' + this.weg + ', Stück ' + Math.round(this.tile) + ', x' + p.scale + '): ' + e.message.slice(0, 200));
        if (cpu) { if (++own > 2) throw new Error('Die KI konnte das Bild nicht berechnen: ' + e.message.slice(0, 160)); continue; }
        // Windows schaltet nach mehreren Aussetzern in einer Minute ganz ab: nur einmal nochmal versuchen, dann den naechsten Weg nehmen
        await sleep(4000);
        if (this.bad > 1) { this.block(this.weg); const r = await this.init(false); this.tell('switch', r); this.tell('note', /cpu|ort/.test(r.dev) ? 'Die Grafikkarte macht nicht mit. Es geht mit dem Prozessor weiter.' : 'Die KI nutzt jetzt einen anderen Weg zur Grafikkarte.'); continue; }
        this.tile = Math.max(30000, this.tile / 2); this.tell('note', 'Die Grafikkarte hatte einen Aussetzer. Es geht gleich beim selben Bild weiter.');
      }
    }
  }
}
module.exports = Client;
