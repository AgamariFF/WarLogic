// WarLogic marker distance and above-ground height HUD. The parent supplies
// numbers over a private stdin pipe.
// No screenshots, game memory, input hooks or changes to other windows.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <dwmapi.h>
#include <algorithm>
#include <array>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cwchar>
#include <string>
#include <string_view>
#include <vector>

namespace {
using namespace Gdiplus;
constexpr DWORD styles = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW |
                         WS_EX_NOACTIVATE | WS_EX_TOPMOST;
constexpr UINT interval = 25;
constexpr ULONGLONG markerLifetime = 1800, heightLifetime = 1000, previewLifetime = 3000;
enum class Mode { hidden, show, preview };
struct Command {
    Mode mode{};
    // A negative number denotes an absent line internally. Zero is valid.
    int meters{-1}, approx{}, x{}, y{}, scale{}, opacity{}, agl{-1}, aglApprox{};
    bool operator==(const Command&) const = default;
};

Command parse(std::string_view s) {
    if (s.ends_with('\r')) s.remove_suffix(1);
    const auto split = s.find(' ');
    if (split == s.npos) return {};
    const auto action = s.substr(0, split);
    s.remove_prefix(split + 1);
    Mode mode;
    if (action == "show" || action == "agl" || action == "both")
        mode = Mode::show;
    else if (action == "preview" || action == "testagl" || action == "testboth")
        mode = Mode::preview;
    else return {}; // "hide" and invalid input both clear the HUD.
    const bool heightOnly = action == "agl" || action == "testagl";
    const bool both = action == "both" || action == "testboth";
    std::array<int, 8> v{};
    const size_t fields = both ? 8 : 6;
    for (size_t i = 0; i < fields; ++i) {
        while (s.starts_with(' ')) s.remove_prefix(1);
        if (s.empty() || s.front() < '0' || s.front() > '9') return {};
        const auto r = std::from_chars(s.data(), s.data() + s.size(), v[i]);
        if (r.ec != std::errc{}) return {};
        s.remove_prefix(r.ptr - s.data());
        if (!s.empty() && s.front() != ' ') return {};
    }
    if (s.find_first_not_of(' ') != s.npos || v[0] > (heightOnly ? 9999 : 9999999) ||
        v[1] > 1 || v[6] > 9999 || v[7] > 1 ||
        v[2] > 100 || v[3] > 100 || v[4] < 60 || v[4] > 200 || v[5] < 30 || v[5] > 100)
        return {};
    return {mode, heightOnly ? -1 : v[0], heightOnly ? 0 : v[1], v[2], v[3], v[4], v[5],
            heightOnly ? v[0] : (both ? v[6] : -1), heightOnly ? v[1] : v[7]};
}

Command visibleAt(Command c, ULONGLONG received, ULONGLONG now) {
    const auto age = now - received;
    if (c.mode == Mode::preview) return age < previewLifetime ? c : Command{};
    if (c.mode != Mode::show || age >= markerLifetime) return {};
    if (age >= heightLifetime) {
        c.agl = -1;
        c.aglApprox = 0;
    }
    return c.meters >= 0 || c.agl >= 0 ? c : Command{};
}

// One short, bounded read per UI tick. Pipe disconnect stops the message loop.
struct Input {
    HANDLE pipe = GetStdHandle(STD_INPUT_HANDLE);
    std::string line;
    Command current;
    ULONGLONG received{};
    bool poll() {
        DWORD count{};
        if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &count, nullptr)) return false;
        if (count == 0) return true;
        char bytes[4096];
        if (!ReadFile(pipe, bytes, std::min<DWORD>(count, sizeof(bytes)), &count, nullptr) || !count)
            return false;
        for (char c : std::string_view(bytes, count)) {
            if (c == '\n') {
                current = line.size() < 128 ? parse(line) : Command{};
                received = GetTickCount64();
                line.clear();
            } else if (line.size() < 128) line.push_back(c);
        }
        return true;
    }
};

