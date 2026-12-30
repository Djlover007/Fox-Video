package de.foxvideo.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import androidx.activity.result.ActivityResult;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(name = "FoxVideo", permissions = {
    @Permission(alias = "note", strings = {"android.permission.POST_NOTIFICATIONS"}),
    @Permission(alias = "store", strings = {Manifest.permission.WRITE_EXTERNAL_STORAGE})
})
public class VideoPlugin extends Plugin {
    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<String> shared = new ArrayList<>();
    private HandlerThread ex;
    private Transformer tr;
    private volatile boolean stopped;
    private volatile PluginCall job;
    private long lastTick;
    private int stillNo;
    private LiveDialog film;
    private final java.util.Set<String> dropped = Collections.synchronizedSet(new java.util.HashSet<>());

    // ---------------- Videos hereinholen ----------------
    @Override
    public void load() {
        File[] old = getContext().getCacheDir().listFiles();
        if (old != null) {
            for (File f : old) {
                if (f.getName().startsWith("fx-")) {
                    f.delete();
                }
            }
        }
        take(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent i) {
        super.handleOnNewIntent(i);
        if (take(i)) {
            notifyListeners("files", new JSObject());
        }
    }

    @SuppressWarnings("deprecation")
    private boolean take(Intent i) {
        if (i == null || i.getAction() == null || i.getBooleanExtra("fox_done", false) || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return false;
        }
        List<Uri> l = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(i.getAction())) {
            l.add(i.getParcelableExtra(Intent.EXTRA_STREAM));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
            ArrayList<Uri> a = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (a != null) {
                l.addAll(a);
            }
        } else if (Intent.ACTION_VIEW.equals(i.getAction())) {
            l.add(i.getData());
        }
        i.putExtra("fox_done", true);
        synchronized (shared) {
            for (Uri u : l) {
                // nur fremde Inhalte, keine Dateien aus dem eigenen App-Speicher
                if (u != null && "content".equals(u.getScheme()) && !String.valueOf(u.getAuthority()).startsWith(getContext().getPackageName())) {
                    shared.add(u.toString());
                }
            }
            return !shared.isEmpty();
        }
    }

    @PluginMethod
    public void shared(PluginCall c) {
        JSArray a = new JSArray();
        synchronized (shared) {
            for (String s : shared) {
                a.put(s);
            }
            shared.clear();
        }
        c.resolve(new JSObject().put("files", a));
    }

