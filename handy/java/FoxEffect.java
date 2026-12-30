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

/** Haengt Fx in die Videoverarbeitung von Media3 ein. */
@OptIn(markerClass = UnstableApi.class)
final class FoxEffect implements GlEffect {
    interface Tick {
        void frame(long us);
    }

    private final Plan plan;
    private final Tick tick;

    FoxEffect(Plan plan, Tick tick) {
        this.plan = plan;
        this.tick = tick;
    }

    @Override
    public GlShaderProgram toGlShaderProgram(Context context, boolean useHdr) {
        return new Program(context, plan, tick);
    }

    private static final class Program extends BaseGlShaderProgram {
        private final Plan plan;
        private final Tick tick;
        private final Fx fx;
        private int w;
        private int h;

        Program(Context c, Plan plan, Tick tick) {
            super(false, 1);
            this.plan = plan;
            this.tick = tick;
            this.fx = new Fx(c, plan, true);
        }

        @Override
        public Size configure(int inputWidth, int inputHeight) {
            w = inputWidth;
            h = inputHeight;
            plan.sizes(w, h);
            return new Size(plan.outW, plan.outH);
        }

        @Override
        public void drawFrame(int inputTexId, long presentationTimeUs) throws VideoFrameProcessingException {
            try {
                int[] fbo = new int[1];
                GLES20.glGetIntegerv(GLES20.GL_FRAMEBUFFER_BINDING, fbo, 0);
                fx.run(inputTexId, w, h, fbo[0], true);
                tick.frame(presentationTimeUs);
            } catch (RuntimeException e) {
                throw new VideoFrameProcessingException(e, presentationTimeUs);
            }
        }

        @Override
        public void release() throws VideoFrameProcessingException {
            super.release();
            fx.release();
        }
    }
}
