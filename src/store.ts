import { MarginNote, Dispatch, Bulletin } from "./mail";
import { Correction, OptJob, RevokedToken } from "./corrections";
import {
  DataSource,
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Index,
} from "typeorm";
import {
  Injectable,
  ConflictException,
  BadRequestException,
} from "@nestjs/common";
import { createClient } from "redis";
import { Command, State, decide, opening, view } from "./dive";
import { Counter } from "prom-client";
import { InitialSchema1700000000000 } from "./migrations/1700000000000-InitialSchema";
import { CorrectionsAndJobs1700000000001 } from "./migrations/1700000000001-CorrectionsAndJobs";

@Entity()
export class Dive {
  @PrimaryColumn() id!: string;
  @Column("simple-json") state!: State;
}

@Entity()
@Index(["dive", "version"], { unique: true })
@Index(["dive", "key"], { unique: true })
export class Decision {
  @PrimaryGeneratedColumn() seq!: number;
  @Column() dive!: string;
  @Column() version!: number;
  @Column() actor!: string;
  @Column() key!: string;
  @Column("simple-json") command!: Command;
  @Column("simple-json") snapshot!: State;
  @Column() at!: string;
}

const url = process.env.DATABASE_URL;
const common = {
  entities: [
    Dive,
    Decision,
    MarginNote,
    Dispatch,
    Bulletin,
    Correction,
    OptJob,
    RevokedToken,
  ],
  migrations: [InitialSchema1700000000000, CorrectionsAndJobs1700000000001],
  synchronize: false,
};

export const db = new DataSource(
  url
    ? { type: "postgres", url, ...common }
    : {
        type: "sqljs",
        location: process.env.DB_FILE || "lucid.sqlite",
        autoSave: true,
        ...common,
      },
);

const hits = new Counter({
  name: "lucid_cache_reads_total",
  help: "Read paths",
  labelNames: ["result"],
});
const commits = new Counter({
  name: "lucid_decisions_total",
  help: "Decisions",
  labelNames: ["action"],
});

const cache = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null;
cache?.on("error", () => console.warn("Cache offline"));

export async function init() {
  if (!db.isInitialized) {
    await db.initialize();
    if (!url) await db.query("PRAGMA foreign_keys = ON");
    await db.runMigrations();
  }
  if (cache && !cache.isOpen)
    void cache.connect().catch(() => console.warn("Cache unavailable"));
}

function sameMeaning(a: Command, b: Command): boolean {
  return (
    a.action === b.action &&
    (a.world ?? null) === (b.world ?? null) &&
    (a.channel ?? null) === (b.channel ?? null) &&
    (a.mode ?? null) === (b.mode ?? null) &&
    (a.ticketIndex ?? null) === (b.ticketIndex ?? null) &&
    (a.seat ?? null) === (b.seat ?? null) &&
    (a.bit ?? null) === (b.bit ?? null) &&
    (a.beat ?? null) === (b.beat ?? null) &&
    (a.version ?? null) === (b.version ?? null)
  );
}

export async function isTokenRevoked(jti: string): Promise<boolean> {
  if (cache?.isReady) {
    const hit = await cache.get(`revoked:${jti}`).catch(() => null);
    if (hit) return true;
  }
  const row = await db.getRepository(RevokedToken).findOneBy({ jti });
  return Boolean(row);
}

export async function revokeToken(jti: string, expiresAt: string) {
  await db.getRepository(RevokedToken).save({ jti, expiresAt });
  if (cache?.isReady) {
    await cache.set(`revoked:${jti}`, "1", { EX: 3600 }).catch(() => null);
  }
}

@Injectable()
export class Ledger {
  private tail = Promise.resolve();

  async events(id: string) {
    return db
      .getRepository(Decision)
      .find({ where: { dive: id }, order: { version: "ASC" } });
  }

  async read(id: string, cut?: number, role = "keeper", interp = 0) {
    const k = `dive:${id}:role:${role}:v:${cut ?? "live"}:interp:${interp}`;
    const cached = cache?.isReady ? await cache.get(k).catch(() => null) : null;
    if (cached) {
      hits.inc({ result: "hit" });
      return JSON.parse(cached);
    }
    hits.inc({ result: "miss" });
    let state =
      (await db.getRepository(Dive).findOneBy({ id }))?.state ?? opening();
    if (cut !== undefined) {
      if (!Number.isInteger(cut) || cut < 0 || cut > state.version)
        throw new BadRequestException("Unknown version");
      state =
        (await this.events(id)).filter((e) => e.version <= cut).at(-1)
          ?.snapshot ?? opening();
    }
    const data = view(state);
    if (cache?.isReady)
      await cache.set(k, JSON.stringify(data), { EX: 20 }).catch(() => null);
    return data;
  }

  async apply(id: string, c: Command, actor: string) {
    const run = () =>
      db.transaction(async (manager) => {
        const repo = manager.getRepository(Dive);
        if (url)
          await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
            id,
          ]);
        let dive = await repo.findOne({
          where: { id },
          ...(url ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!dive) dive = repo.create({ id, state: opening() });
        const journal = manager.getRepository(Decision);
        const prev = await journal.findOneBy({ dive: id, key: c.key });
        if (prev) {
          if (prev.actor !== actor || !sameMeaning(prev.command, c))
            throw new ConflictException("Key reused with different meaning");
          return view(prev.snapshot);
        }
        dive.state = decide(dive.state, c, actor);
        await repo.save(dive);
        await journal.insert({
          dive: id,
          version: dive.state.version,
          key: c.key,
          actor,
          command: c,
          snapshot: dive.state,
          at: new Date().toISOString(),
        });
        await manager.insert(Dispatch, {
          uid: id + ":" + dive.state.version,
          dive: id,
          version: dive.state.version,
          sent: false,
          attempts: 0,
          quarantined: false,
        });
        return view(dive.state);
      });
    const op = url ? run() : this.tail.then(run);
    if (!url)
      this.tail = op.then(
        () => {},
        () => {},
      );
    const state = await op;
    commits.inc({ action: c.action });
    if (cache?.isReady) {
      for (const r of ["keeper", "iris", "echo"]) {
        await cache
          .del(`dive:${id}:role:${r}:v:live:interp:0`)
          .catch(() => null);
      }
    }
    return state;
  }
}
