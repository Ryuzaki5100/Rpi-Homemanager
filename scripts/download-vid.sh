#!/usr/bin/env bash
set -euo pipefail

read -r -p "Enter video URL: " url

if [ -z "$url" ]; then
    echo "No URL provided."
    exit 1
fi

dest="$HOME/Videos"

mkdir -p "$dest"

fetch() {
    yt-dlp -f "bestvideo[height<=2160][vcodec*=avc1]+bestaudio/bestvideo[height<=2160][vcodec*=vp9]+bestaudio/best[height<=2160]" \
        --merge-output-format mp4 \
        -o "$dest/%(title)s.%(ext)s" \
        "$@" -- "$url"
}

said=$(mktemp)
trap 'rm -f "$said"' EXIT
fetch 2> >(tee "$said" >&2) && exit 0

# YouTube sometimes wants to know who asks. The web window of PaperDesk may be
# signed in there; its sign-in is used only after a yes, and only for this video.
profile="${XDG_DATA_HOME:-$HOME/.local/share}/paperdesk/firefox"
sleep 0.2 # until tee has written the last line
grep -qi "sign in to confirm" "$said" || exit 1
if [ ! -f "$profile/cookies.sqlite" ]; then
    echo "YouTube wants you signed in. Sign in once in PaperDesk's web window, then try again."
    exit 1
fi
echo
echo "YouTube wants you signed in. Downloads then count as yours; many at once can get an account blocked."
read -r -p "Use the sign-in of PaperDesk's web window for this video? [y/N] " yes
case $yes in
    [yY]*) fetch --cookies-from-browser "firefox:$profile" ;;
    *) exit 1 ;;
esac
