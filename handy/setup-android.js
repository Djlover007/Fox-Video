// Laeuft nach "npx cap add android": Java, KI, Berechtigungen, Schluessel, Version und Icons einbauen.
const fs = require('fs'), path = require('path');
const fail = m => { console.error('FEHLER: ' + m); process.exit(1); };
const rep = (s, a, b, w) => { const r = s.replace(a, b); if (r === s) fail(w); return r; };
const A = path.join('android', 'app'), M = path.join(A, 'src', 'main');
const dir = path.join(M, 'java', 'de', 'foxvideo', 'app');
for (const f of fs.readdirSync('java')) fs.copyFileSync(path.join('java', f), path.join(dir, f));
fs.mkdirSync(path.join(M, 'assets', 'ki'), { recursive: true });
for (const l of ['wenig', 'mittel', 'stark']) fs.copyFileSync(path.join('..', 'models', l + '.bin'), path.join(M, 'assets', 'ki', l + '.bin'));

for (const a of (process.env.ABIS || 'arm64-v8a,armeabi-v7a').split(',')) { const d = path.join(M, 'jniLibs', a); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(path.join(process.env.FF_OUT, a, 'libffmpeg.so'), path.join(d, 'libffmpeg.so')); }

const mf = path.join(M, 'AndroidManifest.xml'); let x = fs.readFileSync(mf, 'utf8');
const P = ['INTERNET', 'REQUEST_INSTALL_PACKAGES', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC', 'POST_NOTIFICATIONS', 'WAKE_LOCK'];
x = rep(x, '</manifest>', P.filter(p => !x.includes('permission.' + p + '"')).map(p => '    <uses-permission android:name="android.permission.' + p + '" />\n').join('') +
  '    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />\n</manifest>', 'Manifest');
x = x.replace(/(<activity[^>]*?)\s*android:launchMode="[^"]*"/, '$1'); x = rep(x, '<activity', '<activity\n            android:launchMode="singleTask"', 'Activity');
const f = (a, d) => '    <intent-filter>\n                <action android:name="android.intent.action.' + a + '" />\n                <category android:name="android.intent.category.DEFAULT" />\n                ' + d + '\n            </intent-filter>\n        ';
x = rep(x, '</activity>', f('SEND', '<data android:mimeType="video/*" />') + f('SEND_MULTIPLE', '<data android:mimeType="video/*" />') + '</activity>', 'Teilen');
x = rep(x, '</application>', '    <service android:name=".RunService" android:exported="false" android:foregroundServiceType="dataSync" />\n' +
  '        <provider android:name="androidx.core.content.FileProvider" android:authorities="${applicationId}.foxupdate" android:exported="false" android:grantUriPermissions="true">\n' +
  '            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/fox_paths" />\n        </provider>\n    </application>', 'Dienst');
x = rep(x, '<application', '<application\n        android:largeHeap="true"', 'App');
fs.writeFileSync(mf, x);
const res = path.join(M, 'res'); fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
fs.writeFileSync(path.join(res, 'xml', 'fox_paths.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n    <cache-path name="update" path="update.apk" />\n    <external-path name="videos" path="Movies/Fox Video/" />\n</paths>\n');

fs.writeFileSync(path.join(A, 'fox-debug.keystore'), Buffer.from(fs.readFileSync('fox-debug.keystore.b64', 'utf8').replace(/\s+/g, ''), 'base64'));
const gf = path.join(A, 'build.gradle'); let g = fs.readFileSync(gf, 'utf8');
const abis = (process.env.ABIS || 'arm64-v8a,armeabi-v7a').split(',').map(a => "'" + a + "'").join(', '), nc = (process.env.NCNN_ROOT || '').replace(/\\/g, '/');
if (!nc) fail('NCNN_ROOT fehlt');
g = rep(g, /^android\s*\{\s*\n/m, `android {
    ndkVersion '${process.env.NDK_VERSION}'
    signingConfigs { debug { storeFile file('fox-debug.keystore'); storePassword 'android'; keyAlias 'androiddebugkey'; keyPassword 'android' } }
    externalNativeBuild { cmake { path file('../../native/CMakeLists.txt') } }
    androidResources { noCompress 'bin' }
    packagingOptions { jniLibs { useLegacyPackaging true; keepDebugSymbols += ['**/libffmpeg.so'] } }
`, 'build.gradle');
g = rep(g, /defaultConfig\s*\{\s*\n/, m => m + `        ndk { abiFilters ${abis} }
        externalNativeBuild { cmake { arguments '-DANDROID_STL=c++_static', '-DNCNN_ROOT=${nc}', '-DFOXKI_DIR=${path.resolve('..', 'foxki').replace(/\\/g, '/')}', '-DCMAKE_BUILD_TYPE=Release'; cppFlags '-O2' } }
`, 'defaultConfig');
g = rep(g, /^dependencies\s*\{\s*\n/m, `dependencies {
    implementation 'androidx.media3:media3-transformer:1.4.1'
    implementation 'androidx.media3:media3-effect:1.4.1'
    implementation 'androidx.media3:media3-exoplayer:1.4.1'
    implementation 'androidx.media3:media3-common:1.4.1'
    implementation 'androidx.annotation:annotation-experimental:1.4.1'
`, 'dependencies');
const bn = process.env.BUILD_NUMBER; if (bn) g = rep(g, /versionCode\s+\d+/, 'versionCode ' + bn, 'versionCode').replace(/versionName\s+"[^"]*"/, 'versionName "1.' + bn + '"');
g = g.replace(/aaptOptions\s*\{/, m => m); fs.writeFileSync(gf, g);
const vf = path.join('android', 'variables.gradle'); fs.writeFileSync(vf, rep(fs.readFileSync(vf, 'utf8'), /minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26', 'minSdk'));

for (const d of fs.readdirSync('icons')) { fs.mkdirSync(path.join(res, d), { recursive: true }); for (const q of fs.readdirSync(path.join('icons', d))) fs.copyFileSync(path.join('icons', d, q), path.join(res, d, q)); }
fs.mkdirSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true });
fs.writeFileSync(path.join(res, 'values', 'fox_colors.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="fox_icon_bg">#111114</color>\n</resources>\n');
for (const n of ['ic_launcher', 'ic_launcher_round']) fs.writeFileSync(path.join(res, 'mipmap-anydpi-v26', n + '.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/fox_icon_bg"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n');
console.log('OK: Fox Video eingerichtet');
