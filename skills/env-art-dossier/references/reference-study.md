# Studying reference videos and images

Do this whenever the user supplies media. Look at the frames themselves: neither alt text nor file
names nor memory is a substitute.

## 1. Inventory

```sh
ls -la <ref-dir>
ffprobe -v error -show_entries format=duration:stream=width,height,codec_type -of compact <file>
```

## 2. Contact sheets (the whole video, nothing skipped)

```sh
scripts/frames.sh sheets <video> <out-dir> [seconds-per-frame]
```

- Use 1 frame per 2 s for clips under 2 minutes and 1 per 3 s for longer clips. The sheets are 3×3
  tiles at 640 px wide, with timestamps burned in.
- Read **every** sheet. Note the timestamps of the shots that matter for the subject.

## 3. Full-resolution stills of the key shots

```sh
scripts/frames.sh still <video> <seconds> <out-dir>/<label>.jpg
```

- Pull a still for each distinct view of the subject: wide, detail, material, light.
- Look at each one, then **rename it for what it actually shows**. Check that before writing the
  table; timestamps from a sheet are often a second off.
- Save the stills next to the source (`<ref-dir>/frames/`), so the downstream agent can open them.

## 4. Record

For each still, record its file, source and time, and what it shows (construction, material,
lighting, layout). Mark each item [R].

## 5. IP and rights

- Identify the source of each reference: real photograph, film, or another game.
- **Another commercial game** gives typology and mood only. List what must not be reproduced: its
  names, logos, emblems, signage, lettering, UI, puzzles, characters and exact layout or proportions.
  Translate the useful parts into real-world construction vocabulary backed by research.
- **Photos from the web:** note the licence. Prefer manufacturer documentation and CC0 sources
  (Poly Haven, ambientCG) for anything that will be used beyond reference.
- **Never** feed another game's frames to an image-to-3D or image-generation service.
