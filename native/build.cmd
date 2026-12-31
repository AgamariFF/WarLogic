@echo off
setlocal
pushd "%~dp0" || exit /b 1
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvarsall.bat" x64 10.0.26100.0
if errorlevel 1 exit /b 1
cl.exe /nologo /std:c++20 /utf-8 /permissive- /EHsc /O2 /MT /W4 /guard:cf capture.cpp /Fe:WarLogicCapture.exe /link /INCREMENTAL:NO /guard:cf windowsapp.lib user32.lib dwmapi.lib d3d11.lib dxgi.lib
set "result=%errorlevel%"
popd
exit /b %result%
