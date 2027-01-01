// WarLogic marker distance, above-ground height and flight warnings. The parent supplies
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
constexpr ULONGLONG markerLifetime = 1800, flightLifetime = 1000, previewLifetime = 3000;
enum class Mode { hidden, show, preview };
struct FlightWarning {
    int kind{}, level{}, difference{};
    bool operator==(const FlightWarning&) const = default;
};
struct Command {
    Mode mode{};
    // A negative number denotes an absent line internally. Zero is valid.
    int meters{-1}, approx{}, x{}, y{}, scale{}, opacity{}, agl{-1}, aglApprox{};
    FlightWarning warning{};
    bool operator==(const Command&) const = default;
};

Command parse(std::string_view s) {
    if (s.ends_with('\r')) s.remove_suffix(1);
    const auto split = s.find(' ');
    if (split == s.npos) return {};
    const auto action = s.substr(0, split);
    s.remove_prefix(split + 1);
    Mode mode;
    if (action == "show" || action == "agl" || action == "both" || action == "flight")
        mode = Mode::show;
    else if (action == "preview" || action == "testagl" || action == "testboth" || action == "testflight")
        mode = Mode::preview;
    else return {}; // "hide" and invalid input both clear the HUD.
    const bool heightOnly = action == "agl" || action == "testagl";
    const bool both = action == "both" || action == "testboth";
    const bool flight = action == "flight" || action == "testflight";
    std::array<int, 11> v{};
    const size_t fields = flight ? 11 : (both ? 8 : 6);
    for (size_t i = 0; i < fields; ++i) {
        while (s.starts_with(' ')) s.remove_prefix(1);
        if (s.empty() || s.front() < '0' || s.front() > '9') return {};
        const auto r = std::from_chars(s.data(), s.data() + s.size(), v[i]);
        if (r.ec != std::errc{}) return {};
        s.remove_prefix(r.ptr - s.data());
        if (!s.empty() && s.front() != ' ') return {};
    }
    if (s.find_first_not_of(' ') != s.npos) return {};
    if (flight) {
        // The two optional readings use n + 1 on the wire, so zero means
        // absent. A flight warning may also be displayed entirely on its own.
        if (v[0] > 100 || v[1] > 100 || v[2] < 60 || v[2] > 200 || v[3] < 30 || v[3] > 100 ||
            v[4] > 10000000 || v[5] > 1 || (!v[4] && v[5]) ||
            v[6] > 10000 || v[7] > 1 || (!v[6] && v[7]) ||
            v[8] < 1 || v[8] > 4 || v[9] < 1 || v[9] > 2 ||
            (v[9] == 1 && !v[10]) || v[10] > 9999)
            return {};
        return {mode, v[4] - 1, v[5], v[0], v[1], v[2], v[3], v[6] - 1, v[7],
                {v[8], v[9], v[10]}};
    }
    if (v[0] > (heightOnly ? 9999 : 9999999) ||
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
    if (age >= flightLifetime) {
        c.agl = -1;
        c.aglApprox = 0;
        c.warning = {};
    }
    return c.meters >= 0 || c.agl >= 0 || c.warning.kind ? c : Command{};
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
enum class Row { marker, height, warning };

std::wstring warningLabel(const FlightWarning& warning) {
    const int difference = warning.difference;
    std::wstring name;
    switch (warning.kind) {
        case 1: name = L"ШАССИ"; break;
        case 2: name = L"СКОРОСТЬ"; break;
        case 3: name = L"МАХ"; break;
        case 4: name = L"КРЫЛО"; break;
        default: return {};
    }
    if (!difference) return name + L" · на пределе";
    name += warning.level == 1 ? L" · запас " : L" · +";
    if (warning.kind == 3) {
        return name + std::to_wstring(difference / 100) +
               (difference % 100 < 10 ? L",0" : L",") + std::to_wstring(difference % 100);
    }
    auto digits = std::to_wstring(difference);
    if (digits.size() == 4) digits.insert(1, L" ");
    return name + digits + L" км/ч";
}

// Different silhouettes keep the two severities distinct without relying on colour.
bool warningSymbol(Graphics& g, float scale, bool critical, Color color) {
    const PointF triangle[] = {{27, 9}, {43, 38}, {11, 38}};
    const PointF octagon[] = {{21, 9}, {33, 9}, {42, 18}, {42, 30},
                              {33, 39}, {21, 39}, {12, 30}, {12, 18}};
    const auto state = g.Save();
    g.ScaleTransform(scale, scale);
    SolidBrush fill(color), dark(Color(255, 24, 15, 14));
    const float top = critical ? 15.f : 19.f;
    const float dot = critical ? 29.f : 31.f;
    const bool ok = g.FillPolygon(&fill, critical ? octagon : triangle, critical ? 8 : 3) == Ok &&
                    g.FillRectangle(&dark, 25.f, top, 4.f, dot - top - 2.f) == Ok &&
                    g.FillEllipse(&dark, 24.7f, dot, 4.6f, 4.6f) == Ok;
    g.Restore(state);
    return ok;
}

Pixels renderChip(const Command& c, UINT dpi, Row row) {
    const float scale = c.scale * static_cast<float>(dpi) / 9600.f;
    const bool height = row == Row::height, alert = row == Row::warning;
    const bool low = height && c.agl < 40;
    const bool critical = low || c.warning.level == 2;
    const Color accent = critical ? Color(255, 255, 100, 99) : Color(255, 255, 175, 48);
    std::wstring label;
    if (alert) label = warningLabel(c.warning);
    else {
        if (height) label = L"AGL ";
        if (height ? c.aglApprox : c.approx) label += L"≈ ";
        label += std::to_wstring(height ? c.agl : c.meters) + L" м";
    }
    const float symbolSpace = alert ? 39.f * scale : 0.f;
    const float fontSize = (alert ? 23.f : 28.f) * scale;
    FontFamily font(L"Segoe UI");
    GraphicsPath glyphs;
    RectF ink;
    if (glyphs.AddString(label.c_str(), -1, &font, FontStyleBold, fontSize, PointF(0, 0),
                         StringFormat::GenericTypographic()) != Ok ||
        glyphs.GetBounds(&ink) != Ok || ink.Width <= 0) return {};
    const int w = static_cast<int>(std::ceil(std::max(142.f * scale, ink.Width + 30.f * scale + symbolSpace)));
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
    const bool highlighted = alert || low;
    SolidBrush fill(highlighted ? Color(245, 24, 19, 20) : Color(225, 13, 20, 26));
    Pen outline(highlighted ? accent : (height ? Color(216, 77, 212, 196) : Color(216, 238, 188, 77)),
                std::max(1.f, (highlighted ? 1.7f : 1.3f) * scale));
    SolidBrush text(highlighted ? accent : (height ? Color(255, 125, 243, 224) : Color(255, 255, 221, 111)));
    Matrix center;
    center.Translate((w + symbolSpace - ink.Width) / 2.f - ink.X, (h - ink.Height) / 2.f - ink.Y);
    glyphs.Transform(&center);
    if (g.FillPath(&fill, &plate) != Ok || g.DrawPath(&outline, &plate) != Ok ||
        g.FillPath(&text, &glyphs) != Ok ||
        (alert && !warningSymbol(g, scale, critical, accent))) return {};
    g.Flush(FlushIntentionSync);
    return result;
}

// Only the marker and the flight warning share the user-positioned window.
Pixels movableRows(const Command& c, UINT dpi) {
    if (c.mode == Mode::hidden) return {};
    if (!c.warning.kind) return c.meters >= 0 ? renderChip(c, dpi, Row::marker) : Pixels{};
    auto warning = renderChip(c, dpi, Row::warning);
    if (c.meters < 0) return warning;
    auto marker = renderChip(c, dpi, Row::marker);
    if (!warning.w || !marker.w) return {};
    const int gap = std::max(2, warning.h / 8);
    const int w = std::max(warning.w, marker.w), h = warning.h + gap + marker.h;
    Pixels stack{w, h, std::vector<BYTE>(size_t(w) * h * 4)};
    int top = 0;
    for (const auto* chip : {&warning, &marker}) {
        const int x = (w - chip->w) / 2;
        for (int row = 0; row < chip->h; ++row) {
            std::memcpy(&stack.bytes[4 * ((top + row) * w + x)],
                        &chip->bytes[4 * row * chip->w], 4 * chip->w);
        }
        top += chip->h + gap;
    }
    return stack;
}

int position(int screen, int chip, int percent) {
    const auto p = static_cast<int>(std::lround(screen * percent / 100. - chip / 2.));
    return std::clamp(p, 0, std::max(0, screen - chip));
}

struct Box {
    int x{}, y{}, w{}, h{};
    bool operator==(const Box&) const = default;
};
bool overlaps(const Box& a, const Box& b, int gap = 0) {
    return a.w && b.w && a.x < b.x + b.w + gap && b.x < a.x + a.w + gap &&
           a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

enum Slot { movable, topAgl, centerAgl, slotCount };
struct Scene {
    Pixels panel, altitude;
    std::array<Box, slotCount> boxes{};
    const Pixels& image(size_t index) const { return index == movable ? panel : altitude; }
};

// Keep the fixed readings independent of other rows, even at high DPI. The
// centre duplicate and the top chip share exactly the same raster.
Scene compose(const Command& c, UINT dpi, int width, int height) {
    Scene scene;
    if (c.mode == Mode::hidden || width <= 0 || height <= 0) return scene;
    const auto fit = [width, dpi](const Pixels& p, int maxHeight) {
        if (!p.w || !p.h || (p.w <= width && p.h <= maxHeight)) return dpi;
        const double ratio = std::min(double(width) / p.w, double(maxHeight) / p.h);
        return static_cast<UINT>(std::max(1., std::floor(dpi * ratio * .98)));
    };
    auto& agl = scene.altitude;
    if (c.agl >= 0) {
        agl = renderChip(c, dpi, Row::height);
        const auto smaller = fit(agl, height / 4);
        if (smaller < dpi) agl = renderChip(c, smaller, Row::height);
        if (agl.w && agl.w <= width && agl.h <= height / 4) {
            const int x = position(width, agl.w, 50);
            scene.boxes[topAgl] = {x, 0, agl.w, agl.h};
            if (c.agl < 40) scene.boxes[centerAgl] = {x, position(height, agl.h, 50), agl.w, agl.h};
        }
    }
    if (!c.warning.kind && c.meters < 0) return scene;
    auto& panel = scene.panel;
    panel = movableRows(c, dpi);
    const int gap = std::max(2, agl.h / 8);
    auto& box = scene.boxes[movable];
    const auto place = [&]() {
        if (!panel.w || panel.w > width || panel.h > height) return false;
        Box target{position(width, panel.w, c.x), position(height, panel.h, c.y), panel.w, panel.h};
        for (const auto fixed : {scene.boxes[topAgl], scene.boxes[centerAgl]}) {
            if (overlaps(target, fixed, gap)) target.y = fixed.y + fixed.h + gap;
        }
        if (target.y + target.h > height) return false;
        box = target;
        return true;
    };
    if (!place()) {
        // On very small screens shrink only the floating rows if no full-size
        // stack fits below the fixed reading.
        const auto last = scene.boxes[centerAgl].w ? scene.boxes[centerAgl] : scene.boxes[topAgl];
        const int freeHeight = last.w ? height - last.y - last.h - gap : height;
        panel = movableRows(c, fit(panel, freeHeight));
        place();
    }
    return scene;
}

bool paint(HWND window, const Pixels& image, const Box& box, int opacity) {
    if (!image.w || image.w != box.w || image.h != box.h) return false;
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
        POINT dst{box.x, box.y};
        POINT src{};
        SIZE size{image.w, image.h};
        BLENDFUNCTION blend{AC_SRC_OVER, 0, static_cast<BYTE>((opacity * 255 + 50) / 100), AC_SRC_ALPHA};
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
    std::array<HWND, slotCount> windows{};
    std::array<bool, slotCount> open{};
    UINT dpi{};
    int width{}, height{};
    void hideRow(size_t i) {
        if (open[i]) ShowWindow(windows[i], SW_HIDE);
        open[i] = false;
    }
    void hide() {
        for (size_t i = 0; i < windows.size(); ++i) hideRow(i);
        shown = {};
    }
    void tick() {
        if (!input.poll()) {
            hide();
            PostQuitMessage(0);
            return;
        }
        const auto c = visibleAt(input.current, input.received, GetTickCount64() + interval);
        if (c.mode == Mode::hidden || (c.mode == Mode::show && !isGameForeground()))
            return hide();
        const UINT nextDpi = GetDpiForSystem();
        const int w = GetSystemMetrics(SM_CXSCREEN), h = GetSystemMetrics(SM_CYSCREEN);
        if (c == shown && nextDpi == dpi && w == width && h == height) return;
        const auto scene = compose(c, nextDpi, w, h);
        for (size_t i = 0; i < windows.size(); ++i)
            if (!scene.boxes[i].w) hideRow(i);
        for (size_t i = 0; i < windows.size(); ++i) {
            const auto& box = scene.boxes[i];
            if (box.w && !paint(windows[i], scene.image(i), box, c.opacity)) return hide();
        }
        if ((c.mode == Mode::show && !isGameForeground()) ||
            c != visibleAt(input.current, input.received, GetTickCount64() + interval)) return hide();
        for (size_t i = 0; i < windows.size(); ++i) {
            if (!scene.boxes[i].w) continue;
            if (!SetWindowPos(windows[i], HWND_TOPMOST, 0, 0, 0, 0,
                              SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW))
                return hide();
            open[i] = true;
        }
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
        if (auto* hud = reinterpret_cast<Hud*>(GetWindowLongPtrW(wnd, GWLP_USERDATA))) hud->tick();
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
    const auto cleanup = [&] {
        for (HWND window : hud.windows)
            if (window && IsWindow(window)) DestroyWindow(window);
    };
    for (HWND& window : hud.windows) {
        window = CreateWindowExW(styles, wc.lpszClassName, L"", WS_POPUP, 0, 0, 1, 1,
                                 nullptr, nullptr, instance, nullptr);
        if (!window) {
            cleanup();
            return 4;
        }
    }
    // One timer and one input stream drive all three small layered windows.
    const HWND owner = hud.windows[movable];
    SetWindowLongPtrW(owner, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&hud));
    if (!SetTimer(owner, 1, interval, nullptr)) {
        cleanup();
        return 5;
    }
    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) DispatchMessageW(&message);
    cleanup();
    return 0;
}

// Offline diagnostics. These paths never create windows or inspect other apps.
int flightTest() {
    const auto gear = parse("flight 50 78 100 90 0 0 0 0 1 2 18");
    const auto speed = parse("flight 50 78 100 90 456 1 40 1 2 1 1200");
    const auto mach = parse("testflight 50 78 100 90 0 0 41 0 3 2 5");
    const auto wing = parse("flight 50 78 100 90 1 0 1 0 4 1 1200");
    if (gear != Command{Mode::show, -1, 0, 50, 78, 100, 90, -1, 0, {1, 2, 18}} ||
        speed != Command{Mode::show, 455, 1, 50, 78, 100, 90, 39, 1, {2, 1, 1200}} ||
        mach != Command{Mode::preview, -1, 0, 50, 78, 100, 90, 40, 0, {3, 2, 5}} ||
        wing != Command{Mode::show, 0, 0, 50, 78, 100, 90, 0, 0, {4, 1, 1200}} ||
        parse("flight 100 100 200 100 10000000 1 10000 1 4 2 9999").mode != Mode::show ||
        parse("flight 50 78 100 90 0 0 0 0 1 2 0").mode != Mode::show ||
        parse("testflight 0 0 60 30 0 0 0 0 1 1 1").mode != Mode::preview) return 30;
    for (auto line : {"flight 50 78 100 90 0 0 0 0 1 2 522 500", "flight 50 78 100 90 0 0 0 0 1 2",
                      "flight 101 78 100 90 0 0 0 0 1 2 500", "testflight 50 101 100 90 0 0 0 0 1 2 500",
                      "flight 50 78 59 90 0 0 0 0 1 2 500", "flight 50 78 100 29 0 0 0 0 1 2 500",
                      "flight 50 78 100 90 10000001 0 0 0 1 2 500", "flight 50 78 100 90 1 2 0 0 1 2 500",
                      "flight 50 78 100 90 0 0 10001 0 1 2 500", "flight 50 78 100 90 0 0 1 2 1 2 500",
                      "flight 50 78 100 90 0 1 0 0 1 2 500", "flight 50 78 100 90 0 0 0 1 1 2 500",
                      "flight 50 78 100 90 0 0 0 0 0 2 500", "flight 50 78 100 90 0 0 0 0 5 2 500",
                      "flight 50 78 100 90 0 0 0 0 1 0 500", "flight 50 78 100 90 0 0 0 0 1 3 500",
                      "flight 50 78 100 90 0 0 0 0 1 1 0", "testflight 50 78 100 90 0 0 0 0 1 2 10000",
                      "flight 50 78 100 90 0 0 0 0 1 2 -1", "testflight 50 78 100 90 0 0 0 0 1 1 10000",
                      "flight 50 78 100 90 0 0 0 0 1 2 500.0", "flight 50 78 100 90 0 0 0 0 1 2 text"})
        if (parse(line).mode != Mode::hidden) return 31;
    if (warningLabel(gear.warning) != L"ШАССИ · +18 км/ч" ||
        warningLabel({1, 1, 20}) != L"ШАССИ · запас 20 км/ч" ||
        warningLabel({1, 2, 0}) != L"ШАССИ · на пределе" ||
        warningLabel(speed.warning) != L"СКОРОСТЬ · запас 1 200 км/ч" ||
        warningLabel(mach.warning) != L"МАХ · +0,05" || warningLabel({3, 1, 5}) != L"МАХ · запас 0,05" ||
        warningLabel({3, 2, 0}) != L"МАХ · на пределе" || warningLabel({3, 2, 125}) != L"МАХ · +1,25" ||
        warningLabel(wing.warning) != L"КРЫЛО · запас 1 200 км/ч") return 32;
    if (visibleAt(gear, 10, 1009) != gear || visibleAt(gear, 10, 1010).mode != Mode::hidden ||
        visibleAt(speed, 10, 1010) != parse("show 455 1 50 78 100 90") ||
        visibleAt(mach, 10, 3009) != mach || visibleAt(mach, 10, 3010).mode != Mode::hidden) return 33;

    // Sample both the upper border and glyph area of a single 100% row.
    enum class Ink { amber, red, teal };
    const auto hasInk = [](const Pixels& p, int row, Ink ink) {
        const int top = row * 54;
        if (!p.w || p.h < top + 48) return false;
        int edge = 0, letters = 0;
        for (int y = 0; y < 48; ++y) {
            for (int x = 0; x < p.w; ++x) {
                const auto* px = &p.bytes[4 * ((y + top) * p.w + x)];
                // Anti-aliased edge pixels have fractional coverage.
                const bool match = ink == Ink::teal ? px[1] > 75 && px[1] > px[2] * 1.5 && px[0] > px[2] :
                                   ink == Ink::red ? px[2] > 150 && px[2] > px[1] * 2 :
                                   px[2] > 150 && px[1] > px[2] * .55 && px[1] < px[2] * .78;
                if (!match) continue;
                if (y < 3) ++edge;
                if (y > 8 && y < 40 && x >= 50 && x < p.w - 8) ++letters;
            }
        }
        return edge > 15 && letters > 15;
    };
    const auto scene = [](const Command& c) { return compose(c, 96, 1920, 1080); };
    const auto triple = scene(speed), pair = scene(mach);
    if (triple.panel.h != 102 || pair.panel.h != 48) return 34;
    if (!hasInk(triple.panel, 0, Ink::amber) || !hasInk(triple.altitude, 0, Ink::red)) return 36;
    if (!hasInk(pair.panel, 0, Ink::red)) return 37;
    if (!hasInk(pair.altitude, 0, Ink::teal)) return 38;
    if (!hasInk(scene(parse("agl 39 0 50 78 100 90")).altitude, 0, Ink::red) ||
        !hasInk(scene(parse("agl 40 0 50 78 100 90")).altitude, 0, Ink::teal) ||
        !hasInk(scene(parse("testboth 455 1 50 78 100 90 39 1")).altitude, 0, Ink::red) ||
        !hasInk(scene(wing).altitude, 0, Ink::red) || !hasInk(scene(gear).panel, 0, Ink::red)) return 35;
    return 0;
}

int layoutTest() {
    const auto low = parse("both 455 1 50 0 100 90 39 0");
    const auto normal = parse("both 455 1 50 0 100 90 40 0");
    const auto sample = parse("testflight 50 50 100 90 456 1 37 0 1 2 500");
    const auto layout = [](const Command& c) { return compose(c, 96, 1920, 1080); };
    const auto a = layout(low), b = layout(normal), s = layout(sample);
    const auto fixed = [](const Scene& scene, bool duplicate) {
        const auto top = scene.boxes[topAgl], center = scene.boxes[centerAgl];
        const auto panel = scene.boxes[movable];
        return top.w && top.x == position(1920, top.w, 50) && !top.y && top.h == 48 &&
               (duplicate ? center == Box{top.x, 516, top.w, 48} : center == Box{}) &&
               !overlaps(top, panel) && !overlaps(center, panel) && !overlaps(top, center);
    };
    if (!fixed(a, true) || !fixed(b, false) || !fixed(s, true) ||
        a.boxes[movable].y != 54 || b.boxes[movable].y != 54 || s.boxes[movable].y != 570 ||
        &a.image(topAgl) != &a.image(centerAgl)) return 40;
    const auto solo = layout(parse("agl 39 0 0 100 100 90"));
    if (!fixed(solo, true) || solo.boxes[movable].w ||
        solo.boxes[topAgl] != a.boxes[topAgl] || solo.boxes[centerAgl] != a.boxes[centerAgl])
        return 41;
    const auto left = layout(parse("testboth 455 1 0 50 100 90 39 0"));
    if (!fixed(left, true) || left.boxes[movable].x || left.boxes[movable].y != 516) return 42;
    const auto expired = layout(visibleAt(low, 0, 1000));
    if (!fixed(layout(visibleAt(low, 0, 999)), true) || expired.boxes[topAgl].w ||
        expired.boxes[centerAgl].w || !expired.boxes[movable].w || expired.boxes[movable].y ||
        layout(visibleAt(low, 0, 1800)).boxes[movable].w ||
        layout(visibleAt(sample, 0, 3000)).boxes[centerAgl].w) return 43;
    for (const int width : {480, 1280, 1920}) {
        const int height = width == 480 ? 240 : width * 9 / 16;
        const auto scaled = compose(parse("flight 50 50 200 90 456 1 40 1 2 1 1200"), 144, width, height);
        const auto panel = scaled.boxes[movable], top = scaled.boxes[topAgl], center = scaled.boxes[centerAgl];
        if (!top.w || !center.w || !panel.w || top.y || center.y != position(height, center.h, 50) ||
            overlaps(panel, top) || overlaps(panel, center) || overlaps(top, center) ||
            panel.x + panel.w > width || panel.y + panel.h > height) return 44;
    }
    return 0;
}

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
                   parse("testagl 40 0 0 0 60 30"), parse("show 9999999 1 50 78 200 100"),
                   parse("both 9999999 1 0 0 200 100 9999 1")}) {
        const auto scene = compose(c, 96, 1920, 1080);
        int gold = 0, teal = 0;
        for (const auto slot : {movable, topAgl}) {
            if (!scene.boxes[slot].w) continue;
            const auto& p = scene.image(slot);
            if (p.bytes.empty() || p.bytes[3] != 0 || (c == test && (p.w != 142 || p.h != 48))) return 12;
            for (size_t i = 0; i < p.bytes.size(); i += 4) {
                const BYTE a = p.bytes[i + 3];
                if (std::max({p.bytes[i], p.bytes[i + 1], p.bytes[i + 2]}) > a) return 13;
                if (a == 255 && p.bytes[i + 2] > 245 && p.bytes[i + 1] > 210) {
                    if (slot != movable) return 17;
                    ++gold;
                }
                if (a == 255 && p.bytes[i] > 210 && p.bytes[i + 1] > 230 && p.bytes[i + 2] < 140) {
                    if (slot != topAgl) return 18;
                    ++teal;
                }
            }
        }
        if ((c.meters >= 0 ? gold < 15 : gold != 0) || (c.agl >= 0 ? teal < 15 : teal != 0)) return 14;
    }
    if (const auto result = flightTest()) return result;
    return layoutTest();
}

