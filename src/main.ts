import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import {
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
  Module,
  MiddlewareConsumer,
  NestModule,
  NestMiddleware,
  Param,
  Query,
  Req,
  Injectable,
  ExecutionContext,
  BadRequestException,
  UnauthorizedException,
  ValidationPipe,
  Header,
  ForbiddenException,
  Sse,
  ConflictException,
} from "@nestjs/common";
import { static as files, Request, Response, NextFunction } from "express";
import { compare, hashSync } from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { collectDefaultMetrics, register, Histogram } from "prom-client";
import { init, db, Ledger, isTokenRevoked, revokeToken } from "./store";
import { Command, Login, project } from "./dive";
import { atlas, search, evaluate, mix, Policy, Atlas } from "./logic";
import {
  validateAtlas,
  canonicalizeAtlas,
  atlasRevisionId,
  keeperAdvantage,
  informationMap,
} from "./atlas";
import { optimiseLottery, underwaterExperiment } from "./lottery";
import {
  Correction,
  OptJob,
  reinterpretTrace,
  applyCorrectionsToAtlas,
} from "./corrections";
import { MarginNote, Note, visible, Bulletin } from "./mail";
import { timer, concatMap, from } from "rxjs";

const secret = process.env.JWT_SECRET || randomBytes(48).toString("hex");
if (
  process.env.DATABASE_URL &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
)
  throw new Error("Set a shared signing key");

const credentials = new Map(
  ["iris", "echo", "keeper"].map((role) => {
    const pass = process.env[role.toUpperCase() + "_PASSWORD"];
    if (process.env.DATABASE_URL && !pass)
      throw new Error("Configure role passwords");
    return [role, hashSync(pass || role + "-local", 10)];
  }),
);

const auth = { issuer: "lucid", audience: "console" };
export const latency = new Histogram({
  name: "lucid_http_seconds",
  help: "HTTP latency",
  labelNames: ["method", "status"],
  buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});
collectDefaultMetrics();

@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const request = randomUUID();
    const stop = latency.startTimer();
    res.setHeader("X-Request-Id", request);
    res.setHeader("X-Node", hostname());
    res.on("finish", () => {
      const seconds = stop({
        method: req.method,
        status: String(res.statusCode),
      });
      console.log(
        JSON.stringify({
          request,
          node: hostname(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          seconds,
        }),
      );
    });
    next();
  }
}

@Injectable()
class Session {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    try {
      const payload = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { ...auth, algorithms: ["HS256"] },
      ) as jwt.JwtPayload;
      if (payload.jti && (await isTokenRevoked(payload.jti))) {
        throw new UnauthorizedException("Token revoked");
      }
      req.actor = payload.sub;
      req.jti = payload.jti;
      req.exp = payload.exp;
    } catch {
      throw new UnauthorizedException();
    }
    if (req.params.id && !/^[a-z0-9-]{1,40}$/.test(req.params.id))
      throw new BadRequestException("Invalid dive");
    return true;
  }
}

@Controller()
class Public {
  @Get("health") async health() {
    await db.query("SELECT 1");
    return { ok: true, node: hostname() };
  }

  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4")
  metrics() {
    return register.metrics();
  }

  @Post("login") async login(@Body() input: Login) {
    if (!(await compare(input.password, credentials.get(input.name)!)))
      throw new UnauthorizedException();
    const jti = randomUUID();
    return {
      role: input.name,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: input.name,
        jwtid: jti,
        expiresIn: "15m",
      }),
    };
  }

  @Post("refresh")
  @UseGuards(Session)
  refresh(@Req() req: Request & { actor: string }) {
    const jti = randomUUID();
    return {
      role: req.actor,
      token: jwt.sign({}, secret, {
        ...auth,
        subject: req.actor,
        jwtid: jti,
        expiresIn: "15m",
      }),
    };
  }

  @Post("logout")
  @UseGuards(Session)
  async logout(@Req() req: Request & { jti?: string; exp?: number }) {
    if (req.jti) {
      const expIso = req.exp
        ? new Date(req.exp * 1000).toISOString()
        : new Date(Date.now() + 3600000).toISOString();
      await revokeToken(req.jti, expIso);
    }
    return { ok: true };
  }
}

@Controller("api")
@UseGuards(Session)
class ConsoleApi {
  constructor(private readonly ledger: Ledger) {}

  private readonly uploadedAtlases = new Map<
    string,
    { rawBytes: string; canonical: string; revision: string; atlas: Atlas }
  >();

  @Get("atlas") getAtlas(@Query("rev") rev?: string) {
    if (rev && this.uploadedAtlases.has(rev)) {
      const entry = this.uploadedAtlases.get(rev)!;
      return { ...entry.atlas, revision: entry.revision };
    }
    const canon = canonicalizeAtlas(atlas);
    return { ...atlas, revision: atlasRevisionId(canon) };
  }

