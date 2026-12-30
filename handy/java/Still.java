package de.foxvideo.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.opengl.EGL14;
import android.opengl.EGLConfig;
import android.opengl.EGLContext;
import android.opengl.EGLDisplay;
import android.opengl.EGLSurface;
import android.opengl.GLES20;
import android.opengl.GLUtils;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;

/** Ein Bild vorher/nachher fuer die Vorschau, mit derselben Rechnung wie beim ganzen Video. */
final class Still {
    private static String lastKey = "";
    private static ByteBuffer last;

    static boolean make(Context ctx, Bitmap bm, Plan plan, File before, File after, String key) throws Exception {
        plan.sizes(bm.getWidth(), bm.getHeight());
        EGLDisplay d = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY);
        int[] v = new int[2];
        EGL14.eglInitialize(d, v, 0, v, 1);
        EGLConfig[] cf = new EGLConfig[1];
        EGL14.eglChooseConfig(d, new int[] {EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_NONE}, 0, cf, 0, 1, v, 0);
        EGLContext c = EGL14.eglCreateContext(d, cf[0], EGL14.EGL_NO_CONTEXT, new int[] {EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE}, 0);
        EGLSurface s = EGL14.eglCreatePbufferSurface(d, cf[0], new int[] {EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE}, 0);
        if (!EGL14.eglMakeCurrent(d, s, s, c)) {
            throw new IllegalStateException("Grafik startet nicht");
        }
        Fx fx = new Fx(ctx, plan, false);
        try {
            int t = Fx.texture();
            GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bm, 0);
            int[] o = fx.target(4, plan.outW, plan.outH);
            fx.plain(t, bm.getWidth(), bm.getHeight(), o[1]);
            save(o[1], plan, before);
            String k = key + '|' + plan.level() + plan.noise + plan.scale + '|' + plan.iw + 'x' + plan.ih + '|' + plan.ki;
            if (plan.useAi() && k.equals(lastKey)) {
                fx.ready = last;
            }
            if (!fx.run(t, bm.getWidth(), bm.getHeight(), o[1], false)) {
                return false;
            }
            if (plan.useAi()) {
                last = fx.aiResult();
                lastKey = k;
            }
            save(o[1], plan, after);
            return true;
        } finally {
            fx.release();
            EGL14.eglMakeCurrent(d, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT);
            EGL14.eglDestroySurface(d, s);
            EGL14.eglDestroyContext(d, c);
        }
    }

    private static void save(int fbo, Plan p, File f) throws Exception {
        ByteBuffer b = ByteBuffer.allocateDirect(p.outW * p.outH * 4);
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fbo);
        GLES20.glPixelStorei(GLES20.GL_PACK_ALIGNMENT, 1);
        GLES20.glReadPixels(0, 0, p.outW, p.outH, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, b);
        b.position(0);
        Bitmap m = Bitmap.createBitmap(p.outW, p.outH, Bitmap.Config.ARGB_8888);
        m.copyPixelsFromBuffer(b);
        try (FileOutputStream o = new FileOutputStream(f)) {
            m.compress(Bitmap.CompressFormat.JPEG, 93, o);
        }
        m.recycle();
    }

    private Still() { }
}