bool isGameForeground() {
    const HWND wnd = GetForegroundWindow();
    if (!wnd || !IsWindowVisible(wnd) || IsIconic(wnd)) return false;
    wchar_t text[64]{};
    if (!GetWindowTextW(wnd, text, ARRAYSIZE(text))) return false;
    const std::wstring_view title(text);
    if (title != L"War Thunder" && !title.starts_with(L"War Thunder ")) return false;
    DWORD cloaked{};
    if (FAILED(DwmGetWindowAttribute(wnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) || cloaked)
        return false;
    if (MonitorFromWindow(wnd, MONITOR_DEFAULTTONULL) !=
        MonitorFromPoint({0, 0}, MONITOR_DEFAULTTOPRIMARY)) return false;
    DWORD pid{};
    if (!GetWindowThreadProcessId(wnd, &pid) || !pid) return false;
    const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t path[32768];
    DWORD size = ARRAYSIZE(path);
    const BOOL ok = QueryFullProcessImageNameW(process, 0, path, &size);
    CloseHandle(process);
    const wchar_t* name = ok ? std::wcsrchr(path, L'\\') : nullptr;
    return name && _wcsicmp(name + 1, L"aces.exe") == 0 && wnd == GetForegroundWindow();
}

// Premultiplied BGRA, top down. The same routine renders both the live window
// and the offline test image. Only numbers in the protocol reach the renderer.
struct Pixels {
    int w{}, h{};
    std::vector<BYTE> bytes;
};
Pixels renderChip(const Command& c, UINT dpi, bool height) {
    const float scale = c.scale * static_cast<float>(dpi) / 9600.f;
    std::wstring label = height ? L"AGL " : L"";
    if (height ? c.aglApprox : c.approx) label += L"≈ ";
    label += std::to_wstring(height ? c.agl : c.meters) + L" м";
    FontFamily font(L"Segoe UI");
    GraphicsPath glyphs;
    RectF ink;
    if (glyphs.AddString(label.c_str(), -1, &font, FontStyleBold, 28.f * scale, PointF(0, 0),
                         StringFormat::GenericTypographic()) != Ok ||
        glyphs.GetBounds(&ink) != Ok || ink.Width <= 0) return {};
    const int w = static_cast<int>(std::ceil(std::max(142.f * scale, ink.Width + 30.f * scale)));
    const int h = static_cast<int>(std::lround(48.f * scale));
    Pixels result{w, h, std::vector<BYTE>(size_t(w) * h * 4)};
    Bitmap surface(w, h, w * 4, PixelFormat32bppPARGB, result.bytes.data());
    Graphics g(&surface);
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetPixelOffsetMode(PixelOffsetModeHalf);
    const float inset = std::max(.65f, .85f * scale);
    const float d = 21.f * scale;
    GraphicsPath plate;
    plate.AddArc(inset, inset, d, d, 180, 90);
    plate.AddArc(w - inset - d, inset, d, d, 270, 90);
    plate.AddArc(w - inset - d, h - inset - d, d, d, 0, 90);
    plate.AddArc(inset, h - inset - d, d, d, 90, 90);
    plate.CloseFigure();
    SolidBrush fill(Color(225, 13, 20, 26));
    Pen outline(height ? Color(216, 77, 212, 196) : Color(216, 238, 188, 77),
                std::max(1.f, 1.3f * scale));
    SolidBrush text(height ? Color(255, 125, 243, 224) : Color(255, 255, 221, 111));
    Matrix center;
    center.Translate((w - ink.Width) / 2.f - ink.X, (h - ink.Height) / 2.f - ink.Y);
    glyphs.Transform(&center);
    if (g.FillPath(&fill, &plate) != Ok || g.DrawPath(&outline, &plate) != Ok ||
        g.FillPath(&text, &glyphs) != Ok) return {};
    g.Flush(FlushIntentionSync);
    return result;
}

Pixels render(const Command& c, UINT dpi) {
    if (c.mode == Mode::hidden) return {};
    if (c.meters < 0) return renderChip(c, dpi, true);
    auto marker = renderChip(c, dpi, false);
    if (c.agl < 0) return marker;
    const auto height = renderChip(c, dpi, true);
    if (!marker.w || !height.w) return {};
    const int gap = std::max(2, marker.h / 8);
    const int w = std::max(marker.w, height.w), h = marker.h + gap + height.h;
    Pixels stack{w, h, std::vector<BYTE>(size_t(w) * h * 4)};
    const auto place = [&](const Pixels& chip, int top) {
        const int x = (w - chip.w) / 2;
        for (int row = 0; row < chip.h; ++row) {
            std::memcpy(&stack.bytes[4 * ((top + row) * w + x)],
                        &chip.bytes[4 * row * chip.w], 4 * chip.w);
        }
    };
    place(marker, 0);
    place(height, marker.h + gap);
    return stack;
}

int position(int screen, int chip, int percent) {
    const auto p = static_cast<int>(std::lround(screen * percent / 100. - chip / 2.));
    return std::clamp(p, 0, std::max(0, screen - chip));
}

bool paint(HWND window, const Command& c, UINT dpi, int width, int height) {
    const auto image = render(c, dpi);
    if (!image.w || image.w > width || image.h > height) return false;
    BITMAPINFO info{};
    auto& b = info.bmiHeader;
    b.biSize = sizeof(b);
    b.biWidth = image.w;
    b.biHeight = -image.h;
    b.biPlanes = 1;
    b.biBitCount = 32;
    b.biCompression = BI_RGB;
    HDC dc = CreateCompatibleDC(nullptr);
    if (!dc) return false;
    void* buffer{};
    HBITMAP dib = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &buffer, nullptr, 0);
    bool ok = false;
    if (dib && buffer) {
        HGDIOBJ old = SelectObject(dc, dib);
        std::memcpy(buffer, image.bytes.data(), image.bytes.size());
        POINT dst{position(width, image.w, c.x), position(height, image.h, c.y)};
        POINT src{};
        SIZE size{image.w, image.h};
        BLENDFUNCTION blend{AC_SRC_OVER, 0, static_cast<BYTE>((c.opacity * 255 + 50) / 100), AC_SRC_ALPHA};
        ok = UpdateLayeredWindow(window, nullptr, &dst, &size, dc, &src, 0, &blend, ULW_ALPHA) != FALSE;
        SelectObject(dc, old);
    }
    if (dib) DeleteObject(dib);
    DeleteDC(dc);
    return ok;
}

