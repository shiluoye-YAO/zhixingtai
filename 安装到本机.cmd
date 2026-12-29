@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo === 安装知行台到本机 ===
echo 默认装到 %%LOCALAPPDATA%%\Programs\Zhixingtai，保留已有数据；会建桌面/开始菜单快捷方式和卸载项。
echo 也可以直接双击「知行台安装器.exe」用图形界面安装。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\install.ps1" %*
set RC=%errorlevel%
echo.
if "%RC%"=="0" (
  echo [OK] 安装完成。
) else (
  echo [X] 安装失败，看上面的原因。
)
pause
exit /b %RC%
