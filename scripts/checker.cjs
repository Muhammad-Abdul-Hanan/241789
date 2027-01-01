#!/usr/bin/env node
/**
 * Independent Certificate Checker (A20, A23)
 * Imports NO production search or scoring code from src/ or dist/.
 */
const fs = require("node:fs");
const crypto = require("node:crypto");

class Rat {
  constructor(num, den = 1n) {
    let n = BigInt(num);
    let d = BigInt(den);
    if (d === 0n) throw new Error("Division by zero");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = Rat.gcd(n < 0n ? -n : n, d);
    this.num = n / g;
    this.den = d / g;
  }
  static gcd(a, b) {
    while (b !== 0n) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a;
  }
  static parse(s) {
    if (typeof s !== "string" || !/^-?\d+(\/\d+)?$/.test(s)) {
      throw new Error(`Invalid rational string: ${s}`);
    }
    const [n, d] = s.split("/");
    return new Rat(n, d ? d : 1n);
  }
  add(o) {
    return new Rat(this.num * o.den + o.num * this.den, this.den * o.den);
  }
  mul(o) {
    return new Rat(this.num * o.num, this.den * o.den);
  }
  cmp(o) {
    const diff = this.num * o.den - o.num * this.den;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  }
  eq(o) {
    return this.num === o.num && this.den === o.den;
  }
  toString() {
    return this.den === 1n ? `${this.num}` : `${this.num}/${this.den}`;
  }
}

function canonicalAtlasRevision(atlas) {
  const ordered = {
    title: atlas.title,
    weights: atlas.weights,
    sendAfter: atlas.sendAfter,
    worlds: atlas.worlds
      .slice()
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((w) => ({
        id: w.id,
        place: w.place,
        iris: w.iris,
        echo: w.echo,
        link: w.link,
        tiles: w.tiles,
      })),
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(ordered), "utf8")
    .digest("hex");
}

function indCue(w, seat, trace, channel, sendAfter) {
  const t = trace.length;
  const received = channel !== "silent" && channel !== seat && t >= sendAfter;
  const message = received
    ? w.link === "lost"
      ? "?"
      : String(trace[sendAfter - 1][channel])
    : "_";
  const prefix = w[seat].slice(0, t + 1);
  const own = trace.map((a) => a[seat]).join("");
  return [seat, prefix, own, message].join("/");
}

function indScore(w, trace, weights) {
  let total = 0;
  let lastMiss = false;
  let broken = false;
  for (let i = 0; i < trace.length; i++) {
    const { iris, echo } = trace[i];
    const tile = w.tiles[i][iris * 2 + echo];
    if (!broken) {
      if (tile === "X" || (tile === "-" && lastMiss)) broken = true;
    }
    lastMiss = tile === "-";
    if (tile === "+") total += weights[i];
  }
  return { total, broken };
}

function indPlay(w, policy, channel, atlas) {
  const trace = [];
  for (let t = 0; t < atlas.weights.length; t++) {
    const frame = { iris: 0, echo: 0 };
    for (const seat of ["iris", "echo"]) {
      const k = indCue(w, seat, trace, channel, atlas.sendAfter);
      if (policy[k] !== 0 && policy[k] !== 1) {
        return { need: k, ...indScore(w, trace, atlas.weights) };
      }
      frame[seat] = policy[k];
    }
    trace.push(frame);
  }
  return { need: null, ...indScore(w, trace, atlas.weights) };
}

function buildCases(atlas, caseOrder) {
  const sorted = atlas.worlds
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const isUnderwater =
    Array.isArray(caseOrder) && caseOrder.some((c) => c.includes(":"));
  if (!isUnderwater) {
    return sorted.map((w) => ({ caseId: w.id, world: w }));
  }
  const cases = [];
  for (const w of sorted) {
    if (w.link === "clear") {
      cases.push({ caseId: `${w.id}:clear`, world: { ...w, link: "clear" } });
      cases.push({ caseId: `${w.id}:lost`, world: { ...w, link: "lost" } });
    } else {
      cases.push({ caseId: `${w.id}:lost`, world: { ...w, link: "lost" } });
    }
  }
  return cases;
}

