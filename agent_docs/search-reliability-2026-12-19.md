# Thirty-day search reliability candidate — 19 December 2026

Status: draft PRs; verified image published to both registries and production Helm
image updated; no production deployment, DDL or historical index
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
expression must be considered when reviewing the operational SQL. No production
setting is changed to disable that optimizer.

The one-time index SQL is versioned separately in
[`operations/clickhouse/one-off/20261219-add-search-indexes.sql`](../operations/clickhouse/one-off/20261219-add-search-indexes.sql).
It is not part of the Helm repository, a Helm hook or an application-startup
migration. The root `.dockerignore` excludes this directory from image build
contexts; production Dockerfile copy paths do not include it. The SQL remains
manual and requires separate production execution/backfill authorization.
The relocation preserved the SQL SHA-256 recorded below. A minimal local Docker
build using this exact `.dockerignore` and `COPY .` included an ordinary sentinel
file and excluded the operational SQL. This verifies the build-context rule;
it does not replace the full production-image checks, which subsequently passed
through Jenkins on 20 December.

The corrected SQL adds bloom filters on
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
55 snapshots). API search/tracing checks (172) and client cancellation/cache
checks (30) also passed. API production type-checking and the shared production build passed.
Focused additions cover concrete cancellation/deadline and IP
correctness failures in existing suites; no new tracked test suite was created.
Independent review found and verified fixes for stalled metadata waits, shared
pending-read cancellation, post-close dispatch and non-throwing sort overflow.
No findings remained in the final focused source/migration review. Local fixtures
are not production-scale evidence. Broad common-utils type checking still has
the six pre-existing metadata-test diagnostics recorded by the earlier candidate;
it is not reported as passing. The frontend/image build and compiled-image checks
subsequently passed through Jenkins on 20 December, as recorded below. Production
search acceptance remains pending.

The isolated rehearsal uses ClickHouse 26.6.8.7; production is 26.6.1.2759. Exact
production-patch EXPLAIN and correctness checks remain an operator gate before
DDL. Cloud Build now uses staging `us-east1` and the existing
`gs://highlevel-staging_cloudbuild/logs` bucket. The initial default log bucket
was rejected by VPC Service Controls; using the existing approved bucket resolved
submission without changing policy. Fixture build
`9558a7c3-4ea2-4267-af89-9228801ad369` succeeded; it records the initial experiment,
not proof of the subsequently corrected Map indexes.

The exact final migration (SHA-256
`06b89685027cd4c22c283c860a764d28af04a8b9d47a24bab04a1279b6cfcadc`)
was also executed against isolated synthetic tables, replacing only database/table
names. All eight before/after result cases matched. Literal reads were
200,048 → 65,536; structured/message reads 200,048 → 65,560. Both Map indexes
appeared on all eight branches. Raw fixture evidence remains ignored locally;
no production log contents or credentials were captured in this report.

## Earlier Cloud Build blocker

Committed application source is `3973bf93970265ea0424f21aa2a793f85a5bffcb`.
The source archive contains 2,175 tracked files plus three disposable isolated
image checks; archive SHA-256 is
`2f11b25302ecc9c836b0221b6c84c313bfabf12da8ab778887d8e7ece3e29ce3`.
Build `c888362a-d4c5-4327-8f75-209a94c63094` starts in `us-east1` but fails before
compilation while pulling the existing pinned hardened Node image. Audit records
for the Cloud Build service account confirm VPC Service Controls reason
`NETWORK_NOT_IN_SAME_SERVICE_PERIMETER` for the staging registry. Correcting the
region and explicit log bucket resolved submission, not registry access.

No private worker pool was listed in staging `us-east1`. Local Docker became
available, but host free space fell to about 500 MiB, insufficient for the image
build. The exact committed candidate was not rebuilt using another base image,
and no policy or IAM change was attempted. Publishing the verified image requires
an approved build runner with registry access, or sufficient local Docker space.
At that checkpoint the paired Helm draft retained the currently deployed image.
The Jenkins build and promotion below subsequently resolved image publication;
production search and database gates remain open.

## Jenkins image publication — 20 December 2026

