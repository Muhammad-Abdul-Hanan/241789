import {
  Atlas,
  Policy,
  Rational,
  atlas as defaultAtlas,
  canonicalTable,
  evaluate,
  search,
  sortedWorlds,
} from "./logic";
import { atlasRevisionId, canonicalizeAtlas } from "./atlas";

function lcm(a: bigint, b: bigint): bigint {
  return (a / Rational.gcd(a, b)) * b;
}

export type LotteryCertificate = {
  atlasTitle: string;
  atlasRevision: string;
  channel: string;
  caseOrder: string[];
  feasible: boolean;
  message?: string;
  value: string;
  valueNumber: number;
  totalTickets: string;
  support: {
    policy: Policy;
    canonical: string;
    pay: number[];
    probability: string;
    tickets: string;
  }[];
  dual: {
    caseId: string;
    weight: string;
    expectedScore: string;
    tight: boolean;
  }[];
  allSafeCount: number;
};

/**
 * Exact BigInt Rational Simplex for:
 *   max v
 *   s.t.  sum_j p_j S(j, w) - v - s_w = 0   for w = 0..m-1
 *         sum_j p_j = 1
 *         p_j >= 0, s_w >= 0, v >= 0
 */
export function solveExactGame(
  scoreMatrix: number[][], // [nPolicies][mCases]
  caseIds: string[],
): {
  value: Rational;
  p: Rational[];
  q: Rational[];
} {
  const n = scoreMatrix.length;
  const m = caseIds.length;
  const ZERO = new Rational(0n, 1n);
  const ONE = new Rational(1n, 1n);

  if (n === 1) {
    let minVal = scoreMatrix[0][0];
    let minIdx = 0;
    for (let w = 1; w < m; w++) {
      if (scoreMatrix[0][w] < minVal) {
        minVal = scoreMatrix[0][w];
        minIdx = w;
      }
    }
    const q = caseIds.map((_, w) => (w === minIdx ? ONE : ZERO));
    return { value: new Rational(minVal), p: [ONE], q };
  }

  // Variables:
  //   0 .. n-2 : p_1 .. p_{n-1}
  //   n-1      : v
  //   n .. n+m-1 : s_0 .. s_{m-1}
  //   n+m      : p_0  (initial basic for sum p_j = 1)
  // Total vars = n + m + 1. RHS at index n + m + 1.
  const totalVars = n + m + 1;
  const rhsCol = totalVars;
  const vCol = n - 1;
  const sOffset = n;
  const p0Col = n + m;

  // Rows:
  //   0 .. m-1 : s_w - sum_{j=1}^{n-1} (S(j,w) - S(0,w)) p_j + v = S(0,w)
  //   m        : p_0 + sum_{j=1}^{n-1} p_j = 1
  //   m+1      : objective row: -v = 0  (minimise -v, i.e. maximise v; stop when all obj[c] >= 0)
  const numRows = m + 2;
  const tab: Rational[][] = Array.from({ length: numRows }, () =>
    Array.from({ length: totalVars + 1 }, () => ZERO),
  );
  const basis: number[] = [];

  for (let w = 0; w < m; w++) {
    for (let j = 1; j < n; j++) {
      tab[w][j - 1] = new Rational(scoreMatrix[0][w] - scoreMatrix[j][w]);
    }
    tab[w][vCol] = ONE;
    tab[w][sOffset + w] = ONE;
    tab[w][rhsCol] = new Rational(scoreMatrix[0][w]);
    basis.push(sOffset + w);
  }

  // Row m: sum_{j=1}^{n-1} p_j + p_0 = 1
  for (let j = 1; j < n; j++) {
    tab[m][j - 1] = ONE;
  }
  tab[m][p0Col] = ONE;
  tab[m][rhsCol] = ONE;
  basis.push(p0Col);

  // Objective row m+1: z - v = 0 -> coefficient of v is -1
  const objRow = m + 1;
  tab[objRow][vCol] = new Rational(-1n, 1n);

  const maxIter = 5000;
  for (let iter = 0; iter < maxIter; iter++) {
    // Bland's rule: smallest column index with negative reduced cost
    let enter = -1;
    for (let c = 0; c < totalVars; c++) {
      if (tab[objRow][c].cmp(ZERO) < 0) {
        enter = c;
        break;
      }
    }
    if (enter === -1) break; // Optimal!

    // Minimum ratio test with Bland's tie-breaking (smallest basic var index)
    let leaveRow = -1;
    let bestRatio: Rational | null = null;
    for (let r = 0; r <= m; r++) {
      const a = tab[r][enter];
      if (a.cmp(ZERO) > 0) {
        const ratio = tab[r][rhsCol].div(a);
        if (
          bestRatio === null ||
          ratio.cmp(bestRatio) < 0 ||
          (ratio.eq(bestRatio) && basis[r] < basis[leaveRow])
        ) {
          bestRatio = ratio;
          leaveRow = r;
        }
      }
    }
    if (leaveRow === -1) {
      throw new Error("Unbounded LP");
    }

    // Pivot on (leaveRow, enter)
    const piv = tab[leaveRow][enter];
    for (let c = 0; c <= totalVars; c++) {
      tab[leaveRow][c] = tab[leaveRow][c].div(piv);
    }
    for (let r = 0; r < numRows; r++) {
      if (r === leaveRow) continue;
      const factor = tab[r][enter];
      if (factor.cmp(ZERO) === 0) continue;
      for (let c = 0; c <= totalVars; c++) {
        tab[r][c] = tab[r][c].sub(factor.mul(tab[leaveRow][c]));
      }
    }
    basis[leaveRow] = enter;
  }

  const p = Array.from({ length: n }, () => ZERO);
  let value = ZERO;
  for (let r = 0; r <= m; r++) {
    const b = basis[r];
    if (b === p0Col) p[0] = tab[r][rhsCol];
    else if (b < n - 1) p[b + 1] = tab[r][rhsCol];
    else if (b === vCol) value = tab[r][rhsCol];
  }

  // Dual q_w is the reduced cost of s_w in objRow
  const q = Array.from({ length: m }, (_, w) => tab[objRow][sOffset + w]);

  return { value, p, q };
}

