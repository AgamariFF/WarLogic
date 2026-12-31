// Optional Windows Graphics Capture helper. Only stdin "sample" requests
// cause a GPU readback, and only the bottom-right square is transferred.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {
using namespace winrt::Windows::Graphics::Capture;
using winrt::check_hresult;
using winrt::com_ptr;
using winrt::Windows::Graphics::DirectX::DirectXPixelFormat;
using winrt::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
using Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess;

struct Window {
    HWND handle{};
    DWORD pid{};
    bool operator==(const Window&) const = default;
};

// Check the public title before requesting the minimum access to check the
// executable's filename. Reject hidden, minimized and cloaked windows.
Window identify(HWND window) noexcept {
    if (!IsWindowVisible(window) || IsIconic(window)) return {};
    wchar_t text[64]{};
    if (!GetWindowTextW(window, text, ARRAYSIZE(text))) return {};
    const std::wstring_view title(text);
    if (title != L"War Thunder" && !title.starts_with(L"War Thunder ")) return {};
    DWORD cloaked = 0;
    if (FAILED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) || cloaked)
        return {};
    DWORD pid = 0;
    if (!GetWindowThreadProcessId(window, &pid) || !pid) return {};
    winrt::handle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)};
    if (!process) return {};
    wchar_t path[32768];
    DWORD length = ARRAYSIZE(path);
    if (!QueryFullProcessImageNameW(process.get(), 0, path, &length)) return {};
    const wchar_t* name = std::wcsrchr(path, L'\\');
    if (!name || _wcsicmp(name + 1, L"aces.exe") != 0) return {};
    return {window, pid};
}

Window gameWindow() noexcept {
    Window found{};
    const auto visit = [](HWND hwnd, LPARAM param) noexcept -> BOOL {
        const auto candidate = identify(hwnd);
        if (!candidate.handle) return TRUE;
        auto& current = *reinterpret_cast<Window*>(param);
        if (current.handle) return FALSE;  // Ambiguous. Never guess.
        current = candidate;
        return TRUE;
    };
    return EnumWindows(visit, reinterpret_cast<LPARAM>(&found)) ? found : Window{};
}

struct Sample {
    std::array<std::uint32_t, 3> header{};
    std::vector<std::uint8_t> pixels;
    bool send() const {
        return std::fwrite(header.data(), sizeof(header[0]), header.size(), stdout) == header.size() &&
            (pixels.empty() || std::fwrite(pixels.data(), 1, pixels.size(), stdout) == pixels.size()) &&
            std::fflush(stdout) == 0;
    }
};

// The frame pool owns GPU surfaces. Keep at most one pending frame, replacing
// stale ones without copying any pixels. The callback never touches Capture.
struct Latest {
    std::mutex lock;
    Direct3D11CaptureFrame pending{nullptr};
    Direct3D11CaptureFrame swap(Direct3D11CaptureFrame frame = nullptr) {
        std::lock_guard guard(lock);
        return std::exchange(pending, std::move(frame));
    }
};

bool recent(std::int64_t timestamp) noexcept {
    LARGE_INTEGER ticks{}, frequency{};
    if (!QueryPerformanceCounter(&ticks) || !QueryPerformanceFrequency(&frequency)) return false;
    const auto age = ticks.QuadPart * 1.0e7 / frequency.QuadPart - timestamp;
    // Presentation timestamps can lead the current QPC by a refresh interval.
    // Allow a 50 ms lead but still discard frames over 250 ms old (100 ns ticks).
    return age >= -500000 && age <= 2500000;
}

