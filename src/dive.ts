import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import {
  IsInt,
  IsString,
  IsIn,
  Matches,
  IsOptional,
  Length,
  Min,
} from "class-validator";
import { randomInt } from "node:crypto";
import { atlas, Atlas, Seat, Frame, Policy, score, cue } from "./logic";
import { optimiseLottery } from "./lottery";

export class Login {
  @IsIn(["iris", "echo", "keeper"]) name!: string;
  @IsString() @Length(8, 120) password!: string;
}

export class Command {
  @Matches(/^[A-Za-z0-9_-]{1,80}$/) key!: string;
  @IsOptional() @IsInt() @Min(0) version?: number;
  @IsOptional() @IsInt() @Min(1) beat?: number;
  @IsIn(["open", "choose", "publish"]) action!: string;
  @IsOptional() @IsString() world?: string;
  @IsOptional() @IsIn(["silent", "iris", "echo"]) channel?: string;
  @IsOptional() @IsIn(["rehearsal", "official"]) mode?:
    "rehearsal" | "official";
  @IsOptional() @IsInt() @Min(0) ticketIndex?: number;
  @IsOptional() @IsIn(["iris", "echo"]) seat?: Seat;
  @IsOptional() @IsIn([0, 1]) bit?: number;
}

export type DrawRecord = {
  totalTickets: number;
  ticketIndex: number;
  policyIndex: number;
  intervals: {
    policyIndex: number;
    start: number;
    end: number;
    tickets: number;
  }[];
  assignedPolicy: Policy;
  certificateValue: string;
  testMode: boolean;
};

export type State = {
  phase: string;
  version: number;
  world: string;
  channel: string;
  mode: "rehearsal" | "official";
  draw?: DrawRecord;
  trace: Frame[];
  pending: Partial<Frame>;
};

export function opening(): State {
  return {
    phase: "Asleep",
    version: 0,
    world: "",
    channel: "silent",
    mode: "rehearsal",
    trace: [],
    pending: {},
  };
}

function createDrawRecord(
  channel: string,
  currentAtlas: Atlas,
  explicitTicket?: number,
): DrawRecord {
  const cert = optimiseLottery(channel, currentAtlas);
  if (!cert.feasible || cert.support.length === 0) {
    throw new ConflictException("No safe lottery for official dive");
  }
  const totalTickets = Number(cert.totalTickets);
  const testMode = explicitTicket !== undefined;
  const ticketIndex = testMode ? explicitTicket! : randomInt(0, totalTickets);
  if (
    !Number.isInteger(ticketIndex) ||
    ticketIndex < 0 ||
    ticketIndex >= totalTickets
  ) {
    throw new BadRequestException(
      `ticketIndex must be in 0..${totalTickets - 1}`,
    );
  }

  let cursor = 0;
  let policyIndex = 0;
  const intervals = cert.support.map((entry, idx) => {
    const tickets = Number(entry.tickets);
    const start = cursor;
    const end = cursor + tickets;
    cursor = end;
    if (ticketIndex >= start && ticketIndex < end) {
      policyIndex = idx;
    }
    return { policyIndex: idx, start, end, tickets };
  });

  return {
    totalTickets,
    ticketIndex,
    policyIndex,
    intervals,
    assignedPolicy: cert.support[policyIndex].policy,
    certificateValue: cert.value,
    testMode,
  };
}

export function decide(
  before: State,
  c: Command,
  actor: string,
  currentAtlas: Atlas = atlas,
) {
  if (actor !== (c.action === "choose" ? c.seat : "keeper"))
    throw new ForbiddenException();

  const s = structuredClone(before);

  if (c.action === "open") {
    if (c.version !== before.version)
      throw new ConflictException("Snapshot changed");
    if (s.phase !== "Asleep")
      throw new ConflictException("Unavailable decision");
    const w = currentAtlas.worlds.find((x) => x.id === c.world);
    if (!w) throw new BadRequestException("Unknown world");
    s.world = w.id;
    s.channel = c.channel ?? "silent";
    s.mode = c.mode ?? "rehearsal";
    if (s.mode === "official") {
      s.draw = createDrawRecord(s.channel, currentAtlas, c.ticketIndex);
    }
    s.phase = "Dreaming";
  } else if (c.action === "choose") {
    if (s.phase !== "Dreaming")
      throw new ConflictException("Unavailable decision");
    const expectedBeat = s.trace.length + 1;
    if (c.beat !== expectedBeat) throw new ConflictException("Beat changed");
    if (!c.seat || c.bit === undefined || s.pending[c.seat] !== undefined)
      throw new ConflictException("Seat unavailable");

    if (s.mode === "official" && s.draw) {
      const w = currentAtlas.worlds.find((x) => x.id === s.world)!;
      const k = cue(w, c.seat, s.trace, s.channel, currentAtlas).key;
      const prescribed = s.draw.assignedPolicy[k];
      if (prescribed !== undefined && c.bit !== prescribed) {
        throw new ConflictException("Action violates pinned official policy");
      }
    }

    s.pending[c.seat] = c.bit;
    if (s.pending.iris !== undefined && s.pending.echo !== undefined) {
      s.trace.push(s.pending as Frame);
      s.pending = {};
      if (s.trace.length === currentAtlas.weights.length) s.phase = "Awake";
    }
  } else if (c.action === "publish") {
    if (c.version !== before.version)
      throw new ConflictException("Snapshot changed");
    if (s.phase !== "Awake")
      throw new ConflictException("Unavailable decision");
    s.phase = "Published";
  } else {
    throw new ConflictException("Unavailable decision");
  }

  s.version++;
  return s;
}

export function view(s: State, currentAtlas: Atlas = atlas) {
  return { ...s, title: currentAtlas.title };
}

function seatTable(policy: Policy, seat: Seat): Policy {
  const out: Policy = {};
  const prefix = seat + "/";
  for (const [k, v] of Object.entries(policy)) {
    if (k.startsWith(prefix)) out[k] = v;
  }
  return out;
}

export function project(s: State, actor: string, currentAtlas: Atlas = atlas) {
  const w = currentAtlas.worlds.find((x) => x.id === s.world);
  if (!w) {
    return {
      phase: s.phase,
      title: currentAtlas.title,
      ...(actor === "keeper" ? { version: s.version } : {}),
    };
  }
  if (actor === "keeper" || s.phase === "Published") {
    return {
      ...view(s, currentAtlas),
      result: score(w, s.trace, currentAtlas),
    };
  }
  const seat = actor as Seat;
  const signal = cue(w, seat, s.trace, s.channel, currentAtlas);
  const officialFields =
    s.mode === "official" && s.draw
      ? {
          ownTable: seatTable(s.draw.assignedPolicy, seat),
          prescribed: s.draw.assignedPolicy[signal.key],
        }
      : {};
  return {
    phase: s.phase,
    channel: s.channel,
    mode: s.mode || "rehearsal",
    title: currentAtlas.title,
    beat: s.phase === "Awake" ? s.trace.length : s.trace.length + 1,
    submitted: s.pending[seat] !== undefined,
    signal,
    ...officialFields,
  };
}
