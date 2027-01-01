const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

const { score, search, Rational } = require("../dist/logic");
const {
  validateAtlas,
  canonicalizeAtlas,
  atlasRevisionId,
  generateAtlas,
  keeperAdvantage,
  bruteForceEnumerate,
  informationMap,
  disputedDecision,
} = require("../dist/atlas");
const { optimiseLottery, underwaterExperiment } = require("../dist/lottery");

const lantern = JSON.parse(fs.readFileSync("data/lantern.json", "utf8"));
const tidal = JSON.parse(fs.readFileSync("data/tidal.json", "utf8"));

test("A1/A2: validateAtlas rejects invalid inputs and accepts valid + repeated signals", () => {
  assert.doesNotThrow(() => validateAtlas(lantern));
  assert.doesNotThrow(() => validateAtlas(tidal));

  // Unknown field
  assert.throws(() => validateAtlas({ ...lantern, extra: 1 }));
  // Bad weight
  assert.throws(() => validateAtlas({ ...lantern, weights: [0, 2, 6] }));
  assert.throws(() => validateAtlas({ ...lantern, weights: [10, 2, 6] }));
  // Bad H
  assert.throws(() => validateAtlas({ ...lantern, weights: [1] }));
  // Bad sendAfter
  assert.throws(() => validateAtlas({ ...lantern, sendAfter: 0 }));
  assert.throws(() => validateAtlas({ ...lantern, sendAfter: 3 }));
  // Duplicate world ID
  assert.throws(() =>
    validateAtlas({
      ...lantern,
      worlds: [lantern.worlds[0], lantern.worlds[0]],
    }),
  );
  // Lowercase world ID
  assert.throws(() =>
    validateAtlas({
      ...lantern,
      worlds: [{ ...lantern.worlds[0], id: "a" }, lantern.worlds[1]],
    }),
  );
  // Bad tile char
  assert.throws(() =>
    validateAtlas({
      ...lantern,
      worlds: [
        { ...lantern.worlds[0], tiles: ["+XX?", "++-+", "+--+"] },
        lantern.worlds[1],
      ],
    }),
  );

  // Canonicalization & revision ID are order-independent on worlds
  const rev1 = atlasRevisionId(canonicalizeAtlas(lantern));
  const rev2 = atlasRevisionId(
    canonicalizeAtlas({ ...lantern, worlds: [...lantern.worlds].reverse() }),
  );
  assert.equal(rev1, rev2);
});

test("A3/A6: two-beat rehearsal hand-check (+--+ and -++X with weights 2, 5)", () => {
  const w = {
    id: "A",
    place: "Rehearsal",
    iris: "00",
    echo: "00",
    link: "clear",
    tiles: ["+--+", "-++X"],
  };
  const a = {
    title: "R",
    weights: [2, 5],
    sendAfter: 1,
    worlds: [w, { ...w, id: "B" }],
  };
  // Iris: 1 then 0; Echo: 0 then 1
  // Beat 1: (1,0) -> pos 2 -> '-' -> 0 pts
  // Beat 2: (0,1) -> pos 1 -> '+' -> 5 pts (clears previous miss!)
  const r1 = score(
    w,
    [
      { iris: 1, echo: 0 },
      { iris: 0, echo: 1 },
    ],
    a,
  );
  assert.equal(r1.broken, false);
  assert.equal(r1.eligibleScore, 5);

  // Change only Iris's second choice to 1: (1,1) -> pos 3 -> 'X' -> fractured!
  const r2 = score(
    w,
    [
      { iris: 1, echo: 0 },
      { iris: 1, echo: 1 },
    ],
    a,
  );
  assert.equal(r2.broken, true);
  assert.equal(r2.eligibleScore, null);
  assert.equal(r2.diagnosticPoints, 0);
  assert.equal(r2.fractureBeat, 2);
});

test("A8: seeded atlas generator emits valid atlas with lost link and unpreservable world", () => {
  const gen = generateAtlas(12345);
  assert.doesNotThrow(() => validateAtlas(gen));
  assert.ok(gen.worlds.some((w) => w.link === "lost"));
  const ka = keeperAdvantage(gen);
  assert.ok(ka.unpreservable.length >= 1);
});

