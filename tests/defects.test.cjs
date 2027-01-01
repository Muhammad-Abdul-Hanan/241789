const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const tmpDb = path.join(os.tmpdir(), `lucid-defects-${Date.now()}.sqlite`);
process.env.DB_FILE = tmpDb;

const {
  search,
  mix,
  evaluate,
  canonicalTable,
  Rational,
} = require("../dist/logic");
const { opening, decide, project } = require("../dist/dive");
const { visible } = require("../dist/mail");
const { init, db, Ledger } = require("../dist/store");
const { handleStreamItem, MAX_RETRIES } = require("../dist/worker");
const { createApp } = require("../dist/main");

test.after(() => {
  try {
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
  } catch {}
});

test("Defect 1: search() keeps score vector in ascending world-ID order (no sorting of pay)", () => {
  const customAtlas = {
    title: "Order Test",
    weights: [2, 5],
    sendAfter: 1,
    worlds: [
      {
        id: "Z",
        place: "Zeta",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["+--+", "+--+"],
      },
      {
        id: "A",
        place: "Alpha",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["-++-", "+--+"],
      },
    ],
  };
  const res = search("silent", customAtlas);
  assert.ok(res.count > 0);
  // In A: (0,0) -> '-', (0,0) -> '+' => 5; in Z: (0,0) -> '+', (0,0) -> '+' => 7
  // Vector [5, 7] (A first, Z second) must be distinct from [7, 5] if achievable
  const vecs = res.all.map((c) => c.pay.join(","));
  assert.equal(new Set(vecs).size, res.count);
  for (const c of res.all) {
    assert.deepEqual(
      c.rows.map((r) => r.world),
      ["A", "Z"],
    );
  }
});

test("Defect 2: tie-break uses floor, sum, lexicographically smallest canonical table, and 'No safe policy'", () => {
  const impossibleAtlas = {
    title: "Impossible",
    weights: [1, 2],
    sendAfter: 1,
    worlds: [
      {
        id: "A",
        place: "One",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["XXXX", "XXXX"],
      },
      {
        id: "B",
        place: "Two",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["XXXX", "XXXX"],
      },
    ],
  };
  const noSafe = search("silent", impossibleAtlas);
  assert.equal(noSafe.count, 0);
  assert.equal(noSafe.message, "No safe policy");

  // Tie-break test: two policies with same score vector [2, 2]
  const tieAtlas = {
    title: "Tie",
    weights: [1, 1],
    sendAfter: 1,
    worlds: [
      {
        id: "A",
        place: "One",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["++++", "++++"],
      },
      {
        id: "B",
        place: "Two",
        iris: "00",
        echo: "00",
        link: "clear",
        tiles: ["++++", "++++"],
      },
    ],
  };
  const res = search("silent", tieAtlas);
  assert.equal(res.count, 1);
  // Smallest canonical table picks 0 everywhere
  const expectedCanon = [
    "echo/0//_=0",
    "echo/00/0/_=0",
    "iris/0//_=0",
    "iris/00/0/_=0",
  ].join("\n");
  assert.equal(res.leaders[0].canonical, expectedCanon);
  assert.ok(!res.leaders[0].canonical.endsWith("\n"));
});

test("Defect 3: mix() rejects unsafe policies and uses exact BigInt rationals", () => {
  const unsafePolicy = {
    "iris/0//_": 0,
    "echo/0//_": 1, // in lantern.json world A, tile 0 is +XX+, pos 1 is X -> fractured!
  };
  assert.throws(() => mix([{ weight: 1, policy: unsafePolicy }], "silent"));

  const res = search("silent");
  const p0 = res.leaders[0].policy;
  const p1 = res.leaders[1] ? res.leaders[1].policy : p0;
  const mixed = mix(
    [
      { weight: 1, policy: p0 },
      { weight: 2, policy: p1 },
    ],
    "silent",
  );
  assert.equal(mixed.exactShares, "3");
  assert.ok(Array.isArray(mixed.exactPay));
  assert.equal(typeof mixed.exactFloor, "string");
  const r = new Rational(1n, 3n);
  assert.equal(r.toString(), "1/3");
});

test("Defect 4: guides use stable beat reference instead of mutable journal version", () => {
  const w = {
    id: "A",
    place: "Clock steps",
    iris: "000",
    echo: "000",
    link: "clear",
    tiles: ["+XX+", "++-+", "+--+"],
  };
  let s = decide(
    opening(),
    { key: "k0", action: "open", version: 0, world: "A", channel: "silent" },
    "keeper",
  );
  s = decide(
    s,
    { key: "k1", action: "choose", beat: 1, seat: "iris", bit: 0 },
    "iris",
  );
  // Echo also submits with beat: 1 (even though journal version is now 2!)
  s = decide(
    s,
    { key: "k2", action: "choose", beat: 1, seat: "echo", bit: 0 },
    "echo",
  );
  assert.equal(s.trace.length, 1);
  assert.equal(s.version, 3);
  // Stale beat 1 is rejected with 409
  assert.throws(() =>
    decide(
      s,
      { key: "k3", action: "choose", beat: 1, seat: "iris", bit: 0 },
      "iris",
    ),
  );
});

