@echo off
rem Double-cliquez sur ce fichier pour relier la console a l'adresse Gmail du parti
cd /d "%~dp0"
node tools\configurer-email.js
if errorlevel 1 goto fin
echo Redemarrage du serveur...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }; Start-Sleep -Seconds 1; Start-Process node -ArgumentList 'server/index.js' -WindowStyle Hidden"
echo Termine : la console envoie maintenant les e-mails.
:fin
echo.
pause
