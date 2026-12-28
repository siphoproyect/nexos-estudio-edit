$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class V {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool SetWindowText(IntPtr h, string t);
}
"@
[V]::SetProcessDPIAware() | Out-Null
function Donde($que, $h) { $r = New-Object V+R; [V]::GetWindowRect($h, [ref]$r) | Out-Null; Write-Host "$que : $($r.l),$($r.t) a $($r.r),$($r.b)  maximizada=$([V]::IsZoomed($h)) minimizada=$([V]::IsIconic($h))" }
function Registros {
  "$env:LOCALAPPDATA\Claude", "$env:APPDATA\Claude", "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache", "$env:LOCALAPPDATA\Claude-Data" |
    ForEach-Object { Get-ChildItem $_ -Recurse -Filter "main*.log" -ErrorAction SilentlyContinue }
}
function Veces($texto) { @(Registros | ForEach-Object { Select-String -Path $_.FullName -SimpleMatch $texto }).Count }
function Foto($nombre) {
  $r = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object System.Drawing.Bitmap $r.Width, $r.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size)
  $c = New-Object System.Drawing.Bitmap $b, 960, 540
  $m = New-Object IO.MemoryStream
  $c.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  Write-Host "FOTO $nombre $([Convert]::ToBase64String($m.ToArray()))"
}
$p = "$PWD\target\debug\win-check.exe"
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { Write-Host "resolucion: $_" }
Start-Sleep 3
Write-Host "pantalla: $([System.Windows.Forms.Screen]::PrimaryScreen.Bounds) util: $([System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea)"
Write-Host "== sin Claude"; & $p app
Invoke-WebRequest https://claude.ai/api/desktop/win32/x64/msix/latest/redirect -OutFile C:\claude.msix
Add-AppxPackage -Path C:\claude.msix
Write-Host "== con Claude $((Get-AppxPackage -Name Claude).Version)"; & $p app
$recibe = "Handling DXT/MCPB file: 1 path(s) [.mcpb]"
Write-Host "== ofrecer con Claude cerrada"; $t = Get-Date; & $p ofrecer; Write-Host "$(((Get-Date) - $t).TotalSeconds) s"
Start-Sleep 6; Write-Host "recibidos: $(Veces $recibe)  rechazados: $(Veces 'Failed to preview')"
Write-Host "== ofrecer con Claude abierta"; & $p ofrecer
Start-Sleep 6; Write-Host "recibidos: $(Veces $recibe)  rechazados: $(Veces 'Failed to preview')"; Foto "ofrecido"
Write-Host "== al lado"
$n = Start-Process notepad -PassThru; Start-Sleep 5
$editor = (Get-Process notepad | Where-Object MainWindowHandle | Select-Object -First 1).MainWindowHandle
[V]::ShowWindow($editor, 3) | Out-Null; Start-Sleep 1
$claude = [V]::FindWindow("Chrome_WidgetWin_1", "Claude")
[V]::SetWindowText($claude, "Ideas para el reel de mañana - Claude") | Out-Null
Get-Process | Where-Object MainWindowTitle | Format-Table Id, ProcessName, MainWindowTitle | Out-Host
$t = Get-Date; & $p ofrecer; Write-Host "con otro titulo, ofrecer tarda $(((Get-Date) - $t).TotalSeconds) s"; Start-Sleep 5; Write-Host "recibidos: $(Veces $recibe)"
Donde "editor" $editor; Donde "claude" $claude
$enlace = (& $p enlace "Edita el video «Canción de mañana», en C:\Users\Ana\Videos\Mi reel. Lo que quiero: " | Select-Object -Last 1)
Write-Host $enlace
Start-Process $enlace; & $p lado $editor.ToInt64(); Start-Sleep 2
Donde "editor" $editor; Donde "claude" $claude; Foto "al-lado"
Write-Host "== otra vez: ya estan separadas, no se mueven"
& $p lado $editor.ToInt64(); Start-Sleep 1; Donde "editor" $editor; Donde "claude" $claude
Write-Host "== con Claude minimizada"
[V]::ShowWindow($claude, 6) | Out-Null; [V]::ShowWindow($editor, 3) | Out-Null; Start-Sleep 1
Start-Process $enlace; & $p lado $editor.ToInt64(); Start-Sleep 2; Donde "editor" $editor; Donde "claude" $claude; Foto "minimizada"
Write-Host "== con Claude cerrada"
Get-Process claude -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 3; [V]::ShowWindow($editor, 3) | Out-Null
Start-Process $enlace; & $p lado $editor.ToInt64(); Start-Sleep 5; $claude = (Get-Process claude | Where-Object MainWindowHandle | Select-Object -First 1).MainWindowHandle; Donde "editor" $editor; Donde "claude" $claude; Foto "cerrada"
Write-Host "== lo que Claude dice de los enlaces"
Registros | ForEach-Object { Select-String -Path $_.FullName -Pattern "claude://|deep ?link|protocol|new\?q" | Select-Object -Last 12 | ForEach-Object { $_.Line.Substring(0, [Math]::Min(260, $_.Line.Length)) } }
