; SPDX-License-Identifier: AGPL-3.0-or-later
;
; Pone el conector en la app Claude con doble clic.
;
; La app Claude para Windows sabe instalar un .mcpb, pero no se anota en
; Windows para abrirlo: el doble clic responde «no sé con qué abrirlo». Este
; programa se lo entrega a la app por su propio comando, y es ella la que
; muestra lo que va a instalar y pide permiso. No toca su configuración.
;
;   makensis -DCONECTOR=ruta.mcpb -DSALIDA=ruta.exe instalador.nsi

Unicode true
!include MUI2.nsh
!include LogicLib.nsh
!include nsDialogs.nsh
!include x64.nsh

!ifndef CONECTOR
  !error "Falta CONECTOR: el .mcpb"
!endif
!ifndef SALIDA
  !error "Falta SALIDA: el .exe"
!endif

Name "Conector de Nexos Estudio Edit para Claude"
Caption "Nexos Estudio Edit para Claude"
ManifestDPIAware true
OutFile "${SALIDA}"
; Para la cuenta de la persona: no pide permiso de administrador.
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Nexos Estudio\Conector para Claude"
SetCompressor /SOLID lzma
ShowInstDetails nevershow
BrandingText "Nexos Estudio"
VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1034 "ProductName" "Conector de Nexos Estudio Edit para Claude"
VIAddVersionKey /LANG=1034 "CompanyName" "Nexos Estudio"
VIAddVersionKey /LANG=1034 "FileDescription" "Pone el conector de Nexos Estudio Edit en la app Claude"
VIAddVersionKey /LANG=1034 "FileVersion" "1.0.0"
VIAddVersionKey /LANG=1034 "LegalCopyright" "AGPL-3.0-or-later"

!define MUI_ICON "..\..\..\assets\icons\nexosestudio.ico"
!define ARCHIVO "Nexos-Estudio-Edit-para-Claude.mcpb"
; El sufijo es la firma de Anthropic: otro programa llamado Claude no lo tiene.
!define PAQUETE "__pzs8sxrjxfjjc"
!define PAQUETES "Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages"
!define EDITOR "Software\Microsoft\Windows\CurrentVersion\Uninstall\{7B1E5C3A-3B9E-4F0B-9C6D-2F1D0C0A0C47}_is1"

Var Claude
Var FaltaEditor

Page custom PaginaInicio
!insertmacro MUI_PAGE_INSTFILES
Page custom PaginaFinal
!insertmacro MUI_LANGUAGE "Spanish"

; Dónde está la app Claude, en $Claude; vacío si no está.
Function BuscarClaude
  StrCpy $Claude "$LOCALAPPDATA\Microsoft\WindowsApps\claude-desktop.exe"
  IfFileExists "$Claude" listo
  ; Sin ese comando (Windows deja apagarlo), el programa del paquete.
  StrCpy $0 0
  otro:
    EnumRegKey $1 HKCU "${PAQUETES}" $0
    StrCmp $1 "" viejo
    IntOp $0 $0 + 1
    StrCpy $2 $1 7
    StrCmp $2 "Claude_" 0 otro
    StrCpy $2 $1 "" -15
    StrCmp $2 "${PAQUETE}" 0 otro
    ReadRegStr $2 HKCU "${PAQUETES}\$1" "PackageRootFolder"
    StrCpy $Claude "$2\app\Claude.exe"
    IfFileExists "$Claude" listo otro
  viejo:
  ; La app de antes, que se instalaba con un .exe.
  StrCpy $Claude "$LOCALAPPDATA\AnthropicClaude\claude.exe"
  IfFileExists "$Claude" listo
  StrCpy $Claude ""
  listo:
FunctionEnd

