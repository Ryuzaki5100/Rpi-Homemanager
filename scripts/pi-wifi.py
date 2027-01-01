#!/usr/bin/python3
"""Wi-Fi for a Pi that can only be reached through its card.
pi-wifi card   before the network starts: takes over wifi.txt from the boot partition
pi-wifi keep   all the time: brings a lost Wi-Fi back, writes wifi-status.txt"""
import glob, hashlib, os, re, subprocess, sys, time, uuid

ROOT = os.environ.get("PI_WIFI_ROOT", "")
BOOT = ROOT + "/boot/firmware/"
CONNS = ROOT + "/etc/NetworkManager/system-connections/"
MARK = ROOT + "/var/lib/pi-wifi.radio"
PAGE = """Wi-Fi for the Pi
================
Write the network and its password behind the two = signs, save, put the card
back into the Pi and start it. Capital letters count. No quotation marks.
No password: leave it empty.
The Pi tries this network first. It then empties the two lines, so that the
password does not stay on the card. wifi-status.txt says how it went.

name=
password=

"""


def save(path, text):
    with open(path + ".new", "w", encoding="utf-8", newline="\r\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".new", path)
    os.sync()


def read(raw):
    text = ""
    for code in ("utf-16",) if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "latin-1"):
        try:
            text = raw.decode(code)
            break
        except UnicodeDecodeError:
            pass
    got = {}
    for line in text.splitlines():
        m = re.match(r"\s*(name|password)\s*=(.*)$", line, re.I)
        if m:
            got[m[1].lower()] = m[2].strip()
    return got.get("name", ""), got.get("password", "")


def profile(name, password):
    ssid = name.encode()
    if not 1 <= len(ssid) <= 32:
        raise ValueError("a network name has 1 to 32 letters")
    lock = ""
    if password:
        if re.fullmatch("[0-9a-fA-F]{64}", password):
            key = password.lower()
        elif 8 <= len(password.encode()) <= 63:
            key = hashlib.pbkdf2_hmac("sha1", password.encode(), ssid, 4096, 32).hex()
        else:
            raise ValueError("a Wi-Fi password has 8 to 63 letters")
        lock = f"\n[wifi-security]\nkey-mgmt=wpa-psk\npsk={key}\n"
    label = "card " + re.sub(r"[^A-Za-z0-9_-]", "-", name)
    return label, f"""[connection]
id={label}
uuid={uuid.uuid5(uuid.NAMESPACE_DNS, "pi-wifi-" + ssid.hex())}
type=wifi
interface-name=wlan0
autoconnect-priority=50

[wifi]
mode=infrastructure
ssid={"".join(f"{b};" for b in ssid)}
{lock}
[ipv4]
method=auto

[ipv6]
addr-gen-mode=default
method=auto
"""


def card():
    path = BOOT + "wifi.txt"
    if not os.path.exists(path):
        return save(path, PAGE)
    with open(path, "rb") as f:
        name, password = read(f.read())
    if not name:
        return
    when = time.strftime("%d %b %Y %H:%M")
    try:
        label, text = profile(name, password)
    except ValueError as e:
        return save(path, PAGE.replace("name=", "name=" + name) + f"Not used ({when}): {e}.\n")
    for old in glob.glob(CONNS + "card *.nmconnection"):  # the newest goes first
        with open(old, "r+", encoding="utf-8") as f:
            t = f.read().replace("autoconnect-priority=50", "autoconnect-priority=10")
            f.seek(0)
            f.write(t)
            f.truncate()
    new = CONNS + label + ".nmconnection"
    with open(os.open(new + "~", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(new + "~", new)
    size = os.path.getsize(path)
    with open(path, "r+b") as f:  # over the password first
        f.write(b" " * size)
        f.flush()
        os.fsync(f.fileno())
    save(path, PAGE + f"Taken over on {when}: {name}\n")
    print("taken over:", name)


def nm(*a, wait=40):
    try:
        return subprocess.run(["nmcli", *a], capture_output=True, text=True, timeout=wait).stdout.strip()
    except (subprocess.TimeoutExpired, OSError):
        return ""


def state():
    m = re.search(r"\d+", nm("-g", "GENERAL.STATE", "device", "show", "wlan0"))
    return int(m[0]) if m else 0


def nets():
    nm("device", "wifi", "rescan")
    time.sleep(6)
    return [n for n in dict.fromkeys(nm("-e", "no", "-g", "SSID", "device", "wifi", "list").splitlines()) if n]


def known():
    out = []
    rows = nm("-e", "no", "-t", "-f", "UUID,TYPE,AUTOCONNECT,AUTOCONNECT-PRIORITY", "connection", "show")
    for line in rows.splitlines():
        i, kind, auto, rank = line.split(":")
        if kind == "802-11-wireless" and auto == "yes":
            out.append((-int(rank), i, nm("-e", "no", "-g", "802-11-wireless.ssid", "connection", "show", i)))
    return sorted(out)


def note(text):
    try:
        save(BOOT + "wifi-status.txt", time.strftime("%d %b %Y %H:%M") + "\n" + text + "\n")
    except OSError as e:
        print(e)


def bring_back(turn):
    """One round over all known networks that can be seen; every third one restarts the Wi-Fi."""
    if nm("radio", "wifi") != "enabled":
        return "Wi-Fi is switched off on the Pi."
    if turn % 3 == 2:
        open(MARK, "w").close()
        nm("radio", "wifi", "off")
        time.sleep(3)
        nm("radio", "wifi", "on")
        os.remove(MARK)
        time.sleep(8)
    seen, tried = nets(), []
    for _, i, ssid in known():
        if state() == 100:
            return None
        if ssid in seen:
            tried.append(ssid)
            nm("--wait", "30", "connection", "up", "uuid", i)
    if state() == 100:
        return None
    return ("Not connected.\nTried without success: " + (", ".join(tried) or "none, no known network is in reach")
            + "\nNetworks the Pi can see: " + (", ".join(seen) or "none"))


def keep():
    if os.path.exists(MARK):  # the power went while the Wi-Fi was restarting
        nm("radio", "wifi", "on")
        os.remove(MARK)
    lost, turn, said, last = time.monotonic(), 0, "", 0
    while True:
        if state() == 100:
            lost, turn = time.monotonic(), 0
            text = (f"Connected to {nm('-e', 'no', '-g', 'GENERAL.CONNECTION', 'device', 'show', 'wlan0')}\n"
                    f"Address: {nm('-g', 'IP4.ADDRESS', 'device', 'show', 'wlan0')}")
        elif time.monotonic() - lost < 45:
            text = ""  # NetworkManager is still at it
        else:
            text = bring_back(turn) or ""
            turn += 1
            print("round", turn, text.replace("\n", "; "), flush=True)
        # the card is written only for news, bad news at most every ten minutes
        if text and text != said and (text[0] == "C" or said[:1] != "N" or time.monotonic() - last > 600):
            note(text)
            said, last = text, time.monotonic()
        time.sleep(15)


if __name__ == "__main__":
    {"card": card, "keep": keep}[sys.argv[1]]()
