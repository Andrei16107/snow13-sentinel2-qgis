@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONDONTWRITEBYTECODE=1"
set "LAUNCH="
for %%V in (3.44 3.40) do (
  for /d %%I in ("%ProgramFiles%\QGIS %%V.*") do (
    for %%B in (python-qgis-ltr.bat python-qgis.bat) do (
      if not defined LAUNCH if exist "%%~fI\bin\%%B" set "LAUNCH=%%~fI\bin\%%B"
    )
  )
)
if not defined LAUNCH if exist "C:\OSGeo4W\bin\python-qgis-ltr.bat" set "LAUNCH=C:\OSGeo4W\bin\python-qgis-ltr.bat"
if not defined LAUNCH (
  echo Install QGIS Desktop 3.44 LTR from https://qgis.org/downloads-list/
  echo Or use OSGeo4W Shell as shown in START.txt
  exit /b 1
)
pushd "%~dp0"
call "%LAUNCH%" %*
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
