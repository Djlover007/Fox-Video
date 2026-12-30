package de.foxvideo.app;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.SeekParameters;

import java.util.Collections;
import java.util.Locale;

/**
 * Film laeuft im Vollbild, links vorher, rechts nachher, Trennlinie mit dem Finger.
 * Ohne fertiges Video rechnen die Filter live mit; mit fertigem Video laufen Original und Ergebnis gleichzeitig.
 */
@OptIn(markerClass = UnstableApi.class)
final class LiveDialog extends Dialog {
    interface Done {
        void closed(double t, String err);
    }

    private static final int ORANGE = 0xFFFF7A1A;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Done done;
    private final double from;
    private final double to;
    private final boolean two;
    private final LiveEffect fx;
    private final ExoPlayer a;
    private ExoPlayer b;
    private TextureView vb;
    private final Stage stage;
    private final Line line;
    private final SeekBar bar;
    private final TextView time;
    private final ImageButton play;
    private float split = .5f;
    private int vw;
    private int vh;
    private boolean drag;
    private boolean ended;
    private String err;
    private long lastRedraw;
    private int step = 1;
    private final Runnable redraw = this::redraw;
    private int frames;

    LiveDialog(Activity act, String file, Plan plan, double t, String res, double from, double to, int w, int hh, boolean noAi, Done done) {
        super(act, android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen);
        this.done = done;
        vw = w; // mit Filtern meldet der Player die Bildgroesse nicht
        vh = hh;
        this.from = from;
        this.to = to;
        this.two = res != null && !res.isEmpty();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Context c = getContext();
        FrameLayout root = new FrameLayout(c);
        root.setBackgroundColor(Color.BLACK);
        stage = new Stage(c);
        root.addView(stage, new FrameLayout.LayoutParams(-1, -1));
        TextureView va = new TextureView(c);
        stage.addView(va);
        a = player(c, file);
        fx = two ? null : new LiveEffect(plan);
        if (two) {
            vb = new TextureView(c);
            stage.addView(vb);
            b = player(c, res);
            b.setVolume(0);
            b.setVideoTextureView(vb);
        } else {
            a.setVideoEffects(Collections.singletonList(fx));
        }
        a.setVideoTextureView(va);
        line = new Line(c);
        stage.addView(line);
        root.addView(tag(c, "Vorher"), pos(Gravity.TOP | Gravity.START));
        root.addView(tag(c, two ? "Nachher (fertig)" : noAi ? "Nachher (ohne KI)" : "Nachher"), pos(Gravity.TOP | Gravity.END));
        ImageButton x = button(c, android.R.drawable.ic_menu_close_clear_cancel, "Schließen", 0xA6000000);
        FrameLayout.LayoutParams xp = pos(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        xp.width = xp.height = dp(48);
        root.addView(x, xp);
        x.setOnClickListener(v -> dismiss());

        LinearLayout ctl = new LinearLayout(c);
        ctl.setGravity(Gravity.CENTER_VERTICAL);
        ctl.setPadding(dp(12), dp(8), dp(16), dp(8));
        ctl.setBackgroundColor(0x99000000);
        play = button(c, android.R.drawable.ic_media_pause, "Anhalten", ORANGE);
        ctl.addView(play, new LinearLayout.LayoutParams(dp(52), dp(52)));
        play.setOnClickListener(v -> toggle());
        bar = new SeekBar(c);
        bar.setMax(1000);
        bar.setProgressTintList(ColorStateList.valueOf(ORANGE));
        bar.setThumbTintList(ColorStateList.valueOf(ORANGE));
        bar.setContentDescription("Stelle im Video");
        ctl.addView(bar, new LinearLayout.LayoutParams(0, dp(52), 1));
        time = new TextView(c);
        time.setTextColor(Color.WHITE);
        time.setTextSize(13);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(-2, -2);
        tp.setMarginStart(dp(8));
        ctl.addView(time, tp);
        root.addView(ctl, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar s, int p, boolean user) {
                if (user) {
                    seek(from + (to - from) * p / 1000);
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar s) {
                drag = true;
            }

            @Override
            public void onStopTrackingTouch(SeekBar s) {
                drag = false;
            }
        });
        setContentView(root);
        double s = t < from || t > to - .5 ? from : t;
        seek(s);
        a.prepare();
        a.setPlayWhenReady(true);
        if (two) {
            b.prepare();
            b.setPlayWhenReady(true);
        }
        setOnDismissListener(d -> end());
        h.post(this::tick);
    }

