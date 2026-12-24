# claude-remote: a Claude Code session reachable from the phone after login.
# CLAUDE and DIR are set by modules/darwin/claude-remote.nix.
state_dir="$HOME/.local/state/claude-remote"
enabled="$state_dir/enabled"      # survives restarts
hotspot_file="$state_dir/hotspot" # kept out of the repository, which is public
agent="gui/$(/usr/bin/id -u)/org.nix-community.home.claude-remote"
/bin/mkdir -p "$state_dir"

# Anything Claude wants to do beyond reading is confirmed on the phone.
server_args=(remote-control --name "$(/bin/hostname -s)" --spawn same-dir --permission-mode default)

online() { /sbin/route -n get default >/dev/null 2>&1; }
wifi_device() {
  /usr/sbin/networksetup -listallhardwareports | /usr/bin/awk '/Port: Wi-Fi/ {getline; print $2}'
}
start() { /bin/launchctl kickstart "$agent" >/dev/null; }
stop() { /bin/launchctl kill TERM "$agent" >/dev/null 2>&1 || true; }
running() { # only the login job's own server, not one started by hand
  local pid
  pid=$(/bin/launchctl print "$agent" 2>/dev/null | /usr/bin/awk '$1 == "pid" {print $3; exit}')
  [[ -n $pid ]] && /usr/bin/pgrep -q -P "$pid" -f remote-control
}

case "${1:-}" in
  on) : >"$enabled"; start; echo "on" ;;
  off) /bin/rm -f "$enabled"; stop; echo "off" ;;
  toggle) if [[ -e $enabled ]]; then "$0" off; else "$0" on; fi ;;
  hotspot)
    if [[ -n ${2:-} ]]; then echo "$2" >"$hotspot_file"; fi
    if [[ -s $hotspot_file ]]; then echo "hotspot: $(<"$hotspot_file")"; else echo "hotspot: none"; fi ;;
  setup) # interactive, run by `make claude-remote-setup`
    if [[ ! -s $hotspot_file ]]; then
      read -r -p "Phone hotspot to join when there is no network (Enter for none): " name
      if [[ -n $name ]]; then "$0" hotspot "$name"; fi
    fi
    "$0" on
    /bin/sleep 8
    if ! running; then
      "$0" off >/dev/null
      echo "Claude asks once for permission. Answer y, then press ctrl+c when it says Connected."
      trap : INT
      "$0" consent || true
      trap - INT
      "$0" on
    fi
    "$0" status ;;
  consent) # one-time "Enable Remote Control?" question; needs a person at a terminal
    cd "$DIR" && exec "$CLAUDE" "${server_args[@]}" ;;
  run) # run by launchd at login; keeps the server up until it is turned off
    child=
    trap '[[ -z $child ]] || kill "$child" 2>/dev/null; exit 0' TERM
    cd "$DIR" || exit 1
    # Claude exits after about ten minutes offline, so start it again each time.
    while [[ -e $enabled ]]; do
      if online; then
        "$CLAUDE" "${server_args[@]}" </dev/null &
        child=$!
        wait "$child" || true
        child=
      fi
      /bin/sleep 10 &
      wait $!
    done ;;
  wifi) # run by launchd every minute: join the hotspot only when there is no network
    [[ -e $enabled && -s $hotspot_file ]] || exit 0
    online && exit 0
    /bin/sleep 20 # give macOS the chance to join a known network by itself
    online && exit 0
    dev=$(wifi_device)
    echo "$(/bin/date '+%F %T') offline, joining the hotspot"
    /usr/sbin/networksetup -setairportpower "$dev" on
    /usr/sbin/networksetup -setairportnetwork "$dev" "$(<"$hotspot_file")" ;;
  status)
    if [[ -e $enabled ]]; then echo "setup: on"; else echo "setup: off"; fi
    if running; then echo "Remote Control: running"; else echo "Remote Control: not running"; fi
    if online; then echo "network: online"; else echo "network: offline"; fi
    "$0" hotspot ;;
  *) echo "usage: claude-remote on|off|toggle|status|setup|hotspot [NAME]|consent"; exit 1 ;;
esac
