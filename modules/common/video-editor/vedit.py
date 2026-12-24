"""vedit: the mechanical half of the video-editor skill.

  vedit new DIR                       scaffold a video project
  vedit scan MEDIA [-o DIR] [-t N]    transcript, scenes, loud peaks, silences, contact sheet
  vedit sync REF OTHER                offset of OTHER on REF's clock, from their audio
  vedit beats MUSIC                   tempo and beat times
  vedit fx ID -o out.mov [...]        pixelfx effect -> transparent clip
  vedit manim FILE SCENE -o out.mov   Manim scene -> transparent clip
  vedit motion DIR COMP -o out.mov    Remotion / 3D / physics shot -> transparent clip
  vedit remocn NAME [--into motion]   copy a ready-made Remotion component in (--search WORDS)
  vedit frames DIR -o out.mov         PNG sequence (Blender) -> transparent clip
  vedit check PLAN                    validate an edit plan
  vedit render PLAN -o out.mp4 [--draft]
  vedit review VIDEO [PLAN]           contact sheets and measurements of a render
  vedit player VIDEO PLAN             local page: timeline of beats, notes at exact times
  vedit learn PLAN [--title T]        after approval: log what the user kept, cut and asked for
  vedit profile [NAME --about TEXT]   list taste profiles, or make one (--like OTHER copies its rules)
  vedit taste PROFILE                 shared rules, the profile's rules, and what its logged edits say
  vedit selftest                      render a synthetic edit and check it, before trusting an update
"""
import argparse, functools, hashlib, json, math, os, pathlib, re, shutil, subprocess, sys, tempfile, time

P = pathlib.Path
CACHE = P(os.environ.get("XDG_CACHE_HOME", P.home() / ".cache")) / "video-editor"
ENGINES = {"pixelfx", "manim", "remotion", "r3f", "rapier", "blender", "opuscar", "meme", "image", "text"}
STYLE = P(os.environ.get("VIDEO_STYLE_DIR", P.home() / "dotfiles" / "video-style"))


def profile_dir(name, must_exist=True):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", name):
        die(f"profile name {name!r}: use lowercase letters, digits and dashes")
    if must_exist and not (STYLE / name / "STYLE.md").is_file():
        die(f"no profile {name!r}; have: {', '.join(profiles()) or 'none'} (make one: vedit profile {name} --about '...')")
    return STYLE / name


def profiles():
    return sorted(f.parent.name for f in STYLE.glob("*/STYLE.md") if f.parent.name != "shared")


def log_rows(d):
    f = d / "log.jsonl"
    return [json.loads(x) for x in f.read_text().splitlines() if x.strip()] if f.exists() else []
MAJOR = ENGINES - {"text", "image"}
EXTERNAL = {"meme"}
CODE = hashlib.sha1(P(__file__).read_bytes()).hexdigest()


def die(msg):
    sys.exit(f"vedit: {msg}")


def run(cmd, **kw):
    cmd = [str(c) for c in cmd]
    r = subprocess.run(cmd, text=True, capture_output=True, **kw)
    if r.returncode:
        die(f"{cmd[0]} failed\n{' '.join(cmd)[:1500]}\n{(r.stderr or r.stdout)[-3000:]}")
    return r


def ff(*args):
    return run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args])


@functools.lru_cache(None)
def probe(path):
    d = json.loads(run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path]).stdout)
    v = next((s for s in d["streams"] if s["codec_type"] == "video"), None)
    return {"dur": float(d["format"].get("duration", 0) or 0), "v": v,
            "a": sum(s["codec_type"] == "audio" for s in d["streams"])}


def write(path, obj):
    P(path).write_text(json.dumps(obj, indent=1, ensure_ascii=False))


# ---------------------------------------------------------------- analysis

def mono(path, sr, track=0):
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", f"0:a:{track}", "-ac", "1", "-ar", str(sr),
                          "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def cmd_new(a):
    if a.profile:
        profile_dir(a.profile)
    a.dir.mkdir(parents=True, exist_ok=True)
    for d in ("footage", "references", "broll", "memes", "music", "sfx", "shots", "work"):
        (a.dir / d).mkdir(exist_ok=True)
    if not (a.dir / "motion").exists():
        shutil.copytree(os.environ["VEDIT_MOTION_KIT"], a.dir / "motion")
        subprocess.run(["chmod", "-R", "u+w", a.dir / "motion"], check=True)
    if not (a.dir / "plan.json").exists():
        write(a.dir / "plan.json", {
            "profile": a.profile,
            "output": {"width": 1920, "height": 1080, "fps": 60, "lufs": -14},
            "sources": {"game": {"file": "footage/game.mp4", "offset": 0},
                        "cam": {"file": "footage/cam.mp4", "offset": 0}},
            "voice": "cam", "clips": [], "overlays": [], "audio": [], "captions": {"words": "work/cam/cam.words.json"}})
    print(f"{a.dir}: ready")


