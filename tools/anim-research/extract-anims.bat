@echo off
echo Copying animation files out of the game archives (read-only)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0extract-anims.ps1"
pause