  @Post("atlas/upload") uploadAtlas(@Body() body: unknown) {
    const rawBytes = JSON.stringify(body);
    const validated = validateAtlas(body);
    const canonical = canonicalizeAtlas(validated);
    const revision = atlasRevisionId(canonical);
    this.uploadedAtlases.set(revision, {
      rawBytes,
      canonical,
      revision,
      atlas: validated,
    });
    return { revision, canonical, atlas: validated };
  }

  @Get("dive/:id/plan") plan(
    @Query("channel") channel = "silent",
    @Query("rev") rev?: string,
  ) {
    if (!["silent", "iris", "echo"].includes(channel))
      throw new BadRequestException("Unknown channel");
    const target = rev ? this.uploadedAtlases.get(rev)?.atlas : atlas;
    if (rev && !target) throw new BadRequestException("Unknown atlas revision");
    return search(channel, target);
  }

  @Get("dive/:id/lottery") lottery(
    @Query("channel") channel = "silent",
    @Query("rev") rev?: string,
  ) {
    if (!["silent", "iris", "echo"].includes(channel))
      throw new BadRequestException("Unknown channel");
    const target = rev ? this.uploadedAtlases.get(rev)?.atlas : atlas;
    if (rev && !target) throw new BadRequestException("Unknown atlas revision");
    return optimiseLottery(channel, target);
  }

  @Get("dive/:id/underwater") underwater(
    @Query("channel") channel = "silent",
    @Query("rev") rev?: string,
  ) {
    if (!["silent", "iris", "echo"].includes(channel))
      throw new BadRequestException("Unknown channel");
    const target = rev ? this.uploadedAtlases.get(rev)?.atlas : atlas;
    if (rev && !target) throw new BadRequestException("Unknown atlas revision");
    return underwaterExperiment(channel, target);
  }

  @Get("dive/:id/keeper") keeper(
    @Query("channel") channel = "silent",
    @Query("rev") rev?: string,
  ) {
    const target = rev ? this.uploadedAtlases.get(rev)?.atlas : atlas;
    if (rev && !target) throw new BadRequestException("Unknown atlas revision");
    return {
      keeper: keeperAdvantage(target!),
      infomap: informationMap(target!, channel),
    };
  }

  @Post("dive/:id/check") check(
    @Body() input: { channel: string; policy: Policy },
  ) {
    return evaluate(input.policy, input.channel);
  }

  @Post("dive/:id/mix") mixture(
    @Body()
    input: {
      channel: string;
      entries: { weight: number; policy: Policy }[];
    },
  ) {
    return mix(input.entries, input.channel);
  }

  @Get("dive/:id/bulletins") bulletins(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
  ) {
    if (req.actor !== "keeper") throw new ForbiddenException();
    return db
      .getRepository(Bulletin)
      .find({ where: { dive: id }, order: { version: "ASC" } });
  }

  @Get("dive/:id/notes") async notes(@Param("id") id: string) {
    const rows = await db
      .getRepository(MarginNote)
      .find({ where: { dive: id }, order: { uid: "ASC" } });
    return {
      rows,
      visible: visible(rows.map((r) => ({ ...r.payload, actor: r.actor }))),
    };
  }

  @Post("dive/:id/notes") async write(
    @Param("id") id: string,
    @Body() note: Note,
    @Req() req: Request & { actor: string },
  ) {
    const state = await this.ledger.read(id);
    if (state.phase !== "Published") {
      throw new ConflictException("Notes allowed only after publication");
    }
    if (
      !Number.isInteger(note.version) ||
      note.version < 1 ||
      note.version > state.trace.length
    ) {
      throw new BadRequestException("Invalid resolved frame");
    }
    const trimmed = note.text.trim();
    if (!trimmed) {
      throw new BadRequestException("Note text cannot be empty");
    }
    const normalized: Note = { ...note, text: trimmed };

    const repo = db.getRepository(MarginNote);
    const uid = id + ":" + normalized.tag;
    const prev = await repo.findOneBy({ uid });
    if (
      prev &&
      (prev.actor !== req.actor ||
        JSON.stringify(prev.payload) !== JSON.stringify(normalized))
    )
      throw new ConflictException("Note tag in use");
    if (!prev)
      await repo.insert({
        uid,
        actor: req.actor,
        dive: id,
        payload: normalized,
      });
    return this.notes(id);
  }

