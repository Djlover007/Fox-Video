# Fox Video

App für Windows und Android, die Videos verbessert: schärfer und größer per KI, Rauschen und Klötzchen weg, Licht und Farben besser. Design by Mr.Fox

Installer: unter **Releases** die Datei `FoxVideo-Setup.exe` (Windows) oder `FoxVideo.apk` (Android 8 oder neuer) laden. Alles läuft auf dem eigenen Gerät.

- `video.js` – Verarbeitung (ffmpeg liest → KI rechnet → ffmpeg schreibt)
- `worker.js` – Rechenprozess, `kiclient.js` + `ki.js` – KI in eigenem Prozess, fängt Aussetzer der Grafikkarte ab
- `foxki/` – KI über Vulkan (C++, ncnn), danach DirectML, zuletzt Prozessor
- `main.js` – Fenster, `index.html` – Oberfläche
- `handy/` – Android-App (Capacitor, Media3, dieselbe KI über `foxki/netz.h`), Test im Emulator: `handy/test/android.mjs`
- `models/` – aus Real-ESRGAN `realesr-general-x4v3` mit `tools/make-models.py` erzeugt
- `smoke.js` – Selbsttest, läuft bei jedem Bau auf Windows

Verwendet: Real-ESRGAN (BSD-3, siehe `models/LIZENZ-Real-ESRGAN.txt`), ncnn (BSD-3, `models/LIZENZ-ncnn.txt`), ONNX Runtime (MIT), FFmpeg (GPL-3, https://ffmpeg.org).
