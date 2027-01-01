# Implemented Requirements

| ID | Status | File(s) | Test | Evidence |
|---|---|---|---|---|
| S1-D1 | DONE | `src/logic.ts` | `tests/defects.test.cjs` | Score vector kept in ascending world-ID order |
| S1-D2 | DONE | `src/logic.ts` | `tests/defects.test.cjs` | Floor, sum, canonical table tie-break; "No safe policy" |
| S1-D3 | DONE | `src/logic.ts`, `src/lottery.ts` | `tests/defects.test.cjs`, `tests/part_a.test.cjs` | Rejects unsafe policies; exact BigInt rationals + Simplex |
| S1-D4 | DONE | `src/dive.ts` | `tests/defects.test.cjs` | Guides use `beat` concurrency reference |
| S1-D5 | DONE | `src/store.ts` | `tests/defects.test.cjs` | Cache key includes version `cut` |
| S1-D6 | DONE | `src/store.ts` | `tests/defects.test.cjs` | Full meaning compared; returns original receipt; 409 on diff |
| S1-D7 | DONE | `src/dive.ts`, `src/main.ts` | `tests/defects.test.cjs` | Guide projections and SSE omit `version` and partner pending |
| S1-D8 | DONE | `src/mail.ts` | `tests/defects.test.cjs` | OR-Set `visible()` using add tags and `seen` |
| S1-D9 | DONE | `src/main.ts` | `tests/defects.test.cjs` | Notes rejected before `Published` (409) and invalid frame (400) |
| S1-D10 | DONE | `src/worker.ts` | `tests/defects.test.cjs` | `XAUTOCLAIM` reclaim, retry counter, DLQ quarantine |
| S1-D11 | DONE | `src/migrations/*.ts`, `src/store.ts` | `tests/defects.test.cjs` | TypeORM migrations with FKs, `UNIQUE`, `CHECK` |
| S1-D12 | DONE | `src/main.ts` | `tests/defects.test.cjs` | `RequestLoggingMiddleware` via `NestModule` |
| A1-A2 | DONE | `src/atlas.ts`, `src/main.ts` | `tests/part_a.test.cjs` | Validation, canonical JSON, SHA-256 revision, upload |
| A3-A9 | DONE | `src/logic.ts`, `src/atlas.ts`, `docs/LEGEND.md` | `tests/part_a.test.cjs` | Scoring, fracture, seeded generator, legend |
| A10-A16 | DONE | `src/logic.ts`, `src/atlas.ts` | `tests/part_a.test.cjs` | Keeper advantage, brute-force, infomap, disputed decision |
| A17-A24 | DONE | `src/lottery.ts`, `scripts/checker.cjs` | `tests/part_a.test.cjs` | Exact BigInt Simplex, dual `q`, underwater, independent checker |
| B1-B6 | DONE | `src/dive.ts`, `src/main.ts` | `tests/part_b.test.cjs` | Official mode, `crypto.randomInt` / `ticketIndex`, draw register |
| B7-B8 | PARTIAL | `web/main.jsx`, `web/style.css` | `npm run build` | See `evidence/screenshots/` |
| B9-B15 | DONE | `docs/projection-contract.json`, `web/queue.js` | `tests/part_b.test.cjs` | Paired isolation tests, contract validation, OR-set, reconnect |
| C1-C3 | DONE | `docs/openapi.yaml`, `ops/Lucid.postman_collection.json`, `src/store.ts` | `tests/part_c.test.cjs` | OpenAPI, Postman, TypeORM migrations & transaction lock |
| C4-C5 | DONE | `scripts/linearizability.cjs` | `tests/part_c.test.cjs` | Independent linearizability checker + Exhibit C1 race |
| C6-C7,C10-C11 | DONE | `src/corrections.ts`, `src/main.ts` | `tests/part_c.test.cjs` | Bitemporal `[from, to)` corrections, reinterpretation |
| C8-C9 | DONE | `src/worker.ts`, `scripts/reconcile.cjs`, `src/main.ts` | `tests/defects.test.cjs`, `tests/part_c.test.cjs` | Outbox/stream worker, reconcile, job fencing tokens |
| C12-C15 | PARTIAL | `compose.yaml`, `src/store.ts`, `src/main.ts` | `tests/part_c.test.cjs` | Authentication, revocation and cache key |
| C18 | PARTIAL | `.github/workflows/release.yml` | - | Release workflow |
| D1-D5 | DONE | `scripts/diff_atlas.cjs`, `scripts/counterexample.cjs`, `docs/part-d/*` | `tests/part_d.test.cjs` | Prediction template, diff tool, minimal counterexample, runbook |
| E1 | PARTIAL | `docs/decisions/` | - | 3 ADRs; board, reviews and AI log not complete |
| E2 | PARTIAL | `tests/` | `npm test` | 29 automated tests pass |
| E3 | PARTIAL | `tests/defects.test.cjs` | `npm test` | Regression checks for starter defects |
| F | PARTIAL | `README.md`, `docs/REPORT.pdf` | - | Setup guide, report, evidence |