class Capture {
    com_ptr<ID3D11Device> device_;
    com_ptr<ID3D11DeviceContext> context_;
    com_ptr<ID3D11Texture2D> crop_;
    GraphicsCaptureItem item_{nullptr};
    Direct3D11CaptureFramePool pool_{nullptr};
    GraphicsCaptureSession session_{nullptr};
    Direct3D11CaptureFramePool::FrameArrived_revoker arrived_;
    std::shared_ptr<Latest> latest_ = std::make_shared<Latest>();
    std::int64_t lastTime_ = 0;
    std::uint32_t width_ = 0, height_ = 0, side_ = 0;

public:
    const Window window;
    explicit Capture(Window target) : window(target) {
        check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION,
            device_.put(), nullptr, context_.put()));
        winrt::Windows::Foundation::IInspectable wrapped{nullptr};
        check_hresult(CreateDirect3D11DeviceFromDXGIDevice(device_.as<IDXGIDevice>().get(),
            reinterpret_cast<IInspectable**>(winrt::put_abi(wrapped))));

        auto factory = winrt::get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
        if (identify(window.handle) != window) throw winrt::hresult_error(E_ABORT);
        check_hresult(factory->CreateForWindow(window.handle, winrt::guid_of<IGraphicsCaptureItem>(),
                                              winrt::put_abi(item_)));
        const auto size = item_.Size();
        if (size.Width <= 0 || size.Height <= 0 || size.Width > D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION ||
            size.Height > D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION) throw winrt::hresult_error(E_INVALIDARG);
        width_ = size.Width;
        height_ = size.Height;
        side_ = static_cast<std::uint32_t>(std::lround(std::min(height_ * 0.40, width_ * 0.5)));
        if (!side_) throw winrt::hresult_error(E_INVALIDARG);

        D3D11_TEXTURE2D_DESC desc{};
        desc.Width = desc.Height = side_;
        desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
        desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
        desc.Usage = D3D11_USAGE_STAGING;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        check_hresult(device_->CreateTexture2D(&desc, nullptr, crop_.put()));
        pool_ = Direct3D11CaptureFramePool::CreateFreeThreaded(wrapped.as<IDirect3DDevice>(),
            DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size);
        arrived_ = pool_.FrameArrived(winrt::auto_revoke, [slot = latest_](const auto& source, const auto&) noexcept {
            try {
                if (auto frame = source.TryGetNextFrame()) {
                    if (auto old = slot->swap(std::move(frame))) old.Close();
                }
            } catch (...) { /* The pool can close while this callback is in flight. */ }
        });
        session_ = pool_.CreateCaptureSession(item_);
        if (gameWindow() != window) throw winrt::hresult_error(E_ABORT);
        session_.StartCapture();
    }

    ~Capture() {
        arrived_.revoke();
        try { session_.Close(); } catch (...) {}
        try { if (auto pending = latest_->swap()) pending.Close(); } catch (...) {}
        try { pool_.Close(); } catch (...) {}
    }

    Sample sample() {
        auto frame = latest_->swap();
        if (!frame) return {};
        const auto timestamp = frame.SystemRelativeTime().count();
        if (timestamp <= lastTime_ || !recent(timestamp)) return {};
        const auto size = frame.ContentSize();
        // On resize discard this frame. Reopening on the next request avoids
        // both reading outside the old texture and emitting a truncated crop.
        if (size.Width != static_cast<int>(width_) || size.Height != static_cast<int>(height_))
            throw winrt::hresult_error(E_CHANGED_STATE);
        com_ptr<ID3D11Texture2D> surface;
        check_hresult(frame.Surface().as<IDirect3DDxgiInterfaceAccess>()->GetInterface(
            __uuidof(ID3D11Texture2D), surface.put_void()));
        D3D11_TEXTURE2D_DESC actual{};
        surface->GetDesc(&actual);
        if (actual.Width < width_ || actual.Height < height_ || actual.Format != DXGI_FORMAT_B8G8R8A8_UNORM)
            throw winrt::hresult_error(E_CHANGED_STATE);
        const D3D11_BOX box{width_ - side_, height_ - side_, 0, width_, height_, 1};
        const size_t row = static_cast<size_t>(side_) * 4;
        Sample result{{width_, height_, side_}, std::vector<std::uint8_t>(row * side_)};
        if (identify(window.handle) != window) return {};
        context_->CopySubresourceRegion(crop_.get(), 0, 0, 0, 0, surface.get(), 0, &box);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        check_hresult(context_->Map(crop_.get(), 0, D3D11_MAP_READ, 0, &mapped));
        const auto* start = static_cast<const std::uint8_t*>(mapped.pData);
        for (size_t y = 0; y < side_; ++y)
            std::memcpy(result.pixels.data() + y * row, start + y * mapped.RowPitch, row);
        context_->Unmap(crop_.get(), 0);
        frame.Close();
        lastTime_ = timestamp;
        if (!recent(timestamp) || gameWindow() != window) return {};
        return result;
    }
};

int serve() {
    std::unique_ptr<Capture> capture;
    const bool supported = GraphicsCaptureSession::IsSupported();
    if (!supported) std::fputs("WGC unavailable\n", stderr);
    std::string command;
    while (std::getline(std::cin, command)) {
        if (command != "sample") continue;
        Sample result;
        try {
            const auto target = supported ? gameWindow() : Window{};
            if (capture && capture->window != target) capture.reset();
            if (!capture && target.handle) capture = std::make_unique<Capture>(target);
            if (capture) result = capture->sample();
        } catch (...) {
            capture.reset();
            std::fputs("WGC sample unavailable\n", stderr);
        }
        if (!result.send()) return 1;
    }
    return 0;
}
}  // namespace

int main() try {
    if (_setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    const int status = serve();
    winrt::uninit_apartment();
    return status;
} catch (...) {
    std::fputs("WGC initialization failed\n", stderr);
    return 1;
}
