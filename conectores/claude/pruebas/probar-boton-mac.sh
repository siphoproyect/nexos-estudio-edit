#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# El botón Claude del editor, con la app Claude de verdad, en un Mac que se tira
# y que ya tiene el editor y Claude en Aplicaciones:
#
#   probar-boton-mac.sh <carpeta del conector> <carpeta de un proyecto>
#
# Lo mismo que probar-boton.ps1 hace en Windows, menos poner las dos ventanas
# lado a lado: en el Mac cada una queda donde la persona la tenga.
set -euo pipefail
conector="$1"
proyecto="$2"
datos="$HOME/Library/Application Support/cl.nexosestudio.app"

foto() {
  screencapture -x "/tmp/$1.png" || return 0
  sips -s format jpeg -s formatOptions 60 --resampleWidth 1600 "/tmp/$1.png" --out "/tmp/$1.jpg" > /dev/null
  echo "FOTO $1 $(base64 < "/tmp/$1.jpg" | tr -d '\n')"
}
# Qué se espera, cuántos segundos, y la orden que dice si ya está.
esperar() {
  local que="$1" segundos="$2"
  shift 2
  for _ in $(seq $((segundos * 2))); do
    if "$@" > /tmp/espera.log 2>&1; then
      echo "✓ $que"
      return 0
    fi
    sleep 0.5
  done
  foto falla
  tail -5 /tmp/espera.log
  tail -40 /tmp/editor.log || true
  echo "✗ $que"
  exit 1
}
# Por su sitio, arriba a la derecha: AppleScript no ve los botones del editor.
apretar_claude() {
  local sitio
  sitio="$(osascript <<'GUION'
tell application "System Events" to tell process "nexosestudio"
  set frontmost to true
  set {x, y} to position of window 1
  set {ancho, alto} to size of window 1
  return ((x + ancho - 127) as integer as text) & "," & ((y + 16) as integer as text)
end tell
GUION
)"
  cliclick "m:$sitio" w:300 "c:$sitio"
}
en_registros() { grep -rqF "$1" "$HOME/Library/Logs/Claude"; }
# La primera vez el Mac pregunta si se abre algo bajado de internet. Si la
# pregunta no se deja leer, se contesta por su sitio, en medio de la pantalla.
claude_abierta() {
  ls "$HOME"/Library/Logs/Claude/*.log && return 0
  osascript -e 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Open" of window 1' && return 1
  local ancho alto
  screencapture -x /tmp/pantalla.png
  read -r ancho alto < <(sips -g pixelWidth -g pixelHeight /tmp/pantalla.png | awk '/pixel/ {printf "%s ", $2}')
  cliclick "c:$((ancho * 531 / 1000)),$((alto * 412 / 1000))"
  return 1
}

echo "== Claude $(defaults read /Applications/Claude.app/Contents/Info.plist CFBundleShortVersionString)"
# La ventana de otra prueba, con el mismo proyecto, dejaría a esta sin abrirse.
pkill -x nexosestudio || true
open -a Claude &
esperar "abre Claude" 90 claude_abierta
sleep 8
foto claude
rm -f "$datos/claude/connected"
"/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio" --project "$proyecto" > /tmp/editor.log 2>&1 &
editor=$!
esperar "abre el editor" 90 grep -q "the window drew" /tmp/editor.log
foto editor
sleep 3
esperar "aprieta el botón" 30 apretar_claude
sleep 3
foto pregunta
osascript -e 'tell application "System Events" to key code 36'
esperar "Claude recibe el conector" 120 en_registros "Handling DXT/MCPB file: 1 path(s) [.mcpb]"
sleep 8
if en_registros "Failed to preview"; then echo "✗ Claude no entendió el conector"; exit 1; fi
foto conector

# Lo que hace Claude al instalarlo: encenderlo y preguntarle qué sabe hacer.
{
  echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}'
  echo '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
  sleep 60
} | node "$conector/server/index.js" > /dev/null 2>&1 &
esperar "el editor sabe que Claude está conectado" 60 test -s "$datos/claude/connected"
sleep 8
foto conversacion

# La segunda vez no pregunta nada.
apretar_claude
sleep 6
foto segunda
kill "$editor"
echo "✓ todo bien"
