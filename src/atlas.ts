import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import {
  Atlas,
  World,
  Policy,
  Seat,
  seats,
  cue,
  score,
  play,
  evaluate,
  search,
  sortedWorlds,
} from "./logic";

const ATLAS_KEYS = new Set(["title", "weights", "sendAfter", "worlds"]);
const WORLD_KEYS = new Set(["id", "place", "iris", "echo", "link", "tiles"]);

export function validateAtlas(raw: unknown): Atlas {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new BadRequestException("Atlas must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (!ATLAS_KEYS.has(k)) {
      throw new BadRequestException(`Unknown atlas field: ${k}`);
    }
  }
  if (typeof obj.title !== "string" || obj.title.trim().length === 0) {
    throw new BadRequestException("Atlas title must be a nonempty string");
  }
  if (
    !Array.isArray(obj.weights) ||
    obj.weights.length < 2 ||
    obj.weights.length > 3
  ) {
    throw new BadRequestException("Atlas weights must have length 2 or 3");
  }
  const H = obj.weights.length;
  for (const w of obj.weights) {
    if (!Number.isInteger(w) || w < 1 || w > 9) {
      throw new BadRequestException("Each weight must be an integer 1..9");
    }
  }
  if (
    !Number.isInteger(obj.sendAfter) ||
    (obj.sendAfter as number) < 1 ||
    (obj.sendAfter as number) >= H
  ) {
    throw new BadRequestException("sendAfter must satisfy 1 <= sendAfter < H");
  }
  if (
    !Array.isArray(obj.worlds) ||
    obj.worlds.length < 2 ||
    obj.worlds.length > 8
  ) {
    throw new BadRequestException("Atlas must contain 2..8 worlds");
  }

  const seenIds = new Set<string>();
  const worlds: World[] = [];
  for (const rawW of obj.worlds) {
    if (!rawW || typeof rawW !== "object" || Array.isArray(rawW)) {
      throw new BadRequestException("Each world must be an object");
    }
    const w = rawW as Record<string, unknown>;
    for (const k of Object.keys(w)) {
      if (!WORLD_KEYS.has(k)) {
        throw new BadRequestException(`Unknown world field: ${k}`);
      }
    }
    if (typeof w.id !== "string" || !/^[A-Z]$/.test(w.id)) {
      throw new BadRequestException(
        "World id must be a single uppercase letter",
      );
    }
    if (seenIds.has(w.id)) {
      throw new BadRequestException(`Duplicate world id: ${w.id}`);
    }
    seenIds.add(w.id);
    if (typeof w.place !== "string" || w.place.trim().length === 0) {
      throw new BadRequestException(`World ${w.id} place must be nonempty`);
    }
    if (
      typeof w.iris !== "string" ||
      w.iris.length !== H ||
      !/^[01]+$/.test(w.iris)
    ) {
      throw new BadRequestException(
        `World ${w.id} iris must be binary string of length ${H}`,
      );
    }
    if (
      typeof w.echo !== "string" ||
      w.echo.length !== H ||
      !/^[01]+$/.test(w.echo)
    ) {
      throw new BadRequestException(
        `World ${w.id} echo must be binary string of length ${H}`,
      );
    }
    if (w.link !== "clear" && w.link !== "lost") {
      throw new BadRequestException(
        `World ${w.id} link must be 'clear' or 'lost'`,
      );
    }
    if (!Array.isArray(w.tiles) || w.tiles.length !== H) {
      throw new BadRequestException(
        `World ${w.id} tiles must have length ${H}`,
      );
    }
    for (const t of w.tiles) {
      if (typeof t !== "string" || t.length !== 4 || !/^[+\-X]{4}$/.test(t)) {
        throw new BadRequestException(
          `World ${w.id} tile must be 4 chars from + - X`,
        );
      }
    }
    worlds.push({
      id: w.id,
      place: w.place,
      iris: w.iris,
      echo: w.echo,
      link: w.link,
      tiles: [...(w.tiles as string[])],
    });
  }

  return {
    title: obj.title,
    weights: [...(obj.weights as number[])],
    sendAfter: obj.sendAfter as number,
    worlds,
  };
}

