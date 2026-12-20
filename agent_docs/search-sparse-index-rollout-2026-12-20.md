# Sparse search index implementation

The owner selected the measured sparse-gram hybrid on 20 December 2026.
The goal remains correct, completed 30-day searches through production HyperDX.
The one-minute experiment completed 54/54 MCP searches, with matching events:
literal IP 13.535 → 1.447 seconds (GCP 2.017), structured IP 1.653 → 1.392
(GCP 1.914), webhook 5.445 → 4.621 (GCP 1.731). These six-run medians concern
6,777,300 real logs from one cluster, not full production acceptance.

## Implementation contract

- Start at merged `stg` revision `a9998b33684053ce0fe3fe104eb4e60768378e08`.
- Recognize exactly `text(tokenizer=sparseGrams(3,5,4))` alongside the existing
  four-gram index in literal-IP serialization and inherited view metadata.
- Preserve the full `lowerUTF8(raw_log) LIKE` predicate, negation, disabled-index
  preference, column lineage and requirement for matching indexes on every
  underlying branch. Do not turn substring matching into unordered token matching.
- Add a separately named sparse index and two Map-expression Bloom filters.
  Preserve the old canary and definitions. The old subcolumn-expression SQL is
  historical and must not be run for this rollout.
- Keep operational SQL outside images and Helm. Prepare the application PR to
  `stg` and the production Helm image PR to `main`; owner merges precede deployment.
  No permission to merge is inferred. Staging still requires later acceptance.

## Sequence and acceptance

1. Reproduce missing sparse-index recognition using the existing two checks.
   Add the exact tokenizer contract, run those checks and the existing relevant
   suites, compile, and exercise generated SQL against the retained real cohort.
2. Build an immutable image through the existing Jenkins route, verify it and
   prepare the paired production Helm PR. Deploy after owner merges.
3. Verify production source revision, fresh metadata and generated SQL before
   adding any live index. A partial rollout must not be represented as all-eight
   view coverage. Use direct-source canary verification until every branch qualifies.
4. Proposed first live target: `prod_logs.fluentLogsBetaCluster`, closed partition
   `2026-12-18` (inventory: 4,506,303 rows / 432,873,637 active bytes). Re-inventory
   immediately before DDL. First materialize one index on this partition only.
   This low-volume source tests operational behavior, not large-source performance.
5. Before ADD, preserve existing per-table merge exclusions and append only new
   index names. ADD affects new inserts even with historical merge exclusions.
   Establish baseline insertion errors, ingestion-lag SLO, normal search latency,
   service CPU/memory and merge queue for at least one comparable observation
   window. Missing visibility is a stop, not a green check.
6. Proposed first-canary additional occupancy allowance: 5 GiB including index,
   ongoing inserts and temporary work, with 25% reserve. Stop new submissions at
   75% consumed/projected allowance, any new write errors, breached ingestion SLO,
   CPU above 80% for 10 minutes, memory above 80% for 10 minutes, mutation failure,
   growing merge backlog for 10 minutes, or normal-query p95 exceeding twice the
   frozen baseline for 10 minutes. Managed storage headroom and the actual lag SLO
   must be recorded before execution; these numbers are not evidence they exist.
   Observe at least one hour of ingestion/merge behavior before expansion.
7. Require stable pre/post result counts and fingerprints, actual index pruning,
   measured index bytes and healthy insertion/search behavior. Expand one index,
   partition and source at a time. A larger partition needs a measured allowance;
   the earlier 100 GiB isolated-trial cap does not authorize multi-TB backfills.
8. Complete all-eight coverage and repeat the original 30-day comparison through
   public UI, MCP and API, including full rows, pagination, negative/common terms
   and concurrency. Preserve failures and compare identical scopes.

No automatic DROP, KILL, retention change, old-index removal or cleanup is
authorized. Stop submitting work on pressure; a running mutation may continue.
Any cancellation/removal requires disclosure of the exact target and approval.
Original log values remain untouched. Incurred charges cannot be reversed.

## Evidence status

Local source checks: the sparse cases first reproduced three failures in the
existing parser/metadata checks. The narrow admission change exposed an index-order
hazard during independent review; two mixed-order cases reproduced that failure.
Sparse indexes are now excluded from ordinary word-token selection while remaining
available to the dedicated literal-IP path. Both index orders, Auto/Enabled modes,
phrase, negation, wildcard and path matching pass. The two relevant existing suites
pass 589 checks and one snapshot. Common-utils JavaScript/declaration builds pass;
changed-file lint has zero errors and 24 warnings in unchanged expressions.

An independently rerun compiled smoke also passes sparse-only/no-index fallback
parity, IPv4/IPv6 including short `::1`, negation, disabled preference and exact
Map predicates. This smoke is disposable app-local evidence, not a new tracked
test suite. Static migration checks find exactly three additive definitions for
each of the eight targets, with operational SQL excluded by `.dockerignore`.

Implementation, image publication, production deployment and live canary are
separate gates. The earlier matched benchmark is not proof of any of those gates.
Raw query results remain private in ignored app-local evidence. The canonical
index-options report and prior failed profiles remain preserved in the existing
`search-index-rollout-20261220` worktree. No speculative projection, new search
service, timeout increase or unrelated feature is part of this implementation.
