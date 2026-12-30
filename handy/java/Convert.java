package de.foxvideo.app;

import android.content.Context;
import android.net.Uri;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Wandelt Videos, die Android nicht lesen kann (MPG, WMV, FLV, VOB, DivX ...), mit dem mitgelieferten FFmpeg in ein lesbares MP4 um. */
final class Convert {
    interface Tell {
        void pct(int p);
    }

    private static volatile Process proc;
    private static volatile String busy = "";
    private static volatile boolean stopped;
    private static int no;

    /** Laufende Umwandlung dieses Videos abbrechen. */
    static void cancel(String src) {
        if (busy.equals(src)) {
            stopped = true;
            Process p = proc;
            if (p != null) {
                p.destroy();
            }
        }
    }

    static File run(Context c, String src, long size, Tell tell) throws Exception {
        busy = src;
        stopped = false;
        File in = new File(c.getCacheDir(), "fx-ein" + ++no);
        File out = new File(c.getCacheDir(), "fx-um" + no + ".mp4");
        boolean ok = false;
        try {
            long free = c.getCacheDir().getUsableSpace();
            if (size > 0 && free < size * 3 + 200000000L) {
                throw new IllegalStateException("Zu wenig freier Speicher zum Umwandeln. Es fehlen etwa " + (size * 3 + 200000000L - free) / 1000000 + " MB.");
            }
            long got = 0;
            int last = -1;
            try (InputStream i = c.getContentResolver().openInputStream(Uri.parse(src)); FileOutputStream o = new FileOutputStream(in)) {
                byte[] b = new byte[262144];
                for (int n; (n = i.read(b)) > 0;) {
                    if (stopped) {
                        throw new IllegalStateException("§Abgebrochen");
                    }
                    o.write(b, 0, n);
                    got += n;
                    int p = size > 0 ? (int) Math.min(10, got * 10 / size) : 0;
                    if (p != last) {
                        last = p;
                        tell.pct(p);
                    }
                }
            }
            String mx = matrix(c, in);
            String norm = mx.endsWith("bt709") ? "bt709" : "smpte170m"; // auch in die Datei schreiben
            Process p = new ProcessBuilder(c.getApplicationInfo().nativeLibraryDir + "/libffmpeg.so", "-hide_banner", "-nostdin", "-progress", "pipe:1", "-nostats", "-y",
                "-fflags", "+genpts", "-i", in.getPath(), "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "0",
                "-vf", "bwdif=mode=send_frame:deint=interlaced,scale=trunc(iw*sar/2)*2:trunc(ih/2)*2:flags=lanczos+accurate_rnd+full_chroma_int" + mx + ":out_range=tv,setsar=1,format=yuv420p,setparams=range=tv:colorspace=" + norm + ":color_primaries=" + (norm.equals("bt709") ? norm : "bt470bg") + ":color_trc=" + norm,
                "-c:v", "mpeg4", "-q:v", "2", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-movflags", "+faststart", "-f", "mp4", out.getPath()).redirectErrorStream(true).start();
            proc = p;
            if (stopped) {
                p.destroy();
            }
            double dur = 0;
            StringBuilder log = new StringBuilder();
            Pattern d = Pattern.compile("Duration: (\\d+):(\\d+):([\\d.]+)");
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
                for (String l; (l = r.readLine()) != null;) {
                    Matcher m = d.matcher(l);
                    if (dur == 0 && m.find()) {
                        dur = Integer.parseInt(m.group(1)) * 3600 + Integer.parseInt(m.group(2)) * 60 + Double.parseDouble(m.group(3));
                    } else if (l.startsWith("out_time_us=") && dur > 0) {
                        try {
                            int q = 10 + (int) Math.min(89, Long.parseLong(l.substring(12).trim()) / 1e6 / dur * 89);
                            if (q != last) {
                                last = q;
                                tell.pct(q);
                            }
                        } catch (NumberFormatException e) {
                            // noch keine Zeit bekannt
                        }
                    } else if (l.matches(".*(Error|Invalid|could not|No space|does not contain|matches no).*")) {
                        log.append(l.length() > 160 ? l.substring(0, 160) : l).append(' ');
                    }
                }
            } catch (java.io.IOException e) {
                if (!stopped) {
                    throw e;
                }
            }
            p.waitFor(10, TimeUnit.SECONDS);
            if (stopped) {
                throw new IllegalStateException("§Abgebrochen");
            }
            if (p.exitValue() != 0 || out.length() < 1000) {
                String s = log.toString();
                throw new IllegalStateException(s.contains("No space") ? "Der Speicher ist voll."
                    : "Diese Datei ist kaputt, geschützt oder kein Video." + (s.isEmpty() ? " (Code " + p.exitValue() + ")" : " (" + s.substring(0, Math.min(160, s.length())).trim() + ")"));
            }
            ok = true;
            return out;
        } finally {
            in.delete();
            if (!ok) {
                out.delete();
            }
            proc = null;
            busy = "";
        }
    }

    /** Farbnorm so waehlen, wie Android sie bei dieser Bildgroesse annimmt, sonst werden Farben falsch. */
    private static String matrix(Context c, File in) throws Exception {
        Process p = new ProcessBuilder(c.getApplicationInfo().nativeLibraryDir + "/libffmpeg.so", "-hide_banner", "-nostdin", "-i", in.getPath()).redirectErrorStream(true).start();
        Matcher m = null;
        String line = "";
        Pattern d = Pattern.compile(" (\\d{2,5})x(\\d{2,5})(?: \\[SAR (\\d+):(\\d+))?");
        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream()))) {
            for (String l; (l = r.readLine()) != null;) {
                if (m == null && l.contains("Video:")) {
                    Matcher x = d.matcher(l);
                    if (x.find()) {
                        m = x;
                        line = l;
                    }
                }
            }
        }
        if (m == null) {
            return "";
        }
        int w = Integer.parseInt(m.group(1));
        int h = Integer.parseInt(m.group(2));
        double sar = m.group(3) == null || "0".equals(m.group(3)) || "0".equals(m.group(4)) ? 1 : Double.parseDouble(m.group(3)) / Double.parseDouble(m.group(4));
        boolean known = line.matches(".*(bt709|bt470bg|smpte170m|bt2020).*");
        return (known ? "" : ":in_color_matrix=" + (h >= 720 ? "bt709" : "bt601")) + ":out_color_matrix=" + (w * sar <= 721 && h <= 576 ? "bt601" : "bt709");
    }

    private Convert() { }
}
