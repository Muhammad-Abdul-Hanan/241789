# ADR-003: Exact BigInt Rational Simplex with Pareto Pruning

- **Status**: Accepted
- **Context**: `mix()` in the starter used floating-point division, did not reject unsafe policies, and did not optimise the shared lottery or compute dual certificates.
- **Decision**: Implement `Rational` (`bigint` numerator/denominator, GCD-reduced) and a primal-feasible Exact Rational Simplex solver (`solveExactGame` in `src/lottery.ts`), preceded by Pareto-dominance filtering (`paretoFilter`) to keep the simplex matrix compact. Extract the exact dual distribution `q` directly from the final tableau's surplus reduced costs.
- **Consequences**: Guarantees zero rounding error in probabilities, integer ticket counts, and primal/dual equality, verified independently in a separate process by `scripts/checker.cjs`.
