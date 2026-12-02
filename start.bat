@echo off
title Chess Game Review
cd /d "%~dp0"

echo ============================================
echo   Chess Game Review wird gestartet...
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [FEHLER] Node.js wurde nicht gefunden. Bitte zuerst Node.js installieren.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installiere Abhaengigkeiten...
  call npm install
  if errorlevel 1 (
    echo [FEHLER] npm install fehlgeschlagen.
    pause
    exit /b 1
  )
)

echo Oeffne http://localhost:3000 im Browser...
echo (Fenster einfach offen lassen; zum Beenden Fenster schliessen oder Strg+C druecken.)
echo.

start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3000"
call npm run dev
pause
