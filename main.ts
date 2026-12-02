// Nonogram solver — original work, stdlib only, deterministic.
//
// Reads every puzzle.txt under /input/<id>/ (MAKEFUN_INPUT_DIR), writes a grid
// satisfying every row and column clue to /output/<id>/solution.txt
// (MAKEFUN_OUTPUT_DIR), one line a row of '#' / '.', creating /output/<id>/.
//
// Method:
//   1. Exact line solving (prefix/suffix placement DP over each row and
//      column) propagated to a fixed point, incrementally: only lines touched
//      by a change are re-solved.
//   2. Probing: every unknown cell is tried both ways with propagation; a
//      value that contradicts is ruled out, forcing the other. Rounds repeat
//      until one forces nothing. This is what cracks the puzzles line solving
//      alone cannot finish.
//   3. Depth-first search with propagation (and probing at shallow depth) at
//      every node, branching on the first unknown cell of the most
//      constrained line.
// Work is budgeted by counting line solves, never by the wall clock, so two
// runs on the same set write identical bytes. A puzzle whose search budget
// runs out is still answered with its best propagated grid (unknown cells
// written '.'), so every instance is always answered in the stated format.
//
// puzzle.txt form: "<width> <height>", then one line of block lengths per row
// (top to bottom), then one per column (left to right); an empty clue is "0".
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Total line solves allowed across the whole set. A line solve is O(n*m) on a
// line of n cells with m blocks (n <= ~70 here), so this caps the work well
// inside the 60 s wall budget while staying deterministic.
const TOTAL_LINE_SOLVES = 600000;
// Probing runs at DFS nodes only this deep; deeper nodes branch plain.
const PROBE_DEPTH = 1;

let lineSolves = 0;
// The line-solve count at which the current puzzle must stop. Recomputed per
// puzzle as a fair share of what is left, so unused budget rolls forward.
let puzzleLimit = TOTAL_LINE_SOLVES;

function budgetOut(): boolean {
  return lineSolves >= puzzleLimit;
}

// Scratch buffers for one line's placement DP, reused across calls.
// Max line length here is ~70 cells with at most ~70 blocks.
const MAX_N = 128;
const pref = new Uint8Array((MAX_N + 1) * (MAX_N + 1));
const suff = new Uint8Array((MAX_N + 1) * (MAX_N + 1));
const emptyPref = new Int32Array(MAX_N + 1);
const fillMark = new Int32Array(MAX_N + 1);

function idx(i: number, j: number, m: number): number {
  return i * (m + 1) + j;
}

/**
 * Exact line solve: given `cells` (length n, UNKNOWN/FILLED/EMPTY) and the
 * block lengths `clue`, force every cell whose value is the same in all
 * placements consistent with the known cells.
 * Returns 'ok' (no cell forced), 'changed', 'contradiction' (no placement
 * fits), or 'budget' (the work budget ran out mid-solve).
 */
