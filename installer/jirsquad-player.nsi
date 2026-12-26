; JIRSQUAD PLAYER installer (per-user, no admin rights required)
; Build the app exe first (see README), then:
;   makensis installer\jirsquad-player.nsi
Unicode true
!include "MUI2.nsh"

Name "JIRSQUAD PLAYER"
!ifndef STAGE_PACKAGE
  OutFile "..\JIRSQUADPlayer-4.2.2-Setup.exe"
!else
  OutFile "..\build\release422-dist\JIRSQUADPlayer-4.2.2-Setup.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\JIRSQUADPlayer"
InstallDirRegKey HKCU "Software\JIRSQUADPlayer" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
BrandingText "JIRSQUAD PLAYER"
VIProductVersion "4.2.2.0"
VIAddVersionKey "ProductName" "JIRSQUAD PLAYER"
VIAddVersionKey "FileDescription" "JIRSQUAD PLAYER Setup"
VIAddVersionKey "CompanyName" "JIRSQUAD"
VIAddVersionKey "FileVersion" "4.2.2.0"

!define MUI_ABORTWARNING
!define MUI_ICON "..\app-icon.ico"
!define MUI_UNICON "..\app-icon.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\JIRSQUADPlayer.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить JIRSQUAD PLAYER"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Section "JIRSQUAD PLAYER" SecMain

  SetOutPath "$INSTDIR"
!ifdef STAGE_PACKAGE
  File "..\build\release422-dist\JIRSQUADPlayer.exe"
!else
  File /oname=JIRSQUADPlayer.exe "..\dist\JIRSQUADPlayer-4.2.2-Portable.exe"
!endif
  SetOutPath "$INSTDIR\riff-source"
  File "..\riff\*.*"
  SetOutPath "$INSTDIR"
  File "..\README.md"
  File "..\tabler.LICENSE.txt"
  File "..\Перенос медиатеки.bat"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\JIRSQUADPlayer" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayName" "JIRSQUAD PLAYER"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayVersion" "4.2.2"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "Publisher" "JIRSQUAD"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "DisplayIcon" "$INSTDIR\JIRSQUADPlayer.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\JIRSQUADPlayer" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\JIRSQUAD PLAYER"
  CreateShortcut "$SMPROGRAMS\JIRSQUAD PLAYER\JIRSQUAD PLAYER.lnk" "$INSTDIR\JIRSQUADPlayer.exe" "" "$INSTDIR\JIRSQUADPlayer.exe" 0
  CreateShortcut "$DESKTOP\JIRSQUAD PLAYER.lnk" "$INSTDIR\JIRSQUADPlayer.exe" "" "$INSTDIR\JIRSQUADPlayer.exe" 0
SectionEnd

Section Uninstall

  Delete "$DESKTOP\JIRSQUAD PLAYER.lnk"
  Delete "$SMPROGRAMS\JIRSQUAD PLAYER\JIRSQUAD PLAYER.lnk"
  RMDir "$SMPROGRAMS\JIRSQUAD PLAYER"

  Delete "$INSTDIR\JIRSQUADPlayer.exe"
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
  ; Note: %LOCALAPPDATA%\JIRSQUADPlayer\profile (browser profile, library)
  ; is intentionally kept so reinstalling does not lose user data.
SectionEnd