// Optional BMP on stdout, composited over an entirely synthetic backdrop.
int sample(std::string_view command) {
    constexpr int w = 480, h = 240;
    const auto c = parse(command);
    const auto scene = compose(c, 96, w, h);
    if (!scene.boxes[movable].w && !scene.boxes[topAgl].w) return 20;
    std::vector<BYTE> backdrop(w * h * 4);
    for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
            const int level = y > 121 + 19 * std::sin(.018 * x) ? 2 :
                              y > 84 + 29 * std::sin(.013 * x) ? 1 : 0;
            const int colors[][3] = {{206, 192, 172}, {104, 119, 98}, {57, 74, 63}};
            BYTE* out = &backdrop[4 * (y * w + x)];
            for (int k = 0; k < 3; ++k) out[k] = static_cast<BYTE>(colors[level][k] + y % 29 / 5);
            out[3] = 255;
            for (size_t i = 0; i < scene.boxes.size(); ++i) {
                const auto& box = scene.boxes[i];
                if (x < box.x || x >= box.x + box.w || y < box.y || y >= box.y + box.h) continue;
                const BYTE* src = &scene.image(i).bytes[4 * ((y - box.y) * box.w + x - box.x)];
                const double opacity = c.opacity / 100.;
                for (int k = 0; k < 3; ++k)
                    out[k] = static_cast<BYTE>(src[k] * opacity + out[k] * (1 - src[3] * opacity / 255));
            }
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
                       mode == L"--render-flight" ? sample("testflight 50 78 100 90 0 0 37 0 1 2 18") :
                       mode.empty() ? run(instance) : 2;
    GdiplusShutdown(token);
    return status;
}
