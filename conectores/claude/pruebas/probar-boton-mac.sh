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
apretar() {
  osascript - "$1" <<'GUION'
on run {cual}
  tell application "System Events" to tell process "nexosestudio"
    set frontmost to true
    repeat with uno in (entire contents of window 1)
      try
        if role of uno is "AXButton" and (name of uno is cual or description of uno is cual) then
          click uno
          return "apretado"
        end if
      end try
    end repeat
  end tell
  error "no hay un botón " & cual
end run
GUION
}
en_registros() { grep -rqF "$1" "$HOME/Library/Logs/Claude"; }

echo "== Claude $(defaults read /Applications/Claude.app/Contents/Info.plist CFBundleShortVersionString)"
rm -f "$datos/claude/connected"
"/Applications/Nexos Estudio Edit.app/Contents/MacOS/nexosestudio" --project "$proyecto" > /tmp/editor.log 2>&1 &
editor=$!
esperar "abre el editor" 90 grep -q "the window drew" /tmp/editor.log
foto editor
esperar "aprieta el botón" 60 apretar "Claude"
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
apretar "Claude"
sleep 6
foto segunda
kill "$editor"
echo "✓ todo bien"