function paretoFilter<T extends { pay: number[] }>(candidates: T[]): T[] {
  const kept: T[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i].pay;
    let dominated = false;
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const b = candidates[j].pay;
      let allGe = true;
      let anyGt = false;
      for (let w = 0; w < a.length; w++) {
        if (b[w] < a[w]) {
          allGe = false;
          break;
        }
        if (b[w] > a[w]) anyGt = true;
      }
      if (allGe && anyGt) {
        dominated = true;
        break;
      }
    }
    if (!dominated) kept.push(candidates[i]);
  }
  return kept;
}

export function optimiseLottery(
  channel: string,
  currentAtlas: Atlas = defaultAtlas,
): LotteryCertificate {
  const worlds = sortedWorlds(currentAtlas);
  const caseOrder = worlds.map((w) => w.id);
  const canonAtlas = canonicalizeAtlas(currentAtlas);
  const atlasRevision = atlasRevisionId(canonAtlas);

  const res = search(channel, currentAtlas);
  if (!res.all || res.all.length === 0) {
    return {
      atlasTitle: currentAtlas.title,
      atlasRevision,
      channel,
      caseOrder,
      feasible: false,
      message: "No safe policy",
      value: "0",
      valueNumber: 0,
      totalTickets: "0",
      support: [],
      dual: caseOrder.map((id) => ({
        caseId: id,
        weight: "0",
        expectedScore: "0",
        tight: false,
      })),
      allSafeCount: 0,
    };
  }

  const candidates = res.all;
  const undominated = paretoFilter(candidates);
  const matrix = undominated.map((c) => c.pay);
  const { value, p, q } = solveExactGame(matrix, caseOrder);

  const ZERO = new Rational(0n, 1n);
  const supportIdx = p
    .map((prob, idx) => ({ prob, idx }))
    .filter((x) => x.prob.cmp(ZERO) > 0);

  let commonDen = 1n;
  for (const s of supportIdx) {
    commonDen = lcm(commonDen, s.prob.den);
  }

  const support = supportIdx.map(({ prob, idx }) => {
    const c = undominated[idx];
    const tickets = (prob.num * (commonDen / prob.den)).toString();
    return {
      policy: c.policy,
      canonical: c.canonical,
      pay: c.pay,
      probability: prob.toString(),
      tickets,
    };
  });

  const dual = caseOrder.map((caseId, w) => {
    let exp = ZERO;
    for (const s of supportIdx) {
      exp = exp.add(s.prob.mul(new Rational(matrix[s.idx][w])));
    }
    return {
      caseId,
      weight: q[w].toString(),
      expectedScore: exp.toString(),
      tight: exp.eq(value),
    };
  });

  return {
    atlasTitle: currentAtlas.title,
    atlasRevision,
    channel,
    caseOrder,
    feasible: true,
    value: value.toString(),
    valueNumber: value.toNumber(),
    totalTickets: commonDen.toString(),
    support,
    dual,
    allSafeCount: candidates.length,
  };
}

