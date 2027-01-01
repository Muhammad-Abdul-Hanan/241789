#!/usr/bin/env node
/**
 * C8: Reconciliation command that rebuilds missing Bulletin projections
 * from durable Dive/Decision/Dispatch records after Redis Stream loss.
 */
const { init, db, Decision } = require("../dist/store");
const { Bulletin, Dispatch } = require("../dist/mail");
const { score, atlas } = require("../dist/logic");

async function reconcile() {
  await init();
  const decisions = await db
    .getRepository(Decision)
    .find({ order: { dive: "ASC", version: "ASC" } });
  const bulletinRepo = db.getRepository(Bulletin);
  const dispatchRepo = db.getRepository(Dispatch);

  let rebuilt = 0;
  for (const d of decisions) {
    const uid = `${d.dive}:${d.version}`;
    const existing = await bulletinRepo.findOneBy({ uid });
    if (!existing) {
      const world = atlas.worlds.find((w) => w.id === d.snapshot.world);
      if (world) {
        const summary = score(world, d.snapshot.trace);
        await bulletinRepo.save({
          uid,
          dive: d.dive,
          version: d.version,
          summary,
        });
        await dispatchRepo.update(uid, { sent: true });
        rebuilt++;
      }
    }
  }
  console.log(JSON.stringify({ checked: decisions.length, rebuilt }, null, 2));
  await db.destroy();
}

reconcile().catch((e) => {
  console.error(e);
  process.exit(1);
});