struct Hud {
    Input input;
    Command shown;
    UINT dpi{};
    int width{}, height{};
    void hide(HWND window) {
        if (shown.mode != Mode::hidden) ShowWindow(window, SW_HIDE);
        shown = {};
    }
    void tick(HWND window) {
        if (!input.poll()) {
            DestroyWindow(window);
            return;
        }
        const auto c = visibleAt(input.current, input.received, GetTickCount64() + interval);
        if (c.mode == Mode::hidden || (c.mode == Mode::show && !isGameForeground()))
            return hide(window);
        const UINT nextDpi = GetDpiForSystem();
        const int w = GetSystemMetrics(SM_CXSCREEN), h = GetSystemMetrics(SM_CYSCREEN);
        if (c == shown && nextDpi == dpi && w == width && h == height) return;
        if (!paint(window, c, nextDpi, w, h) || (c.mode == Mode::show && !isGameForeground()) ||
            c != visibleAt(input.current, input.received, GetTickCount64())) return hide(window);
        if (!SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0,
                          SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW))
            return hide(window);
        shown = c;
        dpi = nextDpi;
        width = w;
        height = h;
    }
};

LRESULT CALLBACK procedure(HWND wnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_NCHITTEST: return HTTRANSPARENT;
    case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
    case WM_TIMER:
        reinterpret_cast<Hud*>(GetWindowLongPtrW(wnd, GWLP_USERDATA))->tick(wnd);
        return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
    default: return DefWindowProcW(wnd, msg, wp, lp);
    }
}

