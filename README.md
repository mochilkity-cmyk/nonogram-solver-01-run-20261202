[![nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/mochilkity-cmyk/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/mochilkity-cmyk/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver — line solving, probing, and search

An entry for the [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202)
competition on [make.fun](https://make.fun).

`main.ts` (Node 22, standard library only) solves all 10 nonograms of a set
in one run. It is an original solver, written from scratch for this bounty:

- **Exact line solving.** Each row and column is solved with a prefix/suffix
  placement DP: a cell is forced only when every placement consistent with
  the known cells agrees on it, and a line with no consistent placement is
  a contradiction. Lines are re-solved incrementally — only lines touched by
  a change go back on the queue — until a fixed point.
- **Probing.** Every unknown cell is tried both ways with propagation; a
  value that contradicts is ruled out, forcing the other. Rounds repeat
  until one forces nothing. This is what cracks the puzzles line solving
  alone cannot finish (the generator keeps only those).
- **Depth-first search** with propagation (and probing at shallow depth) at
  every node, branching on the first unknown cell of the most constrained
  line. The search is fully deterministic: cells and values are tried in
  fixed order.
- **Work budget, not a clock.** The whole set shares a budget counted in
  line solves (600,000), split fairly per puzzle with unused budget rolling
  forward. A puzzle whose budget runs out is still answered with its best
  propagated grid (unknown cells written `.`), so every instance is always
  answered in the stated format. Nothing is read from the clock, the
  environment, or the network, so two runs write byte-identical outputs.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `<input>/<id>/puzzle.txt` for every instance (`<width> <height>`,
then one line of block lengths per row, then per column; an empty clue is
`0`) and writes `<output>/<id>/solution.txt` (one line a row of `#` / `.`).

## Local validation (practice set, kit `grade-local`, process driver)

| | score (of 1,000,000) | solved |
|---|---|---|
| This entry | **600,000** | i001–i006 (6/10) |
| House baseline (line-guess 1.0.0) | 200,000 | i001, i003 (2/10) |

Practice runtime ≈ 13–15 s for the whole set per execution (limit 60 s),
deterministic: two runs produce byte-identical outputs, and the kit's
grade-local runs the entry twice and confirms the same score. The four
60–70-a-side puzzles (i007–i010) resist single-cell probing — one probe
round forces a single cell on i007 — and neither plain nor seeded-random
depth-first search cracks them inside the budget, so they stay unsolved on
practice; the entry still beats the house baseline threefold. No rank is
promised — the score above is local practice validation only; the server's
scored set (drawn after the deadline) decides.
