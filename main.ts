// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, written from
// scratch in this one file (no code taken from any existing solver).
//
// How it works
// -----------
// A cube is kept as cubies: corner permutation + orientation (cp, co) and edge
// permutation + orientation (ep, eo). From those, six small coordinates are
// derived:
//
//   phase 1: twist (corner orientation, 2187), flip (edge orientation, 2048),
//            slice (where the four middle-slice edges sit, 495)
//   phase 2: corner permutation (40320), edge permutation of the eight U/D
//            edges (40320), slice permutation (24)
//
// For every coordinate a move table (what a move does to it) is built by
// applying the move to a representative cubie state and reading the coordinate
// back, and a pruning table (fewest moves to the solved coordinate) is built
// by breadth-first search. Phase 1 is searched depth-first with the
// twist+flip table (built jointly, 2187 x 2048) and the slice table as its
// lower bound; whenever a phase-1-solved state is reached, phase 2 is searched
// with the corner-permutation/slice and edge-permutation/slice tables as its
// bound. Total depth is tried from short to long, so the first solution found
// at a given depth is the shortest the search reaches.
//
// Determinism: the search is budgeted by NODE COUNT only. It never reads the
// wall clock, never uses Math.random, and iterates moves in a fixed order, so
// two runs on the same input write byte-identical outputs.
//
// I/O contract (see the kit's starter): reads MAKEFUN_INPUT_DIR (default
// /input) with <id>/cube.txt (54-letter facelet string, Kociemba order
// U,R,F,D,L,B) and writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt, a
// whitespace-separated move string (U, U2, U', R, ... B').
//
// Run locally on the practice set:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------
// Corner positions: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edge positions:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//                   8 FR, 9 FL, 10 BL, 11 BR.
// Faces: 0 U, 1 R, 2 F, 3 D, 4 L, 5 B. A move is face*3 + power, power 0 a
// clockwise quarter turn, 1 a half turn, 2 a counter-clockwise quarter turn.

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The facelet index of a cubie's stickers. f(face, n) is the (n)th facelet
// (1..9) of a face, faces in U,R,F,D,L,B order, read row by row as the face
// is seen from outside with U up (F at the bottom of U's picture, F at the
// top of D's).
const fl = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], // URF
  [fl('U', 7), fl('F', 1), fl('L', 3)], // UFL
  [fl('U', 1), fl('L', 1), fl('B', 3)], // ULB
  [fl('U', 3), fl('B', 1), fl('R', 3)], // UBR
  [fl('D', 3), fl('F', 9), fl('R', 7)], // DFR
  [fl('D', 1), fl('L', 9), fl('F', 7)], // DLF
  [fl('D', 7), fl('B', 9), fl('L', 7)], // DBL
  [fl('D', 9), fl('R', 9), fl('B', 7)], // DRB
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)], // UR
  [fl('U', 8), fl('F', 2)], // UF
  [fl('U', 4), fl('L', 2)], // UL
  [fl('U', 2), fl('B', 2)], // UB
  [fl('D', 6), fl('R', 8)], // DR
  [fl('D', 2), fl('F', 8)], // DF
  [fl('D', 4), fl('L', 8)], // DL
  [fl('D', 8), fl('B', 8)], // DB
  [fl('F', 6), fl('R', 4)], // FR
  [fl('F', 4), fl('L', 6)], // FL
  [fl('B', 6), fl('L', 4)], // BL
  [fl('B', 4), fl('R', 6)], // BR
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// One clockwise quarter turn of each face, as cubie permutations. The tables
// read "the cubie now at position i came from position P[face][i]" and the
// orientation change of the cubie landing at i. Derived from the geometry of
// the cube (which stickers move where); the orientation deltas follow the
// convention that a corner's orientation is counted against its U/D sticker.
const CP_Q = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_Q = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_Q = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO_Q = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// The 18 moves (face*3 + power) as cubie permutations, built by composing
// quarter turns from the identity.
const CPM = new Int32Array(18 * 8);
const COM = new Int32Array(18 * 8);
const EPM = new Int32Array(18 * 12);
const EOM = new Int32Array(18 * 12);

