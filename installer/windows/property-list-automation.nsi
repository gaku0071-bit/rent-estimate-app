Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "version.nsh"

!define APP_NAME "物件候補リスト作成システム"
!define SOURCE_ROOT "..\..\dist\windows-installer-source\property-list-automation"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PropertyListAutomation"

Var PowerShellPath

Name "${APP_NAME}"
OutFile "..\..\dist\property-list-automation-windows-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\PropertyListAutomation"
InstallDirRegKey HKCU "Software\PropertyListAutomation" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
ShowInstDetails show
ShowUninstDetails show
; Silent NSIS otherwise ignores locked files and can report a mixed install as successful.
AllowSkipFiles off
VIProductVersion "${APP_VERSION}"
VIAddVersionKey /LANG=1041 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1041 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1041 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1041 "FileDescription" "${APP_NAME} インストーラー"
VIAddVersionKey /LANG=1041 "LegalCopyright" "Property List Automation"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "${APP_NAME} を起動する"
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchApplication
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Japanese"

Function .onInit
  ; Older app versions pass Inno Setup's /VERYSILENT during automatic updates.
  ; Honor it so those clients can install this NSIS release without a hidden wizard.
  ${GetParameters} $R0
  ${GetOptions} $R0 "/VERYSILENT" $R1
  IfErrors +2
    SetSilent silent
  ClearErrors
FunctionEnd

Function LaunchApplication
  ExecShell "open" "$INSTDIR\START_WINDOWS.bat"
FunctionEnd

Section "本体" SEC_MAIN
  SetShellVarContext current
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=prepare_update.ps1 "prepare_update.ps1"
  File /oname=cleanup_legacy_shortcuts.ps1 "cleanup_legacy_shortcuts.ps1"
  ; Use native PowerShell so the update check can read 64-bit runtime paths.
  StrCpy $PowerShellPath "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" 0 +2
    StrCpy $PowerShellPath "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  nsExec::ExecToStack '"$PowerShellPath" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\prepare_update.ps1" -InstallRoot "$INSTDIR"'
  Pop $R0
  Pop $R1
  StrCmp $R0 "0" update_preflight_ok
  SetErrorLevel 20
  IfSilent update_preflight_abort
  MessageBox MB_OK|MB_ICONEXCLAMATION "更新前の確認ができませんでした。取得中ならシステムで停止し、終了を確認してからインストーラーを開き直してください。保存データは変更していません。$\r$\n$R1"
  update_preflight_abort:
  Abort
  update_preflight_ok:
  ; Keep a failure exit code even if NSIS aborts extraction before the next instruction.
  SetErrorLevel 21
  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_ROOT}\*"
  IfErrors update_install_failed
  CreateDirectory "$INSTDIR\data"
  CreateDirectory "$INSTDIR\exports"
  CreateDirectory "$INSTDIR\outputs"
  WriteUninstaller "$INSTDIR\Uninstall-PropertyListAutomation.exe"
  IfErrors update_install_failed

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\START_WINDOWS.bat"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\アンインストール.lnk" "$INSTDIR\Uninstall-PropertyListAutomation.exe"
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\START_WINDOWS.bat"
  IfErrors update_install_failed
  nsExec::ExecToStack '"$PowerShellPath" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\cleanup_legacy_shortcuts.ps1" -InstallRoot "$INSTDIR" -ApplicationName "${APP_NAME}"'
  Pop $R0
  Pop $R1
  StrCmp $R0 "0" update_shortcuts_cleaned
  FileOpen $R2 "$INSTDIR\data\last-shortcut-migration-error.txt" w
  IfErrors update_install_failed
  FileWriteUTF16LE $R2 "Exit code: $R0$\r$\n$R1"
  FileClose $R2
  Goto update_install_failed
  update_shortcuts_cleaned:

  WriteRegStr HKCU "Software\PropertyListAutomation" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Property List Automation"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" "$\"$INSTDIR\Uninstall-PropertyListAutomation.exe$\""
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  IfErrors update_install_failed

  ; Replace the previous Inno Setup uninstall registration after NSIS is installed.
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\{B1B3B05E-6B0D-4C31-A93D-85E661949C4F}_is1"
  Delete "$INSTDIR\unins000.exe"
  Delete "$INSTDIR\unins000.dat"
  Delete "$INSTDIR\automation\verify_chrome_policy.mjs"
  Delete "$INSTDIR\docs\chrome_policy_install.md"
  SetErrorLevel 0
  Goto update_install_done
  update_install_failed:
  SetErrorLevel 21
  IfSilent update_install_abort
  MessageBox MB_OK|MB_ICONEXCLAMATION "更新ファイルの書き込みに失敗しました。新旧ファイルが混在している可能性があります。このまま起動せず、ロックを解除してから保存済みの旧版インストーラーで復元してください。"
  update_install_abort:
  Abort
  update_install_done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\アンインストール.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\PropertyListAutomation"

  ; User-created data, exports, outputs, backups, and updates remain on disk.
  RMDir /r "$INSTDIR\automation"
  RMDir /r "$INSTDIR\docs"
  RMDir /r "$INSTDIR\extension"
  RMDir /r "$INSTDIR\node_modules"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\src"
  Delete "$INSTDIR\app-version.json"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\package-lock.json"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\START_WINDOWS.bat"
  Delete "$INSTDIR\START_DEBUG_WINDOWS.bat"
  Delete "$INSTDIR\BUILD_RELEASE_PACKAGE.bat"
  Delete "$INSTDIR\BUILD_UPDATE_SERVER_PUBLIC.bat"
  Delete "$INSTDIR\CHECK_WINDOWS_CONNECTION.bat"
  Delete "$INSTDIR\ENV_CHECK_WINDOWS.bat"
  Delete "$INSTDIR\FINALIZE_RELEASE_MANIFEST.bat"
  Delete "$INSTDIR\PRE_RELEASE_CHECK_WINDOWS.bat"
  Delete "$INSTDIR\SET_UPDATE_SERVER_URL.bat"
  Delete "$INSTDIR\UPDATE_FLOW_CHECK_WINDOWS.bat"
  Delete "$INSTDIR\Uninstall-PropertyListAutomation.exe"
  RMDir "$INSTDIR"
SectionEnd
