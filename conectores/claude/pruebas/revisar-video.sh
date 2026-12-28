#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Revisa, sin el editor, el video que exporta real.js: dura 5 segundos, tiene
# imagen y sonido, no queda nada rojo, y el título está solo cuando toca.
set -euo pipefail
video="$1"
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,r_frame_rate:format=duration,size -of default=nw=1 "$video"
duracion=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$video")
awk -v d="$duracion" 'BEGIN { exit !(d > 4.9 && d < 5.2) }' || { echo "✗ dura $duracion s"; exit 1; }
[ "$(ffprobe -v error -select_streams a -show_entries stream=codec_type -of csv=p=0 "$video")" = audio ] || { echo "✗ sin sonido"; exit 1; }
volumen=$(ffmpeg -hide_banner -i "$video" -af volumedetect -vn -f null - 2>&1 | sed -n 's/.*mean_volume: \(.*\) dB/\1/p')
awk -v v="$volumen" 'BEGIN { exit !(v > -40) }' || { echo "✗ sonido en silencio: $volumen dB"; exit 1; }

# El color de una esquina, donde no hay letras, en un segundo dado.
color() { ffmpeg -v error -ss "$1" -i "$video" -frames:v 1 -vf "crop=80:80:20:20,scale=1:1" -f rawvideo -pix_fmt rgb24 - | od -An -tu1; }
for t in 0.2 1.5 2.8 3.2 4 4.8; do
  read -r r g b <<< "$(color "$t")"
  echo "segundo $t: $r $g $b"
  if awk "BEGIN { exit !($t < 3) }"; then
    ((b > 120 && r < 80)) || { echo "✗ no es la parte azul"; exit 1; }
  else
    ((g > 90 && r < 80 && b < 110)) || { echo "✗ no es la parte verde"; exit 1; }
  fi
done
# Letras claras: cuántos puntos casi blancos hay en el cuadro.
letras() { ffmpeg -v error -ss "$1" -i "$video" -frames:v 1 -vf "format=gray,lut=y='if(gt(val,200),255,0)',scale=320:180:flags=area" -f rawvideo - | od -An -v -tu1 -w1 | awk '$1 > 128 { n++ } END { print n + 0 }'; }
con=$(letras 1.5) sin=$(letras 0.2) subtitulo=$(letras 4)
echo "puntos de letra: título $con, sin título $sin, subtítulo $subtitulo"
((con > 200 && sin < 20 && subtitulo > 20)) || { echo "✗ el título o el subtítulo no están donde tocan"; exit 1; }
echo "✓ el video exportado está bien"