    private ExoPlayer player(Context c, String uri) {
        ExoPlayer p = new ExoPlayer.Builder(c).build();
        p.setSeekParameters(SeekParameters.EXACT);
        p.setMediaItem(MediaItem.fromUri(Uri.parse(uri)));
        p.addListener(new Player.Listener() {
            @Override
            public void onVideoSizeChanged(VideoSize s) {
                if (s.width > 0 && s.height > 0 && vw <= 0) {
                    vw = Math.round(s.width * s.pixelWidthHeightRatio);
                    vh = s.height;
                    stage.requestLayout();
                }
            }

            @Override
            public void onRenderedFirstFrame() {
                frames++;
            }

            @Override
            public void onPlayerError(PlaybackException e) {
                err = "Dieses Video lässt sich auf dem Handy nicht live abspielen (" + e.getErrorCodeName() + ")";
                h.post(LiveDialog.this::dismiss);
            }
        });
        return p;
    }

    private double now() {
        return a.getCurrentPosition() / 1000.0;
    }

    private void seek(double t) {
        ended = false;
        a.seekTo((long) (t * 1000));
        if (two) {
            b.seekTo((long) (Math.max(0, t - from) * 1000));
        }
    }

    void pause() {
        a.setPlayWhenReady(false);
        if (two) {
            b.setPlayWhenReady(false);
            b.seekTo((long) (Math.max(0, now() - from) * 1000));
        }
    }

    private void toggle() {
        if (a.getPlayWhenReady() && !ended) {
            pause();
            return;
        }
        if (ended) {
            seek(from);
        }
        a.setPlayWhenReady(true);
        if (two) {
            b.setPlayWhenReady(true);
        }
    }

    private static String clock(double s) {
        int n = (int) Math.max(0, s);
        return String.format(Locale.GERMANY, "%d:%02d", n / 60, n % 60);
    }

