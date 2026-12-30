package de.foxvideo.app;

import android.content.Context;
import android.opengl.GLES20;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/**
 * Rechnet ein Bild auf dem Grafikchip: entrauschen, KI, vergroessern, schaerfen, Licht und Farben.
 * Wird fuer die Vorschau und fuer das ganze Video benutzt. Alle Aufrufe im selben GL-Thread.
 */
final class Fx {
    private static final String VS = "attribute vec2 p; varying vec2 v; uniform float flip;\n"
        + "void main(){ v = p * 0.5 + 0.5; if (flip > 0.5) v.y = 1.0 - v.y; gl_Position = vec4(p, 0.0, 1.0); }";
    private static final String HEAD = "precision highp float; varying vec2 v; uniform sampler2D t; uniform vec2 px;\n";
    private static final String L = "float l(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }\n";
    // Rauschen: kantenerhaltend glaetten, dazu mit dem vorigen Bild mischen, wo sich nichts bewegt
    private static final String F_NOISE = HEAD + "uniform sampler2D hist; uniform float s; uniform float keep;\n" + L
        + "void main(){ vec3 c = texture2D(t, v).rgb; vec3 a = vec3(0.0); float w = 0.0; vec3 m = vec3(0.0);\n"
        + " for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 o = vec2(float(x), float(y)); vec3 q = texture2D(t, v + o * px).rgb; vec3 d = q - c;\n"
        + "  float g = exp(-dot(o, o) / 5.0 - dot(d, d) / (s * s)); a += q * g; w += g; m += q; }\n"
        + " vec3 r = a / w; vec3 h = texture2D(hist, v).rgb; float df = abs(l(m / 25.0) - l(h)) + 0.5 * length(m / 25.0 - h) * 0.577;\n"
        + " gl_FragColor = vec4(mix(r, h, keep * (1.0 - smoothstep(0.02, 0.07, df))), 1.0); }";
    // Verkleinern: 4x4 Stellen mitteln
    private static final String F_BOX = HEAD + "uniform vec2 step2;\n"
        + "void main(){ vec3 a = vec3(0.0); for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) a += texture2D(t, v + (vec2(float(x), float(y)) - 1.5) * 0.25 * step2).rgb; gl_FragColor = vec4(a / 16.0, 1.0); }";
    // Vergroessern: bikubisch (Catmull-Rom)
    private static final String F_CUBIC = HEAD
        + "void main(){ vec2 p = v / px - 0.5; vec2 f = fract(p); vec2 b = floor(p) + 0.5;\n"
        + " vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f); vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)); vec2 w3 = f * f * (-0.5 + 0.5 * f);\n"
        + " vec2 w12 = w1 + w2; vec2 t12 = (b + w2 / w12) * px; vec2 t0 = (b - 1.0) * px; vec2 t3 = (b + 2.0) * px;\n"
        + " vec3 c = texture2D(t, vec2(t0.x, t0.y)).rgb * w0.x * w0.y + texture2D(t, vec2(t12.x, t0.y)).rgb * w12.x * w0.y + texture2D(t, vec2(t3.x, t0.y)).rgb * w3.x * w0.y\n"
        + "  + texture2D(t, vec2(t0.x, t12.y)).rgb * w0.x * w12.y + texture2D(t, vec2(t12.x, t12.y)).rgb * w12.x * w12.y + texture2D(t, vec2(t3.x, t12.y)).rgb * w3.x * w12.y\n"
        + "  + texture2D(t, vec2(t0.x, t3.y)).rgb * w0.x * w3.y + texture2D(t, vec2(t12.x, t3.y)).rgb * w12.x * w3.y + texture2D(t, vec2(t3.x, t3.y)).rgb * w3.x * w3.y;\n"
        + " gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }";
    // Schaerfen, dann Helligkeit, Kontrast, Farben
    private static final String F_LOOK = HEAD + "uniform float sh; uniform float gam; uniform float con; uniform float sat;\n" + L
        + "void main(){ vec3 c = texture2D(t, v).rgb; vec3 n = texture2D(t, v + vec2(0.0, px.y)).rgb; vec3 s = texture2D(t, v - vec2(0.0, px.y)).rgb; vec3 e = texture2D(t, v + vec2(px.x, 0.0)).rgb; vec3 w = texture2D(t, v - vec2(px.x, 0.0)).rgb;\n"
        + " float y = l(c); float ln = l(n); float ls = l(s); float le = l(e); float lw = l(w); float lo = min(y, min(min(ln, ls), min(le, lw))); float hi = max(y, max(max(ln, ls), max(le, lw)));\n"
        + " float k = y + sh * (y - (ln + ls + le + lw) * 0.25); float r = (hi - lo) * 0.25; c += clamp(k, lo - r, hi + r) - y;\n"
        + " c = pow(clamp(c, 0.0, 1.0), vec3(gam)); c = (c - 0.5) * con + 0.5; c = mix(vec3(l(c)), c, sat); gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }";

