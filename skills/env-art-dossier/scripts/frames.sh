#!/usr/bin/env bash
# Reference-video study helper for the env-art-dossier skill.
#
#   frames.sh sheets <video> <out-dir> [seconds-per-frame]   # 3x3 contact sheets, timestamps burned in
#   frames.sh still  <video> <seconds> <out-file.jpg>          # one full-resolution still
#
# Needs ffmpeg with drawtext (fontconfig). Never runs anything from the media directory.
set -euo pipefail

usage() { sed -n '2,6p' "$0" >&2; exit 2; }
[ $# -ge 1 ] || usage

case "$1" in
  sheets)
    [ $# -ge 3 ] || usage
    video=$2; out=$3; step=${4:-2}
    mkdir -p "$out"
    ffmpeg -v error -y -i "$video" \
      -vf "fps=1/${step},scale=640:-1,drawtext=text='%{pts\:hms}':x=6:y=6:fontcolor=yellow:fontsize=20:box=1:boxcolor=black@0.6,tile=3x3" \
      "$out/sheet_%02d.jpg"
    ls "$out"/sheet_*.jpg
    ;;
  still)
    [ $# -ge 4 ] || usage
    video=$2; at=$3; file=$4
    mkdir -p "$(dirname "$file")"
    ffmpeg -v error -y -ss "$at" -i "$video" -frames:v 1 -q:v 2 "$file"
    echo "$file"
    ;;
  *) usage ;;
esac
