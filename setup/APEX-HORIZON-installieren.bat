@echo off
title APEX HORIZON installieren
echo.
echo   APEX HORIZON wird heruntergeladen (ca. 240 MB).
echo   Das dauert je nach Internet ein paar Minuten. Bitte dieses Fenster offen lassen.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "& { $ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $d=Join-Path $env:TEMP 'apexsetup'; New-Item -ItemType Directory -Force $d | Out-Null; $b='https://raw.githubusercontent.com/rerichjonas10-create/Game/87c304e6630c130d28a88077a882240cf32cfc03/setup/APEX-HORIZON-Setup.exe.part'; $out=Join-Path $d 'APEX-HORIZON-Setup.exe'; $fs=[IO.File]::Create($out); foreach($i in 0..3){ Write-Host ('  Teil '+($i+1)+' von 4 wird geladen ...'); $p=Join-Path $d ('p'+$i); Invoke-WebRequest -UseBasicParsing ($b+$i) -OutFile $p; $x=[IO.File]::ReadAllBytes($p); $fs.Write($x,0,$x.Length); Remove-Item $p }; $fs.Close(); if((Get-FileHash $out -Algorithm SHA256).Hash -ne '906BDB914D795D16D183EEBCA7AC9DE15336CE981AFC5134843A9FB0296BE782'){ throw 'Download beschaedigt. Bitte die Datei nochmal starten.' }; Write-Host '  Installation startet ...'; Start-Process $out -Wait; Remove-Item -Recurse -Force $d; Write-Host ''; Write-Host '  Fertig! APEX HORIZON liegt jetzt auf deinem Desktop.' }"
if errorlevel 1 (echo. & echo   Da ist etwas schiefgegangen. Bitte Internet pruefen und nochmal starten. & pause & exit /b 1)
echo.
pause