test("Defect 5 & 6: historical read(at) does not return live state; duplicate key checks full meaning and returns original receipt", async () => {
  await init();
  const ledger = new Ledger();
  const id = "defect56-" + Date.now();
  const r1 = await ledger.apply(
    id,
    {
      key: "open-1",
      action: "open",
      version: 0,
      world: "A",
      channel: "silent",
    },
    "keeper",
  );
  assert.equal(r1.version, 1);
  const r2 = await ledger.apply(
    id,
    { key: "iris-1", action: "choose", beat: 1, seat: "iris", bit: 0 },
    "iris",
  );
  assert.equal(r2.version, 2);

  // Historical read at version 1 must return version 1, not live version 2
  const hist1 = await ledger.read(id, 1);
  assert.equal(hist1.version, 1);
  assert.deepEqual(hist1.pending, {});

  // Duplicate with same key & same meaning returns original receipt (version 1) even though live is version 2
  const dup = await ledger.apply(
    id,
    {
      key: "open-1",
      action: "open",
      version: 0,
      world: "A",
      channel: "silent",
    },
    "keeper",
  );
  assert.equal(dup.version, 1);

  // Duplicate with same key & changed meaning throws 409 Conflict
  await assert.rejects(
    () =>
      ledger.apply(
        id,
        { key: "iris-1", action: "choose", beat: 1, seat: "iris", bit: 1 },
        "iris",
      ),
    /Key reused with different meaning/,
  );
});

test("Defect 7: guide projection omits version and hides partner pending submission", () => {
  let s = decide(
    opening(),
    { key: "k0", action: "open", version: 0, world: "A", channel: "silent" },
    "keeper",
  );
  const irisBefore = project(s, "iris");
  assert.equal(irisBefore.version, undefined);
  assert.equal(irisBefore.beat, 1);
  assert.equal(irisBefore.submitted, false);

  // Echo submits
  s = decide(
    s,
    { key: "k1", action: "choose", beat: 1, seat: "echo", bit: 0 },
    "echo",
  );
  const irisAfterEcho = project(s, "iris");
  // Iris's projection must be completely identical to before Echo submitted
  assert.deepEqual(irisAfterEcho, irisBefore);
});

test("Defect 8: mail.ts visible() implements real observed-remove set", () => {
  // Concurrent add t2 survives removal that only observed t1
  const notes = [
    { tag: "t1", version: 1, text: "Check tile", op: "add", seen: [] },
    { tag: "r1", version: 1, text: "Check tile", op: "remove", seen: ["t1"] },
    { tag: "t2", version: 1, text: "Check tile", op: "add", seen: [] },
  ];
  const vis = visible(notes);
  assert.equal(vis.length, 1);
  assert.equal(vis[0].tag, "t2");

  // Remove arriving before add still removes that add tag
  const outOfOrder = [
    { tag: "r2", version: 1, text: "Early", op: "remove", seen: ["t3"] },
    { tag: "t3", version: 1, text: "Early", op: "add", seen: [] },
  ];
  assert.equal(visible(outOfOrder).length, 0);
});

test("Defect 10: worker retries and quarantines failing dispatch items", async () => {
  await init();
  const { Dive, Decision } = require("../dist/store");
  const { Dispatch } = require("../dist/mail");
  const diveId = "worker-q-" + Date.now();
  await db.getRepository(Dive).save({ id: diveId, state: opening() });
  await db.getRepository(Decision).insert({
    dive: diveId,
    version: 1,
    actor: "keeper",
    key: "k-w1",
    command: {
      key: "k-w1",
      action: "open",
      version: 0,
      world: "UNKNOWN_WORLD",
      channel: "silent",
    },
    snapshot: {
      phase: "Dreaming",
      version: 1,
      world: "UNKNOWN_WORLD",
      channel: "silent",
      trace: [],
      pending: {},
    },
    at: new Date().toISOString(),
  });
  const uid = diveId + ":1";
  await db.getRepository(Dispatch).insert({
    uid,
    dive: diveId,
    version: 1,
    sent: true,
    attempts: 0,
    quarantined: false,
  });

  const acked = [];
  const dlq = [];
  const fakeClient = {
    xAck: async (_s, _g, id) => acked.push(id),
    xAdd: async (s, _id, msg) => dlq.push({ s, msg }),
  };

  for (let i = 1; i < MAX_RETRIES; i++) {
    const r = await handleStreamItem(uid, "1-0", fakeClient, MAX_RETRIES);
    assert.equal(r.status, "retry");
    assert.equal(acked.length, 0);
  }
  const finalRes = await handleStreamItem(uid, "1-0", fakeClient, MAX_RETRIES);
  assert.equal(finalRes.status, "quarantined");
  assert.equal(acked.length, 1);
  assert.equal(dlq.length, 1);
});

test("Defect 9, 11, 12: HTTP app enforces migrations/FKs, notes post-publish frame validation, and logging middleware", async () => {
  const app = await createApp();
  await app.init();
  const server = app.getHttpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Defect 12: middleware runs on controller routes
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    assert.ok(healthRes.headers.get("x-request-id"));
    assert.ok(healthRes.headers.get("x-node"));

    const loginRes = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "keeper", password: "keeper-local" }),
    });
    const { token } = await loginRes.json();

    const diveId = "http-d9-" + Date.now();
    await fetch(`${base}/api/dive/${diveId}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key: "open-1",
        action: "open",
        version: 0,
        world: "A",
        channel: "silent",
      }),
    });

    // Defect 9: notes rejected before publication (409)
    const prePubNote = await fetch(`${base}/api/dive/${diveId}/notes`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tag: "n1",
        version: 1,
        text: "Too early",
        op: "add",
        seen: [],
      }),
    });
    assert.equal(prePubNote.status, 409);

    // Defect 11: FK constraint prevents orphan decision
    await assert.rejects(() =>
      db.query(
        `INSERT INTO decision (dive, version, actor, key, command, snapshot, "at") VALUES ('nonexistent-dive', 1, 'keeper', 'k', '{}', '{}', 'now')`,
      ),
    );
  } finally {
    await app.close();
  }
});
