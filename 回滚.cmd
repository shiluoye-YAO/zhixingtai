@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo === 回滚到上一份备份 ===
echo 会把安装版恢复成 _backups 里最新的那一份。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\rollback.ps1"
echo.
pause