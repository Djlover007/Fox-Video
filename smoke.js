'use strict';
// Selbsttest der fertigen App, laeuft beim Bauen auf einem echten Windows (dort ohne Grafikkarte).
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
module.exports = async x => {
  const res = [], shots = process.env.FOX_SHOTS; let bad = 0; const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ok = (n, c, d) => { res.push((c ? 'ok    ' : 'FEHLT ') + n + (d === undefined ? '' : '  | ' + String(d).slice(0, 1500))); if (!c) bad++; };
  const end = () => { res.push(bad ? bad + ' FEHLER' : 'ALLES GUT'); fs.writeFileSync(x.out, JSON.stringify(res, null, 1)); x.app.exit(bad ? 1 : 0); };
  const kill = setTimeout(() => { ok('Zeit', false, 'abgelaufen'); end(); }, 1500000);
  const ui = js => x.win.webContents.executeJavaScript(js, true), until = async (js, ms) => { const e = Date.now() + ms; for (;;) { const v = await ui(js).catch(() => 0); if (v) return v; if (Date.now() > e) return 0; await sleep(200); } };
  const shot = async n => { if (shots) fs.writeFileSync(path.join(shots, n + '.png'), (await x.win.webContents.capturePage()).toPNG()); };
  const ff = a => spawnSync(x.FFMPEG, ['-hide_banner'].concat(a), { windowsHide: true });
  try {
    const errs = []; x.win.webContents.on('console-message', e => { if (e.level === 'error' && !/fonts\.g|net::ERR|Failed to load/.test(e.message)) errs.push(e.message); });
    const f = process.env.FOX_CLIP || path.join(x.DATA, 'Füchse & Co.mp4'), f2 = path.join(x.DATA, 'zwei.webm');
    if (!process.env.FOX_CLIP) { const r = ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=1.5', '-f', 'lavfi', '-i', 'sine=d=1.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]); ok('ffmpeg startet', r.status === 0, r.stderr); }
    ff(['-f', 'lavfi', '-i', 'testsrc=size=90x160:rate=10:duration=0.5', '-c:v', 'libvpx', f2]);
    ok('Oberflaeche', await until('typeof showHw=="function"', 20000)); await sleep(1700); await shot('1-start');
    ok('KI startet', await until('!!hw', 600000), JSON.stringify(await x.api.hw().catch(e => e.message)));
    await ui('opt.size="orig";opt.ai="schnell";add([' + JSON.stringify(f) + ']);0'); ok('Vorschau', await until('!!(cur&&cur.seen)', 600000), await ui('$("#toast").textContent')); await sleep(400); await shot('2-vorschau');
    ok('Vorschau-Bild', await ui('$("#ia").naturalWidth===imgW&&$("#ib").naturalWidth===imgW&&imgW>0'));
    await ui('$("#zoom").click();0'); await sleep(200); await shot('3-zoom'); await ui('$("#zoom").click();0');
    await ui('$("#go").click();0'); ok('Rechnet', await until('running&&running.p&&running.p.done>0', 600000)); await shot('4-rechnet'); await ui('$("#go").click();0'); ok('Abbrechen', await until('!running&&cur.st===""', 20000)); ok('Kein Rest', !fs.readdirSync(path.join(x.DATA, 'out')).length);
    if (!process.env.FOX_CLIP) {
      await ui('add([' + JSON.stringify(f2) + ',"/gibt/es/nicht.mp4"]);0'); ok('Zweites Video und Fehler', await until('items.length===3&&items[1].info&&items[2].st==="err"', 30000)); await shot('5-liste');
      await ui('$("#go").click();0'); ok('Beide fertig', await until('!running&&items[0].st==="ok"&&items[1].st==="ok"', 600000), await ui('JSON.stringify(items.map(function(x){return [x.st,x.err,x.r&&x.r.secs];}))')); await sleep(200); await shot('6-fertig');
      const o = await ui('items[0].r.out'), t = String(ff(['-i', o]).stderr); ok('Datei stimmt', /Video: h264/.test(t) && /Audio: aac/.test(t) && /Duration: 00:00:01/.test(t), path.basename(o)); ok('Hochformat', await ui('items[1].r.H>items[1].r.W'));
      await ui('opt.ai="aus";changed("ai");$("#go").click();0'); await sleep(500); ok('Ohne KI', await until('!running&&items[0].st==="ok"&&items[1].st==="ok"', 30000));
    }
    await ui('$("#set").click();0'); await sleep(500); await shot('7-einstellungen'); ok('Einstellungen', await ui('$("#dlg").open'));
    ok('Keine Fehler in der Oberflaeche', !errs.length, errs.join(' || '));
    ok('Protokoll', true, fs.readFileSync(path.join(x.DATA, 'protokoll.txt'), 'utf8').slice(-1500));
  } catch (e) { ok('Ablauf', false, e.stack); }
  clearTimeout(kill); end();
};
