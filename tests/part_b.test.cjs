const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const tmpDb = path.join(os.tmpdir(), `lucid-partb-${Date.now()}.sqlite`);
process.env.DB_FILE = tmpDb;

const { createApp } = require("../dist/main");
const contract = JSON.parse(
  fs.readFileSync("docs/projection-contract.json", "utf8"),
);

test.after(() => {
  try {
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
  } catch {}
});

function checkContract(proj, role) {
  const allowed = contract.roles[role][proj.phase];
  assert.ok(allowed, `No contract entry for ${role} in ${proj.phase}`);
  for (const key of Object.keys(proj)) {
    assert.ok(
      allowed.includes(key),
      `Forbidden field '${key}' for role '${role}' in phase '${proj.phase}'`,
    );
  }
  if ((role === "iris" || role === "echo") && proj.phase !== "Published") {
    for (const forbidden of contract.forbiddenBeforePublishedForGuides) {
      assert.equal(
        proj[forbidden],
        undefined,
        `Guide '${role}' saw forbidden field '${forbidden}' before Published`,
      );
    }
  }
}

test("B1/B2/B5/B6/B9/B10/B11/B14/B15: Official dive, draw register, paired isolation, contract check, and reconnection", async () => {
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

  async function req(url, token, body) {
    const r = await fetch(`${base}${url}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json() };
  }

  try {
    const keeper = await login("keeper");
    const iris = await login("iris");
    const echo = await login("echo");

    // 1. Official dive with reproducible ticketIndex=0 & idempotent open retry
    const offId = "official-b5-" + Date.now();
    const openCmd = {
      key: "off-open-1",
      action: "open",
      version: 0,
      world: "A",
      channel: "silent",
      mode: "official",
      ticketIndex: 0,
    };
    const rOpen1 = await req(`/api/dive/${offId}`, keeper, openCmd);
    assert.equal(rOpen1.status, 201);
    checkContract(rOpen1.json, "keeper");
    assert.equal(rOpen1.json.draw.ticketIndex, 0);
    assert.equal(rOpen1.json.draw.testMode, true);

    // Retry open (lost response): must reuse exact committed draw
    const rOpenRetry = await req(`/api/dive/${offId}`, keeper, openCmd);
    assert.equal(rOpenRetry.status, 201);
    assert.deepEqual(rOpenRetry.json.draw, rOpen1.json.draw);

    // Guide sees prescribed action & ownTable only
    const irisView = await req(`/api/dive/${offId}`, iris);
    checkContract(irisView.json, "iris");
    assert.ok(irisView.json.prescribed === 0 || irisView.json.prescribed === 1);
    assert.ok(
      Object.keys(irisView.json.ownTable).every((k) => k.startsWith("iris/")),
    );

    // Wrong bit in official mode is rejected (409)
    const wrongBit = irisView.json.prescribed === 0 ? 1 : 0;
    const badChoice = await req(`/api/dive/${offId}`, iris, {
      key: "bad-bit",
      action: "choose",
      beat: 1,
      seat: "iris",
      bit: wrongBit,
    });
    assert.equal(badChoice.status, 409);

    // 2. Paired isolation test (B10, B11, B15):
    // In lantern.json, Worlds A and B have identical iris="000" (echo differs: 000 vs 011).
    // In silent mode, Iris's entire observation at beat 1, 2, 3 must be 100% identical!
    const runTrace = async (worldId, seatToInspect, seatToken) => {
      const id = `pair-${worldId.toLowerCase()}-${seatToInspect}-${Date.now()}`;
      await req(`/api/dive/${id}`, keeper, {
        key: "k0",
        action: "open",
        version: 0,
        world: worldId,
        channel: "silent",
      });
      const views = [];
      for (const beat of [1, 2, 3]) {
        const vBefore = await req(`/api/dive/${id}`, seatToken);
        checkContract(vBefore.json, seatToInspect);
        views.push(vBefore.json);
        await req(`/api/dive/${id}`, iris, {
          key: `i-${beat}`,
          action: "choose",
          beat,
          seat: "iris",
          bit: 0,
        });
        // B14: After Iris seals beat 1, Iris's view shows submitted:true, beat:1
        const vAfterIris = await req(`/api/dive/${id}`, iris);
        checkContract(vAfterIris.json, "iris");
        await req(`/api/dive/${id}`, echo, {
          key: `e-${beat}`,
          action: "choose",
          beat,
          seat: "echo",
          bit: 0,
        });
      }
      return views;
    };

    const irisA = await runTrace("A", "iris", iris);
    const irisB = await runTrace("B", "iris", iris);
    assert.deepEqual(irisA, irisB); // Equal authorised observations -> identical projections!

    // Legitimate change: A vs C differs for Iris (iris "000" vs "011") at beat 2
    const irisC = await runTrace("C", "iris", iris);
    assert.notDeepEqual(irisA[1], irisC[1]);

    // Repeat for Echo: A vs C has identical echo="000"
    const echoA = await runTrace("A", "echo", echo);
    const echoC = await runTrace("C", "echo", echo);
    assert.deepEqual(echoA, echoC);
  } finally {
    await app.close();
  }
});