function buildMoveTables() {
  for (let f = 0; f < 6; f++) {
    for (let p = 0; p < 3; p++) {
      const m = f * 3 + p;
      let cp = [0, 1, 2, 3, 4, 5, 6, 7];
      let co = [0, 0, 0, 0, 0, 0, 0, 0];
      let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let k = 0; k <= p; k++) {
        const ncp = new Array(8);
        const nco = new Array(8);
        const nep = new Array(12);
        const neo = new Array(12);
        for (let i = 0; i < 8; i++) {
          ncp[i] = cp[CP_Q[f][i]];
          nco[i] = (co[CP_Q[f][i]] + CO_Q[f][i]) % 3;
        }
        for (let i = 0; i < 12; i++) {
          nep[i] = ep[EP_Q[f][i]];
          neo[i] = (eo[EP_Q[f][i]] + EO_Q[f][i]) % 2;
        }
        cp = ncp;
        co = nco;
        ep = nep;
        eo = neo;
      }
      for (let i = 0; i < 8; i++) {
        CPM[m * 8 + i] = cp[i];
        COM[m * 8 + i] = co[i];
      }
      for (let i = 0; i < 12; i++) {
        EPM[m * 12 + i] = ep[i];
        EOM[m * 12 + i] = eo[i];
      }
    }
  }
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let f = 0; f < 6; f++) if (s[f * 9 + 4] !== FACES[f]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Array(8).fill(false);
  const seenE = new Array(12).fill(false);
  for (let i = 0; i < 8; i++) {
    // The orientation is read off the sticker that sits on a U or D face.
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (CORNER_COLOR[k][0] === c0 && CORNER_COLOR[k][1] === c1 && CORNER_COLOR[k][2] === c2) {
        j = k;
        break;
      }
    }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = true;
    cp[i] = j;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) {
        j = k;
        o = 0;
        break;
      }
      if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) {
        j = k;
        o = 1;
        break;
      }
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = true;
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cnk = (n, k) => (k < 0 || k > n ? 0 : CNK[n][k]);

/** Factorial ranking of a permutation p of 0..n-1. */
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

/** Inverse of permIndex. */
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (idx / f) | 0;
    idx -= k * f;
    p[i] = avail[k];
    avail.splice(k, 1);
  }
  return p;
}

// Twist: co[0..6] as a base-3 number (co[7] is fixed by the orientation sum).
const twistOf = (co) => {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
};
function twistToCo(t) {
  const co = new Array(8);
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}

// Flip: eo[0..10] as a binary number (eo[11] is fixed by the parity sum).
const flipOf = (eo) => {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
};
function flipToEo(f) {
  const eo = new Array(12);
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f >>= 1;
  }
  eo[11] = s % 2;
  return eo;
}

// Slice: the combinadic rank of the eight positions holding non-slice edges
// (edges 0..7). The solved cube has them at positions 0..7, so rank 0.
function sliceOf(ep) {
  let idx = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] < 8) {
      idx += cnk(i, k + 1);
      k++;
    }
  }
  return idx;
}
function sliceToEp(idx) {
  const q = new Array(8);
  let r = idx;
  let hi = 11;
  for (let i = 7; i >= 0; i--) {
    let qq = i;
    for (let cand = i; cand <= hi; cand++) {
      if (cnk(cand, i + 1) <= r) qq = cand;
      else break;
    }
    q[i] = qq;
    r -= cnk(qq, i + 1);
    hi = qq - 1;
  }
  const ep = new Array(12);
  const inSlice = new Array(12).fill(true);
  for (let i = 0; i < 8; i++) inSlice[q[i]] = false;
  let a = 0;
  let b = 8;
  for (let i = 0; i < 12; i++) ep[i] = inSlice[i] ? b++ : a++;
  return ep;
}