int run(HINSTANCE instance) {
    Hud hud;
    if (GetFileType(hud.input.pipe) != FILE_TYPE_PIPE) return 2;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    WNDCLASSW wc{};
    wc.lpfnWndProc = procedure;
    wc.hInstance = instance;
    wc.lpszClassName = L"WarLogicDistanceHUD";
    if (!RegisterClassW(&wc)) return 3;
    HWND window = CreateWindowExW(styles, wc.lpszClassName, L"", WS_POPUP, 0, 0, 1, 1,
                                  nullptr, nullptr, instance, nullptr);
    if (!window) return 4;
    SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&hud));
    if (!SetTimer(window, 1, interval, nullptr)) {
        DestroyWindow(window);
        return 5;
    }
    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) DispatchMessageW(&message);
    return 0;
}

// Offline diagnostics. Neither path creates a window or inspects other apps.
int selfTest() {
    static_assert((styles & WS_EX_LAYERED) && (styles & WS_EX_TRANSPARENT) &&
                  (styles & WS_EX_NOACTIVATE) && (styles & WS_EX_TOPMOST) && (styles & WS_EX_TOOLWINDOW));
    const auto test = parse("show 455 1 50 78 100 90\r");
    const auto agl = parse("agl 82 1 50 78 100 90");
    const auto both = parse("both 455 1 50 78 100 90 82 0");
    const auto preview = parse("testboth 0 0 50 78 100 90 9999 1");
    if (test != Command{Mode::show, 455, 1, 50, 78, 100, 90} ||
        agl != Command{Mode::show, -1, 0, 50, 78, 100, 90, 82, 1} ||
        both != Command{Mode::show, 455, 1, 50, 78, 100, 90, 82, 0} ||
        preview != Command{Mode::preview, 0, 0, 50, 78, 100, 90, 9999, 1} ||
        parse("testagl 0 0 50 78 100 90") != Command{Mode::preview, -1, 0, 50, 78, 100, 90, 0, 0} ||
        parse("preview 0 0 100 0 60 30").mode != Mode::preview ||
        position(1920, 142, 50) != 889 || position(1920, 142, 100) != 1778 ||
        position(1920, 142, 0) != 0) return 10;
    for (auto s : {"hide", "show 1 2 0 0 100 95", "show -1 1 0 0 100 95",
                   "show 1 0 99 99 59 30", "preview 1 0 0 0 200 101", "show 1 0 0 0 100 100 text",
                   "show 10000000 1 0 0 100 90", "preview 1 0 99 101 100 90",
                   "agl 10000 0 50 78 100 90", "agl 12 2 50 78 100 90", "testagl 82 1 50 78 100",
                   "agl 1.5 0 50 78 100 90", "testagl 82 1 50 78 100 90 0", "agl -1 0 50 78 100 90",
                   "both 455 1 50 78 100 90 82", "testboth 455 1 50 78 100 90 82 1 1",
                   "both 455 1 50 78 100 90 10000 0", "both 455 1 50 78 100 90 82 2",
                   "both 455 1 50 78 100 90 -1 0", "testboth 455 1 50 78 100 90 0 1 label",
                   "show 455 1 50 78 100 90 0 0", "preview 455 1 50 78 100 90 0 0"})
        if (parse(s).mode != Mode::hidden) return 11;
    if (visibleAt(agl, 10, 1009) != agl || visibleAt(agl, 10, 1010).mode != Mode::hidden ||
        visibleAt(both, 10, 1009) != both || visibleAt(both, 10, 1010) != test ||
        visibleAt(both, 10, 1809) != test || visibleAt(both, 10, 1810).mode != Mode::hidden ||
        visibleAt(preview, 10, 3009) != preview || visibleAt(preview, 10, 3010).mode != Mode::hidden)
        return 15;
    for (auto c : {test, agl, both, preview, parse("preview 0 0 0 0 60 30"),
                   parse("testagl 0 0 0 0 60 30"), parse("show 9999999 1 50 78 200 100"),
                   parse("both 9999999 1 0 0 200 100 9999 1")}) {
        const auto p = render(c, 96);
        if (p.bytes.empty() || p.bytes[3] != 0 || (c == test && (p.w != 142 || p.h != 48))) return 12;
        const bool stacked = c.meters >= 0 && c.agl >= 0;
        int gold = 0, teal = 0;
        for (size_t i = 0; i < p.bytes.size(); i += 4) {
            const BYTE a = p.bytes[i + 3];
            if (std::max({p.bytes[i], p.bytes[i + 1], p.bytes[i + 2]}) > a) return 13;
            const int y = static_cast<int>(i / 4) / p.w;
            if (stacked && y == p.h / 2 && a) return 16;
            if (a == 255 && p.bytes[i + 2] > 245 && p.bytes[i + 1] > 210) {
                if (stacked && y >= p.h / 2) return 17;
                ++gold;
            }
            if (a == 255 && p.bytes[i] > 210 && p.bytes[i + 1] > 230 && p.bytes[i + 2] < 140) {
                if (stacked && y < p.h / 2) return 18;
                ++teal;
            }
        }
        if ((c.meters >= 0 ? gold < 15 : gold != 0) || (c.agl >= 0 ? teal < 15 : teal != 0)) return 14;
    }
    return 0;
}