; Los mismos sitios que mira server/buscar-programa.js.
Function BuscarEditor
  StrCpy $FaltaEditor ""
  IfFileExists "$LOCALAPPDATA\Programs\Nexos Estudio Edit\nexosestudio.exe" esta
  IfFileExists "$PROGRAMFILES64\Nexos Estudio Edit\nexosestudio.exe" esta
  IfFileExists "$LOCALAPPDATA\Microsoft\WindowsApps\nexosestudio.exe" esta
  ReadRegStr $0 HKCU "${EDITOR}" "InstallLocation"
  StrCmp $0 "" +2
  IfFileExists "$0\nexosestudio.exe" esta
  ReadRegStr $0 HKLM "${EDITOR}" "InstallLocation"
  StrCmp $0 "" +2
  IfFileExists "$0\nexosestudio.exe" esta
  StrCpy $FaltaEditor "1"
  esta:
FunctionEnd

Function .onInit
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
  Call BuscarClaude
  ${If} $Claude == ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "No encontré la app Claude en este computador.$\r$\n$\r$\nInstálala desde claude.com/download, ábrela, entra con tu cuenta y vuelve a abrir este archivo. No cambié nada." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  Call BuscarEditor
FunctionEnd

Function PaginaInicio
  !insertmacro MUI_HEADER_TEXT "Edita tus videos pidiéndoselo a Claude" "Agrega el conector de Nexos Estudio Edit a la app Claude"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 62u "Al pulsar «Continuar»:$\r$\n$\r$\n1. Se abre la app Claude y te muestra el conector.$\r$\n2. Ahí pulsas «Instalar» (puede decir «Install»).$\r$\n$\r$\nNo cambia tus conversaciones ni la configuración de Claude."
  Pop $0
  ${If} $FaltaEditor == "1"
    ${NSD_CreateLabel} 0 74u 100% 34u "Falta Nexos Estudio Edit en este computador. Puedes poner el conector igual, y empezará a funcionar cuando instales el editor."
    Pop $0
    SetCtlColors $0 "B00020" transparent
  ${EndIf}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Continuar"
  nsDialogs::Show
FunctionEnd

; Abre Claude y espera su ventana. Lo que se le entrega al arrancar lo pierde:
; solo atiende un archivo cuando ya está abierta.
Function AbrirClaude
  FindWindow $0 "Chrome_WidgetWin_1" "Claude"
  ${If} $0 <> 0
    Return
  ${EndIf}
  DetailPrint "Abriendo Claude. Puede tardar unos segundos."
  ClearErrors
  Exec '"$Claude"'
  ${If} ${Errors}
    Return
  ${EndIf}
  ; Medio minuto como mucho; si la ventana tiene otro título, se sigue igual.
  ${ForEach} $1 1 60 + 1
    Sleep 500
    FindWindow $0 "Chrome_WidgetWin_1" "Claude"
    ${If} $0 <> 0
      Sleep 4000
      ${Break}
    ${EndIf}
  ${Next}
FunctionEnd

Function Entregar
  Call AbrirClaude
  ClearErrors
  Exec '"$Claude" "$INSTDIR\${ARCHIVO}"'
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "No pude abrir la app Claude. Ábrela tú y pulsa «Mostrar otra vez»." /SD IDOK
    SetErrorLevel 3
  ${EndIf}
FunctionEnd

Section
  SetAutoClose true
  SetOutPath "$INSTDIR"
  ; Claude lo lee otra vez al pulsar «Instalar», así que se queda en el disco.
  File "/oname=${ARCHIVO}" "${CONECTOR}"
  DetailPrint "Entregando el conector a Claude."
  Call Entregar
SectionEnd

Function OtraVez
  Pop $0
  Call Entregar
FunctionEnd

Function PaginaFinal
  !insertmacro MUI_HEADER_TEXT "Falta un clic, en Claude" "Claude te está mostrando el conector"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 66u "En la ventana de Claude pulsa «Instalar» (puede decir «Install»).$\r$\n$\r$\nDespués abre un chat nuevo en Claude y pídele, por ejemplo:$\r$\n«Busca mi último video y quítale los primeros 5 segundos».$\r$\n$\r$\n¿No apareció? Si Claude se estaba abriendo, espera a que termine y pulsa:"
  Pop $0
  ${NSD_CreateButton} 0 72u 90u 16u "Mostrar otra vez"
  Pop $0
  ${NSD_OnClick} $0 OtraVez
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Listo"
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  nsDialogs::Show
FunctionEnd
