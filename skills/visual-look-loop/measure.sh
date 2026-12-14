#!/usr/bin/env bash
# Mean colour of boxes in an image, for the visual look loop (docs/workflow/look-loop.md).
# usage: measure.sh IMAGE LABEL:X:Y:W:H [LABEL:X:Y:W:H ...]
# prints "LABEL #rrggbb  ratio-to-first R G B" per box; the first box is the anchor (usually a wall).
set -euo pipefail
img="$1"; shift
first=""
for box in "$@"; do
	IFS=: read -r label x y w h <<<"$box"
	hex=$(ffmpeg -loglevel error -i "$img" -vf "crop=$w:$h:$x:$y,scale=1:1:flags=area,format=rgb24" \
		-frames:v 1 -f rawvideo - | xxd -p)
	if [ -z "$first" ]; then first="$hex"; fi
	ratio=$(python3 -I -c "
a=bytes.fromhex('$first'); b=bytes.fromhex('$hex')
print(' '.join(f'{b[k]/max(a[k],1):.2f}' for k in range(3)), f'G/R {b[1]/max(b[0],1):.2f}')")
	printf '%-10s #%s  %s\n' "$label" "$hex" "$ratio"
done
