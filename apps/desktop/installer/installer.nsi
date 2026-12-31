Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
AllowSkipFiles off
XPStyle on
ManifestDPIAware true
SetFont "Segoe UI" 9

!define appName "Toonflow"
VIProductVersion "${appVersion}.0"
VIFileVersion "${appVersion}.0"
!macro addVersionInfo language description
  VIAddVersionKey /LANG=${language} "ProductName" "${appName}"
  VIAddVersionKey /LANG=${language} "CompanyName" "HBAI-Ltd"
  VIAddVersionKey /LANG=${language} "FileDescription" "${description}"
  VIAddVersionKey /LANG=${language} "FileVersion" "${appVersion}.0"
  VIAddVersionKey /LANG=${language} "ProductVersion" "${appVersion}"
  VIAddVersionKey /LANG=${language} "LegalCopyright" "Copyright (c) HBAI-Ltd"
!macroend
!insertmacro addVersionInfo 1033 "Toonflow Setup"
!insertmacro addVersionInfo 2052 "Toonflow 安装程序"
; ACT: 编译时签署内嵌卸载器；不运行安装包来提取卸载器，签名失败即停止。
!ifdef windowsSignCommand
  !uninstfinalize '${windowsSignCommand} "%1"' = 0
!endif
!define uninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\${appIdentifier}.stable"
Var removeUserData
Var removeUserDataCheckbox
Var installStep
Var installDetail
Var installDiagnostic
Var languageLabel

Name "${appName}"
Caption "${appName}"
BrandingText " "
OutFile "${outputFile}"
InstallDir "$LOCALAPPDATA\${appIdentifier}\stable"
; ACT: SDK 会把 InstallLocation 改成 app 子目录，NSIS 独立保存用户选择的安装根目录。
InstallDirRegKey HKCU "${uninstallKey}" "toonflowInstallDirectory"

Icon "${appIcon}"
UninstallIcon "${appIcon}"
ShowInstDetails show

!include MUI2.nsh
!define MUI_ICON "${appIcon}"
!define MUI_UNICON "${appIcon}"
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_WINDOWTITLE "${appName}"
!define MUI_LANGDLL_INFO "$languageLabel"
!define MUI_CUSTOMFUNCTION_GUIINIT checkArchitecture
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\Resources\app\startupLauncher.exe"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW showFinishPage
!insertmacro MUI_PAGE_FINISH
UninstPage custom un.showUninstallOptions un.leaveUninstallOptions
!insertmacro MUI_UNPAGE_INSTFILES
!include "${installerLanguages}"
ReserveFile "${languagePicker}"
!insertmacro MUI_RESERVEFILE_LANGDLL

!include webview2.nsh
!include nsDialogs.nsh
!include x64.nsh

!macro chooseLanguage
  ; 仅复用同一安装目录的语言。安装或卸载取消时不保存选择。
  StrCpy $2 ""
  ReadRegStr $0 HKCU "${uninstallKey}" "toonflowInstallDirectory"
  ${If} $0 == $INSTDIR
    ReadRegDWORD $2 HKCU "${uninstallKey}" "toonflowInstallerLanguage"
  ${EndIf}
  ClearErrors
  !insertmacro selectLanguage
  ${Unless} ${Silent}
    InitPluginsDir
    ClearErrors
    File "/oname=$PLUGINSDIR\languagePicker.exe" "${languagePicker}"
    IfErrors nativePicker
    ExecWait '"$PLUGINSDIR\languagePicker.exe" $LANGUAGE' $2
    IfErrors nativePicker
    ${If} $2 == 0
      Abort
    ${EndIf}
    !insertmacro applySupportedLanguage
    StrCmp $2 $LANGUAGE languageChosen
  nativePicker:
    ; .NET 不可用或返回未知语言时，仍可通过 NSIS 原生对话框选择。
    ClearErrors
    !insertmacro MUI_LANGDLL_DISPLAY
  languageChosen:
  ${EndUnless}
!macroend

