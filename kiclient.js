'use strict';
// Startet den KI-Prozess und faengt Aussetzer der Grafikkarte ab: neu starten, kleinere Stuecke, selbes Bild nochmal.
const { fork } = require('child_process');
const path = require('path');
const MIN = 30000, sleep = ms => new Promise(r => setTimeout(r, ms));
class Client {
  constructor(models, tell) { this.models = models; this.tell = tell || (() => {}); this.kid = null; this.seq = 0; this.wait = new Map(); this.dev = null; this.tile = 1e6; this.bad = 0; this.good = 0; this.px = 0; this.step = '-'; }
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
  async init(noGpu, limit) {
    const tries = noGpu ? [[true]] : [[false, limit], [false, 60000], [true]]; let err = '';
    for (const [no, lim] of tries) {
      try { const r = await this.ask('start', { models: this.models, noGpu: no, limit: lim }, 120000); this.dev = r.dev; this.tile = r.tile; if (err) r.errors.push(err); return r; }
      catch (e) { err = e.message; this.tell('log', 'KI-Start fehlgeschlagen: ' + err + ' · Schritt ' + this.step + ' · Stück ' + this.px); this.kill(); }
    }
    this.dev = 'aus'; return { dev: 'aus', rate: 0, tile: 0, errors: [err] };
  }
  async frame(buf, p) {
    if (this.dev === 'aus' || this.dev === null) throw new Error('Die KI läuft auf diesem PC nicht.');
    for (;;) {
      try {
        if (!this.kid) await this.ask('start', { models: this.models, dev: this.dev, tile: this.tile }, 60000);
        const r = await this.ask('frame', { buf, p }, this.dev === 'cpu' ? 600000 : 60000);
        if (r.tile < this.tile) { this.tile = r.tile; this.tell('tile', Math.round(r.tile)); }
        if (++this.good >= 50) this.bad = 0;
        return Buffer.from(r.buf.buffer, r.buf.byteOffset, r.buf.byteLength);
      } catch (e) {
        if (e.cancel) throw e;
        this.kill(); this.good = 0; this.bad++;
        this.tell('log', 'Aussetzer ' + this.bad + ' (' + this.dev + ', Stück ' + Math.round(this.tile) + '): ' + e.message.slice(0, 200));
        if (this.dev === 'cpu') { if (this.bad > 2) throw new Error('Die KI konnte das Bild nicht berechnen: ' + e.message.slice(0, 160)); continue; }
        if (this.tile <= MIN && this.bad > 5) { this.dev = 'cpu'; this.tile = 1e6; this.bad = 0; this.tell('note', 'Die Grafikkarte macht nicht mit. Es geht langsam mit dem Prozessor weiter.'); this.tell('log', 'Wechsel auf Prozessor'); continue; }
        // hoechstens so gross wie das Stueck, das wirklich gerechnet wurde
        this.tile = Math.max(MIN, Math.min(this.tile, this.px || this.tile) / 2); this.tell('tile', Math.round(this.tile));
        this.tell('note', 'Die Grafikkarte hatte einen Aussetzer. Es geht gleich beim selben Bild weiter.');
        await sleep(1500); // Windows braucht einen Moment, bis der Treiber wieder da ist
      }
    }
  }
}
module.exports = Client;