    private static final String F_SPLIT = HEAD + "uniform sampler2D hist; uniform float s;\n"
        + "void main(){ gl_FragColor = v.x < s ? texture2D(t, v) : texture2D(hist, v); }";
    private int pSplit;

    private final Context ctx;
    private final Plan plan;
    private final boolean flipAi;
    private final FloatBuffer quad;
    private int pNoise;
    private int pBox;
    private int pCubic;
    private int pLook;
    private final int[][] tex = new int[7][]; // {Textur, FBO, b, h}
    private int hist = -1;
    private int cur;
    private int aiTex;
    private ByteBuffer in;
    private ByteBuffer out;
    /** Vorschau: KI-Ergebnis wiederverwenden, wenn sich nur Licht oder Farben aendern. */
    ByteBuffer ready;

    /** flip: Bilder stehen in der Textur auf dem Kopf (so liefert Media3 sie). */
    Fx(Context ctx, Plan plan, boolean flip) {
        this.ctx = ctx;
        this.plan = plan;
        this.flipAi = flip;
        quad = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer();
        quad.put(new float[] {-1, -1, 1, -1, -1, 1, 1, 1}).position(0);
    }

    static int program(String fs) {
        int p = GLES20.glCreateProgram();
        for (int q = 0; q < 2; q++) {
            int s = GLES20.glCreateShader(q == 0 ? GLES20.GL_VERTEX_SHADER : GLES20.GL_FRAGMENT_SHADER);
            GLES20.glShaderSource(s, q == 0 ? VS : fs);
            GLES20.glCompileShader(s);
            int[] ok = new int[1];
            GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
            if (ok[0] == 0) {
                throw new IllegalStateException("Grafik: " + GLES20.glGetShaderInfoLog(s));
            }
            GLES20.glAttachShader(p, s);
            GLES20.glDeleteShader(s);
        }
        GLES20.glBindAttribLocation(p, 0, "p");
        GLES20.glLinkProgram(p);
        return p;
    }