// Phase-2 edge coordinates, read off the edge permutation. Only meaningful
// when the slice edges sit on slice positions (phase 1 solved).
function ep8Of(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] < 8) p.push(ep[i]);
  return permIndex(p, 8);
}
function spOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(ep[i] - 8);
  return permIndex(p, 4);
}
const cpOf = (cp) => permIndex(cp, 8);

// ---------------------------------------------------------------------------
// Move tables and pruning tables, built once at startup by BFS
// ---------------------------------------------------------------------------
// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let twMove;
let flMove;
let slMove;
let cpMove; // corner permutation under all 18 moves
let cpMove2; // corner permutation under the 10 phase-2 moves
let epMove2; // U/D edge permutation under the 10 phase-2 moves
let spMove2; // slice edge permutation under the 10 phase-2 moves
let twistPrune;
let flipPrune;
let slicePrune;
let twistFlipPrune; // joint twist+flip distance (2187 x 2048)
let twistSlicePrune; // joint twist+slice distance (2187 x 495)
let flipSlicePrune; // joint flip+slice distance (2048 x 495)
let cpSlicePrune; // joint corner-perm + slice-perm distance (40320 x 24)
let epSlicePrune; // joint edge-perm + slice-perm distance (40320 x 24)

function bfs(n, nMoves, next) {
  // next(state, move) -> new state. Returns an Int8Array of depths from 0.
  const dist = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = next(s, m);
      if (dist[ns] === -1) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

function buildTables() {
  buildMoveTables();
  const tmp = new Array(12);

  // --- coordinate move tables, via representative cubie states ---
  twMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      const nco = new Array(8);
      for (let i = 0; i < 8; i++) nco[i] = (co[CPM[m * 8 + i]] + COM[m * 8 + i]) % 3;
      twMove[t * 18 + m] = twistOf(nco);
    }
  }
  flMove = new Int32Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipToEo(f);
    for (let m = 0; m < 18; m++) {
      const neo = new Array(12);
      for (let i = 0; i < 12; i++) neo[i] = (eo[EPM[m * 12 + i]] + EOM[m * 12 + i]) % 2;
      flMove[f * 18 + m] = flipOf(neo);
    }
  }
  slMove = new Int32Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = sliceToEp(s);
    for (let m = 0; m < 18; m++) {
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[EPM[m * 12 + i]];
      slMove[s * 18 + m] = sliceOf(nep);
    }
  }
  cpMove = new Int32Array(40320 * 18);
  for (let c = 0; c < 40320; c++) {
    const cp = permFromIndex(c, 8);
    for (let m = 0; m < 18; m++) {
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[CPM[m * 8 + i]];
      cpMove[c * 18 + m] = permIndex(ncp, 8);
    }
  }
  cpMove2 = new Int32Array(40320 * 10);
  epMove2 = new Int32Array(40320 * 10);
  spMove2 = new Int32Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permFromIndex(c, 8);
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[CPM[m * 8 + i]];
      cpMove2[c * 10 + k] = permIndex(ncp, 8);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const perm = permFromIndex(e, 8);
    const ep = perm.concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[EPM[m * 12 + i]];
      epMove2[e * 10 + k] = ep8Of(nep);
    }
  }
  for (let s = 0; s < 24; s++) {
    const perm = permFromIndex(s, 4).map((x) => x + 8);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(perm);
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[EPM[m * 12 + i]];
      spMove2[s * 10 + k] = spOf(nep);
    }
  }

  // --- pruning tables ---
  twistPrune = bfs(2187, 18, (s, m) => twMove[s * 18 + m]);
  flipPrune = bfs(2048, 18, (s, m) => flMove[s * 18 + m]);
  slicePrune = bfs(495, 18, (s, m) => slMove[s * 18 + m]);
  twistFlipPrune = bfs(2187 * 2048, 18, (s, m) => {
    const t = (s / 2048) | 0;
    const f = s % 2048;
    return twMove[t * 18 + m] * 2048 + flMove[f * 18 + m];
  });
  twistSlicePrune = bfs(2187 * 495, 18, (s, m) => {
    const t = (s / 495) | 0;
    const p = s % 495;
    return twMove[t * 18 + m] * 495 + slMove[p * 18 + m];
  });
  flipSlicePrune = bfs(2048 * 495, 18, (s, m) => {
    const f = (s / 495) | 0;
    const p = s % 495;
    return flMove[f * 18 + m] * 495 + slMove[p * 18 + m];
  });
  cpSlicePrune = bfs(40320 * 24, 10, (s, k) => {
    const c = (s / 24) | 0;
    const p = s % 24;
    return cpMove2[c * 10 + k] * 24 + spMove2[p * 10 + k];
  });
  epSlicePrune = bfs(40320 * 24, 10, (s, k) => {
    const e = (s / 24) | 0;
    const p = s % 24;
    return epMove2[e * 10 + k] * 24 + spMove2[p * 10 + k];
  });
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// Budgets are node counts, never the clock, so two runs agree byte for byte.
//   NODES_PER_CUBE: total search nodes allowed for one cube.
//   P2_NODE_CAP: nodes allowed for a single phase-2 search, so one stubborn
//     state cannot eat the whole budget.
//   D1_EXTRA: how far past the phase-1 distance the phase-1 depth may go.
// The search is branch and bound over the phase-1 depth: for each phase-1
// depth d1 from the phase-1 distance upward, one depth-first search bounded
// by d1 (a tight bound, which is what makes the pruning bite), moves ordered
// by the bound they lead to, and every phase-1-solved state finished by a
// phase-2 search that only looks for a solution shorter than the best found
// so far. The best solution keeps improving until the node budget runs out.
let NODES_PER_CUBE = 8000000;
let P2_NODE_CAP = 100000;
let D1_EXTRA = 6;

