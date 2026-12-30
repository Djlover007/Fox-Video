// Fox Video – KI ueber Vulkan (ncnn). Laeuft als eigener Prozess: Bilder rein ueber stdin, raus ueber stdout.
// foxki --list
// foxki MODELL.bin BREITE HOEHE FAKTOR STAERKE GPU [THREADS]     GPU -1 = Prozessor
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include "net.h"
#include "gpu.h"
#include "cpu.h"
#include "netz.h"
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#endif

static bool readAll(unsigned char* p, size_t n) { while (n) { size_t k = fread(p, 1, n, stdin); if (!k) return false; p += k; n -= k; } return true; }

int main(int argc, char** argv)
{
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY); _setmode(_fileno(stdout), _O_BINARY); SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
#endif
    bool cpu = argc > 6 && atoi(argv[6]) < 0; if (!cpu) ncnn::create_gpu_instance();
    int n = cpu ? 0 : ncnn::get_gpu_count();
    if (argc == 2 && !strcmp(argv[1], "--list")) {
        for (int i = 0; i < n; i++) { const ncnn::GpuInfo& g = ncnn::get_gpu_info(i); printf("%d|%d|%x|%x|%s\n", i, (int)g.type(), g.vendor_id(), g.driver_version(), g.device_name()); }
        fflush(stdout); ncnn::destroy_gpu_instance(); return 0;
    }
    if (argc < 7) return 2;
    int w = atoi(argv[2]), h = atoi(argv[3]), scale = atoi(argv[4]), gpu = atoi(argv[6]); float ki = (float)atof(argv[5]);
    if (!cpu && gpu >= n) { fprintf(stderr, "Vulkan-Grafikkarte %d gibt es nicht\n", gpu); return 3; }
    int rc = 0;
    {
        ncnn::Net net; net.opt.use_vulkan_compute = !cpu; net.opt.num_threads = cpu ? (argc > 7 ? atoi(argv[7]) : ncnn::get_physical_cpu_count()) : 2;
        if (cpu) ncnn::set_omp_num_threads(net.opt.num_threads); else net.set_vulkan_device(gpu);
        std::string p = param(scale, ki);
#ifdef _WIN32
        int cn = MultiByteToWideChar(CP_UTF8, 0, argv[1], -1, 0, 0); std::wstring wp(cn, 0); MultiByteToWideChar(CP_UTF8, 0, argv[1], -1, &wp[0], cn); FILE* f = _wfopen(wp.c_str(), L"rb");
#else
        FILE* f = fopen(argv[1], "rb");
#endif
        if (!f || net.load_param_mem(p.c_str()) || net.load_model(f)) { fprintf(stderr, "Modell laedt nicht\n"); return 4; }
        fclose(f);
        std::vector<unsigned char> in((size_t)w * h * 3), out((size_t)w * h * 3 * scale * scale);
        const float d[3] = {1 / 255.f, 1 / 255.f, 1 / 255.f}, m[3] = {255.f, 255.f, 255.f}, half[3] = {-.5f / 255, -.5f / 255, -.5f / 255};
        while (readAll(in.data(), in.size())) {
            ncnn::Mat a = ncnn::Mat::from_pixels(in.data(), ncnn::Mat::PIXEL_RGB, w, h), o; a.substract_mean_normalize(0, d);
            ncnn::Extractor ex = net.create_extractor(); ex.input("data", a); int r = ex.extract("out", o);
            if (r || o.w != w * scale || o.h != h * scale || o.c != 3) { fprintf(stderr, "Vulkan-Fehler %d\n", r); rc = 5; break; }
            o.substract_mean_normalize(half, m); o.to_pixels(out.data(), ncnn::Mat::PIXEL_RGB);
            if (fwrite(out.data(), 1, out.size(), stdout) != out.size() || fflush(stdout)) break;
        }
    }
    if (!rc && !cpu) ncnn::destroy_gpu_instance();
    return rc;
}
