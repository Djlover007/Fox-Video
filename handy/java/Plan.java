package de.foxvideo.app;

import com.getcapacitor.JSObject;

/** Einstellungen aus der Oberflaeche und daraus berechnete Bildgroessen. */
final class Plan {
    String size = "orig";
    String ai = "aus";
    int ki = 85;
    int noise = 2;
    int sharp = 20;
    int bright;
    int contrast;
    int sat;

    int outW;
    int outH;
    int iw;
    int ih;
    int scale = 2;

    static Plan of(JSObject o) {
        Plan p = new Plan();
        p.size = o.optString("size", "orig");
        p.ai = o.optString("ai", "aus");
        p.ki = clamp(o.optInt("ki", 85), 0, 100);
        p.noise = clamp(o.optInt("noise", 2), 0, 3);
        p.sharp = clamp(o.optInt("sharp", 20), 0, 100);
        p.bright = clamp(o.optInt("bright", 0), -100, 100);
        p.contrast = clamp(o.optInt("contrast", 0), -100, 100);
        p.sat = clamp(o.optInt("sat", 0), -100, 100);
        return p;
    }

    static int clamp(int v, int a, int b) {
        return Math.max(a, Math.min(b, v));
    }

    private static int even(double v) {
        return Math.max(2, (int) Math.round(v / 2) * 2);
    }

    boolean useAi() {
        return !"aus".equals(ai);
    }

    String level() {
        return noise == 3 ? "stark" : noise == 2 ? "mittel" : "wenig";
    }

    /** Fuer die laufende Vorschau: nicht groesser als noetig. */
    void limit(int s) {
        double f = s / (double) Math.min(outW, outH);
        if (f < 1) {
            outW = even(outW * f);
            outH = even(outH * f);
        }
    }

    /** w x h: Bild, wie man es sieht (schon gedreht). */
    void sizes(int w, int h) {
        int s = Math.min(w, h);
        int want = s;
        try {
            want = Math.max(s, Integer.parseInt(size));
        } catch (NumberFormatException e) {
            // Original
        }
        double f = want / (double) s;
        outW = even(w * f);
        outH = even(h * f);
        int t = Math.min(outW, outH);
        int in = "beste".equals(ai) ? Math.min(s, 720) : Math.min(s, Math.max(240, Math.min(t / 2, 480)));
        double g = in / (double) s;
        iw = even(w * g);
        ih = even(h * g);
        scale = t <= Math.min(iw, ih) * 2 + 2 ? 2 : 4;
    }
}
