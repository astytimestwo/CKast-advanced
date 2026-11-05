@echo off
setlocal enabledelayedexpansion
title CKast Advanced - Laptop PC Audio Server

set "SCRIPT_DIR=%~dp0"
set "CKAST_MEDIA_DIR=D:\ckast_d"
cd /d "%SCRIPT_DIR%"

echo ===================================================
echo   CKast Advanced - PC Audio LAN Server
echo ===================================================
echo.

if not exist "%CKAST_MEDIA_DIR%" (
    mkdir "%CKAST_MEDIA_DIR%"
)

if not exist "%SCRIPT_DIR%pc-broadcaster\server.js" (
    echo [!] Error: pc-broadcaster\server.js not found in %SCRIPT_DIR%
    pause
    exit /b 1
)

echo [*] Checking port 8080 availability...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8080" ^| findstr "LISTENING"') do (
    set "PORT_PID=%%a"
    if defined PORT_PID (
        echo [*] Terminating previous process on port 8080 - PID !PORT_PID!...
        taskkill /F /PID !PORT_PID! >nul 2>&1
    )
)

echo [*] Local Media Directory: %CKAST_MEDIA_DIR%\
echo [*] Laptop IP Addresses:
for /f "tokens=2 delims=:" %%i in ('ipconfig ^| findstr /i "IPv4"') do (
    set "IP_ADDR=%%i"
    set "IP_ADDR=!IP_ADDR: =!"
    if not "!IP_ADDR!"=="" (
        echo     --^> !IP_ADDR!
    )
)
echo.
echo [*] Enter your Laptop IP in CKast TV app Settings on your TV.
echo [*] Starting audio server on port 8080...
echo [*] PC subtitle picker: http://127.0.0.1:8080/subtitles/
echo [*] Double-click open-subtitles.bat to open the picker anytime.
echo.

cd /d "%SCRIPT_DIR%pc-broadcaster"
node server.js

echo.
echo [!] Server stopped.
pause
