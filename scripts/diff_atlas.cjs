#!/usr/bin/env node
/**
 * D2: Atlas Diff Tool (original vs changed atlas)
 * Compares histories, removed policies, score vectors, pure floor, lottery value, and first divergence.
 */
const fs = require("node:fs");
const { search, canonicalTable } = require("../dist/logic");
const { optimiseLottery } = require("../dist/lottery");

function diffAtlases(origAtlas, changedAtlas, channel = "silent") {
  const origSearch = search(channel, origAtlas);
  const chgSearch = search(channel, changedAtlas);

  const origTables = new Set((origSearch.all || []).map((c) => c.canonical));
  const chgTables = new Set((chgSearch.all || []).map((c) => c.canonical));

  const removedPolicies = [...origTables].filter((t) => !chgTables.has(t));
  const addedPolicies = [...chgTables].filter((t) => !origTables.has(t));

  const origVectors = (origSearch.all || []).map((c) => c.pay);
  const chgVectors = (chgSearch.all || []).map((c) => c.pay);

  const origFloor = origSearch.leaders?.[0]?.floor ?? null;
  const chgFloor = chgSearch.leaders?.[0]?.floor ?? null;

  const origLot = optimiseLottery(channel, origAtlas);
  const chgLot = optimiseLottery(channel, changedAtlas);

  let firstDivergence = null;
  if (origAtlas.weights.join(",") !== changedAtlas.weights.join(",")) {
    firstDivergence = {
      field: "weights",
      orig: origAtlas.weights,
      changed: changedAtlas.weights,
    };
  } else if (origAtlas.sendAfter !== changedAtlas.sendAfter) {
    firstDivergence = {
      field: "sendAfter",
      orig: origAtlas.sendAfter,
      changed: changedAtlas.sendAfter,
    };
  } else {
    for (
      let i = 0;
      i < Math.max(origAtlas.worlds.length, changedAtlas.worlds.length);
      i++
    ) {
      const a = origAtlas.worlds[i];
      const b = changedAtlas.worlds[i];
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        firstDivergence = { field: `worlds[${i}]`, orig: a, changed: b };
        break;
      }
    }
  }

  return {
    channel,
    firstDivergence,
    original: {
      safeClasses: origSearch.count,
      pureFloor: origFloor,
      lotteryValue: origLot.feasible ? origLot.value : null,
      scoreVectors: origVectors,
    },
    changed: {
      safeClasses: chgSearch.count,
      pureFloor: chgFloor,
      lotteryValue: chgLot.feasible ? chgLot.value : null,
      scoreVectors: chgVectors,
    },
    removedPolicyCount: removedPolicies.length,
    addedPolicyCount: addedPolicies.length,
  };
}

if (require.main === module) {
  const [origFile, changedFile, channel = "silent"] = process.argv.slice(2);
  if (!origFile || !changedFile) {
    console.error(
      "Usage: node scripts/diff_atlas.cjs <orig.json> <changed.json> [channel]",
    );
    process.exit(2);
  }
  const orig = JSON.parse(fs.readFileSync(origFile, "utf8"));
  const chg = JSON.parse(fs.readFileSync(changedFile, "utf8"));
  console.log(JSON.stringify(diffAtlases(orig, chg, channel), null, 2));
}

module.exports = { diffAtlases };
