# Rubik's Cube Solver

An original, from-scratch implementation of Herbert Kociemba's two-phase
algorithm, written for the make.fun bounty "Build the best Rubik's Cube
solver, 6 December 2026". One self-contained file — `main.ts` — no
dependencies, no code taken from any existing solver.

## How it works

A cube is kept as cubies (corner permutation + orientation, edge permutation
+ orientation). Six small coordinates are derived from those:

- **Phase 1** — twist (corner orientation, 2187), flip (edge orientation,
  2048), slice (where the four middle-slice edges sit, 495)
- **Phase 2** — corner permutation (40320), edge permutation of the eight
  U/D edges (40320), slice permutation (24)

For every coordinate a move table is built by applying the move to a
representative cubie state and reading the coordinate back, and a pruning
table (fewest moves to the solved coordinate) is built by breadth-first
search at startup. Phase 1 is searched depth-first; its lower bound is the
max of three joint tables (twist+flip, twist+slice, flip+slice). Whenever a
phase-1-solved state is reached, phase 2 is searched (quarter turns of U/D,
half turns of R/L/F/B) for a solution shorter than the best found so far.
The search is branch-and-bound over phase-1 depths from the phase-1
distance up to that distance + 6, and is budgeted by a fixed node count
(8,000,000 per cube), so it is fully deterministic — no clock, no random
numbers, no time-based cutoff.

## Running it

```sh
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` (a 54-letter facelet string, Kociemba order
U,R,F,D,L,B) and writes `<output>/<id>/solution.txt` (a whitespace-separated
move string, e.g. `U2 F L2 U F2 R' ...`).

## Results (practice set)

Practice score **672,148** out of 1,000,000 (10/10 instances answered, all
valid); average solution length 19.6 moves. The house two-phase baseline
scores 585,405 on the same set, so this entry beats it by 86,743 points.
Whole 10-cube run takes ~15 s on this machine, well inside the 60 s limit.
See `TESTLOG.md` for the full per-instance breakdown.
