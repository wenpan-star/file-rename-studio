:: filename: install-deps.bat
@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul

echo ============================================
echo  文件批量重命名专家 - 依赖自动检测与安装
echo ============================================
echo.

set "SCRIPT_DIR=%~dp0"
set "LIB_DIR=%SCRIPT_DIR%lib"
set "RETRY_MAX=3"
set "RETRY_DELAY=2"

if not exist "%LIB_DIR%" (
    echo [INFO] 创建 lib 目录: %LIB_DIR%
    mkdir "%LIB_DIR%"
)

set "DOWNLOAD_SUCCESS=0"
set "DOWNLOAD_FAILED=0"
set "DOWNLOAD_SKIPPED=0"

call :EnsureDependency "jszip.min.js"      "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"                       50000
call :EnsureDependency "FileSaver.min.js"  "https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js"           1000
call :EnsureDependency "xlsx.full.min.js"  "https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js"                     400000

echo.
echo ============================================
echo  依赖检测完成
echo  成功: %DOWNLOAD_SUCCESS%  失败: %DOWNLOAD_FAILED%  跳过: %DOWNLOAD_SKIPPED%
echo ============================================

call :DetectRuntime

echo.
echo 提示: ES Module 需通过 HTTP 服务访问 index.html。
echo 例如: python -m http.server 8000
echo   或: npx http-server -p 8000
echo.
pause
exit /b 0

:EnsureDependency
set "DEP_NAME=%~1"
set "DEP_URL=%~2"
set "DEP_MINSIZE=%~3"
set "DEP_PATH=%LIB_DIR%\%DEP_NAME%"

if exist "%DEP_PATH%" (
    for %%A in ("%DEP_PATH%") do set "DEP_SIZE=%%~zA"
    if !DEP_SIZE! GEQ %DEP_MINSIZE% (
        echo [SKIP] %DEP_NAME% 已存在 ^(大小: !DEP_SIZE! 字节^)
        set /a DOWNLOAD_SKIPPED+=1
        exit /b 0
    ) else (
        echo [WARN] %DEP_NAME% 大小异常 ^(!DEP_SIZE! 字节^)，将重新下载
        del /f /q "%DEP_PATH%" >nul 2>&1
    )
)

echo [INFO] 开始下载: %DEP_NAME%
set /a CURRENT_ATTEMPT=0

:RetryDownload
set /a CURRENT_ATTEMPT+=1
echo   [尝试 !CURRENT_ATTEMPT!/%RETRY_MAX%] %DEP_URL%

powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '%DEP_URL%' -OutFile '%DEP_PATH%' -UseBasicParsing -TimeoutSec 90; exit 0 } catch { Write-Host $_.Exception.Message; exit 1 }"

if not exist "%DEP_PATH%" (
    if !CURRENT_ATTEMPT! LSS %RETRY_MAX% (
        echo   [WARN] 下载失败，等待 %RETRY_DELAY% 秒后重试...
        timeout /t %RETRY_DELAY% /nobreak >nul
        goto :RetryDownload
    ) else (
        echo   [ERROR] 下载失败: %DEP_NAME% ^(已达最大重试次数^)
        set /a DOWNLOAD_FAILED+=1
        exit /b 1
    )
)

for %%A in ("%DEP_PATH%") do set "DEP_SIZE=%%~zA"
if !DEP_SIZE! GEQ %DEP_MINSIZE% (
    echo   [OK] %DEP_NAME% 下载完成 ^(大小: !DEP_SIZE! 字节^)
    set /a DOWNLOAD_SUCCESS+=1
    exit /b 0
) else (
    echo   [ERROR] %DEP_NAME% 大小异常 ^(!DEP_SIZE! 字节^)
    del /f /q "%DEP_PATH%" >nul 2>&1
    if !CURRENT_ATTEMPT! LSS %RETRY_MAX% (
        echo   [WARN] 重试...
        timeout /t %RETRY_DELAY% /nobreak >nul
        goto :RetryDownload
    )
    set /a DOWNLOAD_FAILED+=1
    exit /b 1
)

:DetectRuntime
echo.
echo [INFO] 检测可选运行时...
where python >nul 2>&1
if !errorlevel! EQU 0 (
    echo   [OK] Python 已安装
) else (
    echo   [MISS] Python 未安装 ^(可选，用于本地静态服务器^)
)
where node >nul 2>&1
if !errorlevel! EQU 0 (
    echo   [OK] Node.js 已安装
) else (
    echo   [MISS] Node.js 未安装 ^(可选^)
)
where npx >nul 2>&1
if !errorlevel! EQU 0 (
    echo   [OK] npx 可用
) else (
    echo   [MISS] npx 不可用 ^(可选^)
)
exit /b 0