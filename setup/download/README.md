# APEX-HORIZON-Download.exe (Link fuer Freunde)

Kleines Windows-Programm (~280 KB), das die 4 Installer-Teile aus `setup/` (gepinnt auf Commit + SHA256 in `laden.ps1`) laedt, prueft und `APEX-HORIZON-Setup.exe /S` startet.
Grund: Die .bat wird von Browsern/Messengern als Text angezeigt oder blockiert; eine .exe ueber raw.githubusercontent wird normal heruntergeladen.

Neu bauen (nach neuem App-Installer: Commit und Hash in laden.ps1 anpassen):

    cd setup/download && cp ../../desktop/installer/icon.ico . && makensis download.nsi && mv APEX-HORIZON-Download.exe ..
