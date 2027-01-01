# ADR-001: Replace synchronize/schema.sql with TypeORM Migrations

- **Status**: Accepted
- **Context**: The starter used `synchronize: !url` for SQL.js and `ops/schema.sql` for PostgreSQL, with no foreign keys on `margin_note`, `dispatch`, or `bulletin`, and no migration history.
- **Decision**: Disable `synchronize` (`synchronize: false`) across both SQL.js and PostgreSQL, enable `PRAGMA foreign_keys = ON` on SQL.js, and manage all tables, foreign keys (`ON DELETE CASCADE`), `UNIQUE`, `CHECK`, and `INDEX` constraints via TypeORM migrations (`src/migrations/1700000000000-InitialSchema.ts`, `1700000000001-CorrectionsAndJobs.ts`).
- **Consequences**: Both local SQL.js and PostgreSQL share identical schema evolution and referential integrity.
