#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Arma el .mcpb, su instalador de Windows y el .zip que se entrega, en la
# carpeta dada. A la gente se le pasa siempre el .zip: hay sitios que cambian
# el nombre de un .exe suelto al bajarlo y Windows no lo abre. Pide Node y
# makensis (paquete `nsis`). El mismo código da siempre los mismos archivos,
# para poder comprobar que lo entregado es lo que se probó.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$1"
salida="$(cd "$1" && pwd)"
mcpb="$salida/Nexos-Estudio-Edit-para-Claude.mcpb"
npx --yes @anthropic-ai/mcpb@2.1.2 validate "$aqui/../manifest.json"
rm -f "$mcpb"
# Con zip y no con `mcpb pack`, que anota la hora en que se armó.
copia="$(mktemp -d)"
cp -r "$aqui/../manifest.json" "$aqui/../icon.png" "$aqui/../server" "$copia"
find "$copia" -exec touch -d '2026-01-01T00:00:00Z' {} +
(cd "$copia" && find . -type f | sed 's|^\./||' | LC_ALL=C sort | TZ=UTC zip -X -q "$mcpb" -@)
export SOURCE_DATE_EPOCH=1767225600
cp "$mcpb" "$copia/conector.mcpb"
touch -d '2026-01-01T00:00:00Z' "$copia/conector.mcpb"
(cd "$aqui" && makensis -V2 -INPUTCHARSET UTF8 "-DCONECTOR=$copia/conector.mcpb" "-DSALIDA=$salida/Poner-Nexos-Estudio-Edit-en-Claude.exe" instalador.nsi)
rm -f "$salida/Conector-Claude-Nexos.zip"
cp "$salida/Poner-Nexos-Estudio-Edit-en-Claude.exe" "$copia"
touch -d '2026-01-01T00:00:00Z' "$copia/Poner-Nexos-Estudio-Edit-en-Claude.exe"
(cd "$copia" && TZ=UTC zip -X -q "$salida/Conector-Claude-Nexos.zip" Poner-Nexos-Estudio-Edit-en-Claude.exe)
(cd "$salida" && sha256sum ./*.mcpb ./*.exe ./*.zip)
