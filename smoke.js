'use strict';
// Selbsttest der fertigen App, laeuft beim Bauen auf einem echten Windows (dort ohne Grafikkarte).
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
module.exports = async x => {
  const res = [], shots = process.env.FOX_SHOTS; let bad = 0; const sleep = ms => new Promise(r => setTimeout(r, ms));
  const ok = (n, c, d) => { res.push((c ? 'ok    ' : 'FEHLT ') + n + (d === undefined ? '' : '  | ' + String(d).slice(0, 300))); if (!c) bad++; };
  const end = () => { res.push(bad ? bad + ' FEHLER' : 'ALLES GUT'); fs.writeFileSync(x.out, JSON.stringify(res, null, 1)); x.app.exit(bad ? 1 : 0); };
  const kill = setTimeout(() => { ok('Zeit', false, 'abgelaufen'); end(); }, 380000);
  const ui = js => x.win.webContents.executeJavaScript(js, true), until = async (js, ms) => { const e = Date.now() + ms; for (;;) { const v = await ui(js).catch(() => 0); if (v) return v; if (Date.now() > e) return 0; await sleep(200); } };
  const shot = async n => { if (shots) fs.writeFileSync(path.join(shots, n + '.png'), (await x.win.webContents.capturePage()).toPNG()); };
  const ff = a => spawnSync(x.FFMPEG, ['-hide_banner'].concat(a), { windowsHide: true });
  try {
    const errs = []; x.win.webContents.on('console-message', e => { if (e.level === 'error' && !/fonts\.g|net::ERR|Failed to load/.test(e.message)) errs.push(e.message); });
    const f = process.env.FOX_CLIP || path.join(x.DATA, 'Füchse & Co.mp4'), f2 = path.join(x.DATA, 'zwei.webm');
    if (!process.env.FOX_CLIP) { const r = ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10:duration=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]); ok('ffmpeg startet', r.status === 0, r.stderr); }
    ff(['-f', 'lavfi', '-i', 'testsrc=size=90x160:rate=10:duration=0.5', '-c:v', 'libvpx', f2]);
    ok('Oberflaeche', await until('typeof showHw=="function"', 20000)); await sleep(1700); await shot('1-start');
    ok('KI startet', await until('!!hw', 90000), JSON.stringify(await x.api.hw().catch(e => e.message))); if (process.env.FOX_WEG) ok('Weg ' + process.env.FOX_WEG, (await x.api.hw()).via === process.env.FOX_WEG); ok('KI laeuft wirklich', await ui('hw&&hw.ai')); await x.api.copyLog(); ok('Protokoll', true, require('electron').clipboard.readText());
    await ui('opt.size="orig";opt.ai="schnell";add([' + JSON.stringify(f) + ']);0'); ok('Vorschau', await until('!!(cur&&cur.seen)', 90000), await ui('$("#toast").textContent')); await sleep(400); await shot('2-vorschau');
    ok('Vorschau-Bild', await ui('$("#ia").naturalWidth===imgW&&$("#ib").naturalWidth===imgW&&imgW>0'));
    await ui('$("#zoom").click();0'); await sleep(200); await shot('3-zoom'); await ui('$("#zoom").click();0');
    await ui('$("#go").click();0'); ok('Rechnet', await until('running&&running.p&&running.p.done>0', 60000)); await shot('4-rechnet'); await ui('$("#go").click();0'); ok('Abbrechen', await until('!running&&cur.st===""', 20000)); ok('Kein Rest', !fs.readdirSync(path.join(x.DATA, 'out')).length);
    if (!process.env.FOX_CLIP) {
      await ui('add([' + JSON.stringify(f2) + ',"/gibt/es/nicht.mp4"]);0'); ok('Zweites Video und Fehler', await until('items.length===3&&items[1].info&&items[2].st==="err"', 30000)); await shot('5-liste');
      await ui('$("#go").click();0'); ok('Beide fertig', await until('!running&&items[0].st==="ok"&&items[1].st==="ok"', 200000), await ui('JSON.stringify(items.map(function(x){return [x.st,x.err,x.r&&x.r.secs];}))')); await sleep(200); await shot('6-fertig');
      const o = await ui('items[0].r.out'), t = String(ff(['-i', o]).stderr); ok('Datei stimmt', /Video: h264/.test(t) && /Audio: aac/.test(t) && /Duration: 00:00:02/.test(t), path.basename(o)); ok('Hochformat', await ui('items[1].r.H>items[1].r.W'));
      await ui('opt.ai="aus";changed("ai");$("#go").click();0'); await sleep(500); ok('Ohne KI', await until('!running&&items[0].st==="ok"&&items[1].st==="ok"', 30000));
    }
    if (process.platform === 'win32') {
      const v = require('./video'), bad2 = []; v.setFfmpeg(x.FFMPEG); const il = ['-flags', '+ilme+ildct'];
      for (const [n, c] of [['a.mpg', ['-c:v', 'mpeg2video', '-c:a', 'mp2'].concat(il)], ['b.mts', ['-c:v', 'libx264', '-c:a', 'ac3'].concat(il)], ['c.ts', ['-c:v', 'mpeg2video', '-c:a', 'mp2']], ['d.vob', ['-c:v', 'mpeg2video', '-c:a', 'ac3', '-f', 'vob']], ['e.avi', ['-c:v', 'mpeg4', '-c:a', 'mp3']], ['f.wmv', ['-c:v', 'wmv2', '-c:a', 'wmav2']], ['g.mov', ['-c:v', 'libx265', '-c:a', 'aac']], ['h.mkv', ['-c:v', 'libx264', '-c:a', 'aac']], ['i.flv', ['-c:v', 'flv', '-ar', '44100', '-c:a', 'mp3']]]) {
        const q = path.join(x.DATA, n), w = path.join(x.DATA, n + '.neu.mp4'), r = ff(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x576:rate=25:duration=1', '-f', 'lavfi', '-i', 'sine=d=1'].concat(c, [q])); if (r.status) { bad2.push(n + ' nicht erzeugt'); continue; }
        try { const i = await v.probe(q); await v.render(i, { size: 'orig', ai: 'aus', noise: 2, sharp: 20 }, w, null, () => {}, {}); const z = await v.probe(w); if (!z.audio || z.dur < 0.9 || z.dur > 1.2) bad2.push(n + ' Laenge/Ton ' + z.dur + z.audio); } catch (e) { bad2.push(n + ': ' + e.message); }
      }
      ok('Formate MPG MTS TS VOB AVI WMV MOV MKV FLV', !bad2.length, bad2.join(', '));
    }
    // Film live: Filter, Regler waehrenddessen, dann fertiges Video gegen Original
    const px = c => ui('(function(){var c=$("' + c + '"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data,s=0;for(var i=0;i<d.length;i+=40)s+=d[i]+d[i+1]+d[i+2];return s/(d.length/40)/3})()');
    await ui('liveStop();opt.ai="aus";opt.bright=60;changed("bright");$("#pos").value=0;$("#lv").click();0');
    ok('Film laeuft', await until('L&&$("#cmp").classList.contains("live")&&vid.currentTime>0.3', 30000), await ui('$("#toast").textContent')); const p1 = await px('#cb'), p2 = await px('#ca'); ok('Live: nachher ist heller', p2 > p1 + 8, [p1, p2]); await shot('8-live');
    await ui('$("#pos").value=0;opt.bright=0;opt.sharp=0;opt.noise=0;changed("bright");0'); await sleep(400); ok('Regler im laufenden Film', await until('L&&vid.currentTime>0.2', 30000)); const p3 = await px('#cb'), p4 = await px('#ca'); ok('Live: ohne Aenderung gleich', Math.abs(p3 - p4) < 4, [p3, p4]);
    await until('!L||vid.currentTime>1', 15000); await ui('liveStop(true);0'); ok('Angehalten', await until('!stillBusy&&!$("#cmp").classList.contains("live")', 60000));
    if (!process.env.FOX_CLIP) { await ui('$("#go").click();0'); await until('!running&&items[0].st==="ok"', 60000); await ui('$("#pos").value=100;$("#lv").click();0'); ok('Fertiges Video im Vergleich', await until('L&&L.res&&vid.currentTime>0.2', 30000), await ui('$("#ta").textContent+$("#toast").textContent')); await ui('liveStop(true);0'); }
    await ui('$("#set").click();0'); await sleep(500); await shot('7-einstellungen'); ok('Einstellungen', await ui('$("#dlg").open'));
    ok('Keine Fehler in der Oberflaeche', !errs.length, errs.join(' || '));
  } catch (e) { ok('Ablauf', false, e.stack); }
  clearTimeout(kill); end();
};