test("A13/A14/A15/A16: keeper advantage, brute-force match, information map, disputed decision", () => {
  const ka = keeperAdvantage(lantern);
  assert.equal(ka.unpreservable.length, 0);
  assert.ok(ka.minimum !== null);

  const bf = bruteForceEnumerate("silent", lantern);
  assert.equal(bf.exactMatch, true);

  const map = informationMap(lantern, "iris");
  assert.equal(map.beats.length, 3);
  assert.equal(map.beats[0].edges.length, 4);

  // Disputed decision: forcing (0,1) at beat 1 fractures world A immediately
  const disp = disputedDecision(lantern, "silent", {
    "iris/0//_": 0,
    "echo/0//_": 1,
  });
  assert.equal(disp.feasible, false);
  assert.deepEqual(disp.smallestInfeasibleSubset, ["A"]);
});

test("A17-A24: exact lottery + dual certificate + independent checker (lantern & tidal & underwater)", () => {
  for (const [name, atl] of [
    ["lantern", lantern],
    ["tidal", tidal],
  ]) {
    for (const ch of ["silent", "iris", "echo"]) {
      const cert = optimiseLottery(ch, atl);
      assert.equal(cert.feasible, true, `${name} ${ch} should be feasible`);
      assert.equal(
        cert.dual.some((d) => d.tight),
        true,
      );

      // Run independent checker in a separate process!
      const tmpAtlas = path.join(os.tmpdir(), `lucid-a-${name}.json`);
      const tmpCert = path.join(os.tmpdir(), `lucid-c-${name}-${ch}.json`);
      fs.writeFileSync(tmpAtlas, JSON.stringify(atl));
      fs.writeFileSync(tmpCert, JSON.stringify(cert));
      const out = execFileSync(
        process.execPath,
        ["scripts/checker.cjs", tmpAtlas, tmpCert],
        { encoding: "utf8" },
      );
      const parsed = JSON.parse(out);
      assert.equal(parsed.valid, true, `${name} ${ch} checker failed: ${out}`);

      // Altered certificate must be rejected by independent checker
      const altered = { ...cert, value: "999" };
      const tmpAlt = path.join(os.tmpdir(), `lucid-alt-${name}-${ch}.json`);
      fs.writeFileSync(tmpAlt, JSON.stringify(altered));
      let exitCode = 0;
      let altOut = "";
      try {
        altOut = execFileSync(
          process.execPath,
          ["scripts/checker.cjs", tmpAtlas, tmpAlt],
          { encoding: "utf8" },
        );
      } catch (e) {
        exitCode = e.status;
        altOut = e.stdout;
      }
      assert.equal(exitCode, 1);
      const altParsed = JSON.parse(altOut);
      assert.equal(altParsed.valid, false);
      assert.ok(altParsed.firstRejectedStatement);

      fs.unlinkSync(tmpAtlas);
      fs.unlinkSync(tmpCert);
      fs.unlinkSync(tmpAlt);
    }
  }

  // Underwater experiment on lantern (iris)
  const uw = underwaterExperiment("iris", lantern);
  assert.equal(uw.feasible, true);
  assert.ok(
    uw.caseOrder.includes("A:clear") && uw.caseOrder.includes("A:lost"),
  );
  const tmpAtlas = path.join(os.tmpdir(), `lucid-uw-a.json`);
  const tmpCert = path.join(os.tmpdir(), `lucid-uw-c.json`);
  fs.writeFileSync(tmpAtlas, JSON.stringify(lantern));
  fs.writeFileSync(tmpCert, JSON.stringify(uw));
  const uwCheck = JSON.parse(
    execFileSync(process.execPath, ["scripts/checker.cjs", tmpAtlas, tmpCert], {
      encoding: "utf8",
    }),
  );
  assert.equal(uwCheck.valid, true);
  fs.unlinkSync(tmpAtlas);
  fs.unlinkSync(tmpCert);
});
