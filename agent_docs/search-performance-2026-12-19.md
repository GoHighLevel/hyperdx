# Historical search candidate — 19 December 2026

This candidate preserves the deployed source and improves selected first-page
queries. It does **not** establish that HyperDX is faster than GCP Logging.
Thirty-day literal-IP and sparse-message searches remain unresolved performance
cases. No production deployment or global ClickHouse tuning was performed.

## Source provenance

Production runs `2.38.0-custom.81-lightweight-search-node22.24.0-5e72a8ee`.
Its image identifies base commit `e60fb1368a490f7eb5ea15f9928bc3c5db633fe6`
and patch SHA-256
`5e72a8ee1c117d0f8763251533109dbe992b6e66b09869fb7a77f06f4930ef10`.
The suffix is a patch hash, not a Git commit.

The successful Cloud Build in project `highlevel-staging`, region `us-central1`,
is `ba5c1ac2-de6b-4795-8ba6-a9c15be477c1`. Its source object is
`gs://highlevel-staging_cloudbuild/source/1797621283.345991-2727e4e4d0cc4befba63fcabd68e6aef.tgz`,
generation `1797621283564299`.

All twelve modified tracked files in that archive were recovered and verified
byte for byte. Commit `3f4664e5` records this exact source as **baseline 0**.
Commit `43818562` combines it with `stg` at `49842d986feb0b0e01310382ed3f3c859cfb4e9b`.
The merge retains production cancellation, cache recovery, optional historical
charts, manual estimates, incident guide and Node 22.24.0 base, as well as merged
staging fixes for diagnostic previews, JSON filters and developer MCP navigation.
The new search changes are layered on those commits.

## Findings and measurements

All 30-day cases use `[2026-11-19T00:00:00Z, 2026-12-19T00:00:00Z)` and newest-first
ordering with a 50-row limit. HyperDX probes use MCP SQL against the production
unified view on ClickHouse 26.6.1.2759. They run sequentially with a 15-second
execution budget, 4 GiB scan limit and existing 3 GiB memory limit. Wall times
include MCP overhead; execution-limit enforcement can overshoot. Caches were
not controlled, and these are individual observations, not latency percentiles.

| Query / projection | Existing strategy | Candidate strategy | GCP observation / evidence limit |
| --- | --- | --- | --- |
| `ECONNRESET`, timestamp only | 4 GiB scan limit exceeded, 10.61 s | 50 rows, 4.24 s; 124,222 rows / 1.12 MB read | No matched GCP sample in this probe |
| `container_name = payments-api`, timestamp only | Timed out, 16.70 s | 50 rows, 4.07 s; 32,046 rows / 315 KB read | No matched GCP sample in this probe |
| Unfiltered, timestamp only | 3 GiB memory exceeded, 11.86 s | 50 rows, 7.74 s | No matched GCP sample in this probe |
| Literal IP, timestamp only | Token-only predicate produced false matches | Correct literal verification still timed out around 16–17 s | Free-text IP: 50 full records, 3.58 s; source population and semantics not yet reconciled |
| Service + exact webhook message, timestamp only | Timed out, 31.93 s | Still exceeded the probe execution budget | Earlier GCP baseline: 50 full records, 3.78 s; not a paired controlled run |
| `ECONNRESET`, actual generated `timestamp, deployment_name, log_level, log` projection | Not measured with identical full projection in this probe | 50 rows, 10.95 s wall / 9.86 s server; 103,890 rows / 16.40 MB read | Not browser latency or a GCP comparison |

Timestamp-only timings must not be presented as UI timings or compared directly
with full-record GCP responses. The generated full-projection query was untrimmed;
only its result hash, timestamps and statistics were retained, not log bodies.

An isolated ten-second check found 18 token matches for the selected IP and **zero**
literal substring matches. Splitting an IP into independent tokens can match its
octets in unrelated parts of a log. The candidate retains token-index filtering
and requires the complete IPv4/IPv6 string as well. Negation applies to the whole
conjunction. Existing non-IP word/path behavior is preserved.

Disabling ordered reads, lowering threads to four, and manually limiting each
union branch did not resolve the measured failures. Text indexes already exist
on all eight underlying tables; adding duplicate indexes is not justified.

## Implementation boundaries

The renderer enables `read_in_order_use_virtual_row` and
`read_in_order_use_virtual_row_per_block` only for bounded, timestamp-first search
queries without grouping or granularity. It detects server support and preserves
explicit source/query overrides. Unsupported servers or failed capability lookups
retain server defaults. Raw SQL and aggregate/dashboard queries are unchanged.
No schema, index, source, profile, resource limit or autoscaling change is included.

## Verification and remaining release gates

- Baseline recovery: twelve file hashes match the production source archive.
- Existing parser, renderer, cancellation and cache compatibility checks:
  637 checks and 54 snapshots passed on the combined candidate.
- Existing search-page and active-filter checks: 56 passed after conflict resolution.
- Direct generated-SQL checks cover IPv4, IPv6, negation, normal words/paths,
  supported/older servers, explicit overrides, missing limits and failed probes.
- Actual ClickHouse synthetic predicates passed for five IP/negation cases;
  generated full-projection word search returned 50 records.
- Independent source review verified the capability-failure fallback and guards;
  no remaining blocker was found in the two new source changes.
- Broad common-utils type checking remains red with six diagnostics in unchanged
  `metadata.test.ts` references to `renderMetadataKeyExpression`. No diagnostic
  points to the new candidate source. These are not marked as passing.
- No new tracked test suites were authored for this change. Existing tests from
  the production source are retained with the baseline.
- Production image build, authenticated browser verification and paired GCP
  comparison remain separate release gates; this document does not claim them.

The owner merges the HyperDX PR into `stg` and production image PR into Helm
`main` before production deployment. Then compare identical ranges, predicates,
result projections, pagination and completeness, including absent and sparse
terms, repeated runs, browser responsiveness and cancellation. Record resource
cost and failures alongside latency. Only after owner acceptance should a staging
image PR be raised and deployed following its merge.

Rollback is a Helm image change back to the verified custom.81 digest/tag through
the existing release process. The candidate requires no data rollback. The
separate autoscaling PR is not a dependency and remains outside this change.
