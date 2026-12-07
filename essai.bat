@echo off
rem Double-cliquez : la console devient accessible aux telephones du meme Wi-Fi. Fermez la fenetre pour arreter.
cd /d "%~dp0"
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"
node tools\essai.js
pause