    static int texture() {
        int[] t = new int[1];
        GLES20.glGenTextures(1, t, 0);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, t[0]);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        return t[0];
    }

    /** Zwischenbild n in der passenden Groesse. */
    int[] target(int n, int w, int h) {
        if (tex[n] != null && (tex[n][2] != w || tex[n][3] != h)) {
            drop(n);
        }
        if (tex[n] == null) {
            int t = texture();
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null);
            int[] f = new int[1];
            GLES20.glGenFramebuffers(1, f, 0);
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, f[0]);
            GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, t, 0);
            int st = GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER);
            if (st != GLES20.GL_FRAMEBUFFER_COMPLETE) {
                throw new IllegalStateException("Grafik: Bild " + w + "x" + h + " geht nicht (" + st + ")");
            }
            tex[n] = new int[] {t, f[0], w, h};
        }
        return tex[n];
    }

    private void drop(int n) {
        if (tex[n] != null) {
            GLES20.glDeleteTextures(1, tex[n], 0);
            GLES20.glDeleteFramebuffers(1, tex[n], 1);
            tex[n] = null;
        }
    }

    private void set(int p, String n, float... x) {
        int u = GLES20.glGetUniformLocation(p, n);
        if (x.length == 1) {
            GLES20.glUniform1f(u, x[0]);
        } else {
            GLES20.glUniform2f(u, x[0], x[1]);
        }
    }

    private void begin(int p, int src, int sw, int sh, int fbo, int w, int h, boolean flip) {
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo);
        GLES20.glViewport(0, 0, w, h);
        GLES20.glUseProgram(p);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, src);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(p, "t"), 0);
        set(p, "px", 1f / sw, 1f / sh);
        set(p, "flip", flip ? 1f : 0f);
    }

    private void draw() {
        GLES20.glDisable(GLES20.GL_BLEND);
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0);
        GLES20.glEnableVertexAttribArray(0);
        GLES20.glVertexAttribPointer(0, 2, GLES20.GL_FLOAT, false, 0, quad);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        GLES20.glDisableVertexAttribArray(0);
    }

    /** Bild src (w x h) verbessern und nach fbo (plan.outW x plan.outH) zeichnen. false = abgebrochen. */
    boolean run(int src, int w, int h, int fbo, boolean video) {
        if (pLook == 0) {
            pNoise = program(F_NOISE);
            if (pBox == 0) {
                pBox = program(F_BOX);
            }
            pCubic = program(F_CUBIC);
            pLook = program(F_LOOK);
        }
        int sw = w;
        int sh = h;
        if (plan.noise > 0) {
            cur = 1 - cur;
            int[] a = target(cur, w, h);
            int[] b = target(1 - cur, w, h);
            boolean old = video && hist >= 0;
            begin(pNoise, src, w, h, a[1], w, h, false);
            GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, old ? b[0] : src);
            GLES20.glUniform1i(GLES20.glGetUniformLocation(pNoise, "hist"), 1);
            set(pNoise, "s", new float[] {0, .06f, .12f, .2f}[plan.noise]);
            set(pNoise, "keep", old ? new float[] {0, .35f, .55f, .7f}[plan.noise] : 0f);
            draw();
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
            hist = cur;
            src = a[0];
        }
        boolean flipped = false;
        if (plan.useAi()) {
            int iw = plan.iw;
            int ih = plan.ih;
            int s = plan.scale;
            if (ready == null) {
                int[] a = target(2, iw, ih);
                begin(pBox, src, w, h, a[1], iw, ih, flipAi);
                set(pBox, "step2", 1f / iw, 1f / ih);
                draw();
                if (in == null) {
                    in = ByteBuffer.allocateDirect(iw * ih * 4);
                    out = ByteBuffer.allocateDirect(iw * ih * 4 * s * s);
                }
                GLES20.glPixelStorei(GLES20.GL_PACK_ALIGNMENT, 1);
                in.position(0);
                GLES20.glReadPixels(0, 0, iw, ih, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, in);
                in.position(0);
                if (!Ki.frame(ctx, in, iw, ih, out, plan.level(), s, plan.ki / 100f)) {
                    return false;
                }
            } else {
                out = ready;
            }
            boolean neu = aiTex == 0;
            if (neu) {
                aiTex = texture();
            }
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, aiTex);
            GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1);
            out.position(0);
            sw = iw * s;
            sh = ih * s;
            if (neu) {
                GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, sw, sh, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, out);
            } else {
                GLES20.glTexSubImage2D(GLES20.GL_TEXTURE_2D, 0, 0, 0, sw, sh, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, out);
            }
            src = aiTex;
            flipped = flipAi;
        }
        int[] b = target(3, plan.outW, plan.outH);
        boolean down = plan.outW < sw;
        begin(down ? pBox : pCubic, src, sw, sh, b[1], plan.outW, plan.outH, flipped);
        if (down) {
            set(pBox, "step2", 1f / plan.outW, 1f / plan.outH);
        }
        draw();
        begin(pLook, b[0], plan.outW, plan.outH, fbo, plan.outW, plan.outH, false);
        set(pLook, "sh", plan.sharp / 100f * 1.6f);
        set(pLook, "gam", (float) Math.pow(2, -plan.bright / 100.0));
        set(pLook, "con", 1f + plan.contrast / 200f);
        set(pLook, "sat", plan.sat < 0 ? 1f + plan.sat / 100f : 1f + plan.sat / 100f * .9f);
        draw();
        int e = GLES20.glGetError();
        if (e != 0) {
            throw new IllegalStateException("Grafikfehler " + e);
        }
        return true;
    }

    /** Nur vergroessern, fuer das Vorher-Bild. */
    void plain(int src, int w, int h, int fbo) {
        int p = program(F_CUBIC);
        begin(p, src, w, h, fbo, plan.outW, plan.outH, false);
        draw();
        GLES20.glDeleteProgram(p);
    }

    /** Laufender Film: links von split das Original, rechts das Ergebnis. */
    void live(int src, int w, int h, int fbo, float split, boolean video) {
        if (pSplit == 0) {
            pSplit = program(F_SPLIT);
        }
        if (Math.min(w, h) > Math.min(plan.outW, plan.outH)) { // sehr grosse Filme erst verkleinern, sonst ruckelt es
            if (pBox == 0) {
                pBox = program(F_BOX);
            }
            int[] k = target(6, plan.outW, plan.outH);
            begin(pBox, src, w, h, k[1], plan.outW, plan.outH, false);
            set(pBox, "step2", 1f / plan.outW, 1f / plan.outH);
            draw();
            src = k[0];
            w = plan.outW;
            h = plan.outH;
        }
        int[] b = target(4, plan.outW, plan.outH);
        run(src, w, h, b[1], video);
        int[] a = target(5, plan.outW, plan.outH);
        begin(pCubic, src, w, h, a[1], plan.outW, plan.outH, false);
        draw();
        begin(pSplit, a[0], plan.outW, plan.outH, fbo, plan.outW, plan.outH, false);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, b[0]);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(pSplit, "hist"), 1);
        set(pSplit, "s", split);
        draw();
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
    }

    ByteBuffer aiResult() {
        return plan.useAi() ? out : null;
    }

    void release() {
        for (int q = 0; q < tex.length; q++) {
            drop(q);
        }
        if (aiTex != 0) {
            GLES20.glDeleteTextures(1, new int[] {aiTex}, 0);
        }
        if (pLook != 0) {
            for (int p : new int[] {pNoise, pBox, pCubic, pLook}) {
                GLES20.glDeleteProgram(p);
            }
        }
        if (pSplit != 0) {
            GLES20.glDeleteProgram(pSplit);
        }
        in = null;
        out = null;
    }
}
