"""video-transcribe: speech -> <out>/<name>.{srt,words.json,transcript.txt}

Runs whisper.cpp locally (nothing is uploaded). words.json is the file an
editing agent cuts against: [{"start": s, "end": s, "word": "..."}].
"""
import argparse, json, os, pathlib, re, subprocess, sys, tempfile


def main():
    ap = argparse.ArgumentParser(prog="video-transcribe", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("media", type=pathlib.Path)
    ap.add_argument("-o", "--out", type=pathlib.Path, help="output directory (default: next to the media)")
    ap.add_argument("-l", "--language", default="auto", help="language code, e.g. en or hi (default: auto)")
    ap.add_argument("-t", "--track", type=int, default=0, help="audio track index, for recordings with a separate mic track")
    ap.add_argument("--prompt", default="", help="names and jargon to spell correctly")
    a = ap.parse_args()
    if not a.media.is_file():
        sys.exit(f"video-transcribe: no such file: {a.media}")
    out = a.out or a.media.parent
    out.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        wav, base = f"{tmp}/audio.wav", f"{tmp}/result"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(a.media), "-map", f"0:a:{a.track}",
                        "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], check=True)
        # One word per segment: segment times are the ones whisper.cpp maps
        # back to the original timeline after VAD removes the silence.
        cmd = ["whisper-cli", "-m", os.environ["VIDEO_WHISPER_MODEL"], "-f", wav, "-l", a.language,
               "--vad", "-vm", os.environ["VIDEO_VAD_MODEL"], "-ml", "1", "-sow", "-oj", "-of", base, "-np"]
        if a.prompt:
            cmd += ["--prompt", a.prompt]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)
        with open(base + ".json", encoding="utf-8", errors="replace") as f:
            segments = json.load(f)["transcription"]
        vad = subprocess.run(["whisper-vad-speech-segments", "-vm", os.environ["VIDEO_VAD_MODEL"], "-f", wav, "-np"],
                             check=True, capture_output=True, text=True).stdout
    # Reported in centiseconds.
    speech = [(float(s) / 100, float(e) / 100)
              for s, e in re.findall(r"start = ([\d.]+), end = ([\d.]+)", vad)]

    words = [{"start": s["offsets"]["from"] / 1000, "end": s["offsets"]["to"] / 1000, "word": s["text"].strip()}
             for s in segments if s["text"].strip()]
    # Whisper stretches the word after a pause across the whole pause. Clip each
    # word to the speech region it overlaps most, so cuts can remove the silence.
    for i, w in enumerate(words):
        overlap, lo, hi = max(((min(w["end"], e) - max(w["start"], s), s, e) for s, e in speech), default=(0, 0, 0))
        if overlap > 0:
            w["start"], w["end"] = max(w["start"], lo), min(w["end"], hi)
        if i and words[i - 1]["end"] > w["start"]:
            words[i - 1]["end"] = max(words[i - 1]["start"], w["start"])

    # Phrases: break on a pause, sentence end, or caption length.
    phrases, cur = [], []
    for w in words:
        if cur and (w["start"] - cur[-1]["end"] > 0.6 or cur[-1]["word"][-1] in ".?!"
                    or len(" ".join(x["word"] for x in cur)) + len(w["word"]) > 42):
            phrases.append(cur)
            cur = []
        cur.append(w)
    if cur:
        phrases.append(cur)

    def ts(t):
        ms = round(t * 1000)
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"

    stem = out / a.media.stem
    rows = [(p[0]["start"], p[-1]["end"], " ".join(w["word"] for w in p)) for p in phrases]
    pathlib.Path(f"{stem}.words.json").write_text(json.dumps(words, ensure_ascii=False, indent=1))
    pathlib.Path(f"{stem}.srt").write_text(
        "".join(f"{i}\n{ts(s)} --> {ts(e)}\n{t}\n\n" for i, (s, e, t) in enumerate(rows, 1)))
    pathlib.Path(f"{stem}.transcript.txt").write_text("".join(f"[{s:8.2f}-{e:8.2f}] {t}\n" for s, e, t in rows))
    print(f"{len(words)} words, {len(rows)} phrases -> {stem}.{{words.json,srt,transcript.txt}}")


main()