let nodeLimit = 0;
let nodeCount = 0;
let searchAborted = false;
let bestMoves = null;
let bestLen = 99;
let p2StartNodes = 0;
let p2Aborted = false;
const moveStack = new Array(48);
const epStack = [];
for (let i = 0; i < 48; i++) epStack.push(new Uint8Array(12));

// Scratch arrays for greedy move ordering, one set per search depth (the
// search is recursive, so a shared set would be clobbered by deeper calls).
const MAXD = 48;
const cB1 = [];
const cM1 = [];
const cTw = [];
const cFl = [];
const cSl = [];
const cCp = [];
const cB2 = [];
const cK2 = [];
const cCp2 = [];
const cEp2 = [];
const cSp2 = [];
for (let d = 0; d < MAXD; d++) {
  cB1.push(new Int32Array(18));
  cM1.push(new Int32Array(18));
  cTw.push(new Int32Array(18));
  cFl.push(new Int32Array(18));
  cSl.push(new Int32Array(18));
  cCp.push(new Int32Array(18));
  cB2.push(new Int32Array(10));
  cK2.push(new Int32Array(10));
  cCp2.push(new Int32Array(10));
  cEp2.push(new Int32Array(10));
  cSp2.push(new Int32Array(10));
}

// Insertion sorts of n candidates by bound b (stable: equal bounds keep their
// move order), carrying the parallel arrays along.
function sortCand5(n, b, a1, a2, a3, a4, a5) {
  for (let i = 1; i < n; i++) {
    const bv = b[i];
    const v1 = a1[i];
    const v2 = a2[i];
    const v3 = a3[i];
    const v4 = a4[i];
    const v5 = a5[i];
    let j = i - 1;
    while (j >= 0 && b[j] > bv) {
      b[j + 1] = b[j];
      a1[j + 1] = a1[j];
      a2[j + 1] = a2[j];
      a3[j + 1] = a3[j];
      a4[j + 1] = a4[j];
      a5[j + 1] = a5[j];
      j--;
    }
    b[j + 1] = bv;
    a1[j + 1] = v1;
    a2[j + 1] = v2;
    a3[j + 1] = v3;
    a4[j + 1] = v4;
    a5[j + 1] = v5;
  }
}
function sortCand4(n, b, a1, a2, a3, a4) {
  for (let i = 1; i < n; i++) {
    const bv = b[i];
    const v1 = a1[i];
    const v2 = a2[i];
    const v3 = a3[i];
    const v4 = a4[i];
    let j = i - 1;
    while (j >= 0 && b[j] > bv) {
      b[j + 1] = b[j];
      a1[j + 1] = a1[j];
      a2[j + 1] = a2[j];
      a3[j + 1] = a3[j];
      a4[j + 1] = a4[j];
      j--;
    }
    b[j + 1] = bv;
    a1[j + 1] = v1;
    a2[j + 1] = v2;
    a3[j + 1] = v3;
    a4[j + 1] = v4;
  }
}

