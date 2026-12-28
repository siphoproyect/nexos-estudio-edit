# SPDX-License-Identifier: AGPL-3.0-or-later
#
# El botón Claude del editor, con la app Claude de verdad, en un Windows que se
# tira y que ya tiene el editor instalado:
#
#   powershell -File probar-boton.ps1 -Conector <carpeta del conector> -Proyecto <carpeta de un proyecto>
#
# Como la primera vez de una persona: aprieta el botón, acepta conectar, Claude
# recibe el conector y, cuando lo tiene andando, se abre al lado del editor. Lo
# único de mentira es el botón Instalar de Claude, que pide una cuenta: aquí el
# conector se enciende a mano, que es lo que Claude hace después.
param(
  [Parameter(Mandatory = $true)][string]$Conector,
  [Parameter(Mandatory = $true)][string]$Proyecto
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Ventana {
  [StructLayout(LayoutKind.Sequential)] public struct Marco { public int Izquierda, Arriba, Derecha, Abajo; }
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int que, out Marco m, int largo);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int como);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static Marco Donde(IntPtr h) { Marco m; DwmGetWindowAttribute(h, 9, out m, 16); return m; }

  delegate bool Cada(IntPtr h, IntPtr nada);
  [DllImport("user32.dll")] static extern bool EnumWindows(Cada una, IntPtr nada);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint programa);
  // La más grande: el editor tiene además una de tamaño cero, por la que
  // recibe sus eventos, y Windows la cuenta como visible.
  public static IntPtr De(int[] programas) {
    IntPtr mejor = IntPtr.Zero;
    long mayor = 0;
    EnumWindows((h, nada) => {
      uint programa;
      GetWindowThreadProcessId(h, out programa);
      if (!IsWindowVisible(h) || Array.IndexOf(programas, (int)programa) < 0) { return true; }
      Marco m = Donde(h);
      long area = (long)(m.Derecha - m.Izquierda) * (m.Abajo - m.Arriba);
      if (area > mayor) { mayor = area; mejor = h; }
      return true;
    }, IntPtr.Zero);
    return mejor;
  }
}
"@
[Ventana]::SetProcessDPIAware() | Out-Null

