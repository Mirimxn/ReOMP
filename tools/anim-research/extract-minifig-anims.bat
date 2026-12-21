@echo off
echo Copying the shared minifig animations out of the game archives (read-only)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0extract-anims.ps1" -Out "minifig-anims" -Pattern "^chars/sharedanims/sharedanims_minifig/basic_male_minifig/|^chars/sharedanims/sharedanims_minifig/[^/]*/(celebrate|dance|taunt|wave|fight_x)[^/]*$|^chars/super_character/super_minifig/super_minifig_skeleton|^chars/minifig/clonetrooper/animation/"
pause