Function .onInit
  !insertmacro chooseLanguage
  ; 交互安装在 .onInit 返回、NSIS 切换语言表后再显示架构错误。
  ${If} ${Silent}
    Call checkArchitecture
  ${EndIf}
FunctionEnd

Function checkArchitecture
!if "${appArch}" == "arm64"
  ${IfNot} ${IsNativeARM64}
    MessageBox MB_OK|MB_ICONSTOP "$(armRequired)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!else
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(x64Required)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!endif
FunctionEnd

!macro ensureAppStopped
  InitPluginsDir
  ClearErrors
  File "/oname=$PLUGINSDIR\checkRunning.exe" "${runningChecker}"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(checkerFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
checkRunning:
  nsExec::ExecToStack /TIMEOUT=15000 '"$PLUGINSDIR\checkRunning.exe" "$INSTDIR"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    ${If} $0 == 1
      StrCpy $2 "$(stillRunning)$\r$\n$INSTDIR$\r$\n$1"
    ${Else}
      StrCpy $2 "$(checkFailed)"
      ClearErrors
      FileOpen $3 "$TEMP\toonflowInstall.log" w
      ${IfNot} ${Errors}
        FileWriteUTF16LE /BOM $3 "checkRunning: $0$\r$\n$1$\r$\n"
        FileClose $3
      ${EndIf}
      ${IfNot} ${Errors}
        StrCpy $2 "$2$\r$\n$(log): $TEMP\toonflowInstall.log"
      ${EndIf}
    ${EndIf}
    DetailPrint "$2"
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$2" /SD IDCANCEL IDRETRY checkRunning
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend

!macro moveFinishControl control x y width height
  System::Call '*(i ${x},i ${y},i ${width},i ${height})p.r0'
  System::Call 'user32::MapDialogRect(p$mui.FinishPage,p r0)'
  System::Call '*$0(i.r1,i.r2,i.r3,i.r4)'
  System::Free $0
  System::Call 'user32::MoveWindow(p${control},i r1,i r2,i r3,i r4,i 0)'
!macroend

Function showFinishPage
  ShowWindow $mui.FinishPage.Image ${SW_HIDE}
  System::Store "S"
  ; ACT: 保留 MUI 控件与完成行为，使用对话框单位适配字体和 DPI。
  !insertmacro moveFinishControl $mui.FinishPage.Title 12 10 300 28
  !insertmacro moveFinishControl $mui.FinishPage.Text 12 45 300 40
  !insertmacro moveFinishControl $mui.FinishPage.Run 12 90 300 12
  System::Store "L"
FunctionEnd

Function logInstallFailure
  ; ACT: 只保留最近一次失败，静默安装也能据此排查；日志写入失败不改变安装结果。
  ClearErrors
  FileOpen $3 "$TEMP\toonflowInstall.log" w
  ${IfNot} ${Errors}
    FileWriteUTF16LE /BOM $3 "Toonflow ${appVersion} ${appArch}$\r$\n$(stepFailed): $installStep$\r$\n$(^DirSubText): $INSTDIR$\r$\n$installDetail$\r$\n$installDiagnostic$\r$\n"
    FileClose $3
  ${EndIf}
  ClearErrors
FunctionEnd

Function un.onInit
  !insertmacro chooseLanguage
  StrCpy $removeUserData ${BST_UNCHECKED}
FunctionEnd

Function un.showUninstallOptions
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    SetErrorLevel 2
    Quit
  ${EndIf}
  nsDialogs::SetRTL $(^RTL)
  ${NSD_CreateLabel} 0 0 100% 28u "$(^UninstallCaption)$\r$\n$(^ClickUninstall)"
  Pop $0
  ${NSD_CreateCheckbox} 0 34u 100% 18u "$(removeData)"
  Pop $removeUserDataCheckbox
  ${NSD_SetState} $removeUserDataCheckbox $removeUserData
  ${NSD_CreateLabel} 12u 56u 94% 74u "$(removeWarning)"
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  ${NSD_SetText} $0 "$(^UninstallBtn)"
  nsDialogs::Show
FunctionEnd

Function un.leaveUninstallOptions
  ${NSD_GetState} $removeUserDataCheckbox $removeUserData
FunctionEnd

Section "Install"
  SetShellVarContext current
  StrCpy $installStep "$(createRoot)"
  ClearErrors
  CreateDirectory "$INSTDIR"
  IfErrors installFailed
  ; ACT: NSIS 的 GetFullPathName 要求目录已存在；先创建，再通过临时变量保留失败时的原路径。
  StrCpy $installStep "$(resolveRoot)"
  GetFullPathName $0 "$INSTDIR"
  IfErrors installFailed
  StrCpy $INSTDIR $0
  IfFileExists "$INSTDIR\app\*.*" 0 installApp
  ReadINIStr $0 "$INSTDIR\toonflow.ini" "application" "identifier"
  ${If} $0 != "${appIdentifier}"
    MessageBox MB_OK|MB_ICONSTOP "$(wrongFolder)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}

installApp:
  ; ACT: 下载成功前不覆盖 app；取消后保留已验证缓存和续传文件，重新安装可以复用。
  InitPluginsDir
  ClearErrors
  StrCpy $installStep "$(downloadRuntime)"
  File "/oname=$PLUGINSDIR\runtimeDownloader.exe" "${runtimeDownloader}"
  IfErrors installFailed
  CreateDirectory "$PLUGINSDIR\runtimeBin"
  IfErrors installFailed
  DetailPrint "$(preparingRuntime)"
  ${If} ${Silent}
    ExecWait '"$PLUGINSDIR\runtimeDownloader.exe" "$PLUGINSDIR\runtimeBin" --language=$LANGUAGE --quiet' $0
  ${Else}
    ExecWait '"$PLUGINSDIR\runtimeDownloader.exe" "$PLUGINSDIR\runtimeBin" --language=$LANGUAGE' $0
  ${EndIf}
  IfErrors installFailed
  ${If} $0 == 2
    DetailPrint "$(downloadCancelled)"
    SetErrorLevel 2
    Abort
  ${EndIf}
  ${If} $0 != 0
    StrCpy $installDetail "$(code): $0$\r$\n$(log): $LOCALAPPDATA\${appIdentifier}\runtime\bun\${runtimeVersion}\windows${appArch}\download.log"
    Goto installFailed
  ${EndIf}
  IfFileExists "$PLUGINSDIR\runtimeBin\bun.exe" 0 installFailed
  Call ensureWebView2
  !insertmacro ensureAppStopped
  ClearErrors
  StrCpy $installStep "$(createApp)"
  SetOutPath "$INSTDIR\app"
  IfErrors installFailed
  StrCpy $installStep "$(writeId)"
  WriteINIStr "$INSTDIR\toonflow.ini" "application" "identifier" "${appIdentifier}"
  IfErrors installFailed
  StrCpy $installStep "$(saveFolder)"
  WriteINIStr "$INSTDIR\toonflow.ini" "application" "installDirectory" "$INSTDIR"
  IfErrors installFailed
  ; 重新解压前清理包内插件副本，避免旧构建的文件残留并在下次启动时被同步。
  StrCpy $installStep "$(updatePlugins)"
  IfFileExists "$INSTDIR\app\Resources\app\nodes\*.*" 0 +2
    RMDir /r "$INSTDIR\app\Resources\app\nodes"
  IfFileExists "$INSTDIR\app\Resources\app\panel\*.*" 0 +2
    RMDir /r "$INSTDIR\app\Resources\app\panel"
  IfFileExists "$INSTDIR\app\Resources\app\tools\*.*" 0 +2
    RMDir /r "$INSTDIR\app\Resources\app\tools"
  IfFileExists "$INSTDIR\app\Resources\app\skills\*.*" 0 +2
    RMDir /r "$INSTDIR\app\Resources\app\skills"
  IfFileExists "$INSTDIR\app\Resources\app\providers\*.*" 0 +2
    RMDir /r "$INSTDIR\app\Resources\app\providers"
  IfErrors installFailed
  ; NSIS 直接释放构建时已校验的应用目录，更新缓存只由应用更新流程维护。
  StrCpy $installStep "$(extractApp)"
  DetailPrint "$installStep"
  SetDetailsPrint textonly
  SetOverwrite on
  File /r "${appDir}\*"
  SetDetailsPrint both
  IfErrors installFailed
  StrCpy $installStep "$(installRuntime)"
  ClearErrors
  CopyFiles /SILENT "$PLUGINSDIR\runtimeBin\bun.exe" "$INSTDIR\app\bin\bun.exe"
  IfErrors installFailed
  IfFileExists "$INSTDIR\app\bin\bun.exe" 0 installFailed
  StrCpy $installStep "$(checkLauncher)"
  IfFileExists "$INSTDIR\app\bin\launcher.exe" 0 installFailed
  IfFileExists "$INSTDIR\app\Resources\app\startupLauncher.exe" 0 installFailed
  StrCpy $installStep "$(setFolder)"
  SetOutPath "$INSTDIR\app\bin"
  IfErrors installFailed
  StrCpy $installStep "$(initialize)"
  File "/oname=$PLUGINSDIR\initializeInstall.js" "${initializeInstallScript}"
  IfErrors installFailed
  nsExec::ExecToStack '"$INSTDIR\app\bin\bun.exe" "$PLUGINSDIR\initializeInstall.js" "$INSTDIR" "$DESKTOP" "$SMPROGRAMS"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    Goto helperFailed
  ${EndIf}
  ; SDK 将 uninstall.exe 当作原生更新助手，NSIS 卸载器必须使用不同名称。
  StrCpy $installStep "$(makeUninstaller)"
  WriteUninstaller "$INSTDIR\UninstallNSIS.exe"
  IfErrors installFailed
  StrCpy $installStep "$(registerUninstall)"
  WriteRegStr HKCU "${uninstallKey}" "DisplayName" "${appName}"
  WriteRegStr HKCU "${uninstallKey}" "DisplayVersion" "${appVersion}"
  WriteRegStr HKCU "${uninstallKey}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${uninstallKey}" "toonflowInstallDirectory" "$INSTDIR"
  WriteRegStr HKCU "${uninstallKey}" "DisplayIcon" "$INSTDIR\app\Resources\app.ico"
  WriteRegStr HKCU "${uninstallKey}" "UninstallString" '$\"$INSTDIR\UninstallNSIS.exe$\"'
  WriteRegStr HKCU "${uninstallKey}" "QuietUninstallString" '$\"$INSTDIR\UninstallNSIS.exe$\" /S'
  IfErrors installFailed
  StrCpy $installStep "$(registerProtocol)"
  WriteRegStr HKCU "Software\Classes\toonflow" "" "URL:Toonflow Protocol"
  WriteRegStr HKCU "Software\Classes\toonflow" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\toonflow\DefaultIcon" "" '$\"$INSTDIR\app\Resources\app.ico$\",0'
  WriteRegStr HKCU "Software\Classes\toonflow\shell\open\command" "" '$\"$INSTDIR\app\Resources\app\protocolLauncher.exe$\" $\"%1$\"'
  IfErrors installFailed
  CreateShortCut "$DESKTOP\${appName}.lnk" "$INSTDIR\app\Resources\app\startupLauncher.exe" "" "$INSTDIR\app\Resources\app.ico"
  IfErrors 0 installDone
  ; ACT: 快捷方式不影响程序使用，失败时保留成功安装结果并告知手动启动路径。
  MessageBox MB_OK|MB_ICONEXCLAMATION "$(shortcutFailed)$\r$\n$INSTDIR\app\Resources\app\startupLauncher.exe" /SD IDOK
  Goto installDone

helperFailed:
  StrCpy $installDiagnostic "result=$0$\r$\n$1"
  ${If} $0 != "error"
  ${AndIf} $0 != "timeout"
    StrCpy $installDetail "$(code): $0"
  ${EndIf}
installFailed:
  DetailPrint "$(stepFailed): $installStep"
  DetailPrint "$installDetail"
  Call logInstallFailure
  MessageBox MB_OK|MB_ICONSTOP "$(stepFailed): $installStep$\r$\n$(^DirSubText): $INSTDIR$\r$\n$installDetail$\r$\n$\r$\n$(retry)$\r$\n$(log): $TEMP\toonflowInstall.log" /SD IDOK
  SetErrorLevel 2
  Abort
installDone:
  ClearErrors
  StrCpy $installStep "$(registerUninstall)"
  WriteRegDWORD HKCU "${uninstallKey}" "toonflowInstallerLanguage" $LANGUAGE
  IfErrors installFailed
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  GetFullPathName $0 "$INSTDIR"
  ReadINIStr $1 "$INSTDIR\toonflow.ini" "application" "installDirectory"
  ${If} $0 != $1
    MessageBox MB_OK|MB_ICONSTOP "$(wrongUninstallFolder)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  ReadINIStr $0 "$INSTDIR\toonflow.ini" "application" "identifier"
  ${If} $0 != "${appIdentifier}"
    MessageBox MB_OK|MB_ICONSTOP "$(unknownApp)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro ensureAppStopped
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "$INSTDIR\app"
  IfErrors uninstallFailed
  RMDir /r "$INSTDIR\self-extraction"
  IfFileExists "$INSTDIR\runtime\sevenZip\*.*" 0 +2
    RMDir /r "$INSTDIR\runtime\sevenZip"
  IfErrors uninstallFailed
  ; ACT: runtime 可能还有其他运行时，只尝试删除已清空的父目录。
  RMDir "$INSTDIR\runtime"
  ClearErrors
  Delete "$INSTDIR\uninstall.exe"
  Delete "$INSTDIR\.electrobun-uninstall.json"
  Delete "$INSTDIR\.electrobun-update-*.json"
  Delete "$INSTDIR\.electrobun-observed-update-result.json"
  Delete "$INSTDIR\闪退请双击我兼容运行.bat"
  IfErrors uninstallFailed
  ${If} $removeUserData == ${BST_CHECKED}
    RMDir /r "$INSTDIR\data"
    RMDir /r "$INSTDIR\WebView2"
    IfErrors uninstallFailed
  ${EndIf}
  ReadRegStr $0 HKCU "${uninstallKey}" "toonflowInstallDirectory"
  ${If} $0 == $INSTDIR
    Delete "$DESKTOP\${appName}.lnk"
    Delete "$SMPROGRAMS\${appName}.lnk"
    IfErrors uninstallFailed
  ${EndIf}
  ClearErrors
  ; ACT: 清理成功后才移除卸载入口；文件被占用时保留入口供用户重试。
  Delete "$INSTDIR\UninstallNSIS.exe"
  IfErrors uninstallFailed
  Delete "$INSTDIR\toonflow.ini"
  IfErrors uninstallMetadataFailed
  ReadRegStr $0 HKCU "${uninstallKey}" "toonflowInstallDirectory"
  ${If} $0 == $INSTDIR
    DeleteRegKey HKCU "${uninstallKey}"
    IfErrors uninstallMetadataFailed
  ${EndIf}
  ClearErrors
  ReadRegStr $0 HKCU "Software\Classes\toonflow\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\app\Resources\app\protocolLauncher.exe$\" $\"%1$\"'
    DeleteRegKey HKCU "Software\Classes\toonflow"
    IfErrors uninstallMetadataFailed
  ${EndIf}
  ClearErrors
  RMDir "$INSTDIR"
  ${If} $removeUserData == ${BST_CHECKED}
  ${AndIf} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(filesRemain)$\r$\n$INSTDIR" /SD IDOK
    SetErrorLevel 2
  ${EndIf}
  Goto uninstallDone
uninstallMetadataFailed:
  MessageBox MB_OK|MB_ICONEXCLAMATION "$(metadataFailed)$\r$\n$INSTDIR" /SD IDOK
  SetErrorLevel 2
  Goto uninstallDone
uninstallFailed:
  MessageBox MB_OK|MB_ICONSTOP "$(uninstallFailed)" /SD IDOK
  SetErrorLevel 2
  Abort
uninstallDone:
SectionEnd
