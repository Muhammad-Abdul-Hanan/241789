import "reflect-metadata";
import { createClient } from "redis";
import { db, Decision, init } from "./store";
import { Dispatch, Bulletin } from "./mail";
import { score, atlas } from "./logic";
import { hostname } from "node:os";

export const stream = "lucid:dispatch";
export const dlqStream = "lucid:dispatch:dlq";
export const group = "loom";
export const MAX_RETRIES = 5;
export const CLAIM_IDLE_MS = 5000;

export async function processOutboxBatch(limit = 40) {
  const pending = await db.getRepository(Dispatch).find({
    where: { sent: false, quarantined: false },
    take: limit,
    order: { version: "ASC" },
  });
  return pending;
}

export async function handleStreamItem(
  uid: string,
  streamId: string,
  client: ReturnType<typeof createClient>,
  maxRetries = MAX_RETRIES,
) {
  const dispatchRepo = db.getRepository(Dispatch);
  const job = await dispatchRepo.findOneBy({ uid });
  if (!job || job.quarantined) {
    await client.xAck(stream, group, streamId);
    return { status: "skipped" as const };
  }
  try {
    const event = await db
      .getRepository(Decision)
      .findOneByOrFail({ dive: job.dive, version: job.version });
    const world = atlas.worlds.find((w) => w.id === event.snapshot.world);
    if (!world) throw new Error(`Unknown world: ${event.snapshot.world}`);
    const summary = score(world, event.snapshot.trace);
    await db
      .getRepository(Bulletin)
      .save({ uid, dive: job.dive, version: job.version, summary });
    await client.xAck(stream, group, streamId);
    return { status: "acked" as const, uid };
  } catch (err) {
    const attempts = (job.attempts || 0) + 1;
    const quarantined = attempts >= maxRetries;
    await dispatchRepo.update(uid, { attempts, quarantined });
    if (quarantined) {
      await client.xAdd(dlqStream, "*", {
        uid,
        attempts: String(attempts),
        error: String(err),
      });
      await client.xAck(stream, group, streamId);
      return { status: "quarantined" as const, uid, attempts };
    }
    return { status: "retry" as const, uid, attempts };
  }
}

async function run() {
  await init();
  const client = createClient({ url: process.env.REDIS_URL });
  client.on("error", (e) => console.error(e.message));
  await client.connect();
  try {
    await client.xGroupCreate(stream, group, "0", { MKSTREAM: true });
  } catch (e) {
    if (!String(e).includes("BUSYGROUP")) throw e;
  }
  const consumer = hostname();
  for (;;) {
    const pending = await processOutboxBatch(40);
    for (const row of pending) {
      await client.xAdd(stream, "*", { uid: row.uid });
      await db.getRepository(Dispatch).update(row.uid, { sent: true });
    }

    // Reclaim idle pending messages from crashed/slow consumers
    const reclaimed = (await client.xAutoClaim(
      stream,
      group,
      consumer,
      CLAIM_IDLE_MS,
      "0-0",
      { COUNT: 12 },
    )) as unknown as {
      messages: { id: string; message: { uid: string } }[];
    } | null;

    for (const item of reclaimed?.messages ?? []) {
      if (!item || !item.message?.uid) continue;
      const res = await handleStreamItem(item.message.uid, item.id, client);
      console.log(
        JSON.stringify({
          ...res,
          offset: item.id,
          worker: consumer,
          reclaimed: true,
        }),
      );
    }

    const batches = (await client.xReadGroup(
      group,
      consumer,
      { key: stream, id: ">" },
      { COUNT: 12, BLOCK: 1000 },
    )) as unknown as
      { messages: { id: string; message: { uid: string } }[] }[] | null;
    for (const batch of batches ?? []) {
      for (const item of batch.messages) {
        const res = await handleStreamItem(item.message.uid, item.id, client);
        console.log(
          JSON.stringify({ ...res, offset: item.id, worker: consumer }),
        );
      }
    }
  }
}

if (require.main === module) {
  run().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