// Optional BMP on stdout, composited over an entirely synthetic backdrop.
int sample(std::string_view command) {
    constexpr int w = 480, h = 240;
    const auto c = parse(command);
    const auto p = render(c, 96);
    if (!p.w) return 20;
    const int left = (w - p.w) / 2, top = (h - p.h) / 2;
    std::vector<BYTE> backdrop(w * h * 4);
    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            const int level = y > 121 + 19 * std::sin(.018 * x) ? 2 :
                              y > 84 + 29 * std::sin(.013 * x) ? 1 : 0;
            const int colors[][3] = {{206, 192, 172}, {104, 119, 98}, {57, 74, 63}};
            BYTE* out = &backdrop[4 * (y * w + x)];
            for (int k = 0; k < 3; ++k) out[k] = static_cast<BYTE>(colors[level][k] + y % 29 / 5);
            out[3] = 255;
            if (x < left || x >= left + p.w || y < top || y >= top + p.h) continue;
            const BYTE* src = &p.bytes[4 * ((y - top) * p.w + x - left)];
            for (int k = 0; k < 3; ++k)
                out[k] = static_cast<BYTE>(src[k] * .9 + out[k] * (1 - src[3] * .9 / 255));
        }
    }
    BITMAPFILEHEADER f{};
    BITMAPINFOHEADER b{};
    f.bfType = 0x4d42;
    f.bfOffBits = sizeof(f) + sizeof(b);
    f.bfSize = f.bfOffBits + static_cast<DWORD>(backdrop.size());
    b.biSize = sizeof(b);
    b.biWidth = w;
    b.biHeight = -h;
    b.biPlanes = 1;
    b.biBitCount = 32;
    b.biCompression = BI_RGB;
    const auto write = [](const void* data, DWORD count) {
        DWORD written{};
        return WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), data, count, &written, nullptr) && written == count;
    };
    return write(&f, sizeof(f)) && write(&b, sizeof(b)) &&
           write(backdrop.data(), static_cast<DWORD>(backdrop.size())) ? 0 : 21;
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR args, int) {
    GdiplusStartupInput startup;
    ULONG_PTR token{};
    if (GdiplusStartup(&token, &startup, nullptr) != Ok) return 1;
    const std::wstring_view mode(args);
    const int status = mode == L"--self-test" ? selfTest() :
                       mode == L"--render-sample" ? sample("preview 455 1 50 50 100 90") :
                       mode == L"--render-agl" ? sample("testagl 82 0 50 50 100 90") :
                       mode == L"--render-both" ? sample("testboth 455 1 50 50 100 90 82 1") :
                       mode.empty() ? run(instance) : 2;
    GdiplusShutdown(token);
    return status;
}
