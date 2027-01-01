import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1700000000000 implements MigrationInterface {
  name = "InitialSchema1700000000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === "postgres";
    const seqCol = isPg
      ? "seq SERIAL PRIMARY KEY"
      : "seq INTEGER PRIMARY KEY AUTOINCREMENT";

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS dive (
        id varchar PRIMARY KEY,
        state text NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS decision (
        ${seqCol},
        dive varchar NOT NULL REFERENCES dive(id) ON DELETE CASCADE,
        version integer NOT NULL CHECK (version >= 1),
        actor varchar NOT NULL,
        key varchar NOT NULL,
        command text NOT NULL,
        snapshot text NOT NULL,
        "at" varchar NOT NULL,
        UNIQUE(dive, version),
        UNIQUE(dive, key)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS margin_note (
        uid varchar PRIMARY KEY,
        dive varchar NOT NULL REFERENCES dive(id) ON DELETE CASCADE,
        actor varchar NOT NULL,
        payload text NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS dispatch (
        uid varchar PRIMARY KEY,
        dive varchar NOT NULL REFERENCES dive(id) ON DELETE CASCADE,
        version integer NOT NULL CHECK (version >= 1),
        sent boolean NOT NULL DEFAULT false,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        quarantined boolean NOT NULL DEFAULT false
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS bulletin (
        uid varchar PRIMARY KEY,
        dive varchar NOT NULL REFERENCES dive(id) ON DELETE CASCADE,
        version integer NOT NULL CHECK (version >= 1),
        summary text NOT NULL
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE IF EXISTS bulletin");
    await queryRunner.query("DROP TABLE IF EXISTS dispatch");
    await queryRunner.query("DROP TABLE IF EXISTS margin_note");
    await queryRunner.query("DROP TABLE IF EXISTS decision");
    await queryRunner.query("DROP TABLE IF EXISTS dive");
  }
}