const prune1Of = (tw, fl, sl) => {
  let b = twistFlipPrune[tw * 2048 + fl];
  const b2 = twistSlicePrune[tw * 495 + sl];
  if (b2 > b) b = b2;
  const b3 = flipSlicePrune[fl * 495 + sl];
  if (b3 > b) b = b3;
  return b;
};
const prune2Of = (cp, ep, sp) => {
  let b = cpSlicePrune[cp * 24 + sp];
  const b2 = epSlicePrune[ep * 24 + sp];
  return b2 > b ? b2 : b;
};


// Current cube's starting coordinates (set by solveCube).
let startTw = 0;
let startFl = 0;
let startSl = 0;
let startCp = 0;

// Phase-2 depth-first search. Finds a solution of length at most maxDepth
// (and records it as the new best when shorter than the incumbent). Returns
// true when one was found, which only unwinds this phase-2 search; the
// phase-1 search keeps going, looking for shorter ones.
function dfs2(cp, ep, sp, depth, maxDepth, lastFace, p1Len) {
  if (cp === 0 && ep === 0 && sp === 0) {
    bestMoves = moveStack.slice(0, p1Len + depth);
    bestLen = p1Len + depth;
    return true;
  }
  if (depth >= maxDepth) return false;
  const rem = maxDepth - depth;
  if (prune2Of(cp, ep, sp) > rem) return false;
  // Candidate moves, ordered by the phase-2 bound they lead to.
  const bArr = cB2[depth];
  const kArr = cK2[depth];
  const cpArr = cCp2[depth];
  const epArr = cEp2[depth];
  const spArr = cSp2[depth];
  let n = 0;
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && OPP[face] === lastFace && face < lastFace) continue;
    const ncp = cpMove2[cp * 10 + k];
    const nep = epMove2[ep * 10 + k];
    const nsp = spMove2[sp * 10 + k];
    bArr[n] = prune2Of(ncp, nep, nsp);
    kArr[n] = k;
    cpArr[n] = ncp;
    epArr[n] = nep;
    spArr[n] = nsp;
    n++;
  }
  sortCand4(n, bArr, kArr, cpArr, epArr, spArr);
  for (let i = 0; i < n; i++) {
    if (++nodeCount > nodeLimit) {
      searchAborted = true;
      return false;
    }
    if (nodeCount - p2StartNodes > P2_NODE_CAP) {
      p2Aborted = true;
      return false;
    }
    moveStack[p1Len + depth] = P2[kArr[i]];
    if (dfs2(cpArr[i], epArr[i], spArr[i], depth + 1, maxDepth, (P2[kArr[i]] / 3) | 0, p1Len)) {
      return true;
    }
    if (searchAborted || p2Aborted) return false;
  }
  return false;
}

