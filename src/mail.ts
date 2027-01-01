import { Entity, PrimaryColumn, Column } from "typeorm";
import {
  IsIn,
  IsString,
  Min,
  IsInt,
  Length,
  Matches,
  IsArray,
  ArrayMaxSize,
} from "class-validator";

export class Note {
  @Matches(/^[a-zA-Z0-9_-]{1,64}$/) tag!: string;
  @IsInt() @Min(1) version!: number;
  @IsString() @Length(1, 90) text!: string;
  @IsIn(["add", "remove"]) op!: string;
  @IsArray() @ArrayMaxSize(256) @IsString({ each: true }) seen!: string[];
}

@Entity()
export class MarginNote {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() actor!: string;
  @Column("simple-json") payload!: Note;
}

@Entity()
export class Dispatch {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() version!: number;
  @Column({ default: false }) sent!: boolean;
  @Column({ default: 0 }) attempts!: number;
  @Column({ default: false }) quarantined!: boolean;
}

@Entity()
export class Bulletin {
  @PrimaryColumn() uid!: string;
  @Column() dive!: string;
  @Column() version!: number;
  @Column("simple-json") summary!: object;
}

export type NoteWithActor = Note & { actor?: string };

/**
 * Observed-Remove Set (OR-Set) visibility:
 * - Additions are keyed by their unique `tag`.
 * - Removals name observed add `tag`s in `seen`.
 * - Merging is union of adds and union of removed tags (order-independent).
 * - An addition survives iff its `tag` is not in the union of removed tags.
 */
export function visible(notes: NoteWithActor[]): NoteWithActor[] {
  const adds = new Map<string, NoteWithActor>();
  const removed = new Set<string>();
  for (const note of notes) {
    if (note.op === "add") {
      if (!adds.has(note.tag)) {
        adds.set(note.tag, { ...note, text: note.text.trim() });
      }
    } else if (note.op === "remove") {
      for (const t of note.seen) removed.add(t);
    }
  }
  const surviving: NoteWithActor[] = [];
  for (const [tag, note] of adds.entries()) {
    if (!removed.has(tag)) surviving.push(note);
  }
  return surviving;
}
