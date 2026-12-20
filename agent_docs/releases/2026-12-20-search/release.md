# Production search verification — 20 December 2026

This records the custom.83 rollout before production indexing. The subsequent
authorization, access preflight and staged execution gates are tracked in the
[index rollout procedure](../../../operations/clickhouse/search-index-rollout.md).

**Deployment: PASS. Search acceptance: FAIL.** Production runs custom.83 with
five ready replicas. Thirty-day literal-IP and structured-IP searches still fail
on the deployed request path. The service/webhook-message case returned 50
matching rows on all three attempts. This release is not evidence that HyperDX
is faster than GCP Logging, or that the complete search goal is fixed.

## Released artifact and rollout

- Source [PR #39](https://github.com/GoHighLevel/hyperdx/pull/39) merged into
  `stg` at `d3062cc3fddfc3672212e630721316e662ac0277`.
- Helm
  [PR #1833](https://github.com/GoHighLevel/platform-infra-helm-charts/pull/1833)
  merged into `main` at `eac5a0f2d553d51ec5878ff0f881ad644337fb7d`.
- Image:
  `gcr.io/highlevel-backend/hyperdx:2.38.0-custom.83-search-reliability-5a7fb7b9`.
- Digest:
  `sha256:b77054ff5aef97be4aaad4a9f6db5ffaef3a570225d60cfed53b0bea4618bbc0`.
- Build source `5a7fb7b98d2138006185a6e9e2edce4d1ee5070e` differs from the
  source merge only in report Markdown; the tested application source is
  preserved. The rendered Helm candidate matches the merged configuration.
- Existing Argo application `hyperdx-platform-sre-prd` synchronized the exact
  Helm merge, selecting only its ConfigMap, Ingress and app Deployment, without
  pruning. Dry-run and live-versus-rendered diff verified those three changes.
- Rollout started at 07:43:10 UTC / 13:13:10 IST; Deployment became available at
  07:44:22 UTC / 13:14:22 IST, 72 seconds later.
- At 07:45:29 UTC, Argo was Synced/Healthy with a Succeeded operation. All five
  pods were ready on the expected digest, with zero restarts and no terminating
  replicas. Final Deployment readback confirmed generation 64 observed, and five
  updated, ready and available replicas.
- Running-container readback confirmed `HYPERDX_SEARCH_TIMEOUT_SECONDS=300`. The
  live nginx ingress read timeout is 330 seconds.

The existing Jenkins build and promotion evidence remains in
[the candidate report](../../search-reliability-2026-12-19.md). No rebuild was
needed after the owner merges. No database DDL, historical materialization,
permission change, Terraform apply or staging rollout was performed.

## Frozen comparison protocol and results

Interval: **[2026-11-20 07:40:00Z, 2026-12-20 07:40:00Z)**, equivalent to 20
November 13:10 through 20 December 13:10 IST. Each success means 50 returned
rows, rather than a total count over the interval. HyperDX used Production All
Clusters, four columns (`timestamp, deployment_name, log_level, log`),
descending timestamps and denoising disabled. GCP used project
`highlevel-backend`, `resource.type="k8s_container"`, newest-first ordering and
continuation-aware pagination. Three attempts were made for each primary case.

Rows follow the user's priority order. Times are medians of successful attempts
only; failed attempts remain in the denominators. No p95 is inferred from three
samples.

| Search case               | HyperDX deployed MCP                                                               | GCP page size 50, primary                  | GCP page size 10, separate recovery                                        |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| Free-text literal IP      | **0/3**; timeouts at 120.799, 120.848, 120.888 s                                   | **0/3**; errors at 9.459, 9.276, 9.134 s   | **2/3**; successful median **18.290 s**; third attempt errored at 10.997 s |
| Structured client IP      | **0/3**; timeouts at 120.837, 120.846, 120.819 s                                   | **0/3**; errors at 23.045, 9.414, 13.130 s | **3/3**; successful median **15.247 s**                                    |
| Service + webhook message | **3/3**; successful median **60.121 s**; individual times 60.121, 42.612, 86.929 s | **3/3**; successful median **2.099 s**     | Not needed                                                                 |

Exact HyperDX filters:

```text
Lucene: "52.128.242.94"
SQL: json_payload['payload.headers.cf-connecting-ip']='52.128.242.94'
SQL: container_name='payments-api' AND json_payload['message']='Paypal webhook request payload'
```

The GCP structured filter uses `jsonPayload.payload.headers.cf-connecting-ip`;
all 50 returned records in each of its three recovery attempts contained the
requested matching field. GCP free-text matching searches a different field
population from HyperDX's raw-log predicate; it is supporting evidence, not a
proof of identical corpus or search semantics.

GCP primary IP failures occurred after empty pages with continuation tokens; the
harness followed those tokens. Smaller pages recovered results, but do not prove
the cause of the original errors. The failed free-text recovery returned the
sanitized provider message `Internal error encountered.` It is not a zero-match
result. An earlier exploratory page-size-10 recovery also succeeded once per IP
case (17.922/16.052 s); those exploratory runs are excluded from this
three-repeat recovery series and retained in their original evidence file.

## Correctness and live application checks

- Every successful HyperDX webhook attempt returned 50 rows in descending
  timestamp order; all 50 visible messages matched the requested message.
- Independent comparison of the first webhook sample with GCP found 50/50
  message hashes, 50/50 service hashes and 50/50 second-level timestamp prefixes
  agreeing in order. Full timestamp strings differed by 10–115 ns. This supports
  sample agreement, not exact event-ID equality or full-retention completeness.
- The 30-day SQL `0` control correctly returned no rows: MCP 1.174 s; ordinary
  API 0.888 s. A service-only control returned 50 rows in 9.037 s.
- A separate ordinary-API literal-IP attempt also timed out after 120.802 s.
  Therefore the observed failure is not confined to the MCP interface.
- An initial ordinary-API control used the wrong frontend path and returned 404
  in 0.811 s. Source inspection confirmed the frontend strips one `/api` prefix;
  the corrected frontend route is `/api/api/v2/search`. The corrected control
  passed. That harness failure is retained separately and excluded from search
  performance results; it did not affect the MCP benchmark.
- In the existing authenticated production Firefox tab, the empty control
  completed, the incident guide opened while an IP search was loading, and a
  replacement webhook query rendered matching rows and completed. Current
  screenshots were captured in the task. The browser IP query was observed
  loading and then replaced; no successful browser IP result is claimed.
- Browser selection used three requested columns and the UI added summary
  fields. Its displayed 28.39-second elapsed badge is not treated as measured
  end-to-end latency or compared directly with the four-column MCP requests.
- Server-side cancellation, deep pagination, exhaustive absent-term coverage,
  large-row profiling and high-concurrency acceptance remain unverified. The
  failed primary IP cases prevent full acceptance regardless of these checks.

These are live-system observations, not a controlled isolated benchmark: caches
were not reset, normal production traffic continued, browser checks overlapped
some MCP attempts, and the supplemental API attempt overlapped the final round.
The systems have different storage and projection behavior. The oldest day of
the 30-day interval may expire under ClickHouse's daily TTL; a fresh window was
used instead of pretending the previous November 19 baseline was unchanged. No
full-corpus parity or controlled before/after speedup is established.

## Confirmed remaining gaps

**Outer timeout:** the shared GCP backend
`ilb-xr-ingress-nginx-int-0-platform-prd-default-backend` still has
`timeoutSec=120`. The corresponding Terraform setting is in
`environments/ghl_core/prd/highlevel-backend/ilb-xr/gke-platform-prd-usc1/ingress-nginx-internal-0/main.tf`.
GCP load-balancer logs correlate the first two failed MCP attempts with HTTP 504
responses at 119.999255 and 120.001318 seconds on `/api/mcp`. One records
`client_timed_out`, the other `backend_timeout`; the exact terminating side is
not uniform, but the approximately 120-second live-path failure is confirmed.
The application/Helm timeout change did not cover this outer dependency.

**Search pruning:** read-only production preflight found all three proposed
indexes absent on all eight backing tables. Literal-IP EXPLAIN showed time-based
Min-Max, Partition and PrimaryKey pruning without a skip index for the IP
predicate. Structured-IP and message EXPLAIN exceeded their bounded limits and
are not successful plan evidence. The merged operational SQL contains eight
ALTER statements adding 24 index definitions; it is deliberately outside the
built image and does not schedule historical materialization.

The webhook searches read approximately 4.96–5.07 million rows and 9.48–9.74 GB
each. GCP Monitoring over 07:42–07:50 UTC found peak total app CPU 0.894 cores,
peak individual pod CPU 0.249 cores, largest non-evictable pod memory
466,374,656 bytes and zero restart delta. This is app-tier headroom, not
database capacity evidence, and does not establish autoscaling as a search
remedy.

## Next decision and rollback

1. Review a Terraform change aligning the outer backend budget with the intended
   300-second application / 330-second nginx chain. This is a shared backend;
   assess effects on other platform applications. A longer timeout alone does
   not establish a correct or fast search.
2. Obtain a read-only partition-size inventory through an existing authorized
   ClickHouse operator connection. The current query account cannot SELECT
   `system.parts`; safe historical scope and storage overhead remain unknown.
3. Separately authorize a bounded production index canary on the actual engine,
   using the prepared SQL and an operator-sized representative daily partition.
   Measure correctness, actual index pruning, build/storage overhead and ingest
   impact before extending definitions or historical coverage. The isolated
   26.6.8.7 fixture is not proof on production 26.6.1.2759. Neither blanket DDL
   nor a whole-retention backfill is implied by this application rollout.
4. Once approved work and index coverage are verified, rerun the same acceptance
   cases with a fresh common interval if retention has advanced. Only after
   acceptance and owner alignment should the staging release proceed.

Application rollback remains custom.82 through the existing Helm/Argo process:
`gcr.io/highlevel-backend/hyperdx:2.38.0-custom.82-ordered-search-0e2d4b35`,
digest
`sha256:2b31716671f12bc383e4137073abcb8087ab1dee1bfc10365ca76b9d09ec5e21`. No
rollback was required by the observed pod health. No data, existing indexes,
retention, permissions or unrelated resources were removed.

## Evidence and review

Sanitized measurement metadata is retained in the project-local ignored folder
`.ai-local/one-off/search-reliability-20261219/`:

- `rollout-final-20261220.json`
- `deployed-mcp-1797752714089361000.json` — nine primary attempts
- `deployed-mcp-1797752679984372000.json` — controls
- `deployed-api-1797753510896197000.json` — supplemental IP failure
- `deployed-api-1797753241415810000.json` — corrected empty control
- `deployed-api-1797753163969667000.json` — retained wrong-route control failure
- `gcp-benchmark-20261220-1797752503477608000.json`
- `gcp-ip-recovery-v2-20261220-1797752808478357000.json`
- `gcp-ip-recovery-20261220-1797752668807491000.json` — exploratory recovery
- `lb-timeout-evidence-20261220.json`
- `service-message-parity-20261220.json`
- `prod-metadata-summary.json` and `prod-explain-summary.json`

Independent review checked the GCP pagination failures/recovery, LB evidence,
webhook sample comparison and separation of deployment from search acceptance.
Runtime metadata contains no log bodies or credentials. At the verification
checkpoint this report was local release evidence, pending Git publication.
Earlier draft/build checkpoints in the candidate report remain historical and
are superseded by this rollout record.
