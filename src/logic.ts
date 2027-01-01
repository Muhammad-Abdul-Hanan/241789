import { readFileSync } from "node:fs";
import { BadRequestException } from "@nestjs/common";

export type Seat = "iris" | "echo";
export type World = {
  id: string;
  place: string;
  iris: string;
  echo: string;
  link: string;
  tiles: string[];
};
export type Atlas = {
  title: string;
  weights: number[];
  sendAfter: number;
  worlds: World[];
};
export type Frame = { iris: number; echo: number };
export type Policy = Record<string, number>;

export class Rational {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint | number, den: bigint | number = 1n) {
    let n = typeof num === "bigint" ? num : BigInt(num);
    let d = typeof den === "bigint" ? den : BigInt(den);
    if (d === 0n) throw new Error("Division by zero");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = Rational.gcd(n < 0n ? -n : n, d);
    this.num = n / g;
    this.den = d / g;
  }

  static gcd(a: bigint, b: bigint): bigint {
    while (b !== 0n) {
      const t = a % b;
      a = b;
      b = t;
    }
    return a;
  }

  add(other: Rational): Rational {
    return new Rational(
      this.num * other.den + other.num * this.den,
      this.den * other.den,
    );
  }

  sub(other: Rational): Rational {
    return new Rational(
      this.num * other.den - other.num * this.den,
      this.den * other.den,
    );
  }

  mul(other: Rational): Rational {
    return new Rational(this.num * other.num, this.den * other.den);
  }

  div(other: Rational): Rational {
    return new Rational(this.num * other.den, this.den * other.num);
  }

  cmp(other: Rational): number {
    const diff = this.num * other.den - other.num * this.den;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  }

  eq(other: Rational): boolean {
    return this.num === other.num && this.den === other.den;
  }

  toString(): string {
    return this.den === 1n ? `${this.num}` : `${this.num}/${this.den}`;
  }

  toNumber(): number {
    return Number(this.num) / Number(this.den);
  }
}

export const atlas: Atlas = JSON.parse(
  readFileSync(process.env.ATLAS_FILE || "data/lantern.json", "utf8"),
);

export const seats: Seat[] = ["iris", "echo"];

