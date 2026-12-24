# ipad-display: use an iPad as this Mac's screen over Sidecar.
# LAUNCHER, VDISPLAY and DEVICE are set by modules/darwin/ipad-display.nix.
state_dir="$HOME/.local/state/ipad-display"
enabled="$state_dir/enabled" # whole setup on, survives restarts
paused="$state_dir/paused"   # auto-connect off until the next restart
boot=$(/usr/sbin/sysctl -n kern.bootsessionuuid)
/bin/mkdir -p "$state_dir"

usage() {
  echo "usage: ipad-display on|off|toggle|status|connect|disconnect|session [--force]"
  echo "  on, off, toggle       turn the whole setup on or off (survives restarts)"
  echo "  connect, disconnect   only this session; disconnect lasts until restart or connect"
  echo "  session               connect or disconnect, whichever applies (for a hotkey)"
}
connected() { [[ $("$VDISPLAY" state) == *ipad=1* ]]; }
only_screen() { [[ $("$VDISPLAY" state) == "ipad=1 monitor=0" ]]; }
is_paused() { [[ -f $paused && $(<"$paused") == "$boot" ]]; }
device() {
  if [[ -n $DEVICE ]]; then echo "$DEVICE"; return; fi
  local names
  names=$("$LAUNCHER" devices) || { echo "no iPad in reach" >&2; return 1; }
  echo "${names%%$'\n'*}"
}
link() { local d; d=$(device) || return 1; "$LAUNCHER" connect "$d"; }
unlink_ipad() { local d; d=$(device) || return 1; "$LAUNCHER" disconnect "$d"; }
guard() {
  if [[ $force != --force ]] && only_screen; then
    echo "The iPad is the only screen; add --force to turn it off anyway." >&2
    exit 1
  fi
}
connect() { /bin/rm -f "$paused"; connected || link; }
disconnect() { guard; echo "$boot" >"$paused"; if connected; then unlink_ipad; fi; }
on() { : >"$enabled"; connect || echo "on; the iPad will connect once it is in reach"; }
off() { guard; /bin/rm -f "$enabled" "$paused"; if connected; then unlink_ipad; fi; }

force=${2:-}
case "${1:-}" in
  on) on ;;
  off) off ;;
  toggle) if [[ -e $enabled ]]; then off; else on; fi ;;
  connect) connect ;;
  disconnect) disconnect ;;
  session) if connected; then disconnect; else connect; fi ;;
  auto) # run by launchd every 20 seconds
    if [[ -e $enabled ]] && ! is_paused && ! connected; then link >/dev/null 2>&1 || true; fi ;;
  status)
    if [[ ! -e $enabled ]]; then echo "setup: off"
    elif is_paused; then echo "setup: on, auto-connect paused until restart"
    else echo "setup: on"; fi
    if connected; then echo "iPad: connected"; else echo "iPad: not connected"; fi ;;
  *) usage; exit 1 ;;
esac
