'use strict';
// Fox Video – Videoverarbeitung: ffmpeg liest und schreibt, die KI (onnxruntime) verbessert jedes Bild.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

let FFMPEG = 'ffmpeg';
const setFfmpeg = f => { FFMPEG = f; };
const even = n => Math.max(2, Math.round(n / 2) * 2);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(+v) ? +v : d);
class Stopped extends Error { constructor() { super('Abgebrochen'); this.stopped = true; } }

/** ffmpeg ausfuehren und Ausgabe einsammeln. */
function run(args, o = {}) {
  return new Promise((res, rej) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true, stdio: [o.input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    const out = []; let err = '';
    if (o.input) { p.stdin.on('error', () => {}); p.stdin.end(o.input); }
    p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err = (err + d).slice(-60000); });
    p.on('error', e => rej(new Error('ffmpeg startet nicht: ' + e.message)));
    p.on('close', code => { if (code && !o.any) rej(new Error(reason(err))); else res({ code, out: Buffer.concat(out), err }); });
  });
}
function reason(err) {
  if (/No space left|ENOSPC/i.test(err)) return 'Der Speicherplatz ist voll.';
  if (/Permission denied/i.test(err)) return 'Kein Zugriff auf die Datei oder den Zielordner.';
  if (/Invalid data found|moov atom not found/i.test(err)) return 'Die Datei ist kaputt oder kein Video.';
  const l = err.trim().split(/\r?\n/).filter(x => /error|invalid|fail|could not|unable/i.test(x)).pop();
  return 'Fehler bei der Verarbeitung' + (l ? ': ' + l.slice(0, 200) : '.');
}

