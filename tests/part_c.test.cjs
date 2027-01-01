const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const tmpDb = path.join(os.tmpdir(), `lucid-partc-${Date.now()}.sqlite`);
process.env.DB_FILE = tmpDb;

const { createApp } = require("../dist/main");
const { db } = require("../dist/store");
const { checkHistory } = require("../scripts/linearizability.cjs");

test.after(() => {
  try {
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
  } catch {}
});

test("C4: linearizability checker accepts legal histories and rejects impossible / altered ones", () => {
  const legal = [
    {
      opId: "op1",
      client: "keeper",
      localOrder: 1,
      invokeNs: 10,
      completeNs: 20,
      actor: "keeper",
      key: "k-open",
      args: { action: "open", version: 0, world: "A", channel: "silent" },
      status: 201,
      response: { phase: "Dreaming", version: 1 },
    },
    {
      opId: "op2",
      client: "iris",
      localOrder: 1,
      invokeNs: 25,
      completeNs: 40,
      actor: "iris",
      key: "k-i1",
      args: { action: "choose", beat: 1, seat: "iris", bit: 0 },
      status: 201,
      response: { phase: "Dreaming", beat: 1 },
    },
    {
      opId: "op3",
      client: "echo",
      localOrder: 1,
      invokeNs: 26,
      completeNs: 45,
      actor: "echo",
      key: "k-e1",
      args: { action: "choose", beat: 1, seat: "echo", bit: 0 },
      status: 201,
      response: { phase: "Dreaming", beat: 2 },
    },
    // Identical retry of op2 after beat resolved
    {
      opId: "op4",
      client: "iris",
      localOrder: 2,
      invokeNs: 50,
      completeNs: 60,
      actor: "iris",
      key: "k-i1",
      args: { action: "choose", beat: 1, seat: "iris", bit: 0 },
      status: 201,
      response: { phase: "Dreaming", beat: 1 },
    },
  ];
  const okRes = checkHistory(legal, 3);
  assert.equal(okRes.linearizable, true);

  // Altered return value on op3 (claims beat 1 instead of 2 when both committed)
  const altered = structuredClone(legal);
  altered[2].response.beat = 99;
  const altRes = checkHistory(altered, 3);
  assert.equal(altRes.linearizable, false);
  assert.ok(altRes.shortestFailingPrefixLength <= 4);

  // Impossible history: two different bits for same seat at beat 1 both succeed
  const impossible = [
    legal[0],
    legal[1],
    {
      opId: "op-bad",
      client: "iris2",
      localOrder: 1,
      invokeNs: 30,
      completeNs: 42,
      actor: "iris",
      key: "k-i1-alt",
      args: { action: "choose", beat: 1, seat: "iris", bit: 1 },
      status: 201,
      response: { phase: "Dreaming", beat: 1 },
    },
  ];
  const impRes = checkHistory(impossible, 3);
  assert.equal(impRes.linearizable, false);
  assert.equal(impRes.shortestFailingPrefixLength, 3);
  assert.ok(impRes.firstContradiction);
});

