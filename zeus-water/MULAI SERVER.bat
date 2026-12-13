@echo off
title Zeus Water - Server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js belum terpasang.
  echo  Download di https://nodejs.org  lalu jalankan file ini lagi.
  echo.
  pause
  exit /b 1
)

echo.
echo  Menjalankan Zeus Water di http://127.0.0.1:8080
echo  Browser akan terbuka otomatis. Tutup jendela ini untuk mematikan server.
echo.

start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & explorer http://127.0.0.1:8080"

node server.mjs
pause
