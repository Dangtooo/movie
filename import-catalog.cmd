@echo off
setlocal
cd /d "%~dp0backend" || exit /b 1
if not exist "..\.venv\Scripts\python.exe" (
  echo Missing .venv. See docs\TRANSFER_CATALOG_TO_SUPABASE.md
  pause
  exit /b 1
)
"..\.venv\Scripts\python.exe" -X utf8 -m scripts.transfer_catalog --apply
if errorlevel 1 echo Import did not finish. Do not share your connection URI.
pause