// ---------------- Video ansehen ----------------
const RATES = [[23.98, '24000/1001'], [29.97, '30000/1001'], [47.95, '48000/1001'], [59.94, '60000/1001']];
async function probe(file) {
  if (!fs.existsSync(file)) throw new Error('Die Datei gibt es nicht mehr.');
  const { err } = await run(['-i', file], { any: true });
  const line = err.split(/\r?\n/).find(l => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
  if (!line) throw new Error('In dieser Datei ist kein Video.');
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(err), dur = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0;
  let f = +((/([\d.]+) fps/.exec(line) || [])[1] || (/([\d.]+) tbr/.exec(line) || [])[1] || 25);
  if (!(f > 0)) f = 25; if (f > 60.5) f = 60;
  const r = RATES.find(x => Math.abs(x[0] - f) < 0.011), rate = r ? r[1] : String(f), fps = r ? eval2(r[1]) : f;
  // Ein Bild wirklich lesen: dann stimmen Groesse und Drehung sicher
  const s = await run(['-i', file, '-map', '0:V:0', '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'], { any: true });
  const m = / sar:(\d+)\/(\d+) s:(\d+)x(\d+)/.exec(s.err); if (!m) throw new Error(reason(s.err));
  const sar = +m[1] > 0 && +m[2] > 0 ? m[1] / m[2] : 1, w = +m[3], h = +m[4];
  const trc = (/color_trc:(\S+)/.exec(s.err) || [])[1] || '', cs = (/color_space:(\S+)/.exec(s.err) || [])[1] || '';
  const a = err.split(/\r?\n/).find(l => /Stream #.*Audio:/.test(l)), ac = a ? (/Audio: (\w+)/.exec(a) || [])[1] : '';
  let size = 0; try { size = fs.statSync(file).size; } catch (e) {}
  return { file, name: path.basename(file), w, h, sar, dw: Math.round(w * sar), dh: h, dur, fps, rate, audio: ac || '', size,
    hdr: /smpte2084|arib-std-b67/.test(trc), inter: /top (first|coded)|bottom (first|coded)/.test(line), matrix: /bt709/.test(cs) ? 'bt709' : /bt2020/.test(cs) ? 'bt2020' : /470|170/.test(cs) ? 'bt601' : Math.min(w, h) >= 720 ? 'bt709' : 'bt601' };
}
const eval2 = s => { const [a, b] = s.split('/'); return a / (b || 1); };

// ---------------- Einstellungen in einen Plan uebersetzen ----------------
const LEVEL = ['wenig', 'wenig', 'mittel', 'stark'];
function plan(i, o) {
  const S = Math.min(i.dw, i.dh), want = o.size === 'orig' ? S : Math.max(S, num(o.size, S)), f = want / S;
  const W = even(i.dw * f), H = even(i.dh * f), T = Math.min(W, H), noise = clamp(Math.round(num(o.noise, 2)), 0, 3), p = { W, H, noise, ai: o.ai !== 'aus' };
  if (p.ai) {
    const inS = o.ai === 'schnell' ? Math.min(S, Math.ceil(T / 2)) : Math.min(S, 1080), g = inS / S;
    p.iw = even(i.dw * g); p.ih = even(i.dh * g);
    p.scale = T <= Math.min(p.iw, p.ih) * 2 + 2 ? 2 : 4; p.level = LEVEL[noise]; p.ki = clamp(num(o.ki, 85), 0, 100) / 100;
  } else { p.iw = W; p.ih = H; }
  return p;
}
const HQ = [null, [1.5, 1.2, 2.5, 2.5], [3, 2.5, 4, 4], [5, 4, 6, 6]];
function pre(i, p, still) {
  const v = [];
  if (i.inter) v.push('bwdif=mode=send_frame:deint=interlaced');
  if (!still) v.push('fps=fps=' + i.rate + ':start_time=0');
  if (i.hdr) v.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
  if (p.noise > 1) v.push('format=yuv420p', 'deblock=filter=' + (p.noise > 2 ? 'strong' : 'weak') + ':block=8');
  if (p.noise) v.push('hqdn3d=' + HQ[p.noise].join(':'));
  v.push('scale=' + p.iw + ':' + p.ih + ':flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=' + (i.hdr ? 'bt709' : i.matrix), 'setsar=1', 'format=rgb24');
  return v.join(',');
}
function post(p, o) {
  const v = ['scale=' + p.W + ':' + p.H + ':flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv', 'format=yuv444p'];
  const b = clamp(num(o.bright, 0), -100, 100), c = clamp(num(o.contrast, 0), -100, 100), s = clamp(num(o.sat, 0), -100, 100), z = clamp(num(o.sharp, 0), 0, 100);
  if (b || c) v.push('eq=gamma=' + Math.pow(2, b / 100).toFixed(3) + ':contrast=' + (1 + c / 200).toFixed(3));
  // Farben mit 10 Bit, sonst entsteht durchs Runden ein Gruenstich
  if (s) v.push('format=yuv444p10le', 'hue=s=' + (s < 0 ? 1 + s / 100 : 1 + s / 100 * 0.9).toFixed(3));
  if (z) v.push('cas=strength=' + (z / 100 * 0.9).toFixed(3) + ':planes=1');
  return v.join(',');
}
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const seek = (t, len) => (t > 0 ? ['-ss', t.toFixed(3)] : []).concat(len > 0 ? ['-t', len.toFixed(3)] : []);

// ---------------- Helligkeit und Farben automatisch ----------------
async function auto(i) {
  const n = i.dur > 3 ? 8 : 1, k = ['YLOW', 'YAVG', 'YHIGH', 'SATAVG'], sum = [0, 0, 0, 0]; let c = 0;
  for (let q = 0; q < n; q++) {
    const vf = (i.hdr ? pre(Object.assign({}, i, { inter: false }), { iw: 320, ih: 180, noise: 0 }, true) + ',' : '') + 'scale=320:180:out_range=tv,format=yuv420p,signalstats,metadata=print:file=-';
    const r = await run(['-loglevel', 'error'].concat(seek(n > 1 ? i.dur * (q + 0.5) / n : 0), ['-i', i.file, '-map', '0:V:0', '-frames:v', '1', '-vf', vf, '-f', 'null', '-']), { any: true });
    const t = r.out.toString(), v = k.map(x => +((new RegExp('signalstats\\.' + x + '=([\\d.]+)').exec(t) || [])[1]));
    if (v.some(x => !Number.isFinite(x)) || v[2] < 24) continue; // schwarze Bilder zaehlen nicht
    v.forEach((x, j) => { sum[j] += x; }); c++;
  }
  if (!c) return { bright: 0, contrast: 0, sat: 0 };
  const [lo, av, hi, sat] = sum.map(x => x / c), m = clamp((av - 16) / 219, 0.02, 0.98), span = (hi - lo) / 219;
  const g = m < 0.4 ? 1 + (Math.log(m) / Math.log(0.4) - 1) * 0.6 : 1;
  return { bright: Math.round(clamp(Math.log2(clamp(g, 1, 1.8)) * 100, 0, 80)), contrast: Math.round(clamp((0.6 - span) * 80, 0, 30)), sat: sat < 3 ? 0 : Math.round(clamp((24 - sat) * 2.2, 0, 35)) };
}

// ---------------- KI ----------------
/** KI ueber Vulkan: das Programm foxki rechnet, Bilder gehen ueber stdin/stdout. */
class Vulkan {
  constructor(exe, bin, w, h, scale, gpu, threads) { Object.assign(this, { exe, bin, w, h, scale, gpu, threads: threads || 2, kid: null, ki: -1, err: '' }); }
  start(ki) {
    this.release(); this.ki = ki; this.err = ''; this.need = this.w * this.h * 3 * this.scale * this.scale;
    const k = this.kid = spawn(this.exe, [this.bin, this.w, this.h, this.scale, ki.toFixed(3), this.gpu, this.threads].map(String), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    if (+this.gpu < 0) try { os.setPriority(k.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (e) {} // PC bleibt bedienbar
    k.stdin.on('error', () => {}); k.stderr.on('data', d => { this.err = (this.err + d).slice(-1500); });
    k.stdout.on('data', d => { const p = this.job; if (!p) return; d.copy(p.out, p.n); p.n += d.length; if (p.n >= this.need) { this.job = null; p.res(p.out); } });
    const gone = m => { if (this.kid === k) this.kid = null; const p = this.job; if (p && p.k === k) { this.job = null; p.rej(new Error((+this.gpu < 0 ? 'Prozessor-KI' : 'Vulkan') + ' beendet (' + m + ') ' + this.err.split(/\r?\n/).filter(x => x && !/^\[\d/.test(x)).slice(-2).join(' '))); } };
    k.on('error', e => gone(e.message)); k.on('close', (c, g) => gone(c === null ? g : '0x' + (c >>> 0).toString(16)));
  }
  run(buf, ki) { return new Promise((res, rej) => { if (!this.kid || this.ki !== ki) this.start(ki); this.job = { res, rej, k: this.kid, n: 0, out: Buffer.allocUnsafeSlow(this.need) }; this.kid.stdin.write(buf); }); }
  release() { const k = this.kid; this.kid = null; if (k) { k.stdin.end(); const t = setTimeout(() => { try { k.kill('SIGKILL'); } catch (e) {} }, 3000); t.unref(); k.on('close', () => clearTimeout(t)); } }
}
/** Mehrere foxki nebeneinander auf dem Prozessor: so rechnen alle Kerne an verschiedenen Bildern oder Stuecken. */
class Pool {
  constructor(n, make) { this.free = Array.from({ length: n }, make); this.all = this.free.slice(); this.q = []; }
  run(buf, ki) { return new Promise((res, rej) => { this.q.push({ buf, ki, res, rej }); this.next(); }); }
  next() { while (this.free.length && this.q.length) { const f = this.free.pop(), j = this.q.shift(); f.run(j.buf, j.ki).then(j.res, j.rej).finally(() => { this.free.push(f); this.next(); }); } }
  release() { this.all.forEach(f => f.release()); }
}
// this.dev: 'cpu' = Prozessor (ncnn), 'ort' = Prozessor (ONNX Runtime, Reserve), 'vk0' = Grafikkarte ueber Vulkan, 0 = Grafikkarte ueber DirectML
class AI {
  constructor(dir, foxki) { this.dir = dir; this.foxki = foxki; this.dev = null; this.cache = new Map(); this.maxPx = 1000000; this.rate = 0; this.onSize = () => {}; this.onStep = () => {}; this.slow = 0; this.lock = Promise.resolve(); this.par = +process.env.FOX_PAR || Math.min(8, Math.max(1, Math.floor(os.cpus().length / 4))); }
  get ort() { return this._o || (this._o = require('onnxruntime-node')); }
  session(...a) { const r = this.lock.then(() => this._session(...a)); this.lock = r.catch(() => {}); return r; }
  async _session(level, scale, w, h) {
    const dev = this.dev, bin = path.join(this.dir, level + '.bin'), cpu = dev === 'ort', key = [level, scale, w, h, dev].join();
    if (this.cache.has(key)) return this.cache.get(key);
    await this.clear(); this.onSize(w * h); this.slow = -1;
    const s = String(dev).startsWith('vk') ? new Vulkan(this.foxki, bin, w, h, scale, dev.slice(2))
      : dev === 'cpu' ? new Pool(this.par, () => new Vulkan(this.foxki, bin, w, h, scale, -1, Math.max(1, Math.round(os.cpus().length / 2 / this.par))))
      : await this.ort.InferenceSession.create(path.join(this.dir, level + '-x' + scale + (cpu ? '-fp32' : '-fp16') + '.onnx'), {
        executionProviders: [cpu ? 'cpu' : { name: 'dml', deviceId: dev }], freeDimensionOverrides: { h, w }, enableMemPattern: false, executionMode: 'sequential', graphOptimizationLevel: 'all', logSeverityLevel: 3
      });
    this.onStep('Modell geladen ' + key); this.cache.set(key, s); return s;
  }
  async clear() { for (const s of this.cache.values()) try { await s.release(); } catch (e) {} this.cache.clear(); }
  /** Geraet belasten wie im echten Betrieb und Tempo messen. Wirft einen Fehler, wenn es nicht sauber laeuft. */
  async test(dev) {
    this.dev = dev; const cpu = dev === 'cpu' || dev === 'ort', par = dev === 'cpu' ? this.par : 1, soft = !cpu && process.env.FOX_SOFTGPU, W = soft ? 96 : cpu ? 320 : 480, H = soft ? 54 : cpu ? 180 : 270, a = Buffer.alloc(W * H * 3, 90);
    const grey = r => { let sum = 0, n = 0; for (let q = 0; q < r.length; q += 997) { sum += r[q]; n++; } sum /= n; if (!(Math.abs(sum - 90) < 12)) throw new Error('falsches Ergebnis (' + sum.toFixed(0) + ' statt 90)'); };
    let s = await this.session('mittel', 2, W, H); grey(await this.exec(s, a, W, H, 1));
    let n = 0, t = process.hrtime.bigint(); const sec = () => Number(process.hrtime.bigint() - t) / 1e9; await Promise.all(Array.from({ length: cpu ? par * 2 : 0 }, () => this.exec(s, a, W, H, 1))).then(() => { t = process.hrtime.bigint(); });
    do { await Promise.all(Array.from({ length: par }, () => this.exec(s, a, W, H, 1))); n += par; } while (n < 200 && sec() < (cpu ? 1 : 1.5));
    const rate = W * H * n / sec();
    if (!cpu) { // auch das groessere Modell mit unruhigem Bild, daran ist DirectML auf manchen AMD-Karten haengen geblieben
      s = await this.session('stark', 4, W, H); grey(await this.exec(s, a, W, H, 0.85)); const b = Buffer.alloc(a.length); for (let q = 0; q < b.length; q++) b[q] = (q * 7919 + (q >> 5) * 31) & 255;
      const z = Date.now(); do await this.exec(s, b, W, H, 0.85); while (Date.now() - z < 2500);
    }
    await this.clear(); return rate;
  }
  /** weg: 'vulkan', 'dml' oder 'cpu' */
  async init(weg) {
    const found = [], errors = [];
    if (weg === 'cpu' || weg === 'ort') found.push({ dev: weg, rate: await this.test(weg) });
    else if (weg === 'dml') {
      if (process.platform !== 'win32') throw new Error('nur unter Windows');
      for (let d = 0; d < 4; d++) try { found.push({ dev: d, rate: await this.test(d) }); } catch (e) { errors.push('GPU ' + d + ': ' + String(e.message || e).slice(0, 200)); break; }
    } else {
      const l = await new Promise((res, rej) => { const p = spawn(this.foxki, ['--list'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); let o = ''; p.stdout.on('data', d => { o += d; }); p.on('error', rej); p.on('close', c => (c ? rej(new Error('Vulkan geht nicht, Code 0x' + (c >>> 0).toString(16))) : res(o))); });
      const g = l.split(/\r?\n/).map(x => x.split('|')).filter(x => x.length >= 5 && (+x[1] < 3 || process.env.FOX_SOFTGPU)).sort((a, b) => a[1] - b[1]);
      // erst eigenstaendige, dann eingebaute Karten: die erste, die sauber laeuft
      for (const x of g) try { found.push({ dev: 'vk' + x[0], rate: await this.test('vk' + x[0]), name: x[4].trim() }); break; } catch (e) { errors.push(x[4].trim() + ': ' + String(e.message || e).slice(0, 200)); await this.clear(); }
    }
    if (!found.length) throw new Error(errors.join(' / ') || 'keine Grafikkarte gefunden');
    found.sort((a, b) => b.rate - a.rate); const f = found[0]; this.dev = f.dev; this.rate = f.rate;
    // Windows bricht den Grafiktreiber nach 2 Sekunden Rechenzeit am Stueck ab: Stuecke so waehlen, dass eins nur etwa 0,08 s dauert
    this.maxPx = weg === 'ort' ? 1000000 : weg === 'cpu' ? 300000 : clamp(this.rate * 0.08, 30000, 1000000);
    return { weg, dev: f.dev, par: weg === 'cpu' ? this.par : 1, name: f.name || '', rate: Math.round(f.rate), tile: Math.round(this.maxPx), found, errors };
  }
  async exec(s, buf, w, h, ki) {
    const t0 = Date.now(); let d;
    if (s instanceof Vulkan || s instanceof Pool) d = await s.run(buf, ki);
    else { const T = this.ort.Tensor; d = (await s.run({ in: new T('uint8', buf, [1, h, w, 3]), ki: new T('float32', new Float32Array([ki]), [1]) })).out.data; }
    this.slow = this.slow < 0 ? 0 : Date.now() - t0; // der erste Lauf zaehlt nicht, da wird noch uebersetzt
    return d;
  }
  /** Ein Bild (rgb24) verbessern; grosse Bilder in Kacheln, damit der Grafikspeicher reicht. */
  async frame(src, p) {
    const r = await this._frame(src, p);
    if (this.slow > 400 && this.dev !== 'cpu' && this.dev !== 'ort' && this.maxPx > 60000) { this.maxPx /= 2; this.slow = 0; }
    return r;
  }
  async _frame(src, p) {
    const w = p.iw, h = p.ih, s = p.scale, OV = 24;
    let nx = 1, ny = 1, tw = w, th = h;
    while (tw * th > this.maxPx) { if (tw >= th) nx++; else ny++; tw = Math.min(w, even(Math.ceil((w + 2 * OV * (nx - 1)) / nx) + 1)); th = Math.min(h, even(Math.ceil((h + 2 * OV * (ny - 1)) / ny) + 1)); }
    const ses = await this.session(p.level, s, tw, th);
    if (nx * ny === 1) { const d = await this.exec(ses, src, w, h, p.ki); return Buffer.from(d.buffer, d.byteOffset, d.byteLength); }
    const out = Buffer.allocUnsafe(w * h * 3 * s * s), jobs = [];
    const pos = (n, len, tile) => Array.from({ length: n }, (_, q) => (n === 1 ? 0 : Math.round((len - tile) * q / (n - 1))));
    const X = pos(nx, w, tw), Y = pos(ny, h, th);
    // Grenze zwischen zwei Kacheln: Mitte der Ueberlappung
    const cut = (P, q, tile, len) => [q ? (P[q] + P[q - 1] + tile) >> 1 : 0, q < P.length - 1 ? (P[q + 1] + P[q] + tile) >> 1 : len];
    const tile = async (xi, yi) => {
      const t = Buffer.allocUnsafe(tw * th * 3), x0 = X[xi], y0 = Y[yi]; for (let y = 0; y < th; y++) { const a = ((y0 + y) * w + x0) * 3; src.copy(t, y * tw * 3, a, a + tw * 3); }
      const d = await this.exec(ses, t, tw, th, p.ki), b = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
      const [xa, xb] = cut(X, xi, tw, w), [ya, yb] = cut(Y, yi, th, h);
      for (let y = ya * s; y < yb * s; y++) { const a = ((y - y0 * s) * tw * s + (xa - x0) * s) * 3; b.copy(out, (y * w * s + xa * s) * 3, a, a + (xb - xa) * s * 3); }
    };
    for (let yi = 0; yi < ny; yi++) for (let xi = 0; xi < nx; xi++) if (this.dev === 'cpu') jobs.push(tile(xi, yi)); else await tile(xi, yi);
    await Promise.all(jobs); return out;
  }
}

// ---------------- Vorschau: ein Bild vorher/nachher ----------------
let last = { key: '', raw: null };
async function still(i, o, t, ai, dir, tag) {
  const p = plan(i, o); t = clamp(num(t, 0), 0, Math.max(0, i.dur - 0.2));
  const a = path.join(dir, 'vorher-' + tag + '.jpg'), b = path.join(dir, 'nachher-' + tag + '.jpg'), one = ['-map', '0:V:0', '-frames:v', '1'];
  const orig = pre(i, { iw: p.W, ih: p.H, noise: 0 }, true);
  await run(['-y', '-loglevel', 'error'].concat(seek(t), ['-i', i.file], one, ['-vf', orig, '-pix_fmt', 'yuvj444p', '-q:v', '2', a]));
  const key = [i.file, i.size, t, p.iw, p.ih, p.scale, p.level, p.ki, p.noise, p.ai].join('|'); let ms = 0;
  if (last.key !== key) {
    const r = await run(['-loglevel', 'error'].concat(seek(t), ['-i', i.file], one, ['-vf', pre(i, p, true), '-f', 'rawvideo', '-']));
    if (r.out.length < p.iw * p.ih * 3) throw new Error('An dieser Stelle ist kein Bild.');
    let raw = r.out; if (p.ai) { if (!ai) throw new Error('Die KI läuft auf diesem PC nicht.'); const z = Date.now(); raw = Buffer.from(await ai.frame(raw, p)); ms = Date.now() - z; }
    last = { key, raw };
  }
  const s = p.ai ? p.scale : 1;
  await run(['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', p.iw * s + 'x' + p.ih * s, '-i', '-', '-frames:v', '1', '-vf', post(p, o) + ',scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc', '-pix_fmt', 'yuvj444p', '-q:v', '2', b], { input: last.raw });
  return { before: a, after: b, W: p.W, H: p.H, ms, px: p.ai ? p.iw * p.ih : 0 };
}

// ---------------- Ganzes Video ----------------
async function* frames(stream, size) {
  let buf = Buffer.allocUnsafe(size), n = 0;
  for await (const c of stream) for (let q = 0; q < c.length;) {
    const k = Math.min(size - n, c.length - q); c.copy(buf, n, q, q + k); n += k; q += k;
    if (n === size) { yield buf; buf = Buffer.allocUnsafe(size); n = 0; }
  }
}
async function render(i, o, out, ai, onProgress, ctl) {
  const p = plan(i, o), from = num(o.from, 0), len = num(o.len, 0), dur = len ? Math.min(len, i.dur - from) : i.dur, total = Math.max(1, Math.round(dur * i.fps));
  const part = out.replace(/\.mp4$/i, '') + '.teil' + (o.nr || '') + '.mp4', copy = /^(aac|mp3|ac3|eac3)$/.test(i.audio) && !len, small = p.W * p.H <= 2100000, t0 = Date.now();
  const enc = ['-map_metadata', '1', '-map_chapters', '1', '-c:v', 'libx264', '-preset', small ? 'medium' : 'veryfast', '-crf', small ? '17' : '18', '-pix_fmt', 'yuv420p'].concat(TAGS, copy ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '256k'], ['-movflags', '+faststart', '-f', 'mp4', part]);
  const src = seek(from, len).concat(['-i', i.file]), kids = [], errs = {};
  const start = (n, args, io) => { const c = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y'].concat(args), { windowsHide: true, stdio: io }); kids.push(c); errs[n] = ''; c.stderr.on('data', d => { errs[n] = (errs[n] + d).slice(-8000); }); c.end = new Promise(r => { c.on('error', e => { errs[n] += e.message; r(-1); }); c.on('close', r); }); return c; };
  const kill = () => kids.forEach(k => { try { k.kill('SIGKILL'); if (k.stdout) k.stdout.destroy(); } catch (e) {} }); // ungelesene Ausgabe wuerde sonst das Ende blockieren
  if (p.ai && !ai) throw new Error('Die KI läuft auf diesem PC nicht.');
  ctl.stop = () => { ctl.stopped = true; kill(); };
  if (ctl.stopped) throw new Stopped();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let done = 0; const tell = () => { const s = (Date.now() - t0) / 1000; onProgress({ done, total, pct: Math.min(99.9, done / total * 100), fps: s > 0 ? done / s : 0, eta: done > 2 ? Math.max(0, (total - done) * s / done) : -1 }); };
  try {
    if (!p.ai) {
      const c = start('e', src.concat(src, ['-map', '0:V:0', '-map', '1:a:0?', '-vf', pre(i, p) + ',' + post(p, o), '-progress', 'pipe:1'], enc), ['ignore', 'pipe', 'pipe']);
      c.stdout.on('data', d => { const m = /frame=\s*(\d+)(?![\s\S]*frame=)/.exec(String(d)); if (m) { done = +m[1]; tell(); } });
      const code = await c.end; if (ctl.stopped) throw new Stopped(); if (code) throw new Error(reason(errs.e));
    } else {
      const d = start('d', src.concat(['-map', '0:V:0', '-vf', pre(i, p), '-f', 'rawvideo', '-']), ['ignore', 'pipe', 'pipe']);
      const e = start('e', ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', p.iw * p.scale + 'x' + p.ih * p.scale, '-r', i.rate, '-thread_queue_size', '8', '-i', '-'].concat(src, ['-map', '0:v', '-map', '1:a:0?', '-vf', post(p, o)], enc), ['pipe', 'ignore', 'pipe']);
      let dead = false; e.stdin.on('error', () => { dead = true; }); e.end.then(() => { dead = true; });
      const it = frames(d.stdout, p.iw * p.ih * 3), q = []; let next = it.next(), t = 0;
      for (;;) {
        while (next && q.length < (ai.par || 1)) {
          const f = await next; if (ctl.stopped) throw new Stopped(); if (f.done) { next = null; break; }
          next = it.next(); next.catch(() => {}); // das naechste Bild schon lesen, waehrend die KI rechnet
          const r = ai.frame(f.value, p); r.catch(() => {}); q.push(r);
        }
        if (!q.length) break;
        const r = await q.shift(); if (ctl.stopped) throw new Stopped();
        if (dead) { await e.end; throw new Error(reason(errs.e)); }
        if (!e.stdin.write(r)) await Promise.race([new Promise(z => e.stdin.once('drain', z)), e.end]);
        done++; if (Date.now() - t > 250) { t = Date.now(); tell(); }
      }
      const dc = await d.end; e.stdin.end(); const ec = await e.end;
      if (ctl.stopped) throw new Stopped(); if (!done || (dc && done < total * 0.98)) throw new Error(reason(errs.d)); if (ec) throw new Error(reason(errs.e));
    }
    fs.renameSync(part, out);
    return { out, frames: done, secs: (Date.now() - t0) / 1000, size: fs.statSync(out).size, W: p.W, H: p.H };
  } catch (e) {
    kill(); await Promise.all(kids.map(k => k.end)); try { fs.unlinkSync(part); } catch (x) {} throw ctl.stopped ? new Stopped() : e;
  }
}
// ---------------- Live: Film laeuft, oben vorher, unten nachher in einem Bild ----------------
/** ffmpeg-Aufruf fuer die laufende Vorschau. res: fertiges Video zum Vergleichen, sonst die Filter (ohne KI). */
function live(i, o, t, res, from, cap) {
  const p = plan(i, Object.assign({}, o, { ai: 'aus' })), k = Math.min(1, cap / Math.min(p.W, p.H)), W = even(p.W * k), H = even(p.H * k), c = ['fps=fps=' + i.rate + ':start_time=0'];
  if (i.inter) c.unshift('bwdif=mode=send_frame:deint=interlaced');
  if (i.hdr) c.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
  const size = m => 'scale=' + W + ':' + H + ':flags=lanczos+accurate_rnd+full_chroma_int:in_color_matrix=' + m + ':out_color_matrix=bt709:out_range=tv,setsar=1', m = i.hdr ? 'bt709' : i.matrix;
  let g;
  if (res) g = '[0:V:0]' + c.join(',') + ',' + size(m) + ',format=yuv420p[a];[1:V:0]fps=fps=' + i.rate + ':start_time=0,' + size('bt709') + ',format=yuv420p[b]';
  else {
    const n = []; if (p.noise > 1) n.push('format=yuv420p', 'deblock=filter=' + (p.noise > 2 ? 'strong' : 'weak') + ':block=8'); if (p.noise) n.push('hqdn3d=' + HQ[p.noise].join(':'));
    g = '[0:V:0]' + c.join(',') + ',split[x][y];[x]' + size(m) + ',format=yuv420p[a];[y]' + n.concat(size(m), post({ W, H }, o).replace(/^scale=[^,]*,/, '')).join(',') + ',format=yuv420p[b]';
  }
  const gop = String(Math.max(1, Math.round(i.fps))), args = ['-hide_banner', '-loglevel', 'error', '-nostdin'].concat(seek(t, 0), ['-i', i.file], res ? seek(Math.max(0, t - from), 0).concat(['-i', res]) : [],
    ['-filter_complex', g + ';[a][b]vstack=shortest=1[v]', '-map', '[v]', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '17', '-g', gop, '-pix_fmt', 'yuv420p'], TAGS,
    ['-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '160k', '-shortest', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '250000', '-f', 'mp4', '-']);
  return { args, W, H, outW: p.W, outH: p.H, mime: 'video/mp4; codecs="avc1.640034' + (i.audio ? ', mp4a.40.2' : '') + '"' };
}
module.exports = { live, setFfmpeg, run, probe, plan, auto, AI, still, render };
