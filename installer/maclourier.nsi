; MACLOURIER | МАКЛЮРЬЕР installer (per-user, no admin rights required)
; Build the app exe first (see README), then:
;   makensis installer\maclourier.nsi
Unicode true
!include "MUI2.nsh"

Name "MACLOURIER | МАКЛЮРЬЕР"
!ifndef STAGE_PACKAGE
  OutFile "..\MACLOURIER-4.2.3-Setup.exe"
!else
  OutFile "..\build\release423-dist\MACLOURIER-4.2.3-Setup.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\MACLOURIER"
InstallDirRegKey HKCU "Software\JIRSQUADPlayer" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
BrandingText "MACLOURIER | МАКЛЮРЬЕР"
VIProductVersion "4.2.3.0"
VIAddVersionKey "ProductName" "MACLOURIER | МАКЛЮРЬЕР"
VIAddVersionKey "FileDescription" "MACLOURIER | МАКЛЮРЬЕР Setup"
VIAddVersionKey "CompanyName" "MACLOURIER"
VIAddVersionKey "FileVersion" "4.2.3.0"

!define MUI_ABORTWARNING
!define MUI_ICON "..\app-icon.ico"
!define MUI_UNICON "..\app-icon.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\MACLOURIER.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить MACLOURIER | МАКЛЮРЬЕР"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Section "MACLOURIER | МАКЛЮРЬЕР" SecMain

  SetOutPath "$INSTDIR"
!ifdef STAGE_PACKAGE
  File "..\build\release423-dist\MACLOURIER.exe"
!else
  File /oname=MACLOURIER.exe "..\dist\MACLOURIER-4.2.3-Portable.exe"
!endif
  SetOutPath "$INSTDIR\riff-source"
  File "..\riff\*.*"
  SetOutPath "$INSTDIR"
  File "..\README.md"
  File "..\tabler.LICENSE.txt"
  File "..\Перенос медиатеки.bat"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\JIRSQUADPlayer" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayName" "MACLOURIER | МАКЛЮРЬЕР"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayVersion" "4.2.3"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "Publisher" "MACLOURIER"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayIcon" "$INSTDIR\MACLOURIER.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "NoRepair" 1

  ; Replace shortcuts owned by the previous installation in this directory.
  IfFileExists "$INSTDIR\JIRSQUADPlayer.exe" 0 newShortcuts
    Delete "$DESKTOP\JIRSQUAD PLAYER.lnk"
    Delete "$SMPROGRAMS\JIRSQUAD PLAYER\JIRSQUAD PLAYER.lnk"
    RMDir "$SMPROGRAMS\JIRSQUAD PLAYER"
    Delete "$INSTDIR\JIRSQUADPlayer.exe"
  newShortcuts:
  CreateDirectory "$SMPROGRAMS\MACLOURIER"
  CreateShortcut "$SMPROGRAMS\MACLOURIER\MACLOURIER — МАКЛЮРЬЕР.lnk" "$INSTDIR\MACLOURIER.exe" "" "$INSTDIR\MACLOURIER.exe" 0
  CreateShortcut "$DESKTOP\MACLOURIER — МАКЛЮРЬЕР.lnk" "$INSTDIR\MACLOURIER.exe" "" "$INSTDIR\MACLOURIER.exe" 0
SectionEnd

Section Uninstall

  Delete "$DESKTOP\MACLOURIER — МАКЛЮРЬЕР.lnk"
  Delete "$SMPROGRAMS\MACLOURIER\MACLOURIER — МАКЛЮРЬЕР.lnk"
  RMDir "$SMPROGRAMS\MACLOURIER"

  Delete "$INSTDIR\MACLOURIER.exe"
  Delete "$INSTDIR\riff-source\*.js"
  Delete "$INSTDIR\riff-source\*.cjs"
  Delete "$INSTDIR\riff-source\LICENSE"
  Delete "$INSTDIR\riff-source\*-LICENSE.txt"
  Delete "$INSTDIR\riff-source\NOTICE.md"
  RMDir "$INSTDIR\riff-source"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\tabler.LICENSE.txt"
  Delete "$INSTDIR\Перенос медиатеки.bat"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "Software\JIRSQUADPlayer"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer"
  ; Keep the WebView2 profile, library and login data across reinstalls.
SectionEnd
