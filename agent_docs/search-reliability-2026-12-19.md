# Thirty-day search reliability candidate — 19 December 2026

Status: draft PR preparation; no production deployment, DDL or historical index
backfill is performed by this change. The acceptance criterion is successful,
correct search results before latency comparisons. Raising a timeout alone does
not meet it.

## Baseline and scope

This branch starts at merged `stg` commit `baed3e38` and preserves recovered
production baseline `3f4664e5` and custom.82. Production runs
`2.38.0-custom.82-ordered-search-0e2d4b35`, digest
`sha256:2b31716671f12bc383e4137073abcb8087ab1dee1bfc10365ca76b9d09ec5e21`.
[The earlier candidate report](search-performance-2026-12-19.md) records its
predeployment work; statements there about deployment and schema scope describe
that earlier task, not this newly approved additive-index candidate.

Coverage: MCP search, external search API, shared Lucene IP translation used by
the browser, production Helm deadline/image configuration, and additive indexes
for all eight tables behind `prod_logs.fluentLogs_Unified_view`. Existing browser
team timeouts, aggregate/raw-SQL tool budgets, memory/scan limits, permissions,
retention and autoscaling are preserved. Staging deployment is a later owner
acceptance decision. Source targets `stg`; production Helm targets `main`.

## Production evidence and comparison

The fixed window is `[2026-11-19T00:00:00Z, 2026-12-19T00:00:00Z)`. HyperDX
requests select `timestamp, deployment_name, log_level, log`, newest first, up to
50 results. Earlier GCP observations returned full records from
`highlevel-backend`; ingestion populations and record equality are not reconciled.
Times are observed wall times, not percentiles. No timed-out run is a zero count.

| Search | Deployed HyperDX MCP, earlier 3 attempts | Earlier GCP successful attempts / latency | Deployed HyperDX follow-up | Candidate production result |
| --- | --- | --- | --- | --- |
| Free-text literal IP | 0/3; about 31 s timeout | 1/3; 3.62 s | Public API 504 at 120.758 s; bypassing ingress still timed out at 300.002 s | Not tested; indexes not deployed |
| Structured client IP | 0/3; about 31 s timeout | 2/3; 10.834 s median of successes | Public API 504 at 120.867 s; bypassing ingress still timed out at 300.002 s | Not tested; indexes not deployed |
| Service + exact webhook message | 0/3; errors | 3/3; 2.623 s median | Public API returned 50 rows in 22.852 s with explicit newest-first order; another attempt timed out at 120.661 s | Not tested |

MCP had a fixed 30-second query budget. The public ingress had a 120-second read
deadline. External API work could continue without a matching end-to-end budget
or disconnect cancellation. Bypassing ingress did not make either sparse IP
query finish within five minutes, so those boundaries are only part of the issue.
Query-log visibility is replica-local; it did not establish complete correlation
for the timed-out parameterized requests. No unsupported read-byte attribution is
made to those attempts.

## Application safeguards

- MCP search and external search use an operator budget of 300 seconds by
  default, capped by any smaller positive source execution limit. Metadata
  rendering and execution race the deadline; a stalled promise cannot hold the
  request open indefinitely. Other MCP query tools retain their existing budget.
- SDK cancellation and HTTP disconnects reach the owned ClickHouse client.
  Completed metadata can be shared, while pending reads are isolated so cancelling
  one search cannot fail another search's metadata request.
- Explicit partial-result overflow modes are rejected. Deadline and cancellation
  failures are errors, not successful empty results. Optional denoise sampling
  has its own bounded wait and preserves completed raw results on sampling failure.
- Literal IPv4/IPv6 searches use `lowerUTF8(raw_log) LIKE ...` only when metadata
  confirms the compatible ngram index on every static UNION branch. The existing
  literal-check fallback remains when coverage is absent or text indexes are
  disabled. Word/path searches keep their existing behavior.

## Index investigation

The eight physical tables already have word-token indexes on `lower(raw_log)`.
These are insufficient to make the observed literal-IP queries finish. The
candidate adds a separate `lowerUTF8(raw_log)` ngram index rather than duplicating
the existing word index. The native text index's large reported granularity is
normal and was not treated as a configuration defect.

The first isolated Map-index proposals did not prune data. ClickHouse 26.6
rewrites Map lookups to subcolumn access; an index on the original Map lookup can
miss the executed expression. Both the failed proposals and the final verified
expression must be considered when reviewing the paired migration. No production
setting is changed to disable that optimizer.

The corrected migration adds bloom filters on
`getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip')` and
`getSubcolumn(json_payload, 'key_message')`. In the eight-branch synthetic fixture,
both equality searches preserved all 16 results and reduced reads from 200,048
to 65,560 rows. The absent-IP case read zero rows after indexing. Missing keys,
negation and duplicate Map keys preserved results. The fixture used the actual
output aliases, half-open time bounds and newest-first 50-row limit, but only
16 records matched. Direct-table ordered queries did not select these Map indexes;
the evidence applies to the unified-view shape and equality filters only.

The separate ngram fixture preserved eight IP matches while reducing reads from
200,000 to 65,536 rows (67,400,096 to 22,675,488 bytes). These small fixtures prove
predicate compatibility and pruning, not production speed or storage overhead.

## Verification and release conditions

Existing parser, metadata, view and query-rendering checks passed (790 tests,
55 snapshots). API search/tracing checks and client cancellation/cache checks
also passed. API production type-checking and the shared production build passed.
Focused additions cover concrete cancellation/deadline and IP
correctness failures in existing suites; no new tracked test suite was created.
Full production build, final independent review and compiled-image evidence are
recorded below when available. Local fixtures are not production-scale evidence.

The isolated rehearsal uses ClickHouse 26.6.8.7; production is 26.6.1.2759. Exact
production-patch EXPLAIN and correctness checks remain an operator gate before
DDL. Cloud Build now uses staging `us-east1` and the existing
`gs://highlevel-staging_cloudbuild/logs` bucket. The initial default log bucket
was rejected by VPC Service Controls; using the existing approved bucket resolved
submission without changing policy. Fixture build
`9558a7c3-4ea2-4267-af89-9228801ad369` succeeded; it records the initial experiment,
not proof of the subsequently corrected Map indexes.

After owner merges and separately authorizes database execution, verify all eight
index definitions, measure storage/build overhead on a representative partition,
and approve bounded historical materialization before claiming old logs benefit.
Adding an index only covers new parts until existing parts are materialized.
Do not launch a whole-retention backfill automatically. After deployment and
coverage verification, repeat all three searches at least three times, plus absent
terms, pagination and cancellation. Reconcile record identities/counts over a
bounded range with GCP before making completeness or speed claims. Verify browser
responsiveness and the actual client timeout, not just direct API calls.

Application rollback is the existing custom.82 image and prior timeout values
through the release process. Additive indexes may remain during application
rollback; their removal or an active backfill cancellation needs a separate
approved operational action. No records, columns or existing indexes are removed.