  @Sse("dive/:id/feed") feed(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
    @Query("after") after = "0",
  ) {
    let cursor = Number(after);
    const actor = req.actor;
    return timer(0, 1500).pipe(
      concatMap(() => this.ledger.events(id)),
      concatMap((rows) => {
        const out: { id: string; data: Record<string, unknown> }[] = [];
        for (let i = 0; i < rows.length; i++) {
          const e = rows[i];
          if (e.version <= cursor) continue;
          cursor = e.version;
          const prevTraceLen = i > 0 ? rows[i - 1].snapshot.trace.length : 0;
          const pairResolved = e.snapshot.trace.length > prevTraceLen;

          if (actor === "keeper") {
            out.push({
              id: String(cursor),
              data: { version: cursor, action: e.command.action },
            });
          } else {
            // Guides must NOT receive partner's pending submission or global version before publication
            const isPublicTransition =
              e.command.action === "open" ||
              e.command.action === "publish" ||
              pairResolved;
            const isOwn = e.actor === actor;
            if (isPublicTransition || isOwn) {
              out.push({
                id: String(e.snapshot.trace.length),
                data: {
                  phase: e.snapshot.phase,
                  beat:
                    e.snapshot.phase === "Awake"
                      ? e.snapshot.trace.length
                      : e.snapshot.trace.length + 1,
                  event:
                    e.command.action === "open"
                      ? "opened"
                      : e.command.action === "publish"
                        ? "published"
                        : pairResolved
                          ? "resolved"
                          : "sealed",
                },
              });
            }
          }
        }
        return from(out);
      }),
    );
  }

  @Get("dive/:id") async state(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
    @Query("at") at?: string,
  ) {
    if (at !== undefined && req.actor !== "keeper") {
      const live = await this.ledger.read(id, undefined, req.actor);
      if (live.phase !== "Published") {
        throw new ForbiddenException(
          "Historical reads require keeper or Published phase",
        );
      }
    }
    return project(
      await this.ledger.read(
        id,
        at === undefined ? undefined : Number(at),
        req.actor,
      ),
      req.actor,
    );
  }

  @Get("atlas/corrections")
  listCorrections() {
    return db.getRepository(Correction).find({ order: { seq: "ASC" } });
  }

  @Post("atlas/corrections")
  async addCorrection(
    @Body()
    body: {
      world: string;
      fromBeat: number;
      toBeat: number;
      tiles: string[];
      reason: string;
    },
    @Req() req: Request & { actor: string },
  ) {
    if (req.actor !== "keeper") {
      throw new ForbiddenException("Only keeper may append corrections");
    }
    const H = atlas.weights.length;
    if (!atlas.worlds.some((w) => w.id === body.world)) {
      throw new BadRequestException("Unknown world");
    }
    if (
      !Number.isInteger(body.fromBeat) ||
      !Number.isInteger(body.toBeat) ||
      body.fromBeat < 1 ||
      body.toBeat <= body.fromBeat ||
      body.toBeat > H + 1
    ) {
      throw new BadRequestException("Invalid [fromBeat, toBeat) interval");
    }
    if (
      !Array.isArray(body.tiles) ||
      body.tiles.length !== body.toBeat - body.fromBeat ||
      body.tiles.some((t) => typeof t !== "string" || !/^[+\-X]{4}$/.test(t))
    ) {
      throw new BadRequestException("Invalid replacement tiles");
    }
    if (typeof body.reason !== "string" || !body.reason.trim()) {
      throw new BadRequestException("Reason is required");
    }
    const rev = atlasRevisionId(canonicalizeAtlas(atlas));
    const saved = await db.getRepository(Correction).save({
      atlasRevision: rev,
      world: body.world,
      fromBeat: body.fromBeat,
      toBeat: body.toBeat,
      tiles: body.tiles,
      author: req.actor,
      reason: body.reason.trim(),
      createdAt: new Date().toISOString(),
    });
    return saved;
  }

  @Get("dive/:id/interpretation")
  async interpretation(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
    @Query("seq") seqStr = "0",
    @Query("beat") beatStr?: string,
  ) {
    const state = await this.ledger.read(id, undefined, req.actor);
    if (req.actor !== "keeper" && state.phase !== "Published") {
      throw new ForbiddenException("Not published");
    }
    const seq = Number(seqStr);
    if (!Number.isInteger(seq) || seq < 0) {
      throw new BadRequestException("Invalid archive sequence");
    }
    const w = atlas.worlds.find((x) => x.id === state.world);
    if (!w) throw new BadRequestException("Dive has no world");
    const corrections = await db
      .getRepository(Correction)
      .find({ order: { seq: "ASC" } });
    const result = reinterpretTrace(atlas, w, state.trace, corrections, seq);
    if (beatStr !== undefined) {
      const beat = Number(beatStr);
      const row = result.log.find((r) => r.beat === beat);
      if (!row) throw new BadRequestException("Invalid beat");
      return { dive: id, sequence: seq, ...row };
    }
    return { dive: id, ...result };
  }