    private void tick() {
        if (!isShowing() && ended) {
            return;
        }
        double t = now();
        if (!ended && (a.getPlaybackState() == Player.STATE_ENDED || t >= to - .03)) {
            pause();
            ended = true;
        }
        if (two && a.isPlaying()) {
            // beide Filme auf demselben Bild halten
            double d = b.getCurrentPosition() / 1000.0 + from - t;
            if (Math.abs(d) > .4) {
                b.seekTo((long) (Math.max(0, t - from) * 1000));
            } else {
                b.setPlaybackSpeed(Math.abs(d) < .02 ? 1f : (float) Math.max(.85, Math.min(1.15, 1 - d)));
            }
        }
        boolean on = a.getPlayWhenReady() && !ended;
        play.setImageResource(on ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        play.setContentDescription(on ? "Anhalten" : "Abspielen");
        if (!drag) {
            bar.setProgress((int) ((t - from) / Math.max(.1, to - from) * 1000));
        }
        time.setText(clock(t) + " / " + clock(to));
        h.postDelayed(this::tick, 150);
    }

    private void end() {
        h.removeCallbacksAndMessages(null);
        double t = now();
        a.release();
        if (b != null) {
            b.release();
        }
        done.closed(t, err);
    }

    private void split(float v) {
        split = Math.max(0, Math.min(1, v));
        if (fx != null) {
            fx.split = split;
            h.removeCallbacks(redraw);
            h.postDelayed(redraw, Math.max(0, 120 - (System.currentTimeMillis() - lastRedraw)));
        } else {
            clip();
        }
        line.invalidate();
    }

    /** Angehaltenes Bild mit der neuen Trennlinie zeichnen. Ein Sprung an exakt dieselbe Stelle wuerde ignoriert, darum 1 ms hin und her. */
    private void redraw() {
        lastRedraw = System.currentTimeMillis();
        if (!a.getPlayWhenReady() || ended) {
            a.seekTo(Math.max(0, a.getCurrentPosition() + step));
            step = -step;
        }
    }

    private void clip() {
        if (vb != null) {
            vb.setClipBounds(new Rect(Math.round(vb.getWidth() * split), 0, vb.getWidth(), vb.getHeight()));
        }
    }

    // ---------------- Aussehen ----------------
    private int dp(float v) {
        return Math.round(v * getContext().getResources().getDisplayMetrics().density);
    }

    private FrameLayout.LayoutParams pos(int g) {
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(-2, -2, g);
        p.setMargins(dp(12), dp(36), dp(12), 0);
        return p;
    }

    private TextView tag(Context c, String t) {
        TextView v = new TextView(c);
        v.setText(t);
        v.setTextColor(Color.WHITE);
        v.setTextSize(13);
        v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setPadding(dp(11), dp(5), dp(11), dp(5));
        GradientDrawable g = new GradientDrawable();
        g.setColor(0xA6000000);
        g.setCornerRadius(dp(20));
        v.setBackground(g);
        return v;
    }

    private ImageButton button(Context c, int icon, String text, int color) {
        ImageButton v = new ImageButton(c);
        v.setImageResource(icon);
        v.setColorFilter(Color.WHITE);
        v.setContentDescription(text);
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(color);
        v.setBackground(g);
        return v;
    }

    /** Legt die Videos mittig und im richtigen Seitenverhaeltnis hin. */
    private final class Stage extends ViewGroup {
        Stage(Context c) {
            super(c);
        }

        @Override
        protected void onMeasure(int ws, int hs) {
            setMeasuredDimension(MeasureSpec.getSize(ws), MeasureSpec.getSize(hs));
        }

        @Override
        protected void onLayout(boolean ch, int l, int t, int r, int bt) {
            int w = r - l;
            int g = bt - t;
            int x = vw > 0 ? vw : 16;
            int y = vh > 0 ? vh : 9;
            double f = Math.min(w / (double) x, g / (double) y);
            int cw = (int) Math.round(x * f);
            int cg = (int) Math.round(y * f);
            for (int q = 0; q < getChildCount(); q++) {
                View v = getChildAt(q);
                v.measure(MeasureSpec.makeMeasureSpec(cw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(cg, MeasureSpec.EXACTLY));
                v.layout((w - cw) / 2, (g - cg) / 2, (w - cw) / 2 + cw, (g - cg) / 2 + cg);
            }
            clip();
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            if (e.getAction() == MotionEvent.ACTION_DOWN || e.getAction() == MotionEvent.ACTION_MOVE) {
                split((e.getX() - line.getLeft()) / Math.max(1, line.getWidth()));
            }
            return true;
        }
    }

    private final class Line extends View {
        private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

        Line(Context c) {
            super(c);
        }

        @Override
        protected void onDraw(Canvas k) {
            float x = getWidth() * split;
            float y = getHeight() / 2f;
            p.setColor(Color.WHITE);
            p.setStyle(Paint.Style.FILL);
            k.drawRect(x - dp(1), 0, x + dp(1), getHeight(), p);
            float m = Math.max(dp(20), Math.min(getWidth() - dp(20), x));
            k.drawCircle(m, y, dp(20), p);
            p.setColor(0xFF17130F);
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(dp(2));
            for (int s = -1; s <= 1; s += 2) {
                k.drawLine(m + s * dp(5), y - dp(5), m + s * dp(10), y, p);
                k.drawLine(m + s * dp(10), y, m + s * dp(5), y + dp(5), p);
            }
        }
    }
}
