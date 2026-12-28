# SPDX-License-Identifier: AGPL-3.0-or-later
#
# El instalador contra la app Claude de verdad, en un Windows que se tira:
#
#   powershell -File probar-instalador.ps1 -Instalador C:\...\Poner-....exe
#
# Llega hasta donde se puede sin una cuenta: que Claude reciba el conector y lo
# entienda. El botón Instalar aparece después de entrar con una cuenta, y eso
# solo se puede ver en el computador de una persona.
param([Parameter(Mandatory = $true)][string]$Instalador)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# Claude cambia de sitio su registro entre el primer arranque y el segundo.
function Registros {
  "$env:LOCALAPPDATA\Claude", "$env:APPDATA\Claude", "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache", "$env:LOCALAPPDATA\Claude-Data" |
    ForEach-Object { Get-ChildItem $_ -Recurse -Filter "main*.log" -ErrorAction SilentlyContinue }
}

function Foto($nombre) {
  $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size)
  $m = New-Object IO.MemoryStream
  $b.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  Write-Host "FOTO $nombre $([Convert]::ToBase64String($m.ToArray()))"
}
function Veces($texto) { @(Registros | ForEach-Object { Select-String -Path $_.FullName -SimpleMatch $texto }).Count }
function Esperar($que, $segundos, $condicion) {
  for ($i = 0; $i -lt $segundos; $i++) { if (& $condicion) { Write-Host "✓ $que"; return }; Start-Sleep 1 }
  Foto "falla"
  Registros | ForEach-Object { Write-Host "-- $($_.FullName)"; Get-Content $_.FullName -Tail 60 | ForEach-Object { $_.Substring(0, [Math]::Min(300, $_.Length)) } | Out-Host }
  throw "✗ $que"
}
function Cerrar { Get-Process claude -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3 }
function Callado { (Start-Process $Instalador -ArgumentList "/S" -PassThru -Wait).ExitCode }

# El antivirus de Windows, que es lo primero que lo va a mirar.
$defender = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe"
if (Test-Path $defender) {
  & $defender -Scan -ScanType 3 -File $Instalador -DisableRemediation
  Write-Host "Defender: $LASTEXITCODE (0 es limpio)"
}

$salio = Callado
if ($salio -ne 2) { throw "✗ sin la app Claude tenía que salir con 2, y salió con $salio" }
if (Test-Path "$env:LOCALAPPDATA\Nexos Estudio") { throw "✗ sin la app Claude no tenía que dejar nada" }
Write-Host "✓ sin la app Claude avisa y no cambia nada"

Invoke-WebRequest https://claude.ai/api/desktop/win32/x64/msix/latest/redirect -OutFile C:\claude.msix
Add-AppxPackage -Path C:\claude.msix
$paquete = Get-AppxPackage -Name Claude
Write-Host "== Claude $($paquete.Version) $($paquete.PackageFamilyName)"
$recibe = "Handling DXT/MCPB file: 1 path(s) [.mcpb]"
$rechaza = "Failed to preview"

# Con Claude cerrada: la abre y se lo entrega.
if ((Callado) -ne 0) { throw "✗ salió con error" }
Esperar "con Claude cerrada, la abre y le entrega el conector" 60 { (Veces $recibe) -eq 1 }
Get-Process claude | Where-Object { $_.MainWindowTitle } | Format-Table Id, MainWindowTitle | Out-Host
Cerrar
if ((Callado) -ne 0) { throw "✗ salió con error" }
Esperar "cerrada otra vez, igual" 60 { (Veces $recibe) -eq 2 }
Start-Sleep 5

# Con Claude abierta, y como una persona: Enter en cada página.
Start-Process $Instalador
Start-Sleep 3
Foto "inicio"
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Esperar "con Claude abierta, desde la ventana del instalador" 40 { (Veces $recibe) -eq 3 }
Start-Sleep 3
(New-Object -ComObject WScript.Shell).AppActivate("Nexos Estudio Edit para Claude") | Out-Null
Start-Sleep 1
Foto "final"
Get-Process | Where-Object { $_.MainWindowTitle } | Format-Table Id, ProcessName, MainWindowTitle
Get-Process | Where-Object { $_.Path -eq (Resolve-Path $Instalador).Path } | Stop-Process -Force

# Sin el comando `claude-desktop`, que Windows deja apagar.
Cerrar
$comando = "$env:LOCALAPPDATA\Microsoft\WindowsApps\claude-desktop.exe"
Remove-Item -Force $comando
if (Get-Item $comando -ErrorAction SilentlyContinue) { throw "✗ no se pudo quitar el comando para la prueba" }
if ((Callado) -ne 0) { throw "✗ salió con error" }
Esperar "sin el comando claude-desktop, por el programa del paquete" 60 { (Veces $recibe) -eq 4 }
Start-Sleep 8
if ((Veces $rechaza) -ne 0) { throw "✗ Claude no entendió el conector" }
Write-Host "✓ Claude leyó el conector las cuatro veces sin quejarse"

# Para saber que esa queja existe: uno roto sí la provoca.
Set-Content C:\roto.mcpb "esto no es un conector"
Start-Process "$($paquete.InstallLocation)\app\Claude.exe" -ArgumentList "C:\roto.mcpb"
Esperar "uno roto, en cambio, lo rechaza" 30 { (Veces $rechaza) -ge 1 }
Cerrar
Write-Host "✓ todo bien"
