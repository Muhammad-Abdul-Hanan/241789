#!/usr/bin/env node
/**
 * Independent Linearizability Checker (C4, C5)
 * Runs without access to the production transaction function.
 */
const fs = require("node:fs");

function sameMeaning(a, b) {
  return (
    a.action === b.action &&
    (a.world ?? null) === (b.world ?? null) &&
    (a.channel ?? null) === (b.channel ?? null) &&
    (a.seat ?? null) === (b.seat ?? null) &&
    (a.bit ?? null) === (b.bit ?? null) &&
    (a.beat ?? null) === (b.beat ?? null) &&
    (a.version ?? null) === (b.version ?? null)
  );
}

function stepModel(state, receipts, op, H) {
  const { actor, key, args } = op;
  const expectedActor = args.action === "choose" ? args.seat : "keeper";
  if (actor !== expectedActor) {
    return { status: 403, nextState: state, receipt: null };
  }

  const prev = receipts.get(key);
  if (prev) {
    if (prev.actor !== actor || !sameMeaning(prev.args, args)) {
      return { status: 409, nextState: state, receipt: null };
    }
    return { status: 200, nextState: state, receipt: prev.receipt };
  }

  const next = JSON.parse(JSON.stringify(state));
  if (args.action === "open") {
    if (args.version !== state.version || state.phase !== "Asleep") {
      return { status: 409, nextState: state, receipt: null };
    }
    next.world = args.world;
    next.channel = args.channel || "silent";
    next.phase = "Dreaming";
    next.version += 1;
  } else if (args.action === "choose") {
    if (
      state.phase !== "Dreaming" ||
      args.beat !== state.trace.length + 1 ||
      !args.seat ||
      args.bit === undefined ||
      state.pending[args.seat] !== undefined
    ) {
      return { status: 409, nextState: state, receipt: null };
    }
    next.pending[args.seat] = args.bit;
    if (next.pending.iris !== undefined && next.pending.echo !== undefined) {
      next.trace.push({ iris: next.pending.iris, echo: next.pending.echo });
      next.pending = {};
      if (next.trace.length === H) next.phase = "Awake";
    }
    next.version += 1;
  } else if (args.action === "publish") {
    if (args.version !== state.version || state.phase !== "Awake") {
      return { status: 409, nextState: state, receipt: null };
    }
    next.phase = "Published";
    next.version += 1;
  } else {
    return { status: 400, nextState: state, receipt: null };
  }

  const receipt = {
    phase: next.phase,
    version: next.version,
    beat: next.phase === "Dreaming" ? next.trace.length + 1 : next.trace.length,
    submitted:
      args.action === "choose"
        ? next.pending[args.seat] !== undefined
        : undefined,
  };
  return { status: 200, nextState: next, receipt };
}

function matchesOutcome(op, sim) {
  if (op.status === "unknown") return true; // interrupted/lost reply
  if (op.status >= 400) return sim.status === op.status;
  if (sim.status !== 200) return false;
  if (!op.response) return true;
  if (
    op.response.phase !== undefined &&
    op.response.phase !== sim.receipt.phase
  )
    return false;
  if (
    op.actor === "keeper" &&
    op.response.version !== undefined &&
    op.response.version !== sim.receipt.version
  )
    return false;
  if (op.response.beat !== undefined && op.response.beat !== sim.receipt.beat)
    return false;
  return true;
}

function checkPrefix(ops, H, finalState) {
  const n = ops.length;
  const mustBefore = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && ops[i].completeNs < ops[j].invokeNs) {
        mustBefore[j].push(i);
      }
    }
  }

  const used = new Array(n).fill(false);
  const order = [];
  const initState = {
    phase: "Asleep",
    version: 0,
    world: "",
    channel: "silent",
    trace: [],
    pending: {},
  };
  let firstContradiction = null;

  function dfs(state, receipts) {
    if (order.length === n) {
      if (finalState) {
        if (
          finalState.phase !== state.phase ||
          finalState.version !== state.version
        ) {
          if (!firstContradiction) {
            firstContradiction = `Final state mismatch: expected ${state.phase}@v${state.version}, recorded ${finalState.phase}@v${finalState.version}`;
          }
          return false;
        }
      }
      return true;
    }

    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      if (mustBefore[i].some((dep) => !used[dep])) continue;

      const op = ops[i];
      // If op is interrupted ('unknown'), it can either execute OR be omitted (never arrived)
      if (op.status === "unknown") {
        // Branch 1: executed
        const sim = stepModel(state, receipts, op, H);
        const nextReceipts = new Map(receipts);
        if (sim.status === 200 && !nextReceipts.has(op.key)) {
          nextReceipts.set(op.key, {
            actor: op.actor,
            args: op.args,
            receipt: sim.receipt,
          });
        }
        used[i] = true;
        order.push({ opId: op.opId, effect: "committed" });
        if (dfs(sim.nextState, nextReceipts)) return true;
        order.pop();

        // Branch 2: never arrived
        order.push({ opId: op.opId, effect: "not_arrived" });
        if (dfs(state, receipts)) return true;
        order.pop();
        used[i] = false;
      } else {
        const sim = stepModel(state, receipts, op, H);
        if (!matchesOutcome(op, sim)) {
          if (!firstContradiction) {
            firstContradiction = `Op ${op.opId} (${op.actor} ${op.args.action}) contradicted at state ${state.phase}@v${state.version}: expected status ${sim.status}, got ${op.status}`;
          }
          continue;
        }
        const nextReceipts = new Map(receipts);
        if (sim.status === 200 && !nextReceipts.has(op.key)) {
          nextReceipts.set(op.key, {
            actor: op.actor,
            args: op.args,
            receipt: sim.receipt,
          });
        }
        used[i] = true;
        order.push({ opId: op.opId, status: sim.status });
        if (dfs(sim.nextState, nextReceipts)) return true;
        order.pop();
        used[i] = false;
      }
    }
    return false;
  }

  const ok = dfs(initState, new Map());
  return { ok, order, firstContradiction };
}

function checkHistory(history, H = 3, finalState = null) {
  const sorted = history
    .slice()
    .sort(
      (a, b) =>
        a.invokeNs - b.invokeNs ||
        (a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0),
    );
  const full = checkPrefix(sorted, H, finalState);
  if (full.ok) {
    return { linearizable: true, order: full.order };
  }

  // Find shortest failing prefix in invocation order
  for (let k = 1; k <= sorted.length; k++) {
    const prefix = sorted.slice(0, k);
    const res = checkPrefix(prefix, H, k === sorted.length ? finalState : null);
    if (!res.ok) {
      return {
        linearizable: false,
        shortestFailingPrefixLength: k,
        shortestFailingPrefix: prefix,
        firstContradiction: res.firstContradiction,
      };
    }
  }
  return { linearizable: false, firstContradiction: full.firstContradiction };
}

if (require.main === module) {
  const [histFile, hStr = "3"] = process.argv.slice(2);
  if (!histFile) {
    console.error("Usage: node scripts/linearizability.cjs <history.json> [H]");
    process.exit(2);
  }
  const doc = JSON.parse(fs.readFileSync(histFile, "utf8"));
  const ops = Array.isArray(doc) ? doc : doc.operations;
  const finalState = Array.isArray(doc) ? null : doc.finalState || null;
  const res = checkHistory(ops, Number(hStr), finalState);
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.linearizable ? 0 : 1);
}

module.exports = { checkHistory };