function solveLine(cells: Int8Array, n: number, clue: number[]): string {
  if (budgetOut()) return 'budget';
  lineSolves++;
  const m = clue.length;

  // Prefix count of known-EMPTY cells, for O(1) "no EMPTY in [a, b)" tests.
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  const noEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] === 0;

  // pref[i][j]: the first j blocks fit entirely within cells [0, i).
  for (let j = 0; j <= m; j++) pref[idx(0, j, m)] = j === 0 ? 1 : 0;
  for (let i = 1; i <= n; i++) {
    pref[idx(i, 0, m)] = cells[i - 1] !== FILLED ? pref[idx(i - 1, 0, m)] : 0;
    for (let j = 1; j <= m; j++) {
      let v = 0;
      if (cells[i - 1] !== FILLED && pref[idx(i - 1, j, m)]) v = 1;
      if (!v) {
        const L = clue[j - 1]!;
        if (i >= L && noEmpty(i - L, i)) {
          if (i - L === 0) {
            if (j - 1 === 0) v = 1;
          } else if (cells[i - L - 1] !== FILLED && pref[idx(i - L - 1, j - 1, m)]) {
            v = 1;
          }
        }
      }
      pref[idx(i, j, m)] = v;
    }
  }
  if (!pref[idx(n, m, m)]) return 'contradiction';

  // suff[i][j]: blocks j..m-1 fit entirely within cells [i, n).
  for (let j = 0; j <= m; j++) suff[idx(n, j, m)] = j === m ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    suff[idx(i, m, m)] = cells[i] !== FILLED ? suff[idx(i + 1, m, m)] : 0;
    for (let j = m - 1; j >= 0; j--) {
      let v = 0;
      if (cells[i] !== FILLED && suff[idx(i + 1, j, m)]) v = 1;
      if (!v) {
        const L = clue[j]!;
        if (i + L <= n && noEmpty(i, i + L)) {
          if (i + L === n) {
            if (j + 1 === m) v = 1;
          } else if (cells[i + L] !== FILLED && suff[idx(i + L + 1, j + 1, m)]) {
            v = 1;
          }
        }
      }
      suff[idx(i, j, m)] = v;
    }
  }

  // A cell can be empty iff some split of the blocks around it fits.
  // A cell can be filled iff some block covering it fits with separators.
  for (let p = 0; p <= n; p++) fillMark[p] = 0;
  for (let j = 0; j < m; j++) {
    const L = clue[j]!;
    for (let s = 0; s + L <= n; s++) {
      if (!noEmpty(s, s + L)) continue;
      // Blocks before this one must end before s, separated by one empty.
      let before = 0;
      if (j === 0) before = pref[idx(s, 0, m)];
      else if (s > 0 && cells[s - 1] !== FILLED && pref[idx(s - 1, j, m)]) before = 1;
      if (!before) continue;
      // Blocks after this one must start after s + L, separated by one empty.
      let after = 0;
      if (s + L === n) after = j + 1 === m ? 1 : 0;
      else if (cells[s + L] !== FILLED && suff[idx(s + L + 1, j + 1, m)]) after = 1;
      if (!after) continue;
      fillMark[s]++;
      fillMark[s + L]--;
    }
  }
  let running = 0;
  let changed = false;
  for (let p = 0; p < n; p++) {
    running += fillMark[p];
    if (cells[p] !== UNKNOWN) continue;
    const canFill = running > 0;
    let canEmpty = false;
    if (cells[p] !== FILLED) {
      for (let j = 0; j <= m; j++) {
        if (pref[idx(p, j, m)] && suff[idx(p + 1, j, m)]) {
          canEmpty = true;
          break;
        }
      }
    }
    if (!canFill && !canEmpty) return 'contradiction';
    if (!canFill) {
      cells[p] = EMPTY;
      changed = true;
    } else if (!canEmpty) {
      cells[p] = FILLED;
      changed = true;
    }
  }
  return changed ? 'changed' : 'ok';
}

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let r = 0; r < height!; r++) {
    const t = (lines[1 + r] ?? '').trim();
    rows.push(t === '0' || t === '' ? [] : t.split(/\s+/).map(Number));
  }
  for (let c = 0; c < width!; c++) {
    const t = (lines[1 + height! + c] ?? '').trim();
    cols.push(t === '0' || t === '' ? [] : t.split(/\s+/).map(Number));
  }
  return { width: width!, height: height!, rows, cols };
}

// Propagate line solving over the grid until a fixed point. When seedRow >= 0
// only that row and column start dirty (the grid is already at a fixed point
// except for the cell at seedRow, seedCol); otherwise every line starts
// dirty. Returns 'solved' | 'stuck' | 'contradiction' | 'budget'.
function propagate(grid: Int8Array, p: Puzzle, seedRow = -1, seedCol = -1): string {
  const { width: W, height: H } = p;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  if (seedRow < 0) {
    rowDirty.fill(1);
    colDirty.fill(1);
  } else {
    rowDirty[seedRow] = 1;
    colDirty[seedCol] = 1;
  }
  const line = new Int8Array(Math.max(W, H));
  const prev = new Int8Array(Math.max(W, H));
  let anyDirty = true;
  while (anyDirty) {
    if (budgetOut()) return 'budget';
    anyDirty = false;
    for (let r = 0; r < H; r++) {
      if (!rowDirty[r]) continue;
      rowDirty[r] = 0;
      for (let x = 0; x < W; x++) line[x] = grid[r * W + x]!;
      prev.set(line.subarray(0, W));
      const st = solveLine(line, W, p.rows[r]!);
      if (st === 'contradiction' || st === 'budget') return st;
      if (st === 'changed') {
        for (let x = 0; x < W; x++) {
          if (line[x] !== prev[x]) {
            grid[r * W + x] = line[x]!;
            colDirty[x] = 1;
            anyDirty = true;
          }
        }
      }
    }
    for (let c = 0; c < W; c++) {
      if (!colDirty[c]) continue;
      colDirty[c] = 0;
      for (let y = 0; y < H; y++) line[y] = grid[y * W + c]!;
      prev.set(line.subarray(0, H));
      const st = solveLine(line, H, p.cols[c]!);
      if (st === 'contradiction' || st === 'budget') return st;
      if (st === 'changed') {
        for (let y = 0; y < H; y++) {
          if (line[y] !== prev[y]) {
            grid[y * W + c] = line[y]!;
            rowDirty[y] = 1;
            anyDirty = true;
          }
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// Probe every unknown cell both ways: a value whose propagation contradicts
// is ruled out, forcing the other value. Forced cells are re-propagated at
// once, so the grid stays at a fixed point. Rounds repeat until one forces
// nothing. Returns 'solved' | 'stuck' | 'contradiction' | 'budget'.
function probe(grid: Int8Array, p: Puzzle): string {
  const { width: W } = p;
  for (;;) {
    if (budgetOut()) return 'budget';
    let forced = 0;
    for (let c = 0; c < grid.length; c++) {
      if (grid[c] !== UNKNOWN) continue;
      if (budgetOut()) return 'budget';
      const r = Math.floor(c / W);
      const col = c % W;
      const g1 = grid.slice();
      g1[c] = FILLED;
      const s1 = propagate(g1, p, r, col);
      if (s1 === 'contradiction') {
        grid[c] = EMPTY;
        forced++;
        const st = propagate(grid, p, r, col);
        if (st === 'solved') return 'solved';
        if (st === 'contradiction' || st === 'budget') return st;
        continue;
      }
      if (s1 === 'budget') return 'budget';
      const g2 = grid.slice();
      g2[c] = EMPTY;
      const s2 = propagate(g2, p, r, col);
      if (s2 === 'contradiction') {
        grid[c] = FILLED;
        forced++;
        const st = propagate(grid, p, r, col);
        if (st === 'solved') return 'solved';
        if (st === 'contradiction' || st === 'budget') return st;
      } else if (s2 === 'budget') {
        return 'budget';
      }
    }
    if (forced === 0) {
      for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
      return 'solved';
    }
  }
}

// Pick the branching cell: first unknown cell of the row or column with the
// fewest unknown cells (deterministic tie-break: rows before columns, then
// lowest index). Returns -1 when the grid is full.
function pickCell(grid: Int8Array, p: Puzzle): number {
  const { width: W, height: H } = p;
  let best = -1;
  let bestCount = Infinity;
  for (let r = 0; r < H; r++) {
    let count = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[r * W + x] === UNKNOWN) {
        count++;
        if (first < 0) first = r * W + x;
      }
    }
    if (count > 0 && count < bestCount) {
      bestCount = count;
      best = first;
      if (count === 1) return best;
    }
  }
  for (let c = 0; c < W; c++) {
    let count = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + c] === UNKNOWN) {
        count++;
        if (first < 0) first = y * W + c;
      }
    }
    if (count > 0 && count < bestCount) {
      bestCount = count;
      best = first;
      if (count === 1) return best;
    }
  }
  return best;
}

