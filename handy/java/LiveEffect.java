package de.foxvideo.app;

import android.content.Context;
import android.opengl.GLES20;

import androidx.annotation.OptIn;
import androidx.media3.common.VideoFrameProcessingException;
import androidx.media3.common.util.Size;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.BaseGlShaderProgram;
import androidx.media3.effect.GlEffect;
import androidx.media3.effect.GlShaderProgram;

/** Filter beim Abspielen: links von der Trennlinie das Original, rechts das Ergebnis. */
@OptIn(markerClass = UnstableApi.class)
final class LiveEffect implements GlEffect {
    volatile float split = .5f;
    private final Plan plan;

    LiveEffect(Plan plan) {
        this.plan = plan;
        plan.ai = "aus";
    }

    @Override
    public GlShaderProgram toGlShaderProgram(Context context, boolean useHdr) {
        return new BaseGlShaderProgram(false, 1) {
            private final Fx fx = new Fx(context, plan, true);
            private int w;
            private int h;
            private long last = -1;

            @Override
            public Size configure(int inputWidth, int inputHeight) {
                w = inputWidth;
                h = inputHeight;
                plan.sizes(w, h);
                plan.limit(1080);
                return new Size(plan.outW, plan.outH);
            }

            @Override
            public void drawFrame(int tex, long us) throws VideoFrameProcessingException {
                try {
                    int[] fbo = new int[1];
                    GLES20.glGetIntegerv(GLES20.GL_FRAMEBUFFER_BINDING, fbo, 0);
                    // nach einem Sprung nicht mit dem alten Bild mischen
                    fx.live(tex, w, h, fbo[0], split, us > last && us - last < 200000);
                    last = us;
                } catch (RuntimeException e) {
                    throw new VideoFrameProcessingException(e, us);
                }
            }

            @Override
            public void release() throws VideoFrameProcessingException {
                super.release();
                fx.release();
            }
        };
    }
}
