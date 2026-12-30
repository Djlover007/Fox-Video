#pragma once
#include <cstdio>
#include <string>
#include <vector>

// Netz Real-ESRGAN "SRVGGNetCompact" (64 Kanaele, 33 Faltungen) samt Mischen und Verkleinern
static std::string param(int scale, float ki)
{
    std::string s; int layers = 0, blobs = 0; char b[256];
    auto add = [&](const char* type, const char* name, std::vector<std::string> in, std::vector<std::string> out, const std::string& p) {
        snprintf(b, sizeof b, "%s %s %d %d", type, name, (int)in.size(), (int)out.size()); s += b;
        for (auto& x : in) s += " " + x; for (auto& x : out) s += " " + x; s += " " + p + "\n"; layers++; blobs += (int)out.size(); };
    add("Input", "data", {}, {"data"}, "");
    add("Split", "sp", {"data"}, {"d0", "d1", "d2"}, "");
    std::string x = "d0";
    for (int i = 0; i <= 33; i++) {
        std::string c = "c" + std::to_string(i), p = "p" + std::to_string(i); int in = i ? 64 : 3, out = i == 33 ? 48 : 64;
        snprintf(b, sizeof b, "0=%d 1=3 4=1 5=1 6=%d", out, in * out * 9); add("Convolution", c.c_str(), {x}, {c}, b); x = c;
        if (i < 33) { add("PReLU", p.c_str(), {x}, {p}, "0=64"); x = p; }
    }
    add("PixelShuffle", "ps", {x}, {"ps"}, "0=4");
    add("Interp", "near", {"d1"}, {"near"}, "0=1 1=4.0 2=4.0");
    add("BinaryOp", "sr", {"ps", "near"}, {"sr"}, "0=0"); x = "sr";
    add("Interp", "lin", {"d2"}, {"lin"}, "0=2 1=4.0 2=4.0");
    snprintf(b, sizeof b, "0=1 -23301=2,%e,%e", ki, 1.f - ki); add("Eltwise", "mix", {"sr", "lin"}, {"mix"}, b); x = "mix";
    if (scale == 2) { add("Pooling", "half", {x}, {"half"}, "0=1 1=2 2=2"); x = "half"; }
    add("Noop", "out", {x}, {"out"}, "");
    snprintf(b, sizeof b, "7767517\n%d %d\n", layers, blobs); return b + s;
}
