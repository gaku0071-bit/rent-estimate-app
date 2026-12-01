@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0automation\run_windows.ps1" -RealproValidation
if errorlevel 1 (
  echo Validation startup stopped. Do not bypass Windows or administrator policy.
  pause
  exit /b 1
)
