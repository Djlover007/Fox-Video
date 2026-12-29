# Fox Video

Windows-App, die Videos verbessert: schärfer und größer per KI, Rauschen und Klötzchen weg, Licht und Farben besser. Design by Mr.Fox

Installer: unter **Releases** die Datei `FoxVideo-Setup.exe` laden. Alles läuft auf dem eigenen PC.

- `video.js` – Verarbeitung (ffmpeg liest → KI rechnet → ffmpeg schreibt)
- `worker.js` – Rechenprozess, `kiclient.js` + `ki.js` – KI in eigenem Prozess, fängt Aussetzer der Grafikkarte ab
- `foxki/` – KI über Vulkan (C++, ncnn), danach DirectML, zuletzt Prozessor
- `main.js` – Fenster, `index.html` – Oberfläche
- `models/` – aus Real-ESRGAN `realesr-general-x4v3` mit `tools/make-models.py` erzeugt
- `smoke.js` – Selbsttest, läuft bei jedem Bau auf Windows

Verwendet: Real-ESRGAN (BSD-3, siehe `models/LIZENZ-Real-ESRGAN.txt`), ncnn (BSD-3, `models/LIZENZ-ncnn.txt`), ONNX Runtime (MIT), FFmpeg (GPL-3, https://ffmpeg.org).
