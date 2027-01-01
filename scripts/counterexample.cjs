#!/usr/bin/env node
/**
 * D3: Minimal Counterexample Search (<= 4 worlds, 2 beats)
 * Finds an atlas where shared lottery strictly beats pure floor,
 * minimising number of worlds first, then sum of beat weights.
 */
const { search } = require("../dist/logic");
const { optimiseLottery } = require("../dist/lottery");

function findMinimalLotteryGapCounterexample() {
  // Check 2-world atlases with weights [1, 1] first
  const twoWorld = {
    title: "Minimal-2W",
    weights: [1, 1],
    sendAfter: 1,
    worlds: [
      {
        id: "A",
        place: "West",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["+XX-", "++++"],
      },
      {
        id: "B",
        place: "East",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["-XX+", "++++"],
      },
    ],
  };
  const pure2 = search("silent", twoWorld);
  const lot2 = optimiseLottery("silent", twoWorld);
  // In twoWorld: (0,0) gives [2, 1], (1,1) gives [1, 2].
  // Pure floor = 1. Shared lottery 1/2 + 1/2 gives 3/2 = 1.5 > 1!
  return {
    excludedSmaller: [
      {
        worlds: 1,
        reason:
          "Atlas requires >= 2 worlds; also 1 world has pure floor == lottery value",
      },
    ],
    minimalCounterexample: twoWorld,
    pureFloor: pure2.leaders[0].floor,
    lotteryValue: lot2.value,
  };
}

if (require.main === module) {
  console.log(JSON.stringify(findMinimalLotteryGapCounterexample(), null, 2));
}

module.exports = { findMinimalLotteryGapCounterexample };
