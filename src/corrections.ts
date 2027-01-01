import { Entity, Column, PrimaryColumn, PrimaryGeneratedColumn } from "typeorm";
import { Atlas, Frame, World } from "./logic";

@Entity("correction")
export class Correction {
  @PrimaryGeneratedColumn() seq!: number;
  @Column({ name: "atlas_revision" }) atlasRevision!: string;
  @Column() world!: string;
  @Column({ name: "from_beat" }) fromBeat!: number;
  @Column({ name: "to_beat" }) toBeat!: number;
  @Column("simple-json") tiles!: string[];
  @Column() author!: string;
  @Column() reason!: string;
  @Column({ name: "created_at" }) createdAt!: string;
}

@Entity("opt_job")
export class OptJob {
  @PrimaryColumn() id!: string;
  @Column({ name: "atlas_revision" }) atlasRevision!: string;
  @Column() channel!: string;
  @Column({ name: "search_order" }) searchOrder!: string;
  @Column() status!: string; // running | paused | cancelled | completed
  @Column({ name: "fencing_token", default: 1 }) fencingToken!: number;
  @Column("simple-json", { nullable: true }) checkpoint!: Record<
    string,
    unknown
  > | null;
  @Column({ name: "updated_at" }) updatedAt!: string;
}

@Entity("revoked_token")
export class RevokedToken {
  @PrimaryColumn() jti!: string;
  @Column({ name: "expires_at" }) expiresAt!: string;
}

export type EffectiveTileInfo = {
  beat: number;
  tile: string;
  sourceSeq: number;
  sourceInterval: string;
};

export function resolveEffectiveTiles(
  w: World,
  corrections: Correction[],
  atSeq: number,
): EffectiveTileInfo[] {
  const ordered = corrections
    .filter((c) => c.world === w.id && c.seq <= atSeq)
    .sort((a, b) => a.seq - b.seq);

  return w.tiles.map((origTile, idx) => {
    const beat = idx + 1;
    let tile = origTile;
    let sourceSeq = 0;
    let sourceInterval = "original";
    for (const c of ordered) {
      if (beat >= c.fromBeat && beat < c.toBeat) {
        tile = c.tiles[beat - c.fromBeat];
        sourceSeq = c.seq;
        sourceInterval = `[${c.fromBeat},${c.toBeat})@${c.seq}`;
      }
    }
    return { beat, tile, sourceSeq, sourceInterval };
  });
}

export function reinterpretTrace(
  currentAtlas: Atlas,
  w: World,
  trace: Frame[],
  corrections: Correction[],
  atSeq: number,
) {
  const eff = resolveEffectiveTiles(w, corrections, atSeq);
  let total = 0;
  let lastMiss = false;
  let broken = false;
  let fractureBeat: number | null = null;
  let fractureReason: string | null = null;

  const log = trace.map(({ iris, echo }, i) => {
    const pos = iris * 2 + echo;
    const tileInfo = eff[i];
    const tile = tileInfo.tile[pos];
    let reason: string | null = null;
    if (!broken) {
      if (tile === "X") {
        broken = true;
        fractureBeat = i + 1;
        fractureReason = "Tile X encountered";
        reason = fractureReason;
      } else if (tile === "-" && lastMiss) {
        broken = true;
        fractureBeat = i + 1;
        fractureReason = "Two consecutive misses (-)";
        reason = fractureReason;
      }
    }
    lastMiss = tile === "-";
    const points = tile === "+" ? currentAtlas.weights[i] : 0;
    total += points;
    return {
      beat: i + 1,
      originalPair: { iris, echo },
      pos,
      effectiveTile: tile,
      tileRow: tileInfo.tile,
      sourceSeq: tileInfo.sourceSeq,
      sourceInterval: tileInfo.sourceInterval,
      points,
      cumulativeScore: total,
      broken,
      reason,
    };
  });

  return {
    sequence: atSeq,
    world: w.id,
    total,
    eligibleScore: broken ? null : total,
    diagnosticPoints: total,
    broken,
    fractureBeat,
    fractureReason,
    log,
  };
}

export function applyCorrectionsToAtlas(
  currentAtlas: Atlas,
  corrections: Correction[],
  atSeq: number,
): Atlas {
  return {
    ...currentAtlas,
    worlds: currentAtlas.worlds.map((w) => ({
      ...w,
      tiles: resolveEffectiveTiles(w, corrections, atSeq).map((t) => t.tile),
    })),
  };
}
