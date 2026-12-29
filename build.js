'use strict';
// Legt ffmpeg bereit und traegt Build-Nummer und Repo ein. Aufruf: node build.js [Nummer] [owner/repo]
const fs = require('fs'), path = require('path');
const [, , build, repo] = process.argv, ff = require('ffmpeg-static'), bin = path.join(__dirname, 'bin');
fs.mkdirSync(bin, { recursive: true }); fs.copyFileSync(ff, path.join(bin, path.basename(ff)));
for (const f of fs.readdirSync(path.dirname(ff))) if (/LICENSE$|\.README$/.test(f)) fs.copyFileSync(path.join(path.dirname(ff), f), path.join(bin, 'ffmpeg-' + f.replace(/^ffmpeg(\.exe)?\./, '') + '.txt'));
fs.writeFileSync(path.join(__dirname, 'repo.json'), JSON.stringify({ repo: repo || '' }));
if (build) { const p = path.join(__dirname, 'package.json'), j = JSON.parse(fs.readFileSync(p, 'utf8')); j.version = '1.' + build + '.0'; fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n'); }
console.log('bereit:', fs.readdirSync(bin).join(', '));
