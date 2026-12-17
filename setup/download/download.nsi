Unicode true
!include "MUI2.nsh"
Name "APEX HORIZON"
Caption "APEX HORIZON herunterladen"
OutFile "APEX-HORIZON-Download.exe"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ShowInstDetails show
BrandingText "APEX HORIZON"
VIProductVersion "1.0.5.0"
VIAddVersionKey /LANG=1031 "ProductName" "APEX HORIZON"
VIAddVersionKey /LANG=1031 "FileDescription" "APEX HORIZON herunterladen und installieren"
VIAddVersionKey /LANG=1031 "FileVersion" "1.0.5"
VIAddVersionKey /LANG=1031 "LegalCopyright" "APEX HORIZON"
!define MUI_ICON "icon.ico"
!define MUI_WELCOMEPAGE_TITLE "APEX HORIZON"
!define MUI_WELCOMEPAGE_TEXT "Dieses kleine Programm laedt das Spiel APEX HORIZON herunter (ca. 240 MB) und installiert es.$\r$\n$\r$\nDas dauert je nach Internet ein paar Minuten.$\r$\n$\r$\nKlicke auf Weiter."
!define MUI_FINISHPAGE_TITLE "Fertig!"
!define MUI_FINISHPAGE_TEXT "APEX HORIZON ist installiert. Du findest es als Symbol auf deinem Desktop.$\r$\n$\r$\nZum Online-Spielen: im Spielmenue auf BEITRETEN und den Code deines Freundes eingeben."
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\Programs\APEX HORIZON\APEX HORIZON.exe"
!define MUI_FINISHPAGE_RUN_TEXT "APEX HORIZON jetzt starten"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "German"

Section "Laden"
  SetDetailsPrint both
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "laden.ps1"
  DetailPrint "APEX HORIZON wird heruntergeladen (ca. 240 MB) ..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\laden.ps1" "$TEMP\APEX-HORIZON-Setup.exe"'
  Pop $0
  StrCmp $0 "0" ok
    MessageBox MB_ICONEXCLAMATION "Der Download hat nicht geklappt. Bitte Internet pruefen und das Programm nochmal starten."
    Delete "$TEMP\APEX-HORIZON-Setup.exe"
    Abort "Download fehlgeschlagen."
  ok:
  DetailPrint "Spiel wird installiert ..."
  ExecWait '"$TEMP\APEX-HORIZON-Setup.exe" /S' $1
  Delete "$TEMP\APEX-HORIZON-Setup.exe"
  DetailPrint "Fertig."
SectionEnd
