@echo off
call "%~dp0windows.bat" run.py --new
if errorlevel 1 (echo ERROR - see message above) else (echo Done)
pause
