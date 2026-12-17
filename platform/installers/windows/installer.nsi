Unicode true
RequestExecutionLevel user
SetCompressor zlib
!include "FileFunc.nsh"
!ifndef VERSION
  !error "Pass /DVERSION=major.minor.patch"
!endif
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\mcctl"
Name "mcctl"
OutFile "mcctl-setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\mcctl"
SilentInstall silent
SilentUnInstall silent
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "mcctl"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "mcctl Windows setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "mcctl contributors"

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "Wizard.ps1"
  File "install.ps1"
  File "inspect.ps1"
  File "uninstall.ps1"
  File "start.ps1"
  File "network.ps1"
  File "mcctl-boot.ps1"
  File "privacy.txt"
  File /oname=mcctl-LICENSE.txt "..\..\..\LICENSE"
  File "mcctl-components.txt"
  SetOutPath "$INSTDIR\lib"
  File /x "Tailscale.ps1" "lib\*.ps1"
  SetOutPath "$INSTDIR\steps"
  File "steps\*.ps1"
  SetOutPath "$INSTDIR\locales"
  File "locales\installer.*.json"
  SetOutPath "$INSTDIR\wsl"
  File "wsl\provision.sh"
  File "wsl\rootfs.json"
  SetOutPath "$INSTDIR"
  FileOpen $0 "$INSTDIR\version.txt" w
  FileWrite $0 "${VERSION}"
  FileClose $0
  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "mcctl"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetParameters} $0
  StrCpy $1 ""
  StrCmp $0 "/resume" 0 +2
  StrCpy $1 "-Resume"
  ClearErrors
  ExecWait '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\Wizard.ps1" $1' $0
  IfErrors failed
  StrCmp $0 42 remove
  SetErrorLevel $0
  Goto finished
remove:
  Exec '"$INSTDIR\uninstall.exe"'
  Goto finished
failed:
  MessageBox MB_ICONSTOP "Windows PowerShell could not start. Check your application policy."
  SetErrorLevel 1
finished:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetOutPath "$TEMP"
  ClearErrors
  ExecWait '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\uninstall.ps1"' $0
  IfErrors failed
  StrCmp $0 0 cleanup failed
failed:
  MessageBox MB_ICONSTOP "Removal did not complete. Keep the setup files and retry from Installed apps."
  SetErrorLevel 1
  Goto finished
cleanup:
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Wizard.ps1"
  Delete "$INSTDIR\install.ps1"
  Delete "$INSTDIR\inspect.ps1"
  Delete "$INSTDIR\uninstall.ps1"
  Delete "$INSTDIR\start.ps1"
  Delete "$INSTDIR\network.ps1"
  Delete "$INSTDIR\mcctl-boot.ps1"
  Delete "$INSTDIR\privacy.txt"
  Delete "$INSTDIR\mcctl-LICENSE.txt"
  Delete "$INSTDIR\mcctl-components.txt"
  Delete "$INSTDIR\version.txt"
  Delete "$INSTDIR\wsl\provision.sh"
  Delete "$INSTDIR\wsl\rootfs.json"
  Delete "$INSTDIR\lib\Admin.ps1"
  Delete "$INSTDIR\lib\Batch.ps1"
  Delete "$INSTDIR\lib\Engine.ps1"
  Delete "$INSTDIR\lib\Inspection.ps1"
  Delete "$INSTDIR\lib\InstallerLanguage.ps1"
  Delete "$INSTDIR\lib\Machine.ps1"
  Delete "$INSTDIR\lib\Runtime.ps1"
  Delete "$INSTDIR\lib\Wizard.ps1"
  Delete "$INSTDIR\lib\WizardForm.ps1"
  Delete "$INSTDIR\steps\Distro.ps1"
  Delete "$INSTDIR\steps\Guest.ps1"
  Delete "$INSTDIR\steps\Integration.ps1"
  Delete "$INSTDIR\steps\Network.ps1"
  Delete "$INSTDIR\steps\Power.ps1"
  Delete "$INSTDIR\steps\Removal.ps1"
  Delete "$INSTDIR\steps\Services.ps1"
  Delete "$INSTDIR\steps\Settings.ps1"
  Delete "$INSTDIR\steps\Startup.ps1"
  Delete "$INSTDIR\steps\Windows.ps1"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$INSTDIR\locales\installer.en.json"
  Delete "$INSTDIR\locales\installer.ko.json"
  Delete "$INSTDIR\locales\installer.ja.json"
  RMDir "$INSTDIR\locales"
  RMDir "$INSTDIR\wsl"
  RMDir "$INSTDIR\lib"
  RMDir "$INSTDIR\steps"
  RMDir "$INSTDIR"
  SetErrorLevel 0
finished:
SectionEnd
