@echo off
call "%~dp0windows.bat" check.py
if errorlevel 1 (echo ERROR - see message above) else (echo Done)
pause
