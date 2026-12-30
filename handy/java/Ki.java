package de.foxvideo.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;

import java.nio.ByteBuffer;
import java.util.Locale;

/** KI auf dem Handy: ueber den Grafikchip (Vulkan) oder den Prozessor, je nachdem was schneller und stabil ist. */
final class Ki {
    static { System.loadLibrary("foxki"); }

    static native int gpus();
    static native String gpuName();
    static native void stop(boolean on);
    private static native long open(AssetManager am, String bin, int scale, float ki, boolean vk);
    private static native void close(long h);
    private static native int run(long h, ByteBuffer in, int w, int h2, ByteBuffer out, int maxPx);

    static final class Info {
        boolean vk;
        double rate;
        String name = "";
        String log = "";
    }

    private static Info info;
    private static long net;
    private static String key = "";

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("ki", Context.MODE_PRIVATE);
    }

    /** Einmal testen, danach gemerkt. Stuerzt der Grafiktreiber die App ab, wird er beim naechsten Start uebersprungen. */
    static synchronized Info init(Context c) {
        if (info != null) {
            return info;
        }
        SharedPreferences p = prefs(c);
        if (p.getBoolean("vkTest", false)) {
            p.edit().putBoolean("vkBad", true).putBoolean("vkTest", false).commit();
        }
        if (p.getBoolean("vkRun", false)) {
            int n = p.getInt("vkCrash", 0) + 1;
            p.edit().putInt("vkCrash", n).putBoolean("vkRun", false).putBoolean("vkBad", p.getBoolean("vkBad", false) || n >= 2).commit();
        }
        Info i = new Info();
        boolean bad = p.getBoolean("vkBad", false);
        if (p.getFloat("rate", 0) > 0 && !(bad && p.getBoolean("vk", false))) {
            i.vk = p.getBoolean("vk", false);
            i.rate = p.getFloat("rate", 0);
            i.name = p.getString("name", "");
            i.log = p.getString("log", "");
            info = i;
            return i;
        }
        StringBuilder log = new StringBuilder();
        double cpu = 0;
        double gpu = 0;
        try {
            cpu = test(c, false);
            log.append(String.format(Locale.US, "Prozessor %.0f", cpu));
        } catch (Throwable e) {
            log.append("Prozessor: ").append(e.getMessage());
        }
        if (bad) {
            log.append(" · Grafikchip gesperrt");
        } else {
            p.edit().putBoolean("vkTest", true).commit();
            try {
                if (gpus() > 0) {
                    i.name = gpuName();
                    gpu = test(c, true);
                    log.append(String.format(Locale.US, " · %s %.0f", i.name, gpu));
                } else {
                    log.append(" · kein Vulkan");
                }
            } catch (Throwable e) {
                log.append(" · Grafikchip: ").append(e.getMessage());
            }
            p.edit().putBoolean("vkTest", false).commit();
        }
        i.vk = gpu > cpu;
        i.rate = Math.max(cpu, gpu);
        i.log = log.toString();
        p.edit().putBoolean("vk", i.vk).putFloat("rate", (float) i.rate).putString("name", i.name).putString("log", i.log).commit();
        info = i;
        free();
        return i;
    }

    static synchronized void reset(Context c) {
        free();
        prefs(c).edit().clear().commit();
        info = null;
    }

    static void running(Context c, boolean on) {
        if (info != null && info.vk) {
            prefs(c).edit().putBoolean("vkRun", on).commit();
        }
    }

    /** Merkt sich, dass der Grafikchip Fehler macht, und nimmt ab jetzt den Prozessor. */
    private static void block(Context c) {
        prefs(c).edit().putBoolean("vkBad", true).putBoolean("vkRun", false).remove("rate").commit();
        info = null;
        free();
        init(c);
    }

    private static double test(Context c, boolean vk) {
        int w = 240;
        int h = 136;
        ByteBuffer in = ByteBuffer.allocateDirect(w * h * 4);
        for (int q = 0; q < w * h * 4; q++) {
            in.put(q, (byte) 90);
        }
        ByteBuffer out = ByteBuffer.allocateDirect(w * h * 16);
        long n = open(c.getAssets(), "ki/mittel.bin", 2, 1f, vk);
        if (n == 0) {
            throw new IllegalStateException("startet nicht");
        }
        try {
            stop(false);
            one(n, in, w, h, out);
            long sum = 0;
            int cnt = 0;
            for (int q = 0; q < w * h * 16; q += 1000) {
                sum += out.get(q) & 255;
                cnt++;
            }
            if (Math.abs(sum / (double) cnt - 90) > 12) {
                throw new IllegalStateException("falsches Ergebnis " + sum / cnt);
            }
            long t = System.nanoTime();
            int k = 0;
            do {
                one(n, in, w, h, out);
                k++;
            } while (System.nanoTime() - t < 1200000000L);
            return w * h * (double) k / ((System.nanoTime() - t) / 1e9);
        } finally {
            close(n);
        }
    }

    private static void one(long n, ByteBuffer in, int w, int h, ByteBuffer out) {
        int r = run(n, in, w, h, out, 1000000);
        if (r != 0) {
            throw new IllegalStateException("Fehler " + r);
        }
    }

    /** Ein Bild verbessern. false = abgebrochen. */
    static synchronized boolean frame(Context c, ByteBuffer in, int w, int h, ByteBuffer out, String level, int scale, float ki) {
        for (;;) {
            Info i = init(c);
            String k = level + scale + ki + i.vk;
            if (net == 0 || !k.equals(key)) {
                free();
                net = open(c.getAssets(), "ki/" + level + ".bin", scale, ki, i.vk);
                key = k;
            }
            // Grafikchip: kurze Haeppchen, damit das Handy bedienbar bleibt
            int max = i.vk ? (int) Math.max(20000, Math.min(300000, i.rate * 0.08)) : 150000;
            int r = net == 0 ? -1 : run(net, in, w, h, out, max);
            if (r == 0 || r == 1) {
                return r == 0;
            }
            if (!i.vk) {
                throw new IllegalStateException("Die KI konnte das Bild nicht berechnen (" + r + ")");
            }
            block(c);
        }
    }

    static synchronized void free() {
        if (net != 0) {
            close(net);
        }
        net = 0;
        key = "";
    }

    private Ki() { }
}
