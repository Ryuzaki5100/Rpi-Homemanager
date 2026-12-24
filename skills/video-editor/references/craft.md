# Craft

What makes an edit feel made by a person: choices that respond to *this* footage, uneven rhythm, and restraint.
Regular zooms, a caption style nobody chose and an effect every five seconds are what give a machine away.

**Cutting**
- Open on the strongest three seconds, or on a question it raises. No greeting before the hook.
- Cut fillers, restarts and repeats. Keep the pause before a punchline, the breath after a scare, and the
  silence that shows someone thinking. Dead air is only dead if nothing is about to happen.
- Leave 0.05 to 0.15 s before a word and 0.1 to 0.25 s after. Cut on movement or a blink where a frame shows one.
- Let the reaction run past the event. The face after the scare is worth more than the scare.
- Vary length. After a run of fast cuts, one shot that stays.

**Zooms.** `punch` lands on the stressed word, 1.15 to 1.35. `slow` builds dread or sincerity, 1.05 to 1.2. Never two
of the same in a row, and aim `x`, `y` at the subject you saw in a frame, not at the centre by habit.

**Comedy.** Set-up, beat, turn. The edit's job is the beat: freeze, sudden silence, or cutting away one word early.
Underplaying beats decorating. A running gag returns two or three times, changed each time.

**Horror.** Take sound away before adding any. Keep the frame still, and let the viewer search it.

**Sound**
- Order: speech, then silence, then effects, then music. An effect sits on the contact frame, not the start of the
  movement; find the frame in stills.
- Ten to fifteen effects the user has approved beat hundreds. Have them listen and choose once, and keep them in
  `$VIDEO_STYLE_DIR/shared/sfx/`.
- Sources: that folder; the `realistic-sfx` skill; CC0 search with
  `python3 $VIDEO_SHOTCRAFT/assets/scripts/sfx-source.py search "paper slide" --max-duration 1`.
- `vedit beats` gives the beat times. For montages put cuts on them; under speech, ignore the beat.
- Music starts and stops for a reason. Drop it out for the best line.

**Check before showing.** First and last word of every clip whole; no overlay on a face; captions readable at phone
size; the video still makes sense muted; the video still makes sense with every overlay removed.
