@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo === 卸载知行台 ===
echo 会关闭正在运行的知行台，删除程序目录、快捷方式和卸载项；任务与设置默认保留。
echo 要连数据一起删，请在命令行运行：tools\uninstall.ps1 -PurgeData
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\uninstall.ps1" %*
set RC=%errorlevel%
echo.
pause
exit /b %RC%
