'use strict';
// Fox Video fuer Windows – Videos schaerfer, sauberer und heller machen. Design by Mr.Fox
const { app, BrowserWindow, Menu, Notification, ipcMain, net, shell, clipboard, dialog, powerSaveBlocker, utilityProcess } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const SMOKE = process.env.FOX_SMOKE || '';
app.setName('Fox Video');
if (process.platform === 'win32') app.setAppUserModelId('de.foxvideo.app');
if (SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'foxsmoke-')));
const DATA = app.getPath('userData'), BUILD = parseInt(String(app.getVersion()).split('.')[1], 10) || 0;
const res = n => (app.isPackaged ? path.join(process.resourcesPath, n) : path.join(__dirname, n));
const FFMPEG = path.join(res('bin'), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const TMP = path.join(DATA, 'vorschau');
let REPO = ''; try { REPO = require('./repo.json').repo; } catch (e) {}
const VIDEO = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', '3gp', 'vob', 'ogv', 'm2v', 'm2t', 'mpe', 'mpv', 'dv', 'divx', 'asf', 'f4v', '3g2', 'mxf', 'rm', 'rmvb'];

const cfgFile = path.join(DATA, 'einstellungen.json');
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) || {}; } catch (e) {}
const saveCfg = () => { try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(cfgFile, JSON.stringify(cfg)); } catch (e) {} };

let win = null, wk = null, seq = 0, busy = 0, setup = '', gpu = null, tag = 0, force = false, stopped = false;
const wait = new Map(), made = new Set();
const emit = (n, d) => { if (win && !win.isDestroyed()) win.webContents.send('ev', n, d); };