The owner authorized building and publishing through staging Jenkins.
[Run #3](https://jenkins.platform.stg.msgsndr.net/job/staging/job/platform/job/hyperdx-search-reliability-5a7fb7b9/3/)
succeeded at 11:35:33 IST using committed application source
`5a7fb7b98d2138006185a6e9e2edce4d1ee5070e` and the existing pinned hardened Node
base. The published artifact is:

- Image: `gcr.io/highlevel-staging/hyperdx:2.38.0-custom.83-search-reliability-5a7fb7b9`
- Digest: `sha256:b77054ff5aef97be4aaad4a9f6db5ffaef3a570225d60cfed53b0bea4618bbc0`
- Source tar SHA-256: `caf8be86edc27e7f569f343f5aa04ddbea4b7e614cd30afcdf3ef838e955a380`
- Build archive SHA-256, including disposable smoke helpers:
  `35e988779ffa0aff01c6f095537a00da9818e68fc829c00095110f105f36da34`

The full API/frontend production build passed. All three compiled-image smoke
scripts passed: retained baseline behavior, literal-IP/ordered-read behavior,
and the new ngram/closed-client/deadline/overflow checks. Checks also verified
linux/amd64, the source-revision label, the non-root runtime user, frontend static
JavaScript over HTTP 200, and exclusion of the one-time SQL directory. The pipeline
compared the pushed registry digest with the local image; an independent GCP
Artifact Registry lookup returned the same digest. Jenkins archives
`published-image.json` and `local-image.json` as evidence.

Run #1 completed image compilation in 6m9s but its non-root Jenkins shell wrapper
could not start against root-owned durable-task files (exit -2). The corrected
wrapper uses the agent UID for Jenkins bookkeeping and executes every smoke check
as `node`. Run #2 correctly blocked publication on an erroneous exact-SQL smoke
expectation: the builder adds an additional parenthesis pair. The three IPv4,
IPv6 and negation expectations were corrected without changing their predicates
or removing assertions. Archive comparison confirmed that only the disposable
helper changed; application source was identical. Run #3 reused the build cache
and completed verification/publication in 24 seconds. This is not a cold-build
duration or the total recovery time.

No deployment, merge, VPC-SC policy application, production SQL or historical
backfill occurred. Runtime smoke success does not establish 30-day search completeness,
latency, browser behavior against production data or parity with GCP Logging.

## Production artifact and Helm preparation — 20 December 2026

[Production Jenkins mirror run #1](https://jenkins.platform.prd.msgsndr.net/job/production/job/platform/job/hyperdx-search-reliability-prod-mirror-5a7fb7b9/1/)
succeeded in 15 seconds, starting at 12:10:47 IST. It copied the verified source
digest without rebuilding to
`gcr.io/highlevel-backend/hyperdx:2.38.0-custom.83-search-reliability-5a7fb7b9`.
Its preflight rejected a conflicting destination tag; its final check and an
independent Artifact Registry lookup both confirmed
`sha256:b77054ff5aef97be4aaad4a9f6db5ffaef3a570225d60cfed53b0bea4618bbc0`.
The job archives `mirror-plan.json` and `image-mirror-result.json`.

Helm draft [#1833](https://github.com/GoHighLevel/platform-infra-helm-charts/pull/1833)
now selects this exact version tag in production custom values. The existing
chart consumes version tags in its task semver condition, so no new digest field
or chart-template change was introduced. Default-then-custom Helm lint and render
passed, including the rendered image, 300-second application search budget and
330-second ingress read budget. The commit changes only the candidate image tag;
it does not deploy or prove the search acceptance criteria. Both PRs remain
drafts for owner review. HyperDX #39's Code Quality Gate is currently failing;
the Orca secret check passes. No gate was waived.

## Pending production acceptance

Read-only production metadata on 20 December confirmed ClickHouse
`26.6.1.2759` and all eight expected unified-view tables. None has
`idx_raw_log_literal`, `idx_cf_connecting_ip` or `idx_event_message` yet. Their
current text index remains `lower(raw_log)` with `text(tokenizer = splitByNonAlpha)`.
The query account cannot read `system.parts`; the server explicitly denied
`prodlogs_read_user` `SELECT` permission. Partition sizes and backfill cost are
therefore unknown, rather than zero. Private metadata evidence is retained in
the existing ignored task folder as `prod-metadata-preflight.json` and
`prod-metadata-summary.json`.

Production `EXPLAIN indexes=1` for the literal-IP query completed and showed
time-based Min-Max, Partition and PrimaryKey pruning across eight branches,
without a text/skip index for the IP predicate. Structured-IP and service/message
EXPLAIN attempts exceeded the bounded 15-second limit; those failures are not
evidence of index selection or absence. Plans are preserved in
`prod-explain-preflight.json`. All eight tables are `SharedMergeTree`, partitioned
by `toDate(timestamp)`, with `TTL toDate(timestamp) + toIntervalDay(30)`.
This confirms that the next 30-day acceptance window must account for expiration
of the original November 19 start, rather than silently reusing old counts.

Before approving a historical canary, the ClickHouse operator must provide the
target partition inventory through existing privileged access. No new grants,
DDL or backfill were made to work around the read-only account. The public Docker
tag for the exact server version was unavailable, so the 26.6.8.7 isolated fixture
is not represented as exact-production-patch validation.

After owner merges and separately authorizes database execution, verify all eight
index definitions, measure storage/build overhead on a representative partition,
and approve bounded historical materialization before claiming old logs benefit.
Adding an index only covers new parts until existing parts are materialized.
Do not launch a whole-retention backfill automatically. After deployment and
coverage verification, repeat all three searches at least three times, plus absent
terms, pagination and cancellation. Reconcile record identities/counts over a
bounded range with GCP before making completeness or speed claims. Verify browser
responsiveness and the actual client timeout, not just direct API calls.
Freeze the same UTC interval and comparable project/service population for both
systems. If the original November 19–December 19 interval has aged beyond either
system's retention, record a fresh shared 30-day interval as a new baseline;
do not compare its latency or counts directly with the older measurements.

Application rollback is the existing custom.82 image and prior timeout values
through the release process. Additive indexes may remain during application
rollback; their removal or an active backfill cancellation needs a separate
approved operational action. No records, columns or existing indexes are removed.
