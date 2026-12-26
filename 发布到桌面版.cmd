@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo === 发布到桌面版 ===
echo 会先把现在的安装版备份到 _backups，再覆盖，最后校验；失败自动回滚。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\publish.ps1"
set RC=%errorlevel%
echo.
if "%RC%"=="0" (
  echo [OK] 发布完成。如果知行台正开着，关掉再打开就是新版。
) else (
  echo [X] 没发成功，已经回到发布前的状态。上面有原因。
)
pause