// ---------------- Protokoll fuer die Fehlersuche ----------------
const logFile = path.join(DATA, 'protokoll.txt');
function log(...a) { try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 200000) fs.rmSync(logFile); fs.appendFileSync(logFile, new Date().toISOString().slice(0, 19) + ' ' + a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'); } catch (e) {} }

// ---------------- Rechenprozess ----------------
function worker() {
  if (wk) return wk;
  const w = wk = utilityProcess.fork(path.join(__dirname, 'worker.js'), [], { serviceName: 'Fox Video KI' });
  w.on('message', d => {
    if (d.ev === 'log') return log(d.data);
    if (d.ev === 'bad') { cfg.bad = Array.from(new Set((cfg.bad || []).concat(d.data))); saveCfg(); return; }
    if (d.ev === 'switch') { log('Neuer Weg', d.data); gpu = Promise.resolve(d.data); hwInfo(d.data).then(h => emit('hw', h)); return; }
    if (d.ev) { if (d.ev === 'progress' && win) win.setProgressBar(d.data.pct / 100); return emit(d.ev, d.data); }
    const p = wait.get(d.id); if (!p) return; wait.delete(d.id);
    if (d.err) p.rej(Object.assign(new Error(d.err), { stopped: d.stopped })); else p.res(d.r);
  });
  w.on('exit', c => { if (wk === w) log('Rechenprozess beendet, Code', '0x' + (c >>> 0).toString(16), 'offen', wait.size); if (wk === w) { wk = null; gpu = null; } const l = Array.from(wait.values()); wait.clear(); l.forEach(p => p.rej(Object.assign(new Error('Der Rechenprozess ist abgestürzt.'), { crash: true }))); });
  return w;
}
const ask = (m, a) => new Promise((res, rej) => { const id = ++seq, w = worker(); wait.set(id, { res, rej }); w.postMessage({ id, m, a }); });
function ready() {
  if (gpu && wk) return gpu;
  gpu = ask('init', { ffmpeg: FFMPEG, models: res('models'), foxki: path.join(res('bin'), process.platform === 'win32' ? 'foxki.exe' : 'foxki'), noGpu: !!cfg.noGpu, bad: cfg.bad || [] });
  gpu.then(r => log('Bereit', r), () => {});
  gpu.catch(() => { gpu = null; });
  return gpu;
}
/** Auftrag ausfuehren. Aussetzer der KI faengt kiclient.js ab, hier nur noch der ganze Rechenprozess. */
async function safe(m, a) {
  for (let n = 1; ; n++) {
    await ready();
    try { return await ask(m, a(n)); } catch (e) { if (!e.crash || stopped || n > 2) throw e; log('Neuer Versuch', m); }
  }
}
const cardName = async () => { try { const l = (await app.getGPUInfo('complete')).gpuDevice || []; return l.map(g => ({ 4098: 'AMD', 4318: 'NVIDIA', 32902: 'Intel' }[g.vendorId])).filter((x, i, y) => x && y.indexOf(x) === i).join(' / '); } catch (e) { return ''; } };

async function hwInfo(r) { const g = !['cpu', 'ort', 'aus'].includes(r.dev); return { ai: r.dev !== 'aus', gpu: g, via: { vulkan: 'Vulkan', dml: 'DirectML' }[r.weg] || '', rate: r.rate, card: g ? r.name || (await cardName()) : '', errors: r.errors, noGpu: !!cfg.noGpu }; }
const outDir = () => cfg.folder || (SMOKE ? path.join(DATA, 'out') : path.join(app.getPath('videos'), 'Fox Video'));
function outFile(info, test) {
  const b = path.join(outDir(), path.parse(info.name).name.slice(0, 120) + (test ? ' (Test)' : ' (Fox Video)')); let f = b + '.mp4';
  for (let n = 2; fs.existsSync(f); n++) f = b + ' ' + n + '.mp4';
  return f;
}
let live = null;
function liveEnd() { const l = live; live = null; if (l) try { l.p.kill('SIGKILL'); l.p.stdout.destroy(); } catch (e) {} }
const mine = f => { if (!made.has(f)) throw new Error('Unbekannte Datei'); return f; };

const api = {
  hw: async () => hwInfo(await ready()),
  async pick() { const r = await dialog.showOpenDialog(win, { title: 'Videos auswählen', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Videos', extensions: VIDEO }, { name: 'Alle Dateien', extensions: ['*'] }] }); return { files: r.canceled ? [] : r.filePaths }; },
  async open(a) { return safe('open', () => ({ file: String(a.file) })); },
  async still(a) {
    stopped = false; fs.mkdirSync(TMP, { recursive: true }); const n = ++tag, r = await safe('still', () => ({ info: a.info, opt: a.opt, t: a.t, dir: TMP, tag: String(n) }));
    for (const f of fs.readdirSync(TMP)) { const m = /-(\d+)\.jpg$/.exec(f); if (m && +m[1] < n - 3) fs.rmSync(path.join(TMP, f), { force: true }); }
    return Object.assign(r, { before: pathToFileURL(r.before).href, after: pathToFileURL(r.after).href });
  },
  async render(a) {
    liveEnd(); stopped = false; let tries = 1; const out = outFile(a.info, a.opt.len > 0), b = powerSaveBlocker.start('prevent-app-suspension'); busy++;
    try { const r = await safe('render', n => { tries = n; return { info: a.info, opt: Object.assign({}, a.opt, { nr: n > 1 ? n : '' }), out }; }); made.add(r.out); log('Fertig', r); return r; } catch (e) { log('Fehler', e.message); throw e; } finally {
      if (tries > 1) setTimeout(() => { for (let n = 1; n < tries; n++) try { fs.rmSync(out.replace(/\.mp4$/i, '') + '.teil' + (n > 1 ? n : '') + '.mp4', { force: true }); } catch (e) {} }, SMOKE ? 300 : 4000);
      busy--; powerSaveBlocker.stop(b); if (win) win.setProgressBar(-1); }
  },
  stop() { stopped = true; return ask('stop'); },
  async copyLog() {
    const ps = "(Get-Item $env:SystemRoot\\System32\\msvcp140.dll).VersionInfo.FileVersion; (Get-CimInstance Win32_VideoController | % { $_.Name + ' ' + $_.DriverVersion }) -join ', '";
    const sys = process.platform !== 'win32' ? '' : await new Promise(r => require('child_process').execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 15000 }, (e, o) => r(String(o || e).trim().replace(/\s*\r?\n\s*/g, ' · '))));
    let t = ''; try { t = fs.readFileSync(logFile, 'utf8').slice(-12000); } catch (e) {} clipboard.writeText('Fox Video ' + app.getVersion() + ' · Windows ' + os.release() + ' · ' + String((os.cpus()[0] || {}).model).trim() + '\nLaufzeit und Grafik: ' + sys + '\n' + t); return {}; },
  // ---- Live-Vergleich: ffmpeg liefert, das Fenster holt sich die Stuecke ab ----
  liveStart(a) {
    liveEnd(); if (busy) throw new Error('Warte, bis das Video fertig ist.');
    const l = require('./video').live(a.info, a.opt, Math.max(0, +a.t || 0), a.res ? mine(a.res) : '', +a.from || 0, a.cap === 720 ? 720 : 1080);
    const p = spawn(FFMPEG, l.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }), me = live = { id: ++tag, p, err: '', end: false };
    p.stderr.on('data', d => { me.err = (me.err + d).slice(-2000); }); p.on('error', e => { me.err += e.message; me.end = true; }); p.stdout.on('end', () => { me.end = true; }); p.stdout.on('error', () => { me.end = true; });
    return { id: me.id, W: l.W, H: l.H, outW: l.outW, outH: l.outH, mime: l.mime };
  },
  async livePull(a) {
    for (;;) {
      const l = live; if (!l || l.id !== a.id) return { gone: true };
      const d = l.p.stdout.read(); if (d) return { d };
      if (l.end) { if (l.err) log('Live', l.err.slice(-400)); return { end: true, err: l.err }; }
      await new Promise(r => { const f = () => { l.p.stdout.off('readable', f); l.p.stdout.off('end', f); clearTimeout(t); r(); }, t = setTimeout(f, 500); l.p.stdout.on('readable', f); l.p.stdout.on('end', f); });
    }
  },
  liveStop() { liveEnd(); return {}; },
  play: a => shell.openPath(mine(a.file)).then(() => ({})),
  show(a) { shell.showItemInFolder(mine(a.file)); return {}; },
  notify(a) { if (win && !win.isFocused() && Notification.isSupported()) { const n = new Notification({ title: 'Fox Video', body: String(a.text), icon: path.join(__dirname, 'icon.png') }); n.on('click', () => { win.show(); win.focus(); }); n.show(); } return {}; },
  settings: () => ({ folder: outDir(), noGpu: !!cfg.noGpu, version: app.getVersion(), build: BUILD }),
  async folder() { const r = await dialog.showOpenDialog(win, { title: 'Speicherort wählen', properties: ['openDirectory', 'createDirectory'], defaultPath: outDir() }); if (!r.canceled) { cfg.folder = r.filePaths[0]; saveCfg(); } return { folder: outDir() }; },
  openFolder() { fs.mkdirSync(outDir(), { recursive: true }); return shell.openPath(outDir()).then(() => ({})); },
  setGpu(a) { if (busy) throw new Error('Warte, bis das Video fertig ist.'); cfg.noGpu = !a.on; if (a.on) { delete cfg.tile; delete cfg.bad; } saveCfg(); const w = wk; wk = null; gpu = null; if (w) w.kill(); return api.hw(); },
  // ---- Update ----
  async updCheck() {
    if (!REPO) return { none: true };
    const r = await net.fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('Update-Prüfung geht gerade nicht (' + r.status + ')');
    const j = await r.json(), n = parseInt(String(j.tag_name).replace(/\D/g, ''), 10) || 0, as = (j.assets || []).find(x => x.name === 'FoxVideo-Setup.exe');
    return as && n > BUILD ? { build: n, notes: String(j.body || ''), url: as.browser_download_url, digest: as.digest || '', size: as.size } : { none: true };
  },
  async updLoad() {
    const u = await api.updCheck(); if (u.none) return { none: true };
    const pre = ('https://github.com/' + REPO + '/releases/download/').toLowerCase(); if (!u.url.toLowerCase().startsWith(pre)) throw new Error('Unbekannte Update-Adresse');
    const r = await net.fetch(u.url); if (!r.ok) throw new Error('Server antwortet mit ' + r.status);
    const f = path.join(app.getPath('temp'), 'FoxVideo-Setup.exe'), h = crypto.createHash('sha256'), fh = await fs.promises.open(f, 'w'); let got = 0, lp = -1;
    try { for await (const c of r.body) { await fh.write(c); h.update(c); got += c.length; const p = Math.floor(got * 100 / u.size); if (p !== lp) { lp = p; emit('upd', p); } } } finally { await fh.close(); }
    if (got !== u.size || (u.digest && u.digest !== 'sha256:' + h.digest('hex'))) { fs.rmSync(f, { force: true }); throw new Error('Das Update ist beschädigt angekommen. Versuch es nochmal.'); }
    setup = f; return { ok: true };
  },
  updInstall() { if (!setup || process.platform !== 'win32') throw new Error('Kein Update geladen'); if (busy) throw new Error('Warte, bis das Video fertig ist.'); spawn(setup, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref(); setTimeout(() => app.quit(), 500); return {}; }
};

function create() {
  win = new BrowserWindow({ width: 1280, height: 820, minWidth: 900, minHeight: 620, show: false, backgroundColor: '#0c0c0f', title: 'Fox Video', icon: path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('close', e => {
    if (!busy || force || SMOKE) return;
    if (dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Weiter rechnen', 'Abbrechen und beenden'], defaultId: 0, cancelId: 0, title: 'Fox Video', message: 'Ein Video wird gerade verbessert.', detail: 'Wenn du jetzt beendest, geht der Fortschritt verloren.' }) === 0) return e.preventDefault();
    e.preventDefault(); force = true; Promise.race([ask('stop'), new Promise(r => setTimeout(r, 1500))]).finally(() => setTimeout(() => app.quit(), 700));
  });
  win.on('closed', () => { win = null; });
  win.loadFile('index.html');
}
const fromArgs = argv => argv.slice(1).filter(x => VIDEO.includes(path.extname(x).slice(1).toLowerCase()) && fs.existsSync(x));

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (e, argv) => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); const f = fromArgs(argv); if (f.length) emit('files', f); } });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { liveEnd(); if (wk) wk.kill(); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {} });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    ipcMain.handle('fox', async (e, m, a) => {
      if (!win || e.sender !== win.webContents || !Object.prototype.hasOwnProperty.call(api, m)) return { __err: 'Diese Funktion gibt es nicht' };
      try { return (await api[m](a || {})) || {}; } catch (x) { return { __err: String((x && x.message) || x), stopped: !!(x && x.stopped) }; }
    });
    create(); const f = fromArgs(process.argv); if (f.length) win.webContents.once('did-finish-load', () => emit('files', f));
    if (SMOKE) require('./smoke')({ app, api, win, FFMPEG, DATA, out: SMOKE });
  });
}
