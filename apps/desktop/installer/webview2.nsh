!include LogicLib.nsh

Var webView2Detail

Function logWebView2Check
  SetDetailsPrint both
  ; 探针输出含内部阶段名、账号和临时路径，仅写入日志。
  StrCpy $webView2Detail ""
  ${If} $0 == "timeout"
    DetailPrint "$(webTimeout)"
  ${ElseIf} $0 != "error"
  ${AndIf} $0 != "elevated"
    StrCpy $webView2Detail "$(code): $0$\r$\n"
    DetailPrint "$(code): $0"
  ${EndIf}
  ClearErrors
  FileOpen $3 "$TEMP\toonflowWebView2Check.log" a
  ${IfNot} ${Errors}
    FileWriteUTF16LE $3 "stage=$4; result=$0$\r$\n$1$\r$\n$\r$\n"
    FileClose $3
  ${EndIf}
  ${If} ${Errors}
    StrCpy $2 "$(logFailed)"
  ${Else}
    StrCpy $2 "$(log): $TEMP\toonflowWebView2Check.log"
  ${EndIf}
  DetailPrint "$2"
  StrCpy $webView2Detail "$webView2Detail$2"
  ; ACT: 日志写入失败只影响诊断，不改变 WebView2 探测结果。
  ClearErrors
FunctionEnd

Function runWebView2Check
  SetDetailsPrint both
  ${If} $4 == "initial"
    DetailPrint "$(checkingWeb)"
  ${Else}
    DetailPrint "$(recheck)"
  ${EndIf}
  SetDetailsPrint none
  nsExec::ExecToStack /TIMEOUT=60000 '"$PLUGINSDIR\checkWebView2.exe"'
  Pop $0
  Pop $1
  SetDetailsPrint both
  ${If} $0 == "timeout"
    StrCpy $0 5
    StrCpy $1 "$1$\r$\nWebView2 check exceeded the external 60-second timeout."
  ${EndIf}
  ${If} $0 == 0
    DetailPrint "$(webReady)"
  ${ElseIf} $0 == 1
  ${OrIf} $0 == 3
    DetailPrint "$(webMissing)"
  ${ElseIf} $0 == 5
    DetailPrint "$(webTimeout)"
  ${Else}
    DetailPrint "$(webFailed)"
  ${EndIf}
  Call logWebView2Check
FunctionEnd

; NSIS 是 x86，独立检测程序使用应用对应的 x64 或 ARM64 Runtime。
Function ensureWebView2
  InitPluginsDir
  File "/oname=$PLUGINSDIR\checkWebView2.exe" "${webView2Dir}\checkWebView2.exe"
  File "/oname=$PLUGINSDIR\webView2SdkLicense.txt" "${webView2Dir}\webView2SdkLicense.txt"
  File "/oname=$PLUGINSDIR\webView2SdkNotice.txt" "${webView2Dir}\webView2SdkNotice.txt"

  StrCpy $4 "initial"
  Call runWebView2Check
  ${If} $0 == 0
    Return
  ${EndIf}
  StrCpy $5 $0
  File "/oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" "${webView2Dir}\MicrosoftEdgeWebview2Setup.exe"

  ${If} $0 == 4
  ${OrIf} $0 == 5
    ${If} ${Silent}
      ; ACT: 静默安装不因实测失败弹框或提权，交由调用方根据退出码和日志处理。
      Goto webView2Abort
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "$(askRepair)$\r$\n$webView2Detail" /SD IDNO IDNO webView2Abort
    SetDetailsPrint both
    DetailPrint "$(repairing)"
    SetDetailsPrint none
    nsExec::ExecToStack /TIMEOUT=600000 '"$PLUGINSDIR\checkWebView2.exe" --repair'
    Pop $0
    Pop $1
    StrCpy $4 "repair"
    Call logWebView2Check
    ${If} $0 == 0
      Goto recheckWebView2
    ${EndIf}
    ${If} $0 == 1
      DetailPrint "$(noRepair)"
      Goto installWebView2
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "$(repairFailed)$\r$\n$webView2Detail" /SD IDOK
    Goto webView2Abort
  ${EndIf}
  ${If} $0 != 1
  ${AndIf} $0 != 3
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "$(probeFailed)$\r$\n$webView2Detail" /SD IDOK
    ${EndIf}
    Goto webView2Abort
  ${EndIf}

installWebView2:
  ClearErrors
  ${If} ${Silent}
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $2
  ${ElseIf} $5 != 1
    SetDetailsPrint both
    DetailPrint "$(adminRequired)"
    SetDetailsPrint none
    ; ACT: 普通用户模式可能把已有旧 Runtime 视为已安装；仅微软更新进程请求提权。
    StrCpy $2 "elevated"
    ExecShellWait "runas" "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe"
  ${Else}
    SetDetailsPrint both
    DetailPrint "$(installWeb)"
    SetDetailsPrint none
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe"' $2
  ${EndIf}
  ${If} ${Errors}
    SetDetailsPrint both
    DetailPrint "$(webCancelled)"
    StrCpy $2 "error"
  ${EndIf}
  StrCpy $0 $2
  StrCpy $1 "Microsoft WebView2 installer finished; startup verification follows."
  StrCpy $4 "install"
  Call logWebView2Check

recheckWebView2:
  ; ACT: 微软操作返回成功不代表内核可用；新进程只复测一次，不循环修复。
  StrCpy $4 "recheck"
  Call runWebView2Check
  ${If} $0 != 0
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONSTOP "$(askDownload)$\r$\n$webView2Detail" /SD IDNO IDNO webView2Abort
      ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/#download"
    ${EndIf}
    Goto webView2Abort
  ${EndIf}
  SetDetailsPrint both
  Return

webView2Abort:
  SetDetailsPrint both
  DetailPrint "$(webAbort)"
  SetErrorLevel 2
  Abort
FunctionEnd
