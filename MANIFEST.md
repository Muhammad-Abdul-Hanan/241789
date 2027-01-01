# Release Manifest

- **Student Roll Number**: 241789
- **Course**: CS-301L Full Stack Web Development Lab
- **Baseline Commit**: `b44d52e` (untouched Lucid starter)
- **Verification**: `npm run check && npm run build && npm test` (29/29 tests passing)
- **Key Artifacts**:
  - Domain & Services: `src/logic.ts`, `src/atlas.ts`, `src/lottery.ts`, `src/dive.ts`, `src/corrections.ts`, `src/mail.ts`, `src/store.ts`, `src/worker.ts`, `src/main.ts`
  - Migrations: `src/migrations/1700000000000-InitialSchema.ts`, `src/migrations/1700000000001-CorrectionsAndJobs.ts`
  - Frontend: `web/main.jsx`, `web/queue.js`, `web/style.css`, `web/index.html`
  - Independent Checkers & Tools: `scripts/checker.cjs`, `scripts/linearizability.cjs`, `scripts/reconcile.cjs`, `scripts/diff_atlas.cjs`, `scripts/counterexample.cjs`, `scripts/lab.cjs`
  - Contracts & Docs: `docs/openapi.yaml`, `docs/projection-contract.json`, `docs/LEGEND.md`, `docs/REPORT.md`, `docs/decisions/ADR-001-typeorm-migrations.md`, `docs/decisions/ADR-002-beat-concurrency.md`, `docs/decisions/ADR-003-exact-rational-simplex.md`, `docs/part-d/prediction-template.md`, `docs/part-d/incident-runbook.md`, `REQUIREMENTS.md`
  - Tests: `tests/dream.test.cjs`, `tests/defects.test.cjs`, `tests/part_a.test.cjs`, `tests/part_b.test.cjs`, `tests/part_c.test.cjs`, `tests/part_d.test.cjs`

- **Evidence**: `evidence/` (test summary, lottery certificates, checker results)
