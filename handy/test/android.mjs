// Test der echten APK auf einem Android-Emulator: node handy/test/android.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const WebSocket = createRequire(import.meta.url)('ws'), PKG = 'de.foxvideo.app', sleep = ms => new Promise(r => setTimeout(r, ms));
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 28, timeout: 180000 }).toString(), sh = c => { try { return adb('shell', c); } catch (e) { return 'FEHLER ' + (e.stdout || '') + (e.stderr || e.message); } };
fs.mkdirSync('ergebnis', { recursive: true }); let bad = 0;
const T = (n, c, x) => { console.log((c ? 'ok    ' : 'FEHLT ') + n + (x === undefined ? '' : '  | ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 600))); if (!c) bad++; };
const shot = n => { try { fs.writeFileSync(`ergebnis/${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 })); } catch (e) {} };
const ff = (...a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-y', ...a], { maxBuffer: 1 << 28 }); return String(r.stderr); };
// Testvideos: ein Bild mit klarer Ausrichtung und Farben
ff('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15:duration=2', '-f', 'lavfi', '-i', 'sine=d=2', '-vf', 'gblur=0.8', '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'quer.mp4');
ff('-display_rotation', '90', '-i', 'quer.mp4', '-c', 'copy', 'hoch.mp4');
ff('-f', 'lavfi', '-i', 'testsrc2=size=640x480:rate=25:duration=8', '-f', 'lavfi', '-i', 'sine=d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', 'lang.mp4');
ff('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=1', '-c:v', 'mpeg2video', 'alt.mpg');
T('Installiert', /Success/.test(adb('install', '-r', '-g', 'handy/FoxVideo.apk')));
adb('logcat', '-c');
// Der Emulator hat keinen echten Grafikchip und stuerzt bei Vulkan selbst ab: hier nur der Prozessor-Weg
fs.writeFileSync('ki.xml', "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"vkBad\" value=\"true\" />\n</map>\n"); adb('push', 'ki.xml', '/data/local/tmp/ki.xml'); sh(`run-as ${PKG} mkdir -p shared_prefs; run-as ${PKG} cp /data/local/tmp/ki.xml shared_prefs/ki.xml`);
let ws, id = 0; const wait = new Map();
async function attach() {
  sh(`am start -W -n ${PKG}/.MainActivity`);
  for (let i = 0; i < 80; i++) { try {
    const pid = adb('shell', 'pidof ' + PKG).trim().split(' ')[0]; adb('forward', 'tcp:9333', 'localabstract:webview_devtools_remote_' + pid);
    const t = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(x => /localhost/.test(x.url)); ws = new WebSocket(t.webSocketDebuggerUrl, { perMessageDeflate: false }); await new Promise((a, b) => { ws.once('open', a); ws.once('error', b); });
    ws.on('message', m => { const j = JSON.parse(m), f = wait.get(j.id); if (f) { wait.delete(j.id); f(j); } }); return; } catch (e) { await sleep(700); } } throw new Error('App nicht erreichbar');
}
const ev = (expression, ms = 300000) => new Promise((ok, no) => { const n = ++id, t = setTimeout(() => no(new Error('Zeit: ' + expression.slice(0, 80))), ms); wait.set(n, j => { clearTimeout(t); const r = j.result; r && !r.exceptionDetails ? ok(r.result.value) : no(new Error(JSON.stringify(j).slice(0, 400))); }); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); });
const call = (m, a) => ev(`V.${m}(${JSON.stringify(a || {})}).then(r=>r||{},e=>({err:e.message}))`), until = async (js, ms) => { const e = Date.now() + ms; for (;;) { if (await ev(js).catch(() => 0)) return true; if (Date.now() > e) return false; await sleep(400); } };
const psnr = (a, b, f) => +((/average:([\d.]+|inf)/.exec(ff('-i', a, '-i', b, '-lavfi', f || '[0]scale=640:480,format=gbrp,settb=1/15,setpts=N[a];[1]scale=640:480:in_color_matrix=bt709,format=gbrp,settb=1/15,setpts=N[b];[a][b]psnr=shortest=1', '-f', 'null', '-')) || [])[1] || 0);
const info = f => ff('-i', f).split('\n').filter(l => /Duration|Stream|rotation/.test(l)).join(' ').replace(/\s+/g, ' ');
const pull = (u, n) => { const p = (/_data=(.*)/.exec(sh(`content query --uri '${u}' --projection _data`)) || [])[1]; try { adb('pull', p.trim(), n); return n; } catch (e) { return ''; } };
try {
  await attach(); for (const f of ['quer.mp4', 'hoch.mp4', 'lang.mp4', 'alt.mpg']) { adb('push', f, '/data/local/tmp/' + f); sh(`run-as ${PKG} mkdir -p files; run-as ${PKG} cp /data/local/tmp/${f} files/${f}`); }
  const U = f => `file:///data/user/0/${PKG}/files/${f}`; await until('typeof showHw==="function"', 20000); await sleep(1500); shot('1-start');
  T('KI geprueft', await until('!!hw', 200000), await ev('hw')); T('KI laeuft', await ev('hw.ai'));
  const q = await call('open', { file: U('quer.mp4') }), h = await call('open', { file: U('hoch.mp4') }), a = await call('open', { file: U('alt.mpg') }); T('Quer', q.info && q.info.dw === 320 && q.info.dh === 240 && Math.abs(q.info.dur - 2) < .2 && Math.abs(q.info.fps - 15) < 1, q); T('Hoch', h.info && h.info.dw === 240 && h.info.dh === 320, h); T('MPG: Meldung oder lesbar', !!(a.info || /Format/.test(a.err)), a);
  const N = { size: 'orig', ai: 'aus', ki: 100, noise: 0, sharp: 0, bright: 0, contrast: 0, sat: 0 };
  const go = async (n, f, i, opt, x) => { const t = Date.now(), r = await call('render', Object.assign({ file: U(f), name: n + '.mp4', dur: i.dur, fps: i.fps, dw: i.dw, dh: i.dh, asked: true, opt: Object.assign({}, N, opt) }, x)); r.t = Date.now() - t; r.f = r.out ? pull(r.out, 'e-' + n + '.mp4') : ''; r.i = r.f ? info(r.f) : ''; return r; };
  let r = await go('neutral', 'quer.mp4', q.info, {}); T('Neutral: Bild und Farben bleiben', r.f && psnr('quer.mp4', r.f) > 28, [psnr('quer.mp4', r.f), r]); T('Ton dabei', /Audio: aac/.test(r.i), r.i);
  r = await go('hoch', 'hoch.mp4', h.info, { size: '720' }); T('Hochformat', r.f && r.W === 720 && r.H === 960 && psnr('hoch.mp4', r.f, '[0]scale=480:640,format=gbrp,settb=1/15,setpts=N[a];[1]scale=480:640:in_color_matrix=bt709,format=gbrp,settb=1/15,setpts=N[b];[a][b]psnr=shortest=1') > 26, r);
  r = await go('filter', 'quer.mp4', q.info, { size: '1080', noise: 3, sharp: 60, bright: 30, contrast: 10, sat: 20 }); T('Filter und 1080p', r.f && r.W === 1440 && r.H === 1080, r);
  r = await go('ki', 'quer.mp4', q.info, { size: '720', ai: 'schnell' }, { from: .5, len: .6 }); const p = r.f ? psnr('quer.mp4', r.f, '[0]trim=start=0.5,settb=1/15,setpts=N,scale=640:480,format=gbrp[a];[1]settb=1/15,setpts=N,scale=640:480:in_color_matrix=bt709,format=gbrp[b];[a][b]psnr=shortest=1') : 0; T('KI x4', p > 22 && r.frames >= 8 && r.frames <= 11, [p, r]);
  const s = await call('still', { file: U('quer.mp4'), t: 1, opt: Object.assign({}, N, { size: '720', ai: 'schnell' }) }); T('Vorschau', s.W === 960 && s.H === 720, s); for (const k of ['before', 'after']) if (s[k]) { const z = execFileSync('adb', ['exec-out', `run-as ${PKG} cat ${s[k]}`], { maxBuffer: 1 << 28 }); fs.writeFileSync(k + '.jpg', z); fs.writeFileSync('ergebnis/' + k + '.jpg', z); } T('Vorschau stimmt', psnr('before.jpg', 'after.jpg', '[0][1]psnr') > 22, psnr('before.jpg', 'after.jpg', '[0][1]psnr')); ff('-ss', '1', '-i', 'quer.mp4', '-frames:v', '1', 'soll.png'); T('Vorschau-Farben', psnr('soll.png', 'before.jpg', '[0]scale=640:480,format=gbrp[a];[1]scale=640:480,format=gbrp[b];[a][b]psnr') > 26, psnr('soll.png', 'before.jpg', '[0]scale=640:480,format=gbrp[a];[1]scale=640:480,format=gbrp[b];[a][b]psnr'));
  for (const n of ['neutral', 'hoch', 'filter', 'ki']) ff('-i', 'e-' + n + '.mp4', '-frames:v', '1', 'ergebnis/e-' + n + '.jpg'); ff('-i', 'hoch.mp4', '-frames:v', '1', 'ergebnis/soll-hoch.jpg'); ff('-i', 'quer.mp4', '-frames:v', '1', 'ergebnis/soll-quer.jpg');
  // Bedienung in der Oberflaeche, mit Abbrechen und Dienst
  await ev(`add(['${U('lang.mp4')}','${U('alt.mpg')}']);0`); T('Oberflaeche: Vorschau', await until('cur&&cur.seen', 90000), await ev('$("#toast").textContent')); await sleep(500); shot('2-vorschau');
  await ev('opt.ai="beste";opt.size="1080";changed("ai");0'); await until('!stillBusy', 200000); await ev('$("#go").click();0'); T('Rechnet', await until('running&&running.p&&running.p.done>1', 200000)); shot('3-rechnet'); T('Dienst laeuft', /isForeground=true/.test(sh('dumpsys activity services ' + PKG))); await ev('$("#go").click();0'); T('Abbrechen', await until('!running&&cur.st===""', 40000), await ev('JSON.stringify([!!running,cur.st,cur.err])')); await sleep(4500); T('Dienst beendet', !/isForeground=true/.test(sh('dumpsys activity services ' + PKG)));
  await ev('opt.ai="aus";opt.size="orig";changed("ai");$("#go").click();0'); await sleep(700); sh('input keyevent 3'); T('Fertig im Hintergrund', await until('!running&&items[0].st==="ok"', 120000), await ev('JSON.stringify([items[0].st,items[0].err,items[0].r])')); await sleep(800); sh('cmd statusbar expand-notifications'); await sleep(1500); shot('4-meldung'); sh('cmd statusbar collapse'); sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500); shot('5-fertig');
  await ev('$("#set").click();0'); await sleep(2500); T('Einstellungen', await ev('$("#dlg").open')); shot('6-einstellungen');
} catch (e) { T('Ablauf', false, e.message); }
const c = sh('logcat -b crash -d'); T('Kein Absturz', !c.includes(PKG), c.slice(0, 3000)); if (bad) console.log(sh('logcat -d -t 4000').split('\n').filter(l => /FoxVideo|fox-|Transformer|ExportException|AndroidRuntime|ncnn|Effect|GlUtil/.test(l)).slice(-60).join('\n'));
console.log(bad ? bad + ' FEHLER' : 'ALLES GUT'); process.exit(bad ? 1 : 0);