function dfs1(tw, fl, sl, cp, depth, d1Limit, lastFace) {
  if (searchAborted) return;
  const ep = epStack[depth];
  if (tw === 0 && fl === 0 && sl === 0) {
    const e8 = ep8Of(ep);
    const sp = spOf(ep);
    const b2 = prune2Of(cp, e8, sp);
    // Only look for a solution shorter than the best so far.
    const limit = Math.min(22, bestLen - 1) - depth;
    if (b2 <= limit) {
      p2StartNodes = nodeCount;
      p2Aborted = false;
      dfs2(cp, e8, sp, 0, limit, -1, depth);
      if (searchAborted) return;
    }
  }
  if (depth >= d1Limit) return;
  // The phase-1 bound is measured against the phase-1 depth limit d1Limit,
  // not the total depth: that is what keeps the pruning tight enough to
  // reach phase-1-solved states at all.
  const rem = d1Limit - depth;
  if (prune1Of(tw, fl, sl) > rem) return;
  // Candidate moves, ordered by the phase-1 bound they lead to.
  const bArr = cB1[depth];
  const mArr = cM1[depth];
  const twArr = cTw[depth];
  const flArr = cFl[depth];
  const slArr = cSl[depth];
  const cpArr = cCp[depth];
  let n = 0;
  for (let mi = 0; mi < 18; mi++) {
    const face = (mi / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && OPP[face] === lastFace && face < lastFace) continue;
    const ntw = twMove[tw * 18 + mi];
    const nfl = flMove[fl * 18 + mi];
    const nsl = slMove[sl * 18 + mi];
    bArr[n] = prune1Of(ntw, nfl, nsl);
    mArr[n] = mi;
    twArr[n] = ntw;
    flArr[n] = nfl;
    slArr[n] = nsl;
    cpArr[n] = cpMove[cp * 18 + mi];
    n++;
  }
  sortCand5(n, bArr, mArr, twArr, flArr, slArr, cpArr);
  for (let i = 0; i < n; i++) {
    if (++nodeCount > nodeLimit) {
      searchAborted = true;
      return;
    }
    const mi = mArr[i];
    const dst = epStack[depth + 1];
    const base = mi * 12;
    for (let j = 0; j < 12; j++) dst[j] = ep[EPM[base + j]];
    moveStack[depth] = mi;
    dfs1(twArr[i], flArr[i], slArr[i], cpArr[i], depth + 1, d1Limit, (mi / 3) | 0);
    if (searchAborted) return;
  }
}

// Solve one cube: phase-1 depths from the phase-1 distance upward, each a
// branch-and-bound search that keeps the best solution found so far.
function solveCube(cube) {
  startTw = twistOf(cube.co);
  startFl = flipOf(cube.eo);
  startSl = sliceOf(cube.ep);
  startCp = cpOf(cube.cp);
  for (let i = 0; i < 12; i++) epStack[0][i] = cube.ep[i];

  nodeCount = 0;
  nodeLimit = NODES_PER_CUBE;
  searchAborted = false;
  bestMoves = null;
  bestLen = 99;
  const p1 = prune1Of(startTw, startFl, startSl);
  for (let d1 = p1; d1 <= p1 + D1_EXTRA; d1++) {
    dfs1(startTw, startFl, startSl, startCp, 0, d1, -1);
    if (searchAborted) break;
  }
  // Last resort: if nothing was found (a phase-1 depth past p1 + D1_EXTRA
  // was needed, or the budget ran out first), widen the phase-1 depth and
  // keep going. In practice the main search always finds one.
  if (!bestMoves) {
    nodeLimit += 5000000;
    searchAborted = false;
    for (let d1 = p1 + D1_EXTRA + 1; d1 <= p1 + D1_EXTRA + 5; d1++) {
      dfs1(startTw, startFl, startSl, startCp, 0, d1, -1);
      if (searchAborted || bestMoves) break;
    }
  }
  return { moves: bestMoves, nodes: nodeCount };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
function run() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildTables();
  for (const id of readdirSync(I).sort()) {
    const cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const { moves } = solveCube(cube);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] != null && process.argv[1].endsWith('main.ts')) run();