function Registros {
  "$env:LOCALAPPDATA\Claude", "$env:APPDATA\Claude", "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache", "$env:LOCALAPPDATA\Claude-Data" |
    ForEach-Object { Get-ChildItem $_ -Recurse -Filter "main*.log" -ErrorAction SilentlyContinue }
}
function Veces($texto) { @(Registros | ForEach-Object { Select-String -Path $_.FullName -SimpleMatch $texto }).Count }
function Foto($nombre) {
  $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size)
  $m = New-Object IO.MemoryStream
  $b.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  Write-Host "FOTO $nombre $([Convert]::ToBase64String($m.ToArray()))"
}
function Esperar($que, $segundos, $condicion) {
  for ($i = 0; $i -lt $segundos * 2; $i++) {
    $hallado = & $condicion
    if ($hallado) { Write-Host "✓ $que"; return $hallado }
    Start-Sleep -Milliseconds 500
  }
  Foto "falla"
  Get-ChildItem "$env:LOCALAPPDATA\cl.nexosestudio.app\logs" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime | Select-Object -Last 1 | Get-Content -Tail 40 | Out-Host
  throw "✗ $que"
}
$DatosEditor = "$env:LOCALAPPDATA\cl.nexosestudio.app"
function Ventana-De($programa) {
  $hallada = [Ventana]::De([int[]]@((Get-Process $programa -ErrorAction SilentlyContinue).Id))
  if ($hallada -ne [IntPtr]::Zero) { $hallada }
}
function Boton($nombre) {
  $es = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::NameProperty), $nombre
  [System.Windows.Automation.AutomationElement]::FromHandle((Ventana-De nexosestudio)).FindFirst([System.Windows.Automation.TreeScope]::Descendants, $es)
}
function Pantalla-Completa {
  [Ventana]::ShowWindow((Ventana-De nexosestudio), 3) | Out-Null
  Start-Sleep 3
  $e = [Ventana]::Donde((Ventana-De nexosestudio))
  Write-Host "a pantalla completa, el editor va de $($e.Izquierda) a $($e.Derecha)"
  if ($e.Derecha - $e.Izquierda -lt [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Width) { throw "✗ el editor no quedó a pantalla completa" }
}
function Apretar($boton) { $boton.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }

try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { Write-Host "la pantalla queda como está: $_" }
Start-Sleep 2
Invoke-WebRequest https://claude.ai/api/desktop/win32/x64/msix/latest/redirect -OutFile C:\claude.msix
Add-AppxPackage -Path C:\claude.msix
Write-Host "== Claude $((Get-AppxPackage -Name Claude).Version)"
Remove-Item "$DatosEditor\claude\connected" -ErrorAction SilentlyContinue

$programa = "$env:LOCALAPPDATA\Programs\Nexos Estudio Edit\nexosestudio.exe"
Start-Process $programa -ArgumentList "--project", "`"$Proyecto`""
Esperar "abre el editor" 60 { Ventana-De nexosestudio } | Out-Null
Esperar "el botón está en la ventana" 60 { Boton "Claude" } | Out-Null
Pantalla-Completa
Foto "editor"
Apretar (Boton "Claude")
Start-Sleep 3
Foto "pregunta"
(New-Object -ComObject WScript.Shell).AppActivate((Get-Process nexosestudio | Where-Object MainWindowHandle | Select-Object -First 1).Id) | Out-Null
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Esperar "Claude recibe el conector" 90 { (Veces "Handling DXT/MCPB file: 1 path(s) [.mcpb]") -eq 1 } | Out-Null
Start-Sleep 6
if ((Veces "Failed to preview") -ne 0) { throw "✗ Claude no entendió el conector" }
Foto "conector"

# Lo que hace Claude al instalarlo.
$pedidos = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}', '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
$inicio = New-Object Diagnostics.ProcessStartInfo "node", "`"$Conector\server\index.js`""
$inicio.UseShellExecute = $false; $inicio.RedirectStandardInput = $true; $inicio.RedirectStandardOutput = $true
$proceso = [Diagnostics.Process]::Start($inicio)
$pedidos | ForEach-Object { $proceso.StandardInput.WriteLine($_) }
Esperar "el editor sabe que Claude está conectado" 60 { Test-Path "$DatosEditor\claude\connected" } | Out-Null

function Al-Lado {
  # Por el programa: el título de su ventana cambia con lo que muestra.
  $claude = Ventana-De claude
  if (-not $claude) { return $false }
  $e = [Ventana]::Donde((Ventana-De nexosestudio)); $c = [Ventana]::Donde($claude)
  $script:sitios = "editor $($e.Izquierda)-$($e.Derecha), Claude $($c.Izquierda)-$($c.Derecha), pantalla $([System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Width)"
  return ($e.Derecha -gt $e.Izquierda) -and ($e.Derecha -le $c.Izquierda + 2) -and ($c.Derecha -le [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Width + 2)
}
Esperar "Claude queda al lado del editor" 60 { Al-Lado } | Out-Null
Write-Host $sitios
Start-Sleep 5
Foto "al-lado"

# La segunda vez no pregunta nada, y la persona lo tenía a pantalla completa.
Pantalla-Completa
Apretar (Boton "Claude")
Esperar "la segunda vez abre Claude directo" 60 { Al-Lado } | Out-Null
Write-Host $sitios
Start-Sleep 3
Foto "segunda"
$proceso.StandardInput.Close()
$proceso.WaitForExit(20000) | Out-Null
Get-Process nexosestudio, claude -ErrorAction SilentlyContinue | Stop-Process -Force
Write-Host "✓ todo bien"
