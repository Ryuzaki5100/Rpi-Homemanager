# plan.json

```jsonc
{
  "output": {"width": 1920, "height": 1080, "fps": 60, "lufs": -14},   // Shorts: 1080x1920
  "sources": {
    "game": {"file": "footage/game.mp4", "offset": 0, "gain_db": -6, "track": 0},
    "cam":  {"file": "footage/cam.mp4", "offset": 2.5}                 // from `vedit sync game cam`
  },
  "voice": "cam",                       // whose audio is speech; ducks everything else
  "clips": [{
    "id": "hook", "in": 12.6, "out": 16.1, "why": "open on the scare",
    "layout": "pip",                    // game | cam | pip | split (cam above game, for Shorts)
    "pip": {"corner": "br", "size": 0.24},
    "zoom": {"to": 1.3, "ease": "punch", "x": 0.5, "y": 0.4},          // punch | slow | hold
    "speed": 1, "freeze": 0.5           // freeze holds the last frame, silently
  }],
  "overlays": [{
    "engine": "remotion", "file": "work/deaths.mov", "still": "work/deaths.png",
    "src_t": 24.4, "clip": "death",     // or "at": seconds in the edit
    "dur": 2, "x": 0.5, "y": 0.4, "w": 1, "opacity": 1, "fade": 0,
    "why": "the number is said out loud", "rights": "for memes"
  }],
  "audio": [{"file": "music/a.mp3", "at": 0, "in": 0, "loop": true, "duck": true, "gain_db": -14,
             "fade_in": 1, "fade_out": 2, "rights": "CC0, freesound.org/..."}],
  "captions": {"words": "work/cam/cam.words.json", "max_words": 4, "bottom": 0.09}
}
```

- **One clock.** `in`, `out` and `src_t` are file time plus the source's `offset`. A word at 9.0 s in
  `cam.words.json` with offset 2.5 is at 11.5. Every layout stays in sync because both cameras read that clock.
- `clip` is needed when the same moment is used twice (cold open, replay).
- With no facecam, name the only source `game` and set `voice` to it.
- `x`, `y` are the overlay's centre and `w` its width, as fractions of the frame.
- A missing `file` with a `still` is a storyboard: drafts show it, the final render refuses it.
- Whisper writes numbers as digits and tidies stutters. Fix names in `words.json` before captioning; leave times alone.
