@echo off
echo Extract LEGO Star Wars: The Skywalker Saga files for Blender (read-only, the game is not changed).
echo.
echo Type part of a file path, for example:  basic_male_minifig   r2d2   clonetrooper   fight_combo_jedi
set /p SEARCH=Search: 
if "%SEARCH%"=="" exit /b
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0extract-anims.ps1" -Out "extracted" -Search "%SEARCH%"
pause
