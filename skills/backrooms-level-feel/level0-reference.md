# Level 0: shipped feel values and measurements

Shipped config: `config/levels/level-0/level.json` (`fields` and `experience`). The layer is opt-in
per level, so it is in the config and `sweep level-0 --feel` needs no flags.

```json
"fields": {
  "decay": { "scale": 480, "octaves": 2 },
  "lightHealth": { "scale": 560, "octaves": 1, "contrast": 3,
                   "follow": { "field": "decay", "weight": 0.6 }, "invert": true }
},
"experience": {
  "motifs": { "count": 4, "share": 0.7, "runBlocks": 3 },
  "lights": { "field": "lightHealth", "deadGain": 0.3, "missingGain": 0.5, "curve": 2 },
  "wear": { "field": "decay", "stainMin": 0.02, "stainMax": 0.45 }
}
```

Measured over 20 seeds on 2026-12-10 with `sweep level-0 --seeds 20 --feel` (means). "Before" is
the level with no fields or experience layer; "after" is the shipped config above.

| Metric | Before | After |
|---|---|---|
| repetitionSimilarity | 0.16 | 0.40 |
| repetitionIndex | 0.002 | 0.049 |
| lightDeadShare | 0.14 | 0.24 |
| darkCellShare | 0.033 | 0.040 |
| sightlineP90 (studs) | 124 | 142 |
| gen ms per chunk | 1x | about 1.1x (ratio to before) |

The "after" column is reproduced by the current config (re-run on 2026-12-10: repetitionSimilarity
0.396, repetitionIndex 0.0486, lightDeadShare 0.2407, darkCellShare 0.0395, sightlineP90 141.6).
The generator moves, so re-measure your own baseline before you compare.
