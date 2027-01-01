# Part D5: Interrupted Performance Incident Runbook

## 1. Symptom
A guide submits a choice (or keeper opens/publishes), and the client times out or receives a connection reset without a response; or a worker stops producing `Bulletin` projections.

## 2. Two Competing Hypotheses
- **Hypothesis A (Lost Reply / Committed)**: The transaction committed in PostgreSQL (`Dive` + `Decision` + `Dispatch` outbox), and the response was lost in transit.
- **Hypothesis B (Never Arrived / Rolled Back)**: The request never reached the transaction or rolled back before commit.

## 3. Distinguishing Measurement
1. Query `GET /api/dive/:id` as the affected seat:
   - If `submitted: true` (or `beat` advanced), Hypothesis A holds.
   - If `submitted: false` on the same `beat`, Hypothesis B holds.
2. Retry the exact same `POST /api/dive/:id` with the **same `key`** and validated meaning:
   - Hypothesis A returns the **original receipt** idempotently (`201`) without altering state.
   - Hypothesis B executes the choice once and commits.

## 4. Recovery Without Resubmitting Accepted Choices
- **Client**: Restore the pending command from IndexedDB (`web/queue.js`) using the original `key` and send once.
- **Worker / Stream**: Run `node scripts/reconcile.cjs` to rebuild any missing `Bulletin` rows from durable `Decision` records, and let `worker.ts` `XAUTOCLAIM` reclaim idle pending stream entries.