    @PluginMethod
    public void pick(PluginCall c) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"video/*", "application/octet-stream", "application/vnd.rn-realmedia", "application/mxf"}).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(c, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall c, ActivityResult r) {
        if (c == null) {
            return;
        }
        JSArray a = new JSArray();
        Intent d = r.getData();
        if (r.getResultCode() == Activity.RESULT_OK && d != null) {
            ClipData cd = d.getClipData();
            for (int q = 0; cd != null && q < cd.getItemCount(); q++) {
                keep(cd.getItemAt(q).getUri());
                a.put(cd.getItemAt(q).getUri().toString());
            }
            if (cd == null && d.getData() != null) {
                keep(d.getData());
                a.put(d.getData().toString());
            }
        }
        c.resolve(new JSObject().put("files", a));
    }

    private void keep(Uri u) {
        try {
            getContext().getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (RuntimeException e) {
            // dann gilt die Erlaubnis nur bis zum Beenden
        }
    }

    private static String num(MediaMetadataRetriever m, int k) {
        String s = m.extractMetadata(k);
        return s == null ? "" : s;
    }

    private static double val(String s, double d) {
        try {
            return Double.parseDouble(s);
        } catch (NumberFormatException e) {
            return d;
        }
    }

    @PluginMethod
    public void open(final PluginCall c) {
        final String u = c.getString("file", "");
        dropped.remove(u);
        bg.execute(() -> {
            if (dropped.remove(u)) {
                c.reject("§Abgebrochen");
                return;
            }
            MediaMetadataRetriever m = new MediaMetadataRetriever();
            try {
                Uri uri = Uri.parse(u);
                JSObject o = new JSObject();
                String name = "Video";
                long size = 0;
                if ("content".equals(uri.getScheme())) {
                    try (Cursor q = getContext().getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
                        if (q != null && q.moveToFirst()) {
                            name = q.isNull(0) ? name : q.getString(0);
                            size = q.getLong(1);
                        }
                    }
                } else {
                    // eigene Dateien nur fuer den Selbsttest
                    File f = new File(uri.getPath()).getCanonicalFile();
                    if (!f.getPath().startsWith(getContext().getFilesDir().getCanonicalPath())) {
                        c.reject("Diese Datei geht nicht");
                        return;
                    }
                    name = f.getName();
                    size = f.length();
                }
                boolean conv = c.getBoolean("force", false);
                String play = u;
                if (!conv) {
                    try {
                        m.setDataSource(getContext(), uri);
                        conv = val(num(m, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 0) <= 0 || frame(m, 0) == null;
                    } catch (SecurityException e) {
                        c.reject("Kein Zugriff mehr auf das Video. Wähl es nochmal aus.");
                        return;
                    } catch (RuntimeException e) {
                        conv = true;
                    }
                }
                if (conv) {
                    RunService.start(getContext());
                    final String nm = name;
                    File f;
                    try {
                        f = Convert.run(getContext(), u, size, p -> {
                            notifyListeners("convert", new JSObject().put("file", u).put("pct", p));
                            RunService.progress(getContext(), nm, p, "Wird umgewandelt · " + p + " %");
                        });
                    } finally {
                        later();
                    }
                    play = Uri.fromFile(f).toString();
                    uri = Uri.fromFile(f);
                    try {
                        m.release();
                    } catch (Exception e) {
                        // egal
                    }
                    m = new MediaMetadataRetriever();
                    m.setDataSource(f.getPath());
                }
                int w = (int) val(num(m, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 0);
                int h = (int) val(num(m, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 0);
                double dur = val(num(m, MediaMetadataRetriever.METADATA_KEY_DURATION), 0) / 1000;
                Bitmap b = frame(m, dur * .3);
                if (w <= 0 || h <= 0 || b == null) {
                    c.reject("In dieser Datei ist kein lesbares Bild.");
                    return;
                }
                if ((b.getWidth() > b.getHeight()) != (w > h) && b.getWidth() != b.getHeight()) {
                    int x = w;
                    w = h;
                    h = x;
                }
                o.put("file", play).put("conv", conv).put("name", name).put("size", size).put("dw", w).put("dh", h).put("dur", dur).put("fps", fps(uri, m, dur))
                    .put("audio", !num(m, MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO).isEmpty());
                c.resolve(new JSObject().put("info", o).put("auto", auto(m, dur)));
            } catch (Throwable e) {
                c.reject(text(e));
            } finally {
                try {
                    m.release();
                } catch (Exception e) {
                    // egal
                }
            }
        });
    }

    /** Video aus der Liste genommen: Umwandlung abbrechen, umgewandelte Datei loeschen. */
    @PluginMethod
    public void drop(PluginCall c) {
        String f = c.getString("file", "");
        if (f == null || f.isEmpty()) {
            dropped.add(c.getString("src", ""));
        }
        Convert.cancel(c.getString("src", ""));
        if (f != null && f.matches("file://.*/cache/fx-um\\d+\\.mp4")) {
            new File(getContext().getCacheDir(), Uri.parse(f).getLastPathSegment()).delete();
        }
        c.resolve();
    }

    private double fps(Uri uri, MediaMetadataRetriever m, double dur) {
        MediaExtractor x = new MediaExtractor();
        try {
            x.setDataSource(getContext(), uri, null);
            for (int q = 0; q < x.getTrackCount(); q++) {
                MediaFormat f = x.getTrackFormat(q);
                if (String.valueOf(f.getString(MediaFormat.KEY_MIME)).startsWith("video/") && f.containsKey(MediaFormat.KEY_FRAME_RATE)) {
                    return Math.max(1, f.getInteger(MediaFormat.KEY_FRAME_RATE));
                }
            }
        } catch (Exception e) {
            // unten schaetzen
        } finally {
            x.release();
        }
        if (Build.VERSION.SDK_INT >= 28 && dur > 0) {
            double n = val(num(m, MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT), 0);
            if (n > 0) {
                return n / dur;
            }
        }
        return 30;
    }

    private static Bitmap frame(MediaMetadataRetriever m, double sec) {
        Bitmap b = m.getFrameAtTime((long) (sec * 1e6), MediaMetadataRetriever.OPTION_CLOSEST);
        if (b == null) {
            b = m.getFrameAtTime((long) (sec * 1e6), MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
        }
        return b == null || b.getConfig() == Bitmap.Config.ARGB_8888 ? b : b.copy(Bitmap.Config.ARGB_8888, false);
    }

    /** Licht und Farben vorschlagen, gleiche Regeln wie am PC. */
    private static JSObject auto(MediaMetadataRetriever m, double dur) {
        double lo = 0;
        double av = 0;
        double hi = 0;
        double sat = 0;
        int c = 0;
        int n = dur > 3 ? 6 : 1;
        for (int q = 0; q < n; q++) {
            Bitmap b = m.getFrameAtTime((long) (dur * (q + .5) / n * 1e6), MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (b == null) {
                continue;
            }
            Bitmap s = Bitmap.createScaledBitmap(b, 96, 96, true);
            int[] px = new int[96 * 96];
            s.getPixels(px, 0, 96, 0, 0, 96, 96);
            int[] y = new int[px.length];
            double ch = 0;
            double sum = 0;
            for (int k = 0; k < px.length; k++) {
                int r = px[k] >> 16 & 255;
                int g = px[k] >> 8 & 255;
                int bl = px[k] & 255;
                double l = .2126 * r + .7152 * g + .0722 * bl;
                y[k] = (int) l;
                sum += l;
                ch += Math.hypot((bl - l) / 1.8556, (r - l) / 1.5748) * 224 / 255;
            }
            java.util.Arrays.sort(y);
            if (y[px.length * 9 / 10] < 8) {
                continue; // schwarzes Bild
            }
            lo += y[px.length / 10] / 255.0;
            hi += y[px.length * 9 / 10] / 255.0;
            av += sum / px.length / 255;
            sat += ch / px.length;
            c++;
        }
        int br = 0;
        int co = 0;
        int sa = 0;
        if (c > 0) {
            double a = Math.max(.02, Math.min(.98, av / c));
            double span = (hi - lo) / c;
            double g = a < .4 ? 1 + (Math.log(a) / Math.log(.4) - 1) * .6 : 1;
            br = Plan.clamp((int) Math.round(Math.log(Math.min(1.8, g)) / Math.log(2) * 100), 0, 80);
            co = Plan.clamp((int) Math.round((.6 - span) * 80), 0, 30);
            sa = sat / c < 3 ? 0 : Plan.clamp((int) Math.round((24 - sat / c) * 2.2), 0, 35);
        }
        return new JSObject().put("bright", br).put("contrast", co).put("sat", sa);
    }

    private static String text(Throwable e) {
        if (e instanceof OutOfMemoryError) {
            return "Zu wenig Arbeitsspeicher. Nimm eine kleinere Größe.";
        }
        Throwable t = e;
        while (t.getCause() != null && t.getCause() != t) {
            t = t.getCause();
        }
        String s = String.valueOf(t.getMessage());
        if (s.contains("ENOSPC")) {
            return "Der Speicher ist voll.";
        }
        return s.length() > 200 ? s.substring(0, 200) : s;
    }

    // ---------------- Vorschau ----------------
    @PluginMethod
    public void still(final PluginCall c) {
        if (job != null) {
            c.reject("Es läuft gerade ein Video");
            return;
        }
        bg.execute(() -> {
            MediaMetadataRetriever m = new MediaMetadataRetriever();
            try {
                String u = c.getString("file", "");
                double t = c.getDouble("t", 0.0);
                m.setDataSource(getContext(), Uri.parse(u));
                Bitmap b = frame(m, t);
                if (b == null) {
                    c.reject("An dieser Stelle ist kein Bild.");
                    return;
                }
                Plan p = Plan.of(c.getObject("opt", new JSObject()));
                int n = ++stillNo;
                File dir = getContext().getCacheDir();
                File a = new File(dir, "fx-v" + n + ".jpg");
                File z = new File(dir, "fx-n" + n + ".jpg");
                new File(dir, "fx-v" + (n - 3) + ".jpg").delete();
                new File(dir, "fx-n" + (n - 3) + ".jpg").delete();
                Ki.stop(false);
                if (!Still.make(getContext(), b, p, a, z, u + '|' + t)) {
                    c.reject("§Abgebrochen");
                    return;
                }
                c.resolve(new JSObject().put("before", a.getPath()).put("after", z.getPath()).put("W", p.outW).put("H", p.outH));
            } catch (Throwable e) {
                c.reject(text(e));
            } finally {
                try {
                    m.release();
                } catch (Exception e) {
                    // egal
                }
            }
        });
    }

    // ---------------- Film laufen lassen ----------------
    @PluginMethod
    public void live(final PluginCall c) {
        if (job != null || film != null) {
            c.reject("Warte, bis das Video fertig ist.");
            return;
        }
        final double dur = c.getDouble("dur", 0.0);
        final double from = c.getDouble("from", 0.0);
        final double len = c.getDouble("len", 0.0);
        final Plan p = Plan.of(c.getObject("opt", new JSObject()));
        final boolean noAi = p.useAi();
        getActivity().runOnUiThread(() -> {
            try {
                film = new LiveDialog(getActivity(), c.getString("file", ""), p, c.getDouble("t", 0.0), c.getString("res", ""), from, len > 0 ? Math.min(dur, from + len) : dur, c.getInt("dw", 0), c.getInt("dh", 0), noAi, (t, err) -> {
                    film = null;
                    if (err != null) {
                        c.reject(err);
                    } else {
                        c.resolve(new JSObject().put("t", t));
                    }
                });
                film.show();
            } catch (Throwable e) {
                film = null;
                c.reject(text(e));
            }
        });
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (film != null) {
            film.pause();
        }
    }

    // ---------------- Ganzes Video ----------------
    @PluginMethod
    public void render(PluginCall c) {
        if (job != null) {
            c.reject("Es läuft schon ein Video");
            return;
        }
        if (Build.VERSION.SDK_INT < 29 && getPermissionState("store") != PermissionState.GRANTED) {
            requestPermissionForAlias("store", c, "allowed");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("note") != PermissionState.GRANTED && !c.getBoolean("asked", false)) {
            requestPermissionForAlias("note", c, "allowed");
            return;
        }
        go(c, false);
    }

    @PermissionCallback
    private void allowed(PluginCall c) {
        if (Build.VERSION.SDK_INT < 29 && getPermissionState("store") != PermissionState.GRANTED) {
            c.reject("Ohne Speicher-Erlaubnis kann ich das Video nicht ablegen.");
            return;
        }
        go(c, false); // ohne Benachrichtigung geht es auch
    }

    private void go(final PluginCall c, final boolean mute) {
        job = c;
        stopped = false;
        Ki.stop(false);
        RunService.start(getContext());
        bg.execute(() -> {
            try {
                Plan p = Plan.of(c.getObject("opt", new JSObject()));
                if (p.useAi()) {
                    Ki.init(getContext());
                    Ki.running(getContext(), true);
                }
                if (ex == null) {
                    ex = new HandlerThread("fox-export");
                    ex.start();
                }
                new Handler(ex.getLooper()).post(() -> export(c, p, mute));
            } catch (Throwable e) {
                fail(c, text(e));
            }
        });
    }

    private void export(final PluginCall c, final Plan p, final boolean mute) {
        final File out = new File(getContext().getCacheDir(), "fx-out.mp4");
        out.delete();
        if (stopped) {
            fail(c, "§Abgebrochen");
            return;
        }
        final double from = c.getDouble("from", 0.0);
        final double len = c.getDouble("len", 0.0);
        final double dur = c.getDouble("dur", 0.0);
        final double fps = Math.max(1, c.getDouble("fps", 30.0));
        final double total = Math.max(.1, len > 0 ? Math.min(len, dur - from) : dur);
        final long t0 = System.currentTimeMillis();
        final int[] n = {0};
        final long[] first = {-1};
        final String title = c.getString("name", "Video");
        lastTick = 0;
        FoxEffect fx = new FoxEffect(p, us -> {
            n[0]++;
            if (first[0] < 0) {
                first[0] = us;
            }
            long now = System.currentTimeMillis();
            if (now - lastTick < 400 || stopped) {
                return;
            }
            lastTick = now;
            double done = Math.max(0, Math.min(1, ((us - first[0]) / 1e6 + 1 / fps) / total));
            double s = (now - t0) / 1000.0;
            double eta = n[0] > 2 && done > 0 ? s * (1 - done) / done : -1;
            int pct = (int) Math.min(99, done * 100);
            notifyListeners("progress", new JSObject().put("pct", Math.min(99.9, done * 100)).put("fps", n[0] / s).put("eta", eta).put("done", n[0]));
            RunService.progress(getContext(), title, pct, pct + " %" + (eta >= 0 ? String.format(Locale.GERMANY, " · noch %d:%02d", (int) eta / 60, (int) eta % 60) : ""));
        });
        try {
            MediaItem.Builder mi = new MediaItem.Builder().setUri(Uri.parse(c.getString("file", "")));
            if (len > 0) {
                mi.setClippingConfiguration(new MediaItem.ClippingConfiguration.Builder().setStartPositionMs((long) (from * 1000)).setEndPositionMs((long) ((from + len) * 1000)).build());
            }
            EditedMediaItem it = new EditedMediaItem.Builder(mi.build()).setRemoveAudio(mute).setEffects(new Effects(Collections.emptyList(), Collections.singletonList(fx))).build();
            Composition co = new Composition.Builder(new EditedMediaItemSequence(it)).setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL).build();
            Plan z = Plan.of(c.getObject("opt", new JSObject()));
            z.sizes(Math.max(2, c.getInt("dw", 1280)), Math.max(2, c.getInt("dh", 720)));
            int rate = (int) Math.max(2e6, Math.min(40e6, z.outW * (double) z.outH * Math.min(60, fps) * .16));
            tr = new Transformer.Builder(getContext()).setLooper(ex.getLooper()).setVideoMimeType(MimeTypes.VIDEO_H264).setMaxDelayBetweenMuxerSamplesMs(C.TIME_UNSET)
                .setEncoderFactory(new DefaultEncoderFactory.Builder(getContext()).setEnableFallback(true)
                    .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(rate).build()).build())
                .addListener(new Transformer.Listener() {
                    @Override
                    public void onCompleted(Composition x, ExportResult r) {
                        tr = null;
                        bg.execute(() -> finish(c, p, out, n[0], (System.currentTimeMillis() - t0) / 1000.0, mute));
                    }

                    @Override
                    public void onError(Composition x, ExportResult r, ExportException e) {
                        tr = null;
                        out.delete();
                        boolean sound = String.valueOf(e.getMessage()).toLowerCase(Locale.US).contains("audio") || String.valueOf(e.codecInfo).toLowerCase(Locale.US).contains("audio");
                        if (sound && !mute && !stopped && !c.getBoolean("conv", false)) {
                            fail(c, "§FORMAT"); // die Oberflaeche wandelt dann um, so bleibt der Ton erhalten
                            return;
                        }
                        if (sound && !mute && !stopped) {
                            export(c, p, true); // Ton nicht lesbar: lieber stumm als gar nicht
                            return;
                        }
                        String t = text(e);
                        if (e.errorCode == ExportException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED || e.errorCode == ExportException.ERROR_CODE_DECODER_INIT_FAILED) {
                            t = "Dieses Format kann dein Handy nicht lesen.";
                            if (!c.getBoolean("conv", false) && !stopped) {
                                fail(c, "§FORMAT");
                                return;
                            }
                        } else if (e.errorCode == ExportException.ERROR_CODE_ENCODER_INIT_FAILED || e.errorCode == ExportException.ERROR_CODE_ENCODING_FORMAT_UNSUPPORTED) {
                            t = "Diese Größe schafft dein Handy nicht. Nimm eine kleinere.";
                        }
                        fail(c, stopped ? "§Abgebrochen" : t + " (" + e.getErrorCodeName() + ")");
                    }
                }).build();
            tr.start(co, out.getPath());
        } catch (Throwable e) {
            tr = null;
            fail(c, text(e));
        }
    }

    private void fail(PluginCall c, String t) {
        Ki.running(getContext(), false);
        job = null;
        c.reject(t);
        later();
    }

    /** Dienst erst beenden, wenn kein weiteres Video folgt. */
    private void later() {
        main.postDelayed(() -> {
            if (job == null) {
                RunService.stop();
            }
        }, 3000);
    }

    @PluginMethod
    public void stop(PluginCall c) {
        stopped = true;
        Ki.stop(true);
        final PluginCall j = job;
        if (ex != null && j != null) {
            new Handler(ex.getLooper()).post(() -> {
                Transformer t = tr;
                if (t != null) {
                    tr = null;
                    t.cancel();
                    new File(getContext().getCacheDir(), "fx-out.mp4").delete();
                    fail(j, "§Abgebrochen");
                }
            });
        }
        c.resolve();
    }

    private void finish(PluginCall c, Plan p, File f, int frames, double secs, boolean mute) {
        try {
            String name = c.getString("name", "Video").replaceAll("\\.[A-Za-z0-9]{2,4}$", "").replaceAll("[\\\\/:*?\"<>|]", "_");
            name = (name.length() > 100 ? name.substring(0, 100) : name) + (c.getDouble("len", 0.0) > 0 ? " (Test)" : " (Fox Video)");
            Uri u = save(f, name);
            long size = f.length();
            f.delete();
            Ki.running(getContext(), false);
            job = null;
            c.resolve(new JSObject().put("out", u.toString()).put("frames", frames).put("secs", secs).put("size", size).put("W", p.outW).put("H", p.outH).put("mute", mute));
        } catch (Throwable e) {
            f.delete();
            Ki.running(getContext(), false);
            job = null;
            c.reject(text(e));
        }
        later();
    }

    private Uri save(File f, String name) throws Exception {
        Context x = getContext();
        ContentResolver r = x.getContentResolver();
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Video.Media.DISPLAY_NAME, name + ".mp4");
            v.put(MediaStore.Video.Media.MIME_TYPE, "video/mp4");
            v.put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Fox Video");
            v.put(MediaStore.Video.Media.IS_PENDING, 1);
            Uri u = r.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v);
            try (InputStream i = new FileInputStream(f); OutputStream o = r.openOutputStream(u)) {
                copy(i, o);
            } catch (Exception e) {
                r.delete(u, null, null);
                throw e;
            }
            v.clear();
            v.put(MediaStore.Video.Media.IS_PENDING, 0);
            r.update(u, v, null, null);
            return u;
        }
        File d = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "Fox Video");
        d.mkdirs();
        File o = new File(d, name + ".mp4");
        for (int n = 2; o.exists(); n++) {
            o = new File(d, name + " " + n + ".mp4");
        }
        try (InputStream i = new FileInputStream(f); OutputStream w = new FileOutputStream(o)) {
            copy(i, w);
        }
        MediaScannerConnection.scanFile(x, new String[] {o.getPath()}, new String[] {"video/mp4"}, null);
        return androidx.core.content.FileProvider.getUriForFile(x, x.getPackageName() + ".foxupdate", o);
    }

    private static void copy(InputStream i, OutputStream o) throws Exception {
        byte[] b = new byte[262144];
        for (int n; (n = i.read(b)) > 0;) {
            o.write(b, 0, n);
        }
    }

    // ---------------- Kleinkram ----------------
    private void show(PluginCall c, boolean share) {
        try {
            Uri u = Uri.parse(c.getString("file", ""));
            Intent i = share ? new Intent(Intent.ACTION_SEND).setType("video/mp4").putExtra(Intent.EXTRA_STREAM, u) : new Intent(Intent.ACTION_VIEW).setDataAndType(u, "video/mp4");
            i.setClipData(ClipData.newRawUri("", u));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(share ? Intent.createChooser(i, "Video teilen") : i);
            c.resolve();
        } catch (RuntimeException e) {
            c.reject("Dafür fehlt eine App");
        }
    }

    @PluginMethod
    public void play(PluginCall c) {
        show(c, false);
    }

    @PluginMethod
    public void share(PluginCall c) {
        show(c, true);
    }

    @PluginMethod
    public void done(PluginCall c) {
        if (!getBridge().getActivity().hasWindowFocus()) {
            try {
                RunService.done(getContext(), c.getString("text", "Fertig"));
            } catch (RuntimeException e) {
                // ohne Erlaubnis keine Meldung
            }
        }
        c.resolve();
    }

    @PluginMethod
    public void hw(final PluginCall c) {
        final boolean again = c.getBoolean("again", false);
        if (again && job != null) {
            c.reject("Warte, bis das Video fertig ist.");
            return;
        }
        bg.execute(() -> {
            try {
                if (again) {
                    Ki.reset(getContext());
                }
                Ki.Info i = Ki.init(getContext());
                c.resolve(new JSObject().put("ai", i.rate > 0).put("gpu", i.vk).put("rate", i.rate).put("card", i.name).put("log", i.log)
                    .put("phone", Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE));
            } catch (Throwable e) {
                c.resolve(new JSObject().put("ai", false).put("gpu", false).put("rate", 0).put("card", "").put("log", String.valueOf(e))
                    .put("phone", Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE));
            }
        });
    }
}