interface Frame {
  grid: Int8Array;
  cell: number;
  triedFilled: boolean;
  triedEmpty: boolean;
  depth: number;
}

// Depth-first search with propagation (and probing at shallow depth) at every
// node. Deterministic: cells and values are tried in fixed order, and the
// work budget is counted in line solves, never in wall time.
function search(p: Puzzle, start: Int8Array): Int8Array | null {
  const { width: W } = p;
  let st = propagate(start, p);
  if (st === 'solved') return start;
  if (st !== 'stuck') return null;
  st = probe(start, p);
  if (st === 'solved') return start;
  if (st !== 'stuck') return null;
  const stack: Frame[] = [{ grid: start, cell: -1, triedFilled: false, triedEmpty: false, depth: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.cell < 0) {
      frame.cell = pickCell(frame.grid, p);
      if (frame.cell < 0) return frame.grid;
    }
    if (budgetOut()) return null;
    if (!frame.triedFilled) {
      frame.triedFilled = true;
      const child = frame.grid.slice();
      child[frame.cell] = FILLED;
      const r = Math.floor(frame.cell / W);
      const col = frame.cell % W;
      let s = propagate(child, p, r, col);
      if (s === 'stuck' && frame.depth <= PROBE_DEPTH) s = probe(child, p);
      if (s === 'solved') return child;
      if (s === 'stuck') {
        stack.push({ grid: child, cell: -1, triedFilled: false, triedEmpty: false, depth: frame.depth + 1 });
        continue;
      }
      if (s === 'budget') return null;
    }
    if (!frame.triedEmpty) {
      frame.triedEmpty = true;
      const child = frame.grid.slice();
      child[frame.cell] = EMPTY;
      const r = Math.floor(frame.cell / W);
      const col = frame.cell % W;
      let s = propagate(child, p, r, col);
      if (s === 'stuck' && frame.depth <= PROBE_DEPTH) s = probe(child, p);
      if (s === 'solved') return child;
      if (s === 'stuck') {
        stack.push({ grid: child, cell: -1, triedFilled: false, triedEmpty: false, depth: frame.depth + 1 });
        continue;
      }
      if (s === 'budget') return null;
    }
    stack.pop();
  }
  return null;
}

function gridText(grid: Int8Array, p: Puzzle): string {
  const lines: string[] = [];
  for (let r = 0; r < p.height; r++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[r * p.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

function main(): void {
  const ids = readdirSync(IN_DIR).sort();
  for (let k = 0; k < ids.length; k++) {
    const id = ids[k]!;
    const puzzle = parsePuzzle(readFileSync(join(IN_DIR, id, 'puzzle.txt'), 'utf8'));
    // This puzzle's fair share of the remaining budget; unused budget rolls
    // forward to the puzzles after it.
    const remainingPuzzles = ids.length - k;
    const remaining = TOTAL_LINE_SOLVES - lineSolves;
    puzzleLimit = lineSolves + Math.ceil(remaining / remainingPuzzles);
    const grid = new Int8Array(puzzle.width * puzzle.height);
    const solved = search(puzzle, grid);
    const out = solved ?? grid;
    mkdirSync(join(OUT_DIR, id), { recursive: true });
    writeFileSync(join(OUT_DIR, id, 'solution.txt'), gridText(out, puzzle));
  }
}

main();