function indExhaustiveSafeVectors(cases, channel, atlas) {
  const table = {};
  const vectors = new Map();
  function dfs() {
    for (const c of cases) {
      const r = indPlay(c.world, table, channel, atlas);
      if (r.broken) return;
      if (r.need) {
        for (const v of [0, 1]) {
          table[r.need] = v;
          dfs();
        }
        delete table[r.need];
        return;
      }
    }
    const pay = cases.map((c) => indPlay(c.world, table, channel, atlas).total);
    vectors.set(pay.join(","), pay);
  }
  dfs();
  return [...vectors.values()];
}

function verifyCertificate(atlas, cert) {
  const fail = (statement, reason) => ({
    valid: false,
    firstRejectedStatement: statement,
    reason,
  });

  // 1. Atlas revision
  const expectedRev = canonicalAtlasRevision(atlas);
  if (cert.atlasRevision !== expectedRev) {
    return fail(
      "atlasRevision",
      `Expected ${expectedRev}, got ${cert.atlasRevision}`,
    );
  }

  // 2. Case order
  const cases = buildCases(atlas, cert.caseOrder);
  const expectedOrder = cases.map((c) => c.caseId);
  if (JSON.stringify(cert.caseOrder) !== JSON.stringify(expectedOrder)) {
    return fail(
      "caseOrder",
      `Expected ${JSON.stringify(expectedOrder)}, got ${JSON.stringify(cert.caseOrder)}`,
    );
  }

  // Independent reconstruction of all safe pure policy vectors
  const allSafePays = indExhaustiveSafeVectors(cases, cert.channel, atlas);

  // 3. Infeasibility check
  if (!cert.feasible) {
    if (allSafePays.length > 0) {
      return fail(
        "feasible",
        `Certificate claims infeasible, but ${allSafePays.length} safe score vectors exist`,
      );
    }
    return { valid: true, allSafeCount: 0, value: "0" };
  }

  if (allSafePays.length === 0) {
    return fail(
      "feasible",
      "Certificate claims feasible, but no safe policy exists",
    );
  }

  // 4. Value & probabilities sum to 1
  let V;
  try {
    V = Rat.parse(cert.value);
  } catch (e) {
    return fail("value", e.message);
  }

  if (!Array.isArray(cert.support) || cert.support.length === 0) {
    return fail("support", "Support must be non-empty");
  }

  const ZERO = new Rat(0n, 1n);
  const ONE = new Rat(1n, 1n);
  let totalProb = ZERO;
  let totalTickets = 0n;
  let claimedTotalTickets;
  try {
    claimedTotalTickets = BigInt(cert.totalTickets);
  } catch {
    return fail("totalTickets", "Invalid totalTickets integer");
  }

  const supportProbs = [];
  const supportPays = [];
  for (let i = 0; i < cert.support.length; i++) {
    const entry = cert.support[i];
    let p;
    try {
      p = Rat.parse(entry.probability);
    } catch (e) {
      return fail(`support[${i}].probability`, e.message);
    }
    if (p.cmp(ZERO) <= 0) {
      return fail(
        `support[${i}].probability`,
        "Support probability must be > 0",
      );
    }
    const t = BigInt(entry.tickets);
    if (t <= 0n) {
      return fail(`support[${i}].tickets`, "Tickets must be positive");
    }
    if (!new Rat(t, claimedTotalTickets).eq(p)) {
      return fail(
        `support[${i}].tickets`,
        `tickets/totalTickets (${t}/${claimedTotalTickets}) != probability (${p})`,
      );
    }
    totalProb = totalProb.add(p);
    totalTickets += t;

    // 5. Re-evaluate policy safety and scores independently
    const pay = [];
    for (let w = 0; w < cases.length; w++) {
      const r = indPlay(cases[w].world, entry.policy, cert.channel, atlas);
      if (r.need || r.broken) {
        return fail(
          `support[${i}].policy`,
          `Policy is unsafe or incomplete on case ${cases[w].caseId}`,
        );
      }
      pay.push(r.total);
    }
    if (JSON.stringify(pay) !== JSON.stringify(entry.pay)) {
      return fail(
        `support[${i}].pay`,
        `Score vector mismatch: expected ${JSON.stringify(pay)}, got ${JSON.stringify(entry.pay)}`,
      );
    }
    supportProbs.push(p);
    supportPays.push(pay);
  }

  if (!totalProb.eq(ONE)) {
    return fail("support.sum", `Probabilities sum to ${totalProb}, expected 1`);
  }
  if (totalTickets !== claimedTotalTickets) {
    return fail(
      "totalTickets",
      `Sum of tickets (${totalTickets}) != totalTickets (${claimedTotalTickets})`,
    );
  }

  // 6. Primal guarantee: for every case w, sum_j p_j S(j, w) >= V
  for (let w = 0; w < cases.length; w++) {
    let exp = ZERO;
    for (let i = 0; i < supportProbs.length; i++) {
      exp = exp.add(supportProbs[i].mul(new Rat(supportPays[i][w])));
    }
    if (exp.cmp(V) < 0) {
      return fail(
        `primal.case[${cases[w].caseId}]`,
        `Expected score ${exp} < claimed value ${V}`,
      );
    }
  }

  // 7. Dual distribution q >= 0, sum q = 1
  if (!Array.isArray(cert.dual) || cert.dual.length !== cases.length) {
    return fail("dual", "Dual array length mismatch");
  }
  const q = [];
  let sumQ = ZERO;
  for (let w = 0; w < cases.length; w++) {
    let qw;
    try {
      qw = Rat.parse(cert.dual[w].weight);
    } catch (e) {
      return fail(`dual[${w}].weight`, e.message);
    }
    if (qw.cmp(ZERO) < 0) {
      return fail(`dual[${w}].weight`, "Dual weight must be >= 0");
    }
    q.push(qw);
    sumQ = sumQ.add(qw);
  }
  if (!sumQ.eq(ONE)) {
    return fail("dual.sum", `Dual weights sum to ${sumQ}, expected 1`);
  }

  // 8. Exhaustiveness & Upper bound: check ALL independently reconstructed safe policies
  if (
    cert.allSafeCount !== undefined &&
    cert.allSafeCount !== allSafePays.length
  ) {
    return fail(
      "allSafeCount",
      `Claimed ${cert.allSafeCount} safe classes, but independent reconstruction found ${allSafePays.length}`,
    );
  }

  for (let j = 0; j < allSafePays.length; j++) {
    let avg = ZERO;
    for (let w = 0; w < cases.length; w++) {
      avg = avg.add(q[w].mul(new Rat(allSafePays[j][w])));
    }
    if (avg.cmp(V) > 0) {
      return fail(
        `dual.upperBound`,
        `Safe policy [${allSafePays[j].join(",")}] achieves ${avg} > claimed value ${V} against q`,
      );
    }
  }

  return {
    valid: true,
    value: V.toString(),
    allSafeCount: allSafePays.length,
    supportCount: cert.support.length,
  };
}

if (require.main === module) {
  const [atlasFile, certFile] = process.argv.slice(2);
  if (!atlasFile || !certFile) {
    console.error("Usage: node scripts/checker.cjs <atlas.json> <cert.json>");
    process.exit(2);
  }
  const atlas = JSON.parse(fs.readFileSync(atlasFile, "utf8"));
  const cert = JSON.parse(fs.readFileSync(certFile, "utf8"));
  const result = verifyCertificate(atlas, cert);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.valid ? 0 : 1);
}

module.exports = { verifyCertificate, Rat };