test("C5/C6/C7/C9/C10/C11/C14: HTTP race (Exhibit C1), bitemporal corrections, fencing tokens, and token revocation", async () => {
  const app = await createApp();
  await app.init();
  const server = app.getHttpServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function login(name) {
    const r = await fetch(`${base}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, password: `${name}-local` }),
    });
    return (await r.json()).token;
  }

  async function post(url, token, body) {
    const invokeNs = Number(process.hrtime.bigint());
    const r = await fetch(`${base}${url}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const completeNs = Number(process.hrtime.bigint());
    const json = await r.json();
    return { status: r.status, response: json, invokeNs, completeNs };
  }

  try {
    const keeperTok = await login("keeper");
    const irisTok = await login("iris");
    const echoTok = await login("echo");

    // C14: refresh & logout revocation
    const tempTok = await login("iris");
    const refRes = await post("/refresh", tempTok, {});
    assert.equal(refRes.status, 201);
    const outRes = await post("/logout", tempTok, {});
    assert.equal(outRes.status, 201);
    const afterLogout = await fetch(`${base}/api/atlas`, {
      headers: { Authorization: `Bearer ${tempTok}` },
    });
    assert.equal(afterLogout.status, 401);

    // Exhibit C1: Race final beat choices against keeper publish
    const diveId = "c1-race-" + Date.now();
    const ops = [];
    const rOpen = await post(`/api/dive/${diveId}`, keeperTok, {
      key: "open-1",
      action: "open",
      version: 0,
      world: "A",
      channel: "silent",
    });
    ops.push({
      opId: "op-open",
      client: "keeper",
      localOrder: 1,
      invokeNs: rOpen.invokeNs,
      completeNs: rOpen.completeNs,
      actor: "keeper",
      key: "open-1",
      args: { action: "open", version: 0, world: "A", channel: "silent" },
      status: rOpen.status,
      response: rOpen.response,
    });

    // Beats 1 and 2 sequentially
    for (const beat of [1, 2]) {
      const ri = await post(`/api/dive/${diveId}`, irisTok, {
        key: `i-${beat}`,
        action: "choose",
        beat,
        seat: "iris",
        bit: 0,
      });
      const re = await post(`/api/dive/${diveId}`, echoTok, {
        key: `e-${beat}`,
        action: "choose",
        beat,
        seat: "echo",
        bit: 0,
      });
      ops.push(
        {
          opId: `op-i-${beat}`,
          client: "iris",
          localOrder: beat,
          invokeNs: ri.invokeNs,
          completeNs: ri.completeNs,
          actor: "iris",
          key: `i-${beat}`,
          args: { action: "choose", beat, seat: "iris", bit: 0 },
          status: ri.status,
          response: ri.response,
        },
        {
          opId: `op-e-${beat}`,
          client: "echo",
          localOrder: beat,
          invokeNs: re.invokeNs,
          completeNs: re.completeNs,
          actor: "echo",
          key: `e-${beat}`,
          args: { action: "choose", beat, seat: "echo", bit: 0 },
          status: re.status,
          response: re.response,
        },
      );
    }

    // Race beat 3 (final beat) + keeper publish!
    const [rI3, rE3, rPubRace] = await Promise.all([
      post(`/api/dive/${diveId}`, irisTok, {
        key: "i-3",
        action: "choose",
        beat: 3,
        seat: "iris",
        bit: 0,
      }),
      post(`/api/dive/${diveId}`, echoTok, {
        key: "e-3",
        action: "choose",
        beat: 3,
        seat: "echo",
        bit: 0,
      }),
      post(`/api/dive/${diveId}`, keeperTok, {
        key: "pub-race",
        action: "publish",
        version: 7,
      }),
    ]);
    ops.push(
      {
        opId: "op-i-3",
        client: "iris",
        localOrder: 3,
        invokeNs: rI3.invokeNs,
        completeNs: rI3.completeNs,
        actor: "iris",
        key: "i-3",
        args: { action: "choose", beat: 3, seat: "iris", bit: 0 },
        status: rI3.status,
        response: rI3.response,
      },
      {
        opId: "op-e-3",
        client: "echo",
        localOrder: 3,
        invokeNs: rE3.invokeNs,
        completeNs: rE3.completeNs,
        actor: "echo",
        key: "e-3",
        args: { action: "choose", beat: 3, seat: "echo", bit: 0 },
        status: rE3.status,
        response: rE3.response,
      },
      {
        opId: "op-pub-race",
        client: "keeper",
        localOrder: 2,
        invokeNs: rPubRace.invokeNs,
        completeNs: rPubRace.completeNs,
        actor: "keeper",
        key: "pub-race",
        args: { action: "publish", version: 7 },
        status: rPubRace.status,
        response: rPubRace.response,
      },
    );

    const lin = checkHistory(ops, 3);
    assert.equal(lin.linearizable, true);

    // Ensure published before C10 corrections
    if (rPubRace.status !== 201) {
      const pubFinal = await post(`/api/dive/${diveId}`, keeperTok, {
        key: "pub-final",
        action: "publish",
        version: 7,
      });
      assert.equal(pubFinal.status, 201);
    }

    // C6 / C10 / C11: Overlapping corrections [1, 3) and [2, 4) on world A
    const c1 = await post("/api/atlas/corrections", keeperTok, {
      world: "A",
      fromBeat: 1,
      toBeat: 3,
      tiles: ["-XX+", "++-+"], // beat 1 (0,0) becomes '-' instead of '+'
      reason: "Exhibit C2 first correction [1,3)",
    });
    assert.equal(c1.status, 201);
    const seq1 = c1.response.seq;

    const c2 = await post("/api/atlas/corrections", keeperTok, {
      world: "A",
      fromBeat: 2,
      toBeat: 4,
      tiles: ["X+-+", "++-+"], // beat 2 (0,0) becomes 'X' -> fracture!
      reason: "Exhibit C2 second correction [2,4)",
    });
    assert.equal(c2.status, 201);
    const seq2 = c2.response.seq;

    // Query out of order: seq2, then seq0, then seq1
    const q2 = await (
      await fetch(`${base}/api/dive/${diveId}/interpretation?seq=${seq2}`, {
        headers: { Authorization: `Bearer ${keeperTok}` },
      })
    ).json();
    const q0 = await (
      await fetch(`${base}/api/dive/${diveId}/interpretation?seq=0`, {
        headers: { Authorization: `Bearer ${keeperTok}` },
      })
    ).json();
    const q1 = await (
      await fetch(`${base}/api/dive/${diveId}/interpretation?seq=${seq1}`, {
        headers: { Authorization: `Bearer ${keeperTok}` },
      })
    ).json();

    assert.equal(q0.broken, false);
    assert.equal(q0.eligibleScore, 9); // 1 + 2 + 6
    assert.equal(q1.broken, false);
    assert.equal(q1.eligibleScore, 8); // 0 + 2 + 6
    assert.equal(q2.broken, true);
    assert.equal(q2.fractureBeat, 2);
    assert.equal(q2.log[0].sourceInterval, `[1,3)@${seq1}`);
    assert.equal(q2.log[1].sourceInterval, `[2,4)@${seq2}`);

    // Point query (dive, beat, sequence)
    const pt = await (
      await fetch(
        `${base}/api/dive/${diveId}/interpretation?seq=${seq2}&beat=2`,
        {
          headers: { Authorization: `Bearer ${keeperTok}` },
        },
      )
    ).json();
    assert.equal(pt.effectiveTile, "X");
    assert.equal(pt.sourceInterval, `[2,4)@${seq2}`);

    // C9: Job fencing tokens
    const jobRes = await post("/api/jobs", keeperTok, { channel: "silent" });
    assert.equal(jobRes.status, 201);
    const jobId = jobRes.response.id;
    assert.equal(jobRes.response.fencingToken, 1);

    await post(`/api/jobs/${jobId}/pause`, keeperTok, {});
    const resRes = await post(`/api/jobs/${jobId}/resume`, keeperTok, {});
    assert.equal(resRes.response.fencingToken, 2);

    // Stale token 1 must be rejected (409)
    const staleCp = await post(`/api/jobs/${jobId}/checkpoint`, keeperTok, {
      fencingToken: 1,
      checkpoint: { explored: 10 },
    });
    assert.equal(staleCp.status, 409);

    // Current token 2 succeeds
    const validCp = await post(`/api/jobs/${jobId}/checkpoint`, keeperTok, {
      fencingToken: 2,
      checkpoint: { explored: 20 },
    });
    assert.equal(validCp.status, 201);
  } finally {
    await app.close();
  }
});
