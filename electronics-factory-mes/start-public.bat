@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動電子廠加工進度追蹤系統（本機伺服器 + 外網安全通道）...
start "MES Server" cmd /k "cd /d "%~dp0" && node src\server.js"
timeout /t 2 /nobreak >nul
echo 正在建立外網 HTTPS 通道，請複製下方出現的 https://xxxx.lhr.life 網址：
ssh -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -R 80:127.0.0.1:3000 nokey@localhost.run
pause
