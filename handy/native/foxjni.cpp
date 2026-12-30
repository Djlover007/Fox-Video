// Fox Video fuers Handy: dieselbe KI wie am PC (ncnn), hier direkt in der App.
#include <jni.h>
#include <android/asset_manager_jni.h>
#include <android/log.h>
#include <algorithm>
#include <atomic>
#include <cstring>
#include "net.h"
#include "gpu.h"
#include "cpu.h"
#include "netz.h"

static std::atomic<bool> g_stop{false};
struct Ki { ncnn::Net net; int scale; bool vk; };

extern "C" {
JNIEXPORT jint JNICALL Java_de_foxvideo_app_Ki_gpus(JNIEnv*, jclass) { ncnn::create_gpu_instance(); return ncnn::get_gpu_count(); }
JNIEXPORT jstring JNICALL Java_de_foxvideo_app_Ki_gpuName(JNIEnv* e, jclass) { return e->NewStringUTF(ncnn::get_gpu_count() > 0 ? ncnn::get_gpu_info(ncnn::get_default_gpu_index()).device_name() : ""); }
JNIEXPORT void JNICALL Java_de_foxvideo_app_Ki_stop(JNIEnv*, jclass, jboolean on) { g_stop = on; }

JNIEXPORT jlong JNICALL Java_de_foxvideo_app_Ki_open(JNIEnv* e, jclass, jobject am, jstring bin, jint scale, jfloat ki, jboolean vk)
{
    Ki* k = new Ki; k->scale = scale; k->vk = vk;
    int big = std::max(1, ncnn::get_big_cpu_count());
    k->net.opt.use_vulkan_compute = vk; k->net.opt.num_threads = vk ? 2 : big;
    if (!vk) { ncnn::set_cpu_powersave(2); ncnn::set_omp_num_threads(big); }
    if (vk) { ncnn::create_gpu_instance(); if (ncnn::get_gpu_count() < 1) { delete k; return 0; } k->net.set_vulkan_device(ncnn::get_default_gpu_index()); }
    std::string p = param(scale, ki); const char* f = e->GetStringUTFChars(bin, 0);
    int r = k->net.load_param_mem(p.c_str()); if (!r) r = k->net.load_model(AAssetManager_fromJava(e, am), f);
    e->ReleaseStringUTFChars(bin, f);
    if (r) { __android_log_print(ANDROID_LOG_ERROR, "FoxVideo", "Modell laedt nicht: %d", r); delete k; return 0; }
    return (jlong)k;
}
JNIEXPORT void JNICALL Java_de_foxvideo_app_Ki_close(JNIEnv*, jclass, jlong h) { delete (Ki*)h; }

// RGBA rein, RGBA raus (w*scale x h*scale). 0 = ok, 1 = abgebrochen, sonst Fehler
JNIEXPORT jint JNICALL Java_de_foxvideo_app_Ki_run(JNIEnv* e, jclass, jlong hd, jobject jin, jint w, jint h, jobject jout, jint maxPx)
{
    Ki* k = (Ki*)hd; const int s = k->scale, OV = 24;
    const unsigned char* in = (const unsigned char*)e->GetDirectBufferAddress(jin); unsigned char* out = (unsigned char*)e->GetDirectBufferAddress(jout);
    if (!in || !out || e->GetDirectBufferCapacity(jin) < (jlong)w * h * 4 || e->GetDirectBufferCapacity(jout) < (jlong)w * h * 4 * s * s) return 2;
    auto even = [](int v) { return (v + 1) / 2 * 2; };
    int nx = 1, ny = 1, tw = w, th = h;
    while ((long)tw * th > maxPx && nx * ny < 400) { if (tw >= th) nx++; else ny++; tw = std::min(w, even((w + 2 * OV * (nx - 1) + nx - 1) / nx)); th = std::min(h, even((h + 2 * OV * (ny - 1) + ny - 1) / ny)); }
    auto X = [&](int q) { return nx == 1 ? 0 : (int)((long)(w - tw) * q / (nx - 1)); }; auto Y = [&](int q) { return ny == 1 ? 0 : (int)((long)(h - th) * q / (ny - 1)); };
    const float d[3] = {1 / 255.f, 1 / 255.f, 1 / 255.f}, m[3] = {255.f, 255.f, 255.f}, half[3] = {-.5f / 255, -.5f / 255, -.5f / 255};
    std::vector<unsigned char> t((size_t)tw * th * 4 * s * s);
    for (int yi = 0; yi < ny; yi++) for (int xi = 0; xi < nx; xi++) {
        if (g_stop) return 1;
        int x0 = X(xi), y0 = Y(yi);
        ncnn::Mat a = ncnn::Mat::from_pixels_roi(in, ncnn::Mat::PIXEL_RGBA2RGB, w, h, x0, y0, tw, th), o; a.substract_mean_normalize(0, d);
        ncnn::Extractor ex = k->net.create_extractor(); ex.input("data", a); int r = ex.extract("out", o);
        if (r || o.w != tw * s || o.h != th * s || o.c != 3) return r ? r : 3;
        o.substract_mean_normalize(half, m); o.to_pixels(t.data(), ncnn::Mat::PIXEL_RGB2RGBA);
        int xa = xi ? (X(xi) + X(xi - 1) + tw) / 2 : 0, xb = xi < nx - 1 ? (X(xi + 1) + X(xi) + tw) / 2 : w;
        int ya = yi ? (Y(yi) + Y(yi - 1) + th) / 2 : 0, yb = yi < ny - 1 ? (Y(yi + 1) + Y(yi) + th) / 2 : h;
        for (int y = ya * s; y < yb * s; y++) memcpy(out + ((size_t)y * w * s + xa * s) * 4, t.data() + ((size_t)(y - y0 * s) * tw * s + (xa - x0) * s) * 4, (size_t)(xb - xa) * s * 4);
    }
    return 0;
}
}