def cmd_scan(a):
    import numpy as np
    out = a.out or P("work") / a.media.stem
    out.mkdir(parents=True, exist_ok=True)
    info, rep = probe(str(a.media)), {}
    rep["duration"] = info["dur"]
    if info["v"]:
        rep["size"] = [info["v"]["width"], info["v"]["height"]]
        from scenedetect import ContentDetector, detect
        rep["scenes"] = [round(s.get_seconds(), 2) for s, _ in detect(str(a.media), ContentDetector(), show_progress=False)]
        step = max(2.0, info["dur"] / 150)
        ff("-i", a.media, "-vf", f"fps=1/{step},scale=320:-2,drawtext=text='%{{pts\\:hms}}':fontcolor=yellow:box=1:"
           "boxcolor=black:fontsize=20:x=4:y=4,tile=5x6", out / "sheet_%02d.jpg")
        rep["sheet_step"] = round(step, 2)
    if info["a"]:
        sr = 8000
        y = mono(a.media, sr, a.track)
        hop = sr // 4
        n = len(y) // hop
        db = 20 * np.log10(np.sqrt((y[:n * hop].reshape(n, hop) ** 2).mean(1)) + 1e-6)
        # Peaks are relative to a moving median, so a loud game still shows its spikes.
        w = 41
        base = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(db, w // 2, "edge"), w), axis=1)
        order, picked = np.argsort(-(db - base)), []
        for i in order:
            if db[i] - base[i] < 8 or len(picked) >= 60:
                break
            if all(abs(i - j) > 8 for j, _ in picked):
                picked.append((int(i), float(db[i] - base[i])))
        rep["loud_peaks"] = [{"t": i / 4, "db_over_normal": round(d, 1)} for i, d in sorted(picked)]
        quiet, sil, start = db < max(np.percentile(db, 95) - 35, -60), [], None
        for i, q in enumerate([*quiet, False]):
            if q and start is None:
                start = i
            elif not q and start is not None:
                if i - start >= 4:
                    sil.append([start / 4, i / 4])
                start = None
        rep["silences"] = sil
        r = subprocess.run(["video-transcribe", str(a.media), "-o", str(out), "-t", str(a.track), "-l", a.language,
                            "--prompt", a.prompt], text=True, capture_output=True)
        if r.returncode:
            die(r.stderr[-1500:])
        print(r.stdout.strip())
    write(out / "scan.json", rep)
    print(f"{out}/scan.json: {len(rep.get('scenes', []))} scenes, {len(rep.get('loud_peaks', []))} loud peaks, "
          f"{len(rep.get('silences', []))} silences")


def cmd_sync(a):
    import numpy as np
    sr = 8000
    def env(p):
        y = np.abs(np.diff(mono(p, sr)))
        k = sr // 200
        e = np.log1p(1000 * y[:len(y) // k * k].reshape(-1, k).mean(1))
        e = np.diff(e, prepend=e[:1])
        return (e - e.mean()) / (e.std() + 1e-9)
    x, y = env(a.ref), env(a.other)
    n = 1 << math.ceil(math.log2(len(x) + len(y)))
    c = np.fft.irfft(np.fft.rfft(x, n) * np.conj(np.fft.rfft(y, n)), n)
    i = int(c.argmax())
    lag = i if i < len(x) else i - n
    far = np.delete(c, [(i + d) % n for d in range(-40, 41)])
    conf = float(c.max() / (far.max() + 1e-9))
    print(json.dumps({"offset": round(lag / 200, 3), "confidence": round(conf, 2), "ok": conf > 1.3}))
    if conf <= 1.3:
        print("Low confidence: the recordings may share no sound. Check a clap or a spoken word by hand.", file=sys.stderr)


def cmd_beats(a):
    import librosa
    y, sr = librosa.load(a.media, sr=22050) if a.media.suffix in (".wav", ".flac") else (mono(a.media, 22050), 22050)
    tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units="time")
    print(json.dumps({"bpm": round(float(getattr(tempo, "item", lambda: tempo)()), 1), "beats": [round(float(b), 3) for b in beats]}))


# ---------------------------------------------------------------- animation engines

ALPHA = ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-vendor", "apl0"]


def writable(name, src):
    """Tools that write beside their own source run from a cached copy."""
    dst = CACHE / f"{name}-{hashlib.sha1(str(src).encode()).hexdigest()[:10]}"
    if not dst.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = P(tempfile.mkdtemp(dir=dst.parent))
        shutil.copytree(src, tmp / "x")
        subprocess.run(["chmod", "-R", "u+w", tmp / "x"], check=True)
        (tmp / "x").rename(dst)
        tmp.rmdir()
    return dst


def cmd_fx(a):
    lib = os.environ["VEDIT_PIXELFX"]
    if a.search:
        print(run(["node", f"{lib}/tools/list.mjs", *a.id.split()]).stdout)
        return
    if not a.out:
        die("fx needs -o out.mov (or --search)")
    from PIL import Image
    with tempfile.TemporaryDirectory() as t:
        cmd = ["node", f"{lib}/tools/render.mjs", a.id, "--sheet", "--out", t]
        if not a.actor:
            cmd.append("--no-actor")
        if a.opts:
            cmd += ["--opts", a.opts]
        run(cmd)
        name = a.id.split("/")[-1]
        meta = json.loads((P(t) / a.id / f"{name}.json").read_text())
        frames = meta["frames"]
        frames = list(frames.values()) if isinstance(frames, dict) else frames
        sheet, m = Image.open(P(t) / a.id / f"{name}.png").convert("RGBA"), meta["meta"]["pixelfx"]
        for i, f in enumerate(frames * a.loops):
            b = f["frame"]
            sheet.crop((b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])).resize(
                (b["w"] * a.scale, b["h"] * a.scale), Image.NEAREST).save(f"{t}/{i:05}.png")
        ff("-framerate", m["fps"], "-i", f"{t}/%05d.png", *ALPHA, a.out)
    print(f"{a.out}: {probe(str(a.out))['dur']:.2f}s pivot={m.get('pivot')} scale={a.scale}")


def cmd_manim(a):
    with tempfile.TemporaryDirectory() as t:
        w, h = map(int, a.size.split("x"))
        run(["manim", "render", "-t", "--format", "mov", "-r", f"{w},{h}", "--fps", a.fps, "--media_dir", t, a.file, a.scene])
        made = [p for p in P(t).rglob("*.mov") if "partial" not in str(p)]
        if not made:
            die("manim produced no video")
        ff("-i", made[0], *ALPHA, a.out)
    print(f"{a.out}: {probe(str(a.out))['dur']:.2f}s")


def cmd_motion(a):
    lock = a.dir / "package-lock.json"
    deps = CACHE / f"motion-{hashlib.sha1(lock.read_bytes()).hexdigest()[:10]}"
    if not (deps / ".done").exists():
        deps.mkdir(parents=True, exist_ok=True)
        for f in ("package.json", "package-lock.json"):
            shutil.copy(a.dir / f, deps / f)
        print("installing the motion kit's npm packages (first run only)", file=sys.stderr)
        run(["npm", "ci", "--no-audit", "--no-fund", "--ignore-scripts"], cwd=deps)
        (deps / ".done").touch()
    link = a.dir / "node_modules"
    if link.is_symlink():
        link.unlink()
    if not link.exists():
        link.symlink_to(deps / "node_modules")
    cmd = ["node", "node_modules/@remotion/cli/remotion-cli.js", "still" if a.still is not None else "render", "src/index.ts", a.comp,
           P(a.out).resolve(), "--props", a.props, "--gl", "angle", "--log", "error"]
    if a.still is not None:
        cmd += ["--frame", a.still]
    elif not a.opaque:
        cmd += ["--codec", "prores", "--prores-profile", "4444", "--pixel-format", "yuva444p10le", "--image-format", "png"]
    run(cmd, cwd=a.dir)
    print(a.out if a.still is not None else f"{a.out}: {probe(str(a.out))['dur']:.2f}s")


def cmd_remocn(a):
    lib = P(os.environ["VEDIT_REMOCN"]) / "registry-artifacts"
    if a.search:
        for f in sorted(lib.glob("*.json")):
            j = json.loads(f.read_text())
            text = f"{j.get('name')} {j.get('title')} {j.get('description')}".lower()
            if "files" in j and all(w in text for w in a.name.lower().split()):
                print(f"{j['name']:<32}{j.get('description', '')[:150]}")
        return
    have = json.loads((a.into / "package.json").read_text())["dependencies"]
    todo, done, missing = [a.name], set(), set()
    while todo:
        n = todo.pop().split("/")[-1]
        if n in done:
            continue
        done.add(n)
        if not (lib / f"{n}.json").is_file():
            die(f"remocn has no component {n}")
        j = json.loads((lib / f"{n}.json").read_text())
        todo += j.get("registryDependencies", [])
        missing |= {d for d in j.get("dependencies", []) if d not in have}
        for f in j["files"]:
            dst = a.into / "src" / f["target"]
            if n == a.name:
                print(dst)
            # Never overwrite: the project may have adapted its copy.
            if not dst.exists():
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_text(f["content"])
    if missing:
        print(f"also needs: cd {a.into} && npm install --package-lock-only {' '.join(sorted(missing))}")


def cmd_frames(a):
    ff("-framerate", a.fps, "-pattern_type", "glob", "-i", str(a.dir / "*.png"), *ALPHA, a.out)
    print(f"{a.out}: {probe(str(a.out))['dur']:.2f}s")


# ---------------------------------------------------------------- plan

class Plan:
    """Clip times are on one shared clock: file time + the source's offset."""

    def __init__(self, path):
        self.root = P(path).resolve().parent
        d = self.d = json.loads(P(path).read_text())
        self.w, self.h, self.fps = (d["output"][k] for k in ("width", "height", "fps"))
        self.src = {k: {"file": self.path(v["file"]), "offset": v.get("offset", 0), "gain": v.get("gain_db", 0),
                        "track": v.get("track", 0)} for k, v in d["sources"].items()}
        self.voice, self.clips, t = d.get("voice"), [], 0
        for c in d["clips"]:
            live = max(1, round((c["out"] - c["in"]) / c.get("speed", 1) * self.fps))
            c = {"layout": "game", **c, "n_live": live, "n": live + round(c.get("freeze", 0) * self.fps), "start": t / self.fps}
            t += c["n"]
            self.clips.append(c)
        self.dur = t / self.fps

    def path(self, f):
        return str(P(f) if P(f).is_absolute() else self.root / f)

    def to_out(self, t, clip=None):
        for c in self.clips:
            if (clip is None or c.get("id") == clip) and c["in"] <= t < c["out"]:
                return c["start"] + (t - c["in"]) / c.get("speed", 1)
        return None

    def at(self, item):
        return self.to_out(item["src_t"], item.get("clip")) if "src_t" in item else item.get("at")

    def words(self):
        cap = self.d.get("captions") or {}
        if not cap.get("words") or not self.voice:
            return []
        off, out = self.src[self.voice]["offset"], []
        for w in json.loads(P(self.path(cap["words"])).read_text()):
            s, e = w["start"] + off, w["end"] + off
            for c in self.clips:
                if c["in"] <= (s + e) / 2 < c["out"]:
                    f = lambda x: c["start"] + (min(max(x, c["in"]), c["out"]) - c["in"]) / c.get("speed", 1)
                    out.append((f(s), f(e), w["word"]))
        return sorted(out)


def used(c):
    return {"pip": ["game", "cam"], "split": ["game", "cam"]}.get(c["layout"], [c["layout"]])


def validate(p, final=False):
    err, warn = [], []
    if not p.clips:
        err.append("no clips")
    for k, s in p.src.items():
        if not P(s["file"]).is_file():
            err.append(f"source {k}: missing {s['file']}")
    if p.voice and p.voice not in p.src:
        err.append(f"voice: unknown source {p.voice}")
    for i, c in enumerate(p.clips):
        n = f"clip {c.get('id', i)}"
        if not c.get("why"):
            err.append(f"{n}: no 'why'")
        if c["out"] <= c["in"]:
            err.append(f"{n}: out <= in")
        for k in {*used(c), *([p.voice] if p.voice else [])}:
            if k not in p.src:
                err.append(f"{n}: layout {c['layout']} needs source {k}")
            elif P(p.src[k]["file"]).is_file():
                s = p.src[k]
                if c["in"] - s["offset"] < -0.02 or c["out"] - s["offset"] > probe(s["file"])["dur"] + 0.05:
                    err.append(f"{n}: {c['in']}-{c['out']} is outside {k}")
    major, seen = [], {}
    for i, o in enumerate(p.d.get("overlays", [])):
        n, eng = f"overlay {i} ({o.get('file')})", o.get("engine")
        if eng not in ENGINES:
            err.append(f"{n}: engine must be one of {', '.join(sorted(ENGINES))}")
        if not o.get("why"):
            err.append(f"{n}: no 'why'")
        if eng in EXTERNAL and not o.get("rights"):
            warn.append(f"{n}: no 'rights' note (where it came from, may it be used)")
        f = p.path(o.get("file", ""))
        if not P(f).is_file():
            if final or not o.get("still") or not P(p.path(o["still"])).is_file():
                err.append(f"{n}: file missing" + ("" if o.get("still") else "; add a 'still' to storyboard it"))
                continue
            warn.append(f"{n}: storyboard still, not rendered yet")
            f = p.path(o["still"])
        at = p.at(o)
        if at is None:
            err.append(f"{n}: its moment is cut out of the edit (src_t) or 'at' is missing")
            continue
        end = at + (o.get("dur") or probe(f)["dur"] or 0)
        if end - at <= 0:
            err.append(f"{n}: a still image needs 'dur'")
        if at >= p.dur:
            err.append(f"{n}: starts after the video ends")
        elif end > p.dur + 0.05:
            warn.append(f"{n}: runs {end - p.dur:.1f}s past the end")
        if eng in MAJOR:
            major.append((at, end, n))
            seen.setdefault(o["file"], []).append(n)
    major.sort()
    for (s1, e1, n1), (s2, e2, n2) in zip(major, major[1:]):
        if s2 < e1:
            err.append(f"{n1} and {n2} are on screen together; pick one")
        elif s2 - e1 < 4:
            warn.append(f"{n1} and {n2} are {s2 - e1:.1f}s apart; let the footage breathe")
    for f, ns in seen.items():
        if len(ns) > 1:
            warn.append(f"{f} is used {len(ns)} times; a repeat needs to be the joke")
    if p.dur and len(major) / (p.dur / 60) > 4:
        warn.append(f"{len(major)} animations in {p.dur:.0f}s; above about 4 a minute it stops feeling edited by a person")
    for i, x in enumerate(p.d.get("audio", [])):
        n = f"audio {i} ({x.get('file')})"
        if not P(p.path(x.get("file", ""))).is_file():
            err.append(f"{n}: file missing")
        elif p.at(x) is None:
            err.append(f"{n}: its moment is cut out of the edit or 'at' is missing")
        if not x.get("rights"):
            warn.append(f"{n}: no 'rights' note")
    cap = p.d.get("captions") or {}
    if cap.get("words") and not P(p.path(cap["words"])).is_file():
        err.append(f"captions: missing {cap['words']}")
    return err, warn


def cmd_check(a):
    p = Plan(a.plan)
    err, warn = validate(p, a.cmd == "render" and not a.draft)
    for w in warn:
        print("warning:", w)
    for e in err:
        print("ERROR:", e)
    print(f"{len(p.clips)} clips, {p.dur:.1f}s, {len(err)} errors, {len(warn)} warnings")
    return not err


# ---------------------------------------------------------------- render

def segment(p, c, out, draft):
    W, H, fps, n = p.w, p.h, p.fps, c["n"]
    names = used(c)
    keys = list(dict.fromkeys([*names, *([p.voice] if p.voice else []), *[k for k in p.src if k in ("game",)]]))
    keys = [k for k in keys if k in p.src]
    args, fc, sp = [], [], c.get("speed", 1)
    for k in keys:
        s = p.src[k]
        args += ["-ss", f"{max(0, c['in'] - s['offset']):.4f}", "-t", f"{c['out'] - c['in'] + 0.2:.4f}", "-i", s["file"]]
    ix = {k: i for i, k in enumerate(keys)}
    fill = lambda k, w, h, o: fc.append(
        f"[{ix[k]}:v]setpts=(PTS-STARTPTS)/{sp},fps={fps},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1[{o}]")
    if c["layout"] == "pip":
        q = c.get("pip", {})
        pw = int(W * q.get("size", 0.24)) // 2 * 2
        ph, m, b = pw * 9 // 16 // 2 * 2, int(W * 0.02), max(2, W // 480)
        x = m if "l" in q.get("corner", "br") else W - pw - m
        y = m if "t" in q.get("corner", "br") else H - ph - m
        fill("game", W, H, "g"); fill("cam", pw - 2 * b, ph - 2 * b, "c0")
        fc.append(f"[c0]pad={pw}:{ph}:{b}:{b}:white[c1]")
        base, pip = "g", f"[c1]overlay={x}:{y}"
    elif c["layout"] == "split":
        top = H * 2 // 5 // 2 * 2
        fill("cam", W, top, "a"); fill("game", W, H - top, "b")
        fc.append("[a][b]vstack[g]"); base, pip = "g", None
    else:
        fill(c["layout"], W, H, "g"); base, pip = "g", None
    z = c.get("zoom")
    if z:
        to, L = z.get("to", 1.25), max(1, c["n_live"] - 1)
        expr = {"hold": f"{to}", "slow": f"1+{to - 1}*min(on/{L}\\,1)",
                "punch": f"1+{to - 1}*(1-pow(1-min(on/{max(2, round(fps * .13))}\\,1)\\,3))"}[z.get("ease", "punch")]
        fc.append(f"[{base}]scale={W * 2}:{H * 2},zoompan=z='{expr}':x='(iw-iw/zoom)*{z.get('x', .5)}':y='(ih-ih/zoom)*{z.get('y', .5)}'"
                  f":d=1:s={W}x{H}:fps={fps}[z]")
        base = "z"
    tail = f"tpad=stop=-1:stop_mode=clone,trim=end_frame={n},setpts=N/{fps}/TB,format=yuv420p[v]"
    fc.append(f"[{base}]{pip}:eof_action=repeat,{tail}" if pip else f"[{base}]{tail}")
    dur = n / fps
    def audio(k, o):
        if k in ix and probe(p.src[k]["file"])["a"]:
            s = p.src[k]
            # Millisecond fades stop cuts from clicking.
            live = c["n_live"] / fps
            # A mic recorded into one channel would play in one ear.
            mono = "aformat=channel_layouts=mono," if o == "voice" else ""
            fc.append(f"[{ix[k]}:a:{s['track']}]asetpts=PTS-STARTPTS,aresample=48000,{mono}aformat=channel_layouts=stereo,atempo={sp},"
                      f"volume={s['gain']}dB,atrim=0:{live:.5f},afade=t=in:d=0.008,afade=t=out:st={max(0, live - .012):.5f}:d=0.012,"
                      f"apad,atrim=0:{dur:.5f}[{o}]")
        else:
            fc.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{dur:.5f}[{o}]")
    audio(p.voice, "voice")
    audio("game" if p.voice != "game" else None, "bed")
    ff(*args, "-filter_complex", ";".join(fc), "-map", "[v]", "-map", "[voice]", "-map", "[bed]", "-frames:v", n,
       "-c:v", "libx264", "-preset", "ultrafast" if draft else "veryfast", "-crf", 24 if draft else 14, "-g", fps,
       "-c:a", "pcm_s16le", out)


def ass(p, path):
    cap, words = p.d.get("captions") or {}, p.words()
    if not words:
        return False
    size, hi = cap.get("size", round(p.h * 0.085)), cap.get("highlight", "00D7FF")  # BGR
    ts = lambda t: f"{int(t // 3600)}:{int(t // 60 % 60):02}:{t % 60:05.2f}"
    # Captions never cross a cut: not as one line, and not as a lingering word.
    cut = lambda t: next((e for c in p.clips if t < (e := c["start"] + c["n"] / p.fps) - 1e-6), p.dur)
    lines, cur = [], []
    for w in words:
        if cur and (len(cur) >= cap.get("max_words", 4) or w[0] - cur[-1][1] > 0.5 or cut(w[0]) != cut(cur[-1][0]) or cur[-1][2][-1] in ".?!"):
            lines.append(cur); cur = []
        cur.append(w)
    lines.append(cur)
    ev = []
    for li, l in enumerate(lines):
        nxt = lines[li + 1][0][0] if li + 1 < len(lines) else p.dur
        for i, (s, e, _) in enumerate(l):
            end = l[i + 1][0] if i + 1 < len(l) else min(e + 0.25, nxt, cut(s))
            text = " ".join(f"{{\\c&H{hi}&}}{x[2]}{{\\c&HFFFFFF&}}" if j == i else x[2]
                            for j, x in enumerate((a, b, t.replace("{", "(").replace("}", ")")) for a, b, t in l))
            if end > s:
                ev.append(f"Dialogue: 0,{ts(s)},{ts(end)},C,,0,0,0,,{text}")
    P(path).write_text(f"""[Script Info]
ScriptType: v4.00+
PlayResX: {p.w}
PlayResY: {p.h}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: C,{cap.get('font', 'Montserrat Black')},{size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,{size * .09:.1f},{size * .04:.1f},2,{p.w // 10},{p.w // 10},{round(p.h * cap.get('bottom', 0.09))},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + "\n".join(ev) + "\n")
    return True


def cmd_render(a):
    if not cmd_check(a):
        die("fix the errors above first")
    p = Plan(a.plan)
    if a.draft:
        k = 540 / min(p.w, p.h)
        size = (p.d.get("captions") or {}).get("size")
        if size:
            p.d["captions"]["size"] = round(size * k)
        p.w, p.h = int(p.w * k) // 2 * 2, int(p.h * k) // 2 * 2
    made = 0
    with tempfile.TemporaryDirectory(prefix="vedit-") as t:
        # Each beat is cached, so changing one re-renders only that one.
        cache, segs = p.root / "work" / ".cache", []
        cache.mkdir(parents=True, exist_ok=True)
        for c in p.clips:
            files = [(k, s, P(s["file"]).stat().st_mtime_ns) for k, s in p.src.items()]
            body = {k: v for k, v in c.items() if k not in ("why", "id", "start")}
            key = hashlib.sha1(json.dumps([body, files, p.voice, p.w, p.h, p.fps, a.draft, CODE], sort_keys=True).encode()).hexdigest()[:16]
            segs.append(cache / f"{key}.mkv")
            if segs[-1].exists():
                segs[-1].touch()
            else:
                segment(p, c, cache / f"{key}.part.mkv", a.draft)
                (cache / f"{key}.part.mkv").rename(segs[-1])
                made += 1
        for old in cache.glob("*.mkv"):
            if time.time() - old.stat().st_mtime > 14 * 86400:
                old.unlink()
        P(f"{t}/list").write_text("".join("file '" + str(x).replace("'", "'\\''") + "'\n" for x in segs))
        ff("-f", "concat", "-safe", 0, "-i", f"{t}/list", "-map", 0, "-c", "copy", f"{t}/base.mkv")
        args, fc, last, idx = ["-i", f"{t}/base.mkv"], [], "0:v", 1
        for o in p.d.get("overlays", []):
            f, at = p.path(o["file"]), p.at(o)
            if not P(f).is_file():
                f = p.path(o["still"])
            v, still = probe(f), P(f).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")
            dur = min(o.get("dur") or v["dur"], p.dur - at)
            args += (["-loop", 1, "-framerate", p.fps, "-t", f"{dur:.4f}"] if still else ["-t", f"{dur:.4f}"]) + ["-i", f]
            flt = f"[{idx}:v]fps={p.fps},format=rgba"
            if o.get("key"):
                flt += f",chromakey={o['key']}:0.14:0.06,despill=type=green"
            if o.get("w", 1) == 1 and not o.get("keep_size"):
                flt += f",scale={p.w}:{p.h}:force_original_aspect_ratio=decrease"
            else:
                flt += f",scale={int(p.w * o['w']) // 2 * 2}:-2" + (":flags=neighbor" if o["engine"] == "pixelfx" else "")
            fade = o.get("fade", 0)
            if fade:
                flt += f",fade=in:d={fade}:alpha=1,fade=out:st={max(0, dur - fade):.3f}:d={fade}:alpha=1"
            if o.get("opacity", 1) < 1:
                flt += f",colorchannelmixer=aa={o['opacity']}"
            fc.append(f"{flt},setpts=PTS-STARTPTS+{at:.4f}/TB[o{idx}]")
            fc.append(f"[{last}][o{idx}]overlay=x=W*{o.get('x', .5)}-w/2:y=H*{o.get('y', .5)}-h/2:eof_action=pass:"
                      f"enable='between(t,{at:.4f},{at + dur:.4f})'[b{idx}]")
            last, idx = f"b{idx}", idx + 1
        if ass(p, f"{t}/c.ass"):
            fc.append(f"[{last}]subtitles={t}/c.ass:fontsdir={os.environ['VIDEO_FONTS_DIR']}/otf[cap]"); last = "cap"
        fc.append(f"[{last}]format=yuv420p[vout]")
        # Speech drives two sidechains: game audio dips a little, music dips more.
        fc.append("[0:a:0]asplit=3[voice][k1][k2]")
        fc.append("[0:a:1][k1]sidechaincompress=threshold=0.03:ratio=3:attack=15:release=300[bed]")
        mix, music = ["[voice]", "[bed]"], []
        for x in p.d.get("audio", []):
            at, dur = p.at(x), x.get("dur")
            dur = min(dur or (p.dur if x.get("loop") else probe(p.path(x["file"]))["dur"]), p.dur - at)
            args += (["-stream_loop", -1] if x.get("loop") else []) + ["-ss", x.get("in", 0), "-t", f"{dur:.4f}", "-i", p.path(x["file"])]
            fi, fo = x.get("fade_in", 0.01), x.get("fade_out", 0.05)
            fc.append(f"[{idx}:a:0]aresample=48000,aformat=channel_layouts=stereo,volume={x.get('gain_db', 0)}dB,"
                      f"afade=t=in:d={fi},afade=t=out:st={max(0, dur - fo):.3f}:d={fo},adelay={round(at * 1000)}:all=1[a{idx}]")
            (music if x.get("duck") else mix).append(f"[a{idx}]")
            idx += 1
        if music:
            fc.append(f"{''.join(music)}amix={len(music)}:normalize=0[m]")
            fc.append("[m][k2]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=450[md]"); mix.append("[md]")
        else:
            fc.append("[k2]anullsink")
        lufs = p.d["output"].get("lufs", -14)
        fc.append(f"{''.join(mix)}amix={len(mix)}:normalize=0,apad,atrim=0:{p.dur:.4f}[aout]")
        P(f"{t}/fc").write_text(";\n".join(fc))
        P(a.out).parent.mkdir(parents=True, exist_ok=True)
        ff(*args, "-/filter_complex", f"{t}/fc", "-map", "[vout]", "-map", "[aout]", "-c:v", "libx264",
           "-preset", "ultrafast" if a.draft else "medium", "-crf", 26 if a.draft else 18, "-c:a", "pcm_f32le",
           "-t", f"{p.dur:.4f}", f"{t}/mix.mkv")
        master(f"{t}/mix.mkv", a.out, lufs)
    snapshot(p, a.plan, a.out, a.draft)
    print(f"{a.out}: {probe(str(a.out))['dur']:.2f}s (planned {p.dur:.2f}s), rendered {made} of {len(p.clips)} beats")


def master(src, out, target):
    """Measure the finished mix, then one fixed gain and a limiter: exact on short videos, and quiet stays quiet."""
    def chain(gain):
        return f"volume={gain:.2f}dB,aresample=192000,alimiter=limit=0.8:level=false,aresample=48000"
    def loud(gain):
        log = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", src, "-vn", "-af", chain(gain) + ",ebur128", "-f", "null", "-"],
                             text=True, capture_output=True, check=True).stderr
        return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1])
    gain, got = 0.0, loud(0)
    if got > -60:  # below that there is nothing to raise but noise
        for _ in range(4):  # the limiter eats some of the gain, so check and correct
            if abs(target - got) < 0.3:
                break
            gain = max(-40.0, min(30.0, gain + target - got))
            got = loud(gain)
    ff("-i", src, "-map", "0:v", "-map", "0:a", "-c:v", "copy", "-af", chain(gain), "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", out)


def snapshot(p, plan, video, draft):
    """Keep every rendered version of the plan and the notes on it; `learn` compares them."""
    h = p.root / "work" / "history"
    h.mkdir(parents=True, exist_ok=True)
    old = sorted(h.glob(f"{plan.stem}.*.json"))
    notes = p.root / "work" / "notes.json"
    now = {"video": str(video), "draft": draft, "plan": json.loads(plan.read_text()),
           "notes_before": json.loads(notes.read_text()) if notes.exists() else []}
    if old:
        last = json.loads(old[-1].read_text())
        if last["plan"] == now["plan"] and last["draft"] == draft and last["notes_before"] == now["notes_before"]:
            return
    write(h / f"{plan.stem}.{len(old):04}.json", now)


def measure(d):
    n = [((c["out"] - c["in"]) / c.get("speed", 1)) + c.get("freeze", 0) for c in d["clips"]]
    z = [c["zoom"].get("to", 1.25) for c in d["clips"] if c.get("zoom")]
    return {"seconds": round(sum(n), 1), "cuts_per_min": round(60 * len(n) / max(sum(n), 1), 1), "zooms": len(z),
            "zoom_mean": round(sum(z) / len(z), 2) if z else None, "freezes": sum(bool(c.get("freeze")) for c in d["clips"])}


def cmd_learn(a):
    root = a.plan.resolve().parent
    name = json.loads(a.plan.read_text()).get("profile")
    if not name:
        die('the plan names no "profile", so there is no taste to teach')
    home = profile_dir(name)
    hist = [json.loads(f.read_text()) for f in sorted((root / "work" / "history").glob(f"{a.plan.stem}.*.json"))]
    if not hist:
        die("nothing rendered from this plan yet")
    final, ever, notes = json.loads(a.plan.read_text()), {}, []
    for h in hist:
        for o in h["plan"].get("overlays", []):
            ever.setdefault((o.get("engine"), o.get("file")), o)
        notes += [x for x in h["notes_before"] if x not in notes]
    f = root / "work" / "notes.json"
    notes += [x for x in (json.loads(f.read_text()) if f.exists() else []) if x not in notes]
    kept = {(o.get("engine"), o.get("file")) for o in final.get("overlays", [])}
    row = {"id": hashlib.sha1(str(a.plan.resolve()).encode()).hexdigest()[:10], "title": a.title or root.name,
           "date": time.strftime("%Y-%m-%d"), "rounds": len(hist),
           "first": measure(hist[0]["plan"]), "final": measure(final),
           "overlays": [{"engine": k[0], "why": o.get("why"), "kept": k in kept} for k, o in ever.items()],
           "notes": [{"beat": x.get("beat"), "text": x["text"]} for x in notes]}
    # One edit counts once: learning again, or under another profile, replaces its old row.
    for d in {home, *(STYLE / n for n in profiles())}:
        old = log_rows(d)
        new = [x for x in old if x["id"] != row["id"]] + ([row] if d == home else [])
        if new != old:
            (d / "log.jsonl").write_text("".join(json.dumps(x, ensure_ascii=False) + "\n" for x in new))
    print(json.dumps(row, indent=1, ensure_ascii=False))


def cmd_profile(a):
    if not a.name:
        for n in profiles():
            about = (STYLE / n / "STYLE.md").read_text().splitlines()[2:3]
            print(f"{n:<20}{len(log_rows(STYLE / n)):>3} edits  {about[0] if about else ''}")
        if not profiles():
            print("no profiles yet")
        return
    d = profile_dir(a.name, must_exist=False)
    if a.name == "shared" or d.exists():
        die(f"{a.name} already exists")
    if not a.about:
        die("say what it is for: --about 'slow found-footage horror'")
    rules = ""
    if a.like:
        # Rules carry over as guesses; the log does not, it is evidence about the other style.
        rules = f"\nCopied from {a.like}; tentative until an edit here agrees.\n" + "\n".join(
            (profile_dir(a.like) / "STYLE.md").read_text().splitlines()[3:]) + "\n"
    for sub in ("templates", "shots"):
        (d / sub).mkdir(parents=True)
    (d / "STYLE.md").write_text(f"# {a.name}\n\n{' '.join(a.about.split())}\n{rules}")
    print(d / "STYLE.md")


def cmd_taste(a):
    d = profile_dir(a.profile)
    for f in (STYLE / "shared" / "STYLE.md", d / "STYLE.md"):
        if f.is_file():
            print(f.read_text().strip() + "\n")
    rows = log_rows(d)
    if not rows:
        print(f"no edits logged for {a.profile} yet")
        return
    eng = {}
    for x in rows:
        for o in x["overlays"]:
            e = eng.setdefault(o["engine"], [0, 0, []])
            e[0] += 1
            e[1] += o["kept"]
            if not o["kept"]:
                e[2].append(o["why"])
    print(f"{len(rows)} edits; rounds to approval: {[x['rounds'] for x in rows]}")
    for k, (n, y, cut) in sorted(eng.items(), key=lambda t: -t[1][0]):
        print(f"  {k}: kept {y} of {n}" + (f"; cut: {cut[-4:]}" if cut else ""))
    for k in ("cuts_per_min", "zooms", "zoom_mean", "freezes"):
        print(f"  {k}: first draft {[x['first'][k] for x in rows][-8:]} -> approved {[x['final'][k] for x in rows][-8:]}")
    print("recent notes:")
    for x in rows[-6:]:
        for n in x["notes"]:
            print(f"  [{x['title']}] {n['text']}")


def cmd_selftest(a):
    """One command that says whether this build of the tools still makes a correct video."""
    fails = []
    def ok(name, cond, got=""):
        print(("ok    " if cond else "FAIL  ") + name + (f"  ({got})" if got != "" else ""), flush=True)
        cond or fails.append(name)
    me = [sys.executable, __file__]
    with tempfile.TemporaryDirectory(prefix="vedit-test-") as t:
        d = P(t) / "p"
        run([*me, "new", d])
        tone = "aevalsrc='0.3*sin(2*PI*(200+90*floor(3*t))*t)*lt(mod(t,1.7),0.4+0.1*mod(floor(t),3))':d=8:s=48000"
        ff("-f", "lavfi", "-i", "color=gray:s=640x360:r=60:d=8", "-f", "lavfi", "-i", tone, "-c:v", "libx264", "-c:a", "aac", d / "footage/game.mp4")
        ff("-ss", "1.5", "-i", d / "footage/game.mp4", "-r", "30", "-c:v", "libx264", "-c:a", "aac", d / "footage/cam.mp4")
        off = json.loads(run([*me, "sync", d / "footage/game.mp4", d / "footage/cam.mp4"]).stdout.splitlines()[0])["offset"]
        ok("sync", abs(off - 1.5) < 0.03, off)
        run([*me, "fx", "impacts/crit-hit", "-o", d / "work/fx.mov"])
        run([*me, "motion", d / "motion", "Smash", "-o", d / "work/smash.mov", "--props", '{"seconds":1.5,"width":640,"height":360,"fps":30,"hit":1}'])
        (d / "shots/s.py").write_text("from manim import *\nclass S(Scene):\n    def construct(self):\n        self.play(Create(Circle(color=RED, stroke_width=20)), run_time=0.5)\n")
        run([*me, "manim", d / "shots/s.py", "S", "-o", d / "work/m.mov", "--size", "640x360", "--fps", "30"])
        write(d / "w.json", [{"start": 0.2, "end": 0.9, "word": "Testing"}])
        plan = {"output": {"width": 640, "height": 360, "fps": 30, "lufs": -14},
                "sources": {"game": {"file": "footage/game.mp4"}, "cam": {"file": "footage/cam.mp4", "offset": 1.5}}, "voice": "cam",
                "clips": [{"id": "a", "in": 1.6, "out": 4.6, "layout": "pip", "why": "t"}, {"id": "b", "in": 4.6, "out": 7.6, "layout": "split", "zoom": {"to": 1.2}, "why": "t"}],
                "overlays": [], "audio": [], "captions": {"words": "w.json"}}
        write(d / "bare.json", plan)
        spots = [("pixelfx", "work/fx.mov", 1.2, .2), ("manim", "work/m.mov", 2.6, .4), ("rapier", "work/smash.mov", 4.2, .9)]
        plan["overlays"] = [{"engine": e, "file": f, "at": at, "why": "t"} for e, f, at, _ in spots]
        write(d / "plan.json", plan)
        run([*me, "render", d / "bare.json", "-o", d / "bare.mp4"])
        out = run([*me, "render", d / "plan.json", "-o", d / "out.mp4"]).stdout
        ok("beat cache", "rendered 0 of 2" in out, out.strip().split("rendered")[-1].strip())
        ok("length", abs(probe(str(d / "out.mp4"))["dur"] - 6) < 0.05, probe(str(d / "out.mp4"))["dur"])
        rep = json.loads(run([*me, "review", d / "out.mp4", d / "plan.json"]).stdout.splitlines()[0])
        ok("loudness", rep["lufs"] and abs(rep["lufs"][0] + 14) < 1.5 and rep["true_peak"][0] < -0.5, f"{rep['lufs']} LUFS, peak {rep['true_peak']}")
        import numpy as np
        def px(f, s):
            raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(s), "-i", str(f), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
            return np.frombuffer(raw, np.uint8).reshape(360, 640, 3).astype(int)
        for e, _, at, dt in spots:
            diff = np.abs(px(d / "out.mp4", at + dt) - px(d / "bare.mp4", at + dt)).max(2) > 40
            ok(f"{e} shows, transparent", 0.002 < diff.mean() < 0.7, f"{diff.mean():.1%} of frame")
        ok("captions", (px(d / "bare.mp4", 0.4)[285:345, 200:440].min(2) > 200).mean() + (px(d / "bare.mp4", 0.4)[285:345, 200:440, 0] > 200).mean() > 0.02)
        env = {**os.environ, "VIDEO_STYLE_DIR": str(P(t) / "style")}
        v = lambda *x: subprocess.run([*map(str, me), *map(str, x)], env=env, text=True, capture_output=True, check=True).stdout
        v("profile", "horror", "--about", "slow dread"); v("profile", "comedy", "--about", "fast jokes")
        plan["profile"] = "horror"
        write(d / "plan.json", plan)
        v("learn", d / "plan.json"); v("learn", d / "plan.json")
        h, c = v("taste", "horror"), v("taste", "comedy")
        ok("profiles stay apart", "1 edits" in h and "slow dread" in h and "no edits logged" in c and "slow dread" not in c)
        plan["profile"] = "comedy"
        write(d / "plan.json", plan)
        v("learn", d / "plan.json")
        ok("an edit moves profile", "no edits logged" in v("taste", "horror") and "1 edits" in v("taste", "comedy"))
    print("selftest: " + ("all passed" if not fails else f"{len(fails)} FAILED: {', '.join(fails)}"))
    return not fails


def sheet(video, times, out, cols=4):
    from PIL import Image, ImageDraw
    ims = []
    with tempfile.TemporaryDirectory() as t:
        for i, (s, label) in enumerate(times):
            ff("-ss", f"{max(0, s):.3f}", "-i", video, "-frames:v", 1, "-vf", "scale=480:-2", f"{t}/{i}.png")
            if P(f"{t}/{i}.png").exists():
                im = Image.open(f"{t}/{i}.png").convert("RGB")
                ImageDraw.Draw(im).text((6, 4), f"{s:.2f} {label}", fill="yellow", stroke_width=2, stroke_fill="black", font_size=20)
                ims.append(im)
    if ims:
        w, h = ims[0].size
        S = Image.new("RGB", (w * cols, h * math.ceil(len(ims) / cols)))
        for i, im in enumerate(ims):
            S.paste(im, (i % cols * w, i // cols * h))
        S.save(out, quality=85)
        print(out)


def cmd_review(a):
    info = probe(str(a.video))
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(a.video), "-vf", "blackdetect=d=0.15,freezedetect=n=0.001:d=2",
                        "-af", "silencedetect=n=-45dB:d=1.5,ebur128=peak=true", "-f", "null", "-"], text=True, capture_output=True).stderr
    end = r[r.rfind("Summary:"):]
    g = lambda pat, s: [float(x) for x in re.findall(pat, s)]
    rep = {"duration": info["dur"], "lufs": g(r"I:\s+(-?[\d.]+)", end)[-1:], "true_peak": g(r"Peak:\s+(-?[\d.]+)", end)[-1:],
           "black_at": g(r"black_start:([\d.]+)", r), "frozen_at": g(r"freeze_start: ([\d.]+)", r), "silent_at": g(r"silence_start: ([\d.]+)", r)}
    print(json.dumps(rep))
    stem = a.video.with_suffix("")
    n = 24
    sheet(a.video, [(info["dur"] * (i + .5) / n, "") for i in range(n)], f"{stem}.overview.jpg", 6)
    if a.plan:
        p, ts = Plan(a.plan), []
        for o in p.d.get("overlays", []):
            if p.at(o) is None:
                continue
            at, d = p.at(o), o.get("dur") or probe(p.path(o["file"]))["dur"]
            ts += [(at + d * f, o["engine"]) for f in (.08, .35, .65, .92) if at + d * f < p.dur]
        sheet(a.video, ts, f"{stem}.overlays.jpg")
        cuts = [x for c in p.clips[1:] for x in ((c["start"] - 1.5 / p.fps, "before cut"), (c["start"] + 1.5 / p.fps, "after cut"))]
        for i in range(0, len(cuts), 40):
            sheet(a.video, cuts[i:i + 40], f"{stem}.cuts{i // 40}.jpg")


def cmd_player(a):
    import http.server
    p = Plan(a.plan)
    notes = p.root / "work" / "notes.json"
    marks = [{"t": p.at(o), "label": f"{o['engine']}: {o['why']}"} for o in p.d.get("overlays", []) if p.at(o) is not None]
    words = p.words() if (p.d.get("captions") or {}).get("words") and P(p.path(p.d["captions"]["words"])).is_file() else []
    beats = [{"t": c["start"], "d": c["n"] / p.fps, "id": c.get("id", str(i)), "why": c.get("why", ""),
              "text": " ".join(w for s, _, w in words if c["start"] <= s < c["start"] + c["n"] / p.fps)} for i, c in enumerate(p.clips)]
    data = json.dumps({"beats": beats, "marks": marks, "dur": p.dur}).replace("<", "\\u003c")
    page = P(os.environ["VEDIT_PLAYER"]).read_text().replace("/*DATA*/null", data).encode()

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, code, kind, body, **head):
            self.send_response(code)
            for k, v in {"Content-Type": kind, "Content-Length": len(body), "Cache-Control": "no-store", **head}.items():
                self.send_header(k.replace("_", "-"), str(v))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/":
                return self.send(200, "text/html; charset=utf-8", page)
            if self.path == "/notes":
                return self.send(200, "application/json", notes.read_bytes() if notes.exists() else b"[]")
            if self.path != "/video":
                return self.send(404, "text/plain", b"")
            size = a.video.stat().st_size
            m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            lo = int(m[1]) if m else 0
            hi = min(int(m[2]) if m and m[2] else size - 1, lo + (4 << 20) - 1 if m else size - 1, size - 1)
            with open(a.video, "rb") as f:
                f.seek(lo)
                body = f.read(hi - lo + 1)
            try:
                self.send(206 if m else 200, "video/mp4", body, Accept_Ranges="bytes", **({"Content_Range": f"bytes {lo}-{hi}/{size}"} if m else {}))
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_POST(self):
            # Same-origin only: another open web page must not be able to write notes.
            if self.path != "/notes" or self.headers.get("Origin") != f"http://127.0.0.1:{a.port}":
                return self.send(403, "text/plain", b"")
            write(notes, json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send(200, "application/json", b"{}")

    notes.parent.mkdir(exist_ok=True)
    print(f"http://127.0.0.1:{a.port}  notes -> {notes}", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()


def main():
    ap = argparse.ArgumentParser(prog="vedit", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    def add(name, *args):
        s = sub.add_parser(name)
        for names, kw in args:
            s.add_argument(*names.split(), **kw)
        s.set_defaults(fn=globals()[f"cmd_{name}"])
    path, out = dict(type=P), ("-o --out", dict(type=P, required=True))
    add("new", ("dir", path), ("--profile", {}))
    add("scan", ("media", path), ("-o --out", path), ("-t --track", dict(type=int, default=0)),
        ("-l --language", dict(default="auto")), ("--prompt", dict(default="")))
    add("sync", ("ref", path), ("other", path))
    add("beats", ("media", path))
    add("fx", ("id", {}), ("-o --out", path), ("--search", dict(action="store_true")), ("--scale", dict(type=int, default=4)),
        ("--loops", dict(type=int, default=1)), ("--opts", dict(default="")), ("--actor", dict(action="store_true")))
    add("manim", ("file", path), ("scene", {}), out, ("--size", dict(default="1920x1080")), ("--fps", dict(type=int, default=60)))
    add("motion", ("dir", path), ("comp", {}), out, ("--props", dict(default="{}")), ("--still", dict(type=int)),
        ("--opaque", dict(action="store_true")))
    add("remocn", ("name", {}), ("--into", dict(type=P, default=P("motion"))), ("--search", dict(action="store_true")))
    add("frames", ("dir", path), out, ("--fps", dict(type=int, default=60)))
    add("check", ("plan", path))
    add("render", ("plan", path), out, ("--draft", dict(action="store_true")))
    add("review", ("video", path), ("plan", dict(type=P, nargs="?")))
    add("player", ("video", path), ("plan", path), ("--port", dict(type=int, default=8765)))
    add("learn", ("plan", path), ("--title", dict(default="")))
    add("profile", ("name", dict(nargs="?")), ("--about", {}), ("--like", {}))
    add("taste", ("profile", {}))
    add("selftest")
    a = ap.parse_args()
    if a.fn(a) is False:
        sys.exit(1)


main()
