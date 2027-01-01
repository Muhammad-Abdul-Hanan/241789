const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const { diffAtlases } = require("../scripts/diff_atlas.cjs");
const {
  findMinimalLotteryGapCounterexample,
} = require("../scripts/counterexample.cjs");

const lantern = JSON.parse(fs.readFileSync("data/lantern.json", "utf8"));

test("D2: diffAtlases detects removed policies, floor and lottery changes", () => {
  const changed = structuredClone(lantern);
  changed.weights = [2, 2, 6];
  const diff = diffAtlases(lantern, changed, "silent");
  assert.equal(diff.firstDivergence.field, "weights");
  assert.ok(diff.original.pureFloor !== null);
  assert.ok(diff.changed.pureFloor !== null);
});

test("D3: minimal counterexample finds 2-world weights [1,1] where lottery > pure floor", () => {
  const res = findMinimalLotteryGapCounterexample();
  assert.equal(res.minimalCounterexample.worlds.length, 2);
  assert.equal(res.pureFloor, 1);
  assert.equal(res.lotteryValue, "3/2");
});
