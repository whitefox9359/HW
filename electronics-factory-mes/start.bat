@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動電子廠加工進度追蹤系統...
start "" http://localhost:3000
node src\server.js
pause
