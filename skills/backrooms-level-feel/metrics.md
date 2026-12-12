# Feeling metrics: one line each

Source: the header of `src/shared/procgen/FeelingMetrics.luau` and `sightlineMax` in
`src/shared/procgen/Metrics.luau`. All distances are in studs. Sweep prints the mean, min and max
over the seeds with `--feel`.

- `sightlineP50`, `sightlineP90`: percentiles (linear interpolation) of the per-direction sightlines.
- `sightlineMax`: the longest per-direction sightline in the window. Level 0 band: at least 110.
- `deadEnds`: walkable cells with exactly one walk neighbour.
- `deadEndDepthMean`: mean steps from a dead end to the first cell with 3+ neighbours (or the path's
  other end), times cell size.
- `repetitionIndex`: share of 4-adjacent block pairs whose signature is exactly equal. Signature is
  per cell: solid, sealed east and south, ceiling height. Erosion by connectivity repair drives it
  down, so do not read it alone.
- `repetitionSimilarity`: mean, over the same block pairs, of the share of cell positions whose
  signature is equal. Always at least `repetitionIndex`. The metric to judge repetition by.
- `motifShare`: share of the window's blocks that repeat a motif prototype (needs `experience.motifs`;
  0 without it).
- `lightCount`: ceiling lights on plus off.
- `lightDeadShare`: off lights divided by `lightCount`.
- `darkCellShare`: walkable cells with no lit ceiling light within `darkRadiusStuds` of the centre.
- `darkRegionMaxCells`: size of the largest walk-connected set of dark cells.
- `noveltySpacingMean`, `noveltySpacingP90`: walking distance from each walkable cell to the nearest
  novelty event cell, mean and 90th percentile. Rising spacing means longer stretches with nothing new.
- `landmarkSpacingMean`: the same walking distance, measured to the nearest landmark event.
- `noveltyEvents`: count of novelty event cells in the window.
- `landmarkEvents`: count of landmark event cells in the window.

Other metrics that bands may use (from `BibleCheck.METRICS`): `sightlineMean`, `sightlineP10`,
`enclosedShare`, `openShare`, `largestRegionShare`, `reachableShare`, `deadEndDepthMax`.
