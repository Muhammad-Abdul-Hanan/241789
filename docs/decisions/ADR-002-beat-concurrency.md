# ADR-002: Beat-Based Concurrency Reference for Guide Choices

- **Status**: Accepted
- **Context**: The starter `Command` required `version` for `choose`, causing the second guide in a beat to receive `409 Conflict` and infer that the partner had already submitted.
- **Decision**: Guides submit `choose` with a stable `beat` (`1..H`) concurrency reference rather than the mutable journal `version`. Keeper `open` and `publish` continue to use `version`. Guide projections (`project()`) and SSE (`feed()`) omit `version` and partner pending status before `Published`.
- **Consequences**: Both guides can submit concurrently for the same beat without leaking timing/submission order. Legacy callers passing `version` for `choose` must migrate to `beat` (documented in `docs/openapi.yaml` and `ops/Lucid.postman_collection.json`).
