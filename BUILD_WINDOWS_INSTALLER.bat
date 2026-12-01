@echo off
setlocal
set "ROOT=%~dp0"
set "NODE=%ROOT%runtime\node\node.exe"
if not exist "%NODE%" set "NODE=node.exe"
"%NODE%" "%ROOT%automation\build_windows_installer_source.mjs"
if errorlevel 1 exit /b %errorlevel%

set "MAKENSIS="
if exist "%ProgramFiles(x86)%\NSIS\makensis.exe" set "MAKENSIS=%ProgramFiles(x86)%\NSIS\makensis.exe"
if not defined MAKENSIS if exist "%ProgramFiles%\NSIS\makensis.exe" set "MAKENSIS=%ProgramFiles%\NSIS\makensis.exe"
if not defined MAKENSIS for /f "delims=" %%I in ('where makensis.exe 2^>nul') do if not defined MAKENSIS set "MAKENSIS=%%I"
if not defined MAKENSIS (
  echo NSIS makensis.exe was not found.
  exit /b 1
)
"%MAKENSIS%" /INPUTCHARSET UTF8 /WX "%ROOT%installer\windows\property-list-automation.nsi"
if errorlevel 1 exit /b %errorlevel%
echo Installer build complete.
exit /b 0