  @Post("dive/:id/reinterpret-plan")
  async reinterpretPlan(
    @Query("seq") seqStr = "0",
    @Query("channel") channel = "silent",
  ) {
    if (!["silent", "iris", "echo"].includes(channel))
      throw new BadRequestException("Unknown channel");
    const seq = Number(seqStr);
    if (!Number.isInteger(seq) || seq < 0)
      throw new BadRequestException("Invalid archive sequence");
    const corrections = await db
      .getRepository(Correction)
      .find({ order: { seq: "ASC" } });
    const correctedAtlas = applyCorrectionsToAtlas(atlas, corrections, seq);
    return { sequence: seq, ...search(channel, correctedAtlas) };
  }

  @Post("jobs")
  async createJob(
    @Body() body: { channel?: string; searchOrder?: string },
    @Req() req: Request & { actor: string },
  ) {
    if (req.actor !== "keeper") throw new ForbiddenException();
    const activeCount = await db
      .getRepository(OptJob)
      .count({ where: { status: "running" } });
    if (activeCount >= 4) {
      throw new ConflictException("Too many active optimisation jobs");
    }
    const job: OptJob = {
      id: randomUUID(),
      atlasRevision: atlasRevisionId(canonicalizeAtlas(atlas)),
      channel: body.channel || "silent",
      searchOrder: body.searchOrder || "lex",
      status: "running",
      fencingToken: 1,
      checkpoint: null,
      updatedAt: new Date().toISOString(),
    };
    await db.getRepository(OptJob).save(job);
    return job;
  }

  @Post("jobs/:jobId/pause")
  async pauseJob(@Param("jobId") jobId: string) {
    const repo = db.getRepository(OptJob);
    const job = await repo.findOneBy({ id: jobId });
    if (!job) throw new BadRequestException("Unknown job");
    job.status = "paused";
    job.updatedAt = new Date().toISOString();
    await repo.save(job);
    return job;
  }

  @Post("jobs/:jobId/resume")
  async resumeJob(@Param("jobId") jobId: string) {
    const repo = db.getRepository(OptJob);
    const job = await repo.findOneBy({ id: jobId });
    if (!job) throw new BadRequestException("Unknown job");
    if (job.status === "cancelled") throw new ConflictException("Cancelled");
    job.status = "running";
    job.fencingToken += 1;
    job.updatedAt = new Date().toISOString();
    await repo.save(job);
    return job;
  }

  @Post("jobs/:jobId/cancel")
  async cancelJob(@Param("jobId") jobId: string) {
    const repo = db.getRepository(OptJob);
    const job = await repo.findOneBy({ id: jobId });
    if (!job) throw new BadRequestException("Unknown job");
    job.status = "cancelled";
    job.updatedAt = new Date().toISOString();
    await repo.save(job);
    return job;
  }

  @Post("jobs/:jobId/checkpoint")
  async checkpointJob(
    @Param("jobId") jobId: string,
    @Body() body: { fencingToken: number; checkpoint: Record<string, unknown> },
  ) {
    const repo = db.getRepository(OptJob);
    const job = await repo.findOneBy({ id: jobId });
    if (!job) throw new BadRequestException("Unknown job");
    if (body.fencingToken < job.fencingToken) {
      throw new ConflictException(
        `Stale fencing token ${body.fencingToken} < current ${job.fencingToken}`,
      );
    }
    if (job.status !== "running") {
      throw new ConflictException(`Job is ${job.status}`);
    }
    job.checkpoint = body.checkpoint;
    job.updatedAt = new Date().toISOString();
    await repo.save(job);
    return job;
  }

  @Get("dive/:id/events") async events(
    @Param("id") id: string,
    @Req() req: Request & { actor: string },
  ) {
    if (
      req.actor !== "keeper" &&
      (await this.ledger.read(id)).phase !== "Published"
    )
      throw new ForbiddenException();
    return this.ledger.events(id);
  }

  @Post("dive/:id") command(
    @Param("id") id: string,
    @Body() c: Command,
    @Req() req: Request & { actor: string },
  ) {
    return this.ledger
      .apply(id, c, req.actor)
      .then((s) => project(s, req.actor));
  }
}

@Module({ controllers: [Public, ConsoleApi], providers: [Session, Ledger] })
export class App implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggingMiddleware).forRoutes("*");
  }
}

export async function createApp() {
  await init();
  const app = await NestFactory.create(App);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.use(files("public"));
  return app;
}

async function main() {
  const app = await createApp();
  await app.listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
  );
}

if (require.main === module) {
  void main();
}
