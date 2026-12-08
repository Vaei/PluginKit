@echo off
rem Builds PluginKit from this checkout, installs it over the installed copy and starts it. Run with PluginKit closed.
setlocal
cd /d "%~dp0"

tasklist /fi "imagename eq PluginKit.exe" /nh | find /i "PluginKit.exe" >nul
if not errorlevel 1 (
  echo PluginKit is still running. Close it, then run this again.
  pause
  exit /b 1
)

rem A fresh output folder each time: another Electron app that touched dist\...\app.asar keeps it locked.
set OUT=%TEMP%\PluginKit-update-%RANDOM%%RANDOM%

echo Building...
call npm install || goto failed
call npx electron-vite build || goto failed
call npx electron-builder --win --publish never -c.directories.output="%OUT%" || goto failed

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set VERSION=%%v
set SETUP=%OUT%\PluginKit-Setup-%VERSION%.exe
if not exist "%SETUP%" (
  echo %SETUP% was not built.
  goto failed
)

echo Installing %VERSION%...
"%SETUP%" /S || goto failed
rmdir /s /q "%OUT%" 2>nul

set APP=%LOCALAPPDATA%\Programs\PluginKit\PluginKit.exe
if not exist "%APP%" (
  echo The installer finished, but %APP% is missing.
  goto failed
)
start "" "%APP%"
exit /b 0

:failed
echo Update failed; see the messages above.
pause
exit /b 1