/**
 * A22: Underwater experiment.
 * At most one additional clear world may be marked as lost after seeing the distribution.
 * Coordinates: (w.id, "clear") for originally clear worlds, plus (w.id, "lost") for all worlds.
 */
export function underwaterExperiment(
  channel: string,
  currentAtlas: Atlas = defaultAtlas,
) {
  const worlds = sortedWorlds(currentAtlas);
  const cases: { caseId: string; world: (typeof worlds)[number] }[] = [];
  for (const w of worlds) {
    if (w.link === "clear") {
      cases.push({ caseId: `${w.id}:clear`, world: { ...w, link: "clear" } });
      cases.push({ caseId: `${w.id}:lost`, world: { ...w, link: "lost" } });
    } else {
      cases.push({ caseId: `${w.id}:lost`, world: { ...w, link: "lost" } });
    }
  }

  // Search safe policies across all (world, effectiveLink) cases
  const table: Policy = {};
  const front = new Map<
    string,
    { policy: Policy; canonical: string; pay: number[] }
  >();
  const { play } = require("./logic") as typeof import("./logic");

  function evaluateCases(p: Policy) {
    const pay: number[] = [];
    const keys = new Set<string>();
    let safe = true;
    for (const c of cases) {
      const r = play(c.world, p, channel, currentAtlas);
      for (const k of r.keys) keys.add(k);
      if (r.broken || r.need) safe = false;
      pay.push(r.total);
    }
    const sortedKeys = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const canon = sortedKeys.map((k) => `${k}=${p[k]}`).join("\n");
    const restricted: Policy = {};
    for (const k of sortedKeys)
      if (p[k] === 0 || p[k] === 1) restricted[k] = p[k];
    return { pay, safe, canonical: canon, policy: restricted };
  }

  function branch() {
    for (const c of cases) {
      const r = play(c.world, table, channel, currentAtlas);
      if (r.broken) return;
      if (r.need) {
        for (const v of [0, 1]) {
          table[r.need] = v;
          branch();
        }
        delete table[r.need];
        return;
      }
    }
    const ev = evaluateCases(table);
    if (!ev.safe) return;
    const id = ev.pay.join(",");
    const prev = front.get(id);
    if (!prev || ev.canonical < prev.canonical) {
      front.set(id, {
        policy: ev.policy,
        canonical: ev.canonical,
        pay: ev.pay,
      });
    }
  }
  branch();

  const caseOrder = cases.map((c) => c.caseId);
  const atlasRevision = atlasRevisionId(canonicalizeAtlas(currentAtlas));
  if (front.size === 0) {
    return {
      atlasTitle: currentAtlas.title,
      atlasRevision,
      channel,
      caseOrder,
      feasible: false,
      message: "No safe policy",
      value: "0",
      valueNumber: 0,
      totalTickets: "0",
      support: [],
      dual: caseOrder.map((id) => ({
        caseId: id,
        weight: "0",
        expectedScore: "0",
        tight: false,
      })),
      allSafeCount: 0,
    };
  }

  const candidates = [...front.values()];
  const undominated = paretoFilter(candidates);
  const matrix = undominated.map((c) => c.pay);
  const { value, p, q } = solveExactGame(matrix, caseOrder);
  const ZERO = new Rational(0n, 1n);
  const supportIdx = p
    .map((prob, idx) => ({ prob, idx }))
    .filter((x) => x.prob.cmp(ZERO) > 0);
  let commonDen = 1n;
  for (const s of supportIdx) commonDen = lcm(commonDen, s.prob.den);

  const support = supportIdx.map(({ prob, idx }) => ({
    policy: undominated[idx].policy,
    canonical: undominated[idx].canonical,
    pay: undominated[idx].pay,
    probability: prob.toString(),
    tickets: (prob.num * (commonDen / prob.den)).toString(),
  }));

  const dual = caseOrder.map((caseId, w) => {
    let exp = ZERO;
    for (const s of supportIdx) {
      exp = exp.add(s.prob.mul(new Rational(matrix[s.idx][w])));
    }
    return {
      caseId,
      weight: q[w].toString(),
      expectedScore: exp.toString(),
      tight: exp.eq(value),
    };
  });

  return {
    atlasTitle: currentAtlas.title,
    atlasRevision,
    channel,
    caseOrder,
    feasible: true,
    value: value.toString(),
    valueNumber: value.toNumber(),
    totalTickets: commonDen.toString(),
    support,
    dual,
    allSafeCount: candidates.length,
    worstCases: dual.filter((d) => d.tight).map((d) => d.caseId),
  };
}