export function canonicalizeAtlas(a: Atlas): string {
  const ordered = {
    title: a.title,
    weights: a.weights,
    sendAfter: a.sendAfter,
    worlds: sortedWorlds(a).map((w) => ({
      id: w.id,
      place: w.place,
      iris: w.iris,
      echo: w.echo,
      link: w.link,
      tiles: w.tiles,
    })),
  };
  return JSON.stringify(ordered);
}

export function atlasRevisionId(canonical: string): string {
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function generateAtlas(seed: number): Atlas {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const randInt = (lo: number, hi: number) =>
    lo + Math.floor(next() * (hi - lo + 1));

  const H = 2;
  const weights = [randInt(1, 5), randInt(2, 9)];
  const sharedSig = `${randInt(0, 1)}${randInt(0, 1)}`;
  const altSig = `${randInt(0, 1)}${randInt(0, 1)}`;
  const randTile = () => {
    const chars = ["+", "-", "X"];
    let t = "";
    for (let i = 0; i < 4; i++) t += chars[randInt(0, 2)];
    return t;
  };

  const worlds: World[] = [
    {
      id: "A",
      place: "North lock",
      iris: sharedSig,
      echo: "01",
      link: "clear",
      tiles: ["+--+", "-++-"],
    },
    {
      id: "B",
      place: "South lock",
      iris: sharedSig,
      echo: "01",
      link: "lost",
      tiles: ["+--+", "+--+"],
    },
    {
      id: "C",
      place: "Sunken vault",
      iris: altSig,
      echo: "10",
      link: "clear",
      tiles: ["XXXX", randTile()],
    },
  ];
  return validateAtlas({
    title: `Generated-${seed >>> 0}`,
    weights,
    sendAfter: 1,
    worlds,
  });
}

export function keeperAdvantage(currentAtlas: Atlas) {
  const worlds = sortedWorlds(currentAtlas);
  const H = currentAtlas.weights.length;
  const perWorld = worlds.map((w) => {
    let best: number | null = null;
    let bestTrace: { iris: number; echo: number }[] | null = null;
    const totalCombos = 1 << (2 * H);
    for (let mask = 0; mask < totalCombos; mask++) {
      const trace: { iris: number; echo: number }[] = [];
      let m = mask;
      for (let t = 0; t < H; t++) {
        trace.push({ iris: m & 1, echo: (m >> 1) & 1 });
        m >>= 2;
      }
      const res = score(w, trace, currentAtlas);
      if (!res.broken && (best === null || res.total > best)) {
        best = res.total;
        bestTrace = trace;
      }
    }
    return { world: w.id, maxScore: best, trace: bestTrace };
  });

  const unpreservable = perWorld
    .filter((x) => x.maxScore === null)
    .map((x) => x.world);
  const minimum =
    unpreservable.length > 0
      ? null
      : Math.min(...perWorld.map((x) => x.maxScore!));

  return { perWorld, minimum, unpreservable };
}

export function bruteForceEnumerate(channel: string, currentAtlas: Atlas) {
  const t0 = performance.now();
  const worlds = sortedWorlds(currentAtlas);
  const table: Policy = {};
  const vectors = new Map<string, string>();
  let leaves = 0;

  function enumerateAll() {
    for (const w of worlds) {
      const r = play(w, table, channel, currentAtlas);
      if (r.need) {
        for (const v of [0, 1]) {
          table[r.need] = v;
          enumerateAll();
        }
        delete table[r.need];
        return;
      }
    }
    leaves++;
    const ev = evaluate(table, channel, currentAtlas);
    if (ev.safe) {
      const id = ev.pay.join(",");
      if (!vectors.has(id) || ev.canonical < vectors.get(id)!) {
        vectors.set(id, ev.canonical);
      }
    }
  }

  enumerateAll();
  const dt = performance.now() - t0;
  const mainSearch = search(channel, currentAtlas);
  const mainVectors = new Set(
    (mainSearch.all ?? []).map((c) => c.pay.join(",")),
  );
  const match =
    mainVectors.size === vectors.size &&
    [...vectors.keys()].every((k) => mainVectors.has(k));

  return {
    leavesExplored: leaves,
    safeVectorCount: vectors.size,
    searchExplored: mainSearch.explored,
    searchVectorCount: mainSearch.count,
    exactMatch: match,
    durationMs: Number(dt.toFixed(3)),
    memoryBytes: process.memoryUsage().heapUsed,
  };
}

export function informationMap(
  currentAtlas: Atlas,
  channel: string,
  policy: Policy = {},
) {
  const worlds = sortedWorlds(currentAtlas);
  const H = currentAtlas.weights.length;
  const traces = new Map<string, { iris: number; echo: number }[]>(
    worlds.map((w) => [w.id, []]),
  );
  const beats = [];

  for (let t = 0; t < H; t++) {
    const irisVertices = new Set<string>();
    const echoVertices = new Set<string>();
    const edges = [];

    for (const w of worlds) {
      const tr = traces.get(w.id)!;
      const ik = cue(w, "iris", tr, channel, currentAtlas).key;
      const ek = cue(w, "echo", tr, channel, currentAtlas).key;
      irisVertices.add(ik);
      echoVertices.add(ek);

      const intactPairs: string[] = [];
      for (const i of [0, 1]) {
        for (const e of [0, 1]) {
          const nextTrace = [...tr, { iris: i, echo: e }];
          if (!score(w, nextTrace, currentAtlas).broken) {
            intactPairs.push(`${i}${e}`);
          }
        }
      }
      edges.push({ world: w.id, iris: ik, echo: ek, intactPairs });

      if (
        (policy[ik] === 0 || policy[ik] === 1) &&
        (policy[ek] === 0 || policy[ek] === 1)
      ) {
        tr.push({ iris: policy[ik], echo: policy[ek] });
      }
    }

    beats.push({
      beat: t + 1,
      irisVertices: [...irisVertices].sort(),
      echoVertices: [...echoVertices].sort(),
      edges,
    });
  }
  return { channel, beats };
}

export function disputedDecision(
  currentAtlas: Atlas,
  channel: string,
  prefixPolicy: Policy,
) {
  const worlds = sortedWorlds(currentAtlas);

  function hasSafeContinuation(subset: World[]): boolean {
    const table: Policy = { ...prefixPolicy };
    let found = false;
    function dfs() {
      if (found) return;
      for (const w of subset) {
        const r = play(w, table, channel, currentAtlas);
        if (r.broken) return;
        if (r.need) {
          for (const v of [0, 1]) {
            table[r.need] = v;
            dfs();
            if (found) return;
          }
          delete table[r.need];
          return;
        }
      }
      found = true;
    }
    dfs();
    return found;
  }

  if (hasSafeContinuation(worlds)) {
    return { feasible: true, smallestInfeasibleSubset: null };
  }

  // Search subsets by increasing size 1..worlds.length (sorted IDs first)
  for (let size = 1; size <= worlds.length; size++) {
    const chosen: World[] = [];
    let winner: string[] | null = null;
    function combine(start: number) {
      if (winner) return;
      if (chosen.length === size) {
        if (!hasSafeContinuation(chosen)) {
          winner = chosen.map((w) => w.id);
        }
        return;
      }
      for (let i = start; i <= worlds.length - (size - chosen.length); i++) {
        chosen.push(worlds[i]);
        combine(i + 1);
        chosen.pop();
        if (winner) return;
      }
    }
    combine(0);
    if (winner) {
      return { feasible: false, smallestInfeasibleSubset: winner };
    }
  }
  return { feasible: false, smallestInfeasibleSubset: worlds.map((w) => w.id) };
}