export function sortedWorlds(currentAtlas: Atlas = atlas): World[] {
  return currentAtlas.worlds
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function cue(
  w: World,
  seat: Seat,
  trace: Frame[],
  channel: string,
  currentAtlas: Atlas = atlas,
) {
  const t = trace.length;
  const received =
    channel !== "silent" && channel !== seat && t >= currentAtlas.sendAfter;
  const message = received
    ? w.link === "lost"
      ? "?"
      : String(trace[currentAtlas.sendAfter - 1][channel as Seat])
    : "_";
  const prefix = w[seat].slice(0, t + 1);
  const own = trace.map((a) => a[seat]).join("");
  return { prefix, own, message, key: [seat, prefix, own, message].join("/") };
}

export function score(w: World, trace: Frame[], currentAtlas: Atlas = atlas) {
  let total = 0,
    lastMiss = false,
    broken = false,
    fractureBeat: number | null = null,
    fractureReason: string | null = null;
  const log = trace.map(({ iris, echo }, i) => {
    const pos = iris * 2 + echo;
    const tile = w.tiles[i][pos];
    let reason: string | null = null;
    if (!broken) {
      if (tile === "X") {
        broken = true;
        fractureBeat = i + 1;
        fractureReason = "Tile X encountered";
        reason = fractureReason;
      } else if (tile === "-" && lastMiss) {
        broken = true;
        fractureBeat = i + 1;
        fractureReason = "Two consecutive misses (-)";
        reason = fractureReason;
      }
    }
    lastMiss = tile === "-";
    const points = tile === "+" ? currentAtlas.weights[i] : 0;
    total += points;
    return { beat: i + 1, pos, tile, points, total, broken, reason };
  });
  return {
    total,
    eligibleScore: broken ? null : total,
    diagnosticPoints: total,
    broken,
    fractureBeat,
    fractureReason,
    log,
  };
}

export function play(
  w: World,
  p: Policy,
  channel: string,
  currentAtlas: Atlas = atlas,
) {
  const trace: Frame[] = [],
    keys: string[] = [];
  for (let t = 0; t < currentAtlas.weights.length; t++) {
    const f = { iris: 0, echo: 0 };
    for (const seat of seats) {
      const k = cue(w, seat, trace, channel, currentAtlas).key;
      keys.push(k);
      if (p[k] !== 0 && p[k] !== 1)
        return {
          need: k,
          trace,
          keys,
          ...score(w, trace, currentAtlas),
        };
      f[seat] = p[k];
    }
    trace.push(f);
  }
  return { need: null, trace, keys, ...score(w, trace, currentAtlas) };
}

export function reachableKeys(
  p: Policy,
  channel: string,
  currentAtlas: Atlas = atlas,
): string[] {
  const set = new Set<string>();
  for (const w of sortedWorlds(currentAtlas)) {
    const r = play(w, p, channel, currentAtlas);
    for (const k of r.keys) set.add(k);
  }
  return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function canonicalTable(
  p: Policy,
  channel: string,
  currentAtlas: Atlas = atlas,
): string {
  const keys = reachableKeys(p, channel, currentAtlas);
  return keys.map((k) => `${k}=${p[k]}`).join("\n");
}

export function restrictToReachable(
  p: Policy,
  channel: string,
  currentAtlas: Atlas = atlas,
): Policy {
  const out: Policy = {};
  for (const k of reachableKeys(p, channel, currentAtlas)) {
    if (p[k] === 0 || p[k] === 1) out[k] = p[k];
  }
  return out;
}

export function evaluate(
  p: Policy,
  channel: string,
  currentAtlas: Atlas = atlas,
) {
  const worlds = sortedWorlds(currentAtlas);
  const rows = worlds.map((w) => ({
    world: w.id,
    ...play(w, p, channel, currentAtlas),
  }));
  const pay = rows.map((r) => r.total);
  return {
    rows,
    pay,
    safe: rows.every((r) => !r.broken && !r.need),
    floor: Math.min(...pay),
    sum: pay.reduce((x, y) => x + y, 0),
    canonical: canonicalTable(p, channel, currentAtlas),
  };
}

export function search(channel: string, currentAtlas: Atlas = atlas) {
  const worlds = sortedWorlds(currentAtlas);
  const table: Policy = {};
  const front = new Map<string, { policy: Policy; canonical: string }>();
  let explored = 0;

  function branch() {
    explored++;
    for (const w of worlds) {
      const r = play(w, table, channel, currentAtlas);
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
    const result = evaluate(table, channel, currentAtlas);
    if (!result.safe) return;
    // Keep coordinates in ascending world-ID order (no sorting of pay!)
    const id = result.pay.join(",");
    const witness = restrictToReachable(table, channel, currentAtlas);
    const canon = result.canonical;
    const prev = front.get(id);
    if (!prev || canon < prev.canonical) {
      front.set(id, { policy: witness, canonical: canon });
    }
  }

  branch();

  if (front.size === 0) {
    return {
      explored,
      count: 0,
      leaders: [],
      message: "No safe policy",
    };
  }

  const candidates = [...front.values()].map(({ policy }) => ({
    policy,
    ...evaluate(policy, channel, currentAtlas),
  }));
  candidates.sort(
    (a, b) =>
      b.floor - a.floor ||
      b.sum - a.sum ||
      (a.canonical < b.canonical ? -1 : a.canonical > b.canonical ? 1 : 0),
  );
  return {
    explored,
    count: front.size,
    leaders: candidates.slice(0, 12),
    all: candidates,
  };
}

export function mix(
  entries: { weight: number; policy: Policy }[],
  channel: string,
  currentAtlas: Atlas = atlas,
) {
  if (
    !entries.length ||
    entries.some((a) => !Number.isInteger(a.weight) || a.weight <= 0)
  )
    throw new BadRequestException("Positive integral shares required");

  const evals = entries.map((e) => ({
    weight: BigInt(e.weight),
    eval: evaluate(e.policy, channel, currentAtlas),
  }));

  if (evals.some((e) => !e.eval.safe)) {
    throw new BadRequestException("Unsafe policy in mixture");
  }

  const n = evals.reduce((s, e) => s + e.weight, 0n);
  const worlds = sortedWorlds(currentAtlas);
  const exactPay = worlds.map((_, idx) => {
    const num = evals.reduce(
      (v, e) => v + BigInt(e.eval.pay[idx]) * e.weight,
      0n,
    );
    return new Rational(num, n);
  });

  let minExact = exactPay[0];
  for (const r of exactPay) {
    if (r.cmp(minExact) < 0) minExact = r;
  }

  return {
    pay: exactPay.map((r) => r.toNumber()),
    exactPay: exactPay.map((r) => r.toString()),
    floor: minExact.toNumber(),
    exactFloor: minExact.toString(),
    shares: Number(n),
    exactShares: n.toString(),
    probabilities: evals.map((e) => new Rational(e.weight, n).toString()),
  };
}
