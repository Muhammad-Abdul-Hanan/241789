import { MigrationInterface, QueryRunner } from "typeorm";

export class CorrectionsAndJobs1700000000001 implements MigrationInterface {
  name = "CorrectionsAndJobs1700000000001";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === "postgres";
    const seqCol = isPg
      ? "seq SERIAL PRIMARY KEY"
      : "seq INTEGER PRIMARY KEY AUTOINCREMENT";

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS correction (
        ${seqCol},
        atlas_revision varchar NOT NULL,
        world varchar NOT NULL,
        from_beat integer NOT NULL CHECK (from_beat >= 1),
        to_beat integer NOT NULL CHECK (to_beat > from_beat),
        tiles text NOT NULL,
        author varchar NOT NULL,
        reason varchar NOT NULL,
        created_at varchar NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_correction_world_seq ON correction (world, seq)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS opt_job (
        id varchar PRIMARY KEY,
        atlas_revision varchar NOT NULL,
        channel varchar NOT NULL,
        search_order varchar NOT NULL,
        status varchar NOT NULL,
        fencing_token integer NOT NULL DEFAULT 1 CHECK (fencing_token >= 1),
        checkpoint text,
        updated_at varchar NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS revoked_token (
        jti varchar PRIMARY KEY,
        expires_at varchar NOT NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_decision_dive_version ON decision (dive, version)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP INDEX IF EXISTS idx_decision_dive_version");
    await queryRunner.query("DROP TABLE IF EXISTS revoked_token");
    await queryRunner.query("DROP TABLE IF EXISTS opt_job");
    await queryRunner.query("DROP INDEX IF EXISTS idx_correction_world_seq");
    await queryRunner.query("DROP TABLE IF EXISTS correction");
  }
}
