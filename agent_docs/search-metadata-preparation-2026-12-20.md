# Search metadata preparation

Date: 20 December 2026. Base: `stg` at
`d3062cc3fddfc3672212e630721316e662ac0277` (merged search-reliability PR 39).
This is a draft source change; image publication and deployment are separate.

## Defect and scope

`useOffsetPaginatedQuery` previously awaited SQL-rendering metadata before
installing the search cancellation/deadline handler. A replaced search could
finish preparing and dispatch a row query later. A stalled preparation could
also outlive the configured team execution deadline. Separately, a failure of
the table-metadata prerequisite left `DBRowTable` without a runnable config but
did not reach its existing error rendering.

The change gives preparation its own ClickHouse client and cancellation scope.
It includes SQL rendering and the raw-SQL result-limit lookup in the existing
team deadline, and caps each preparation attempt at the existing 60-second
metadata default. A shorter team deadline wins. Standalone `useColumns` and
`useTableMetadata` requests use the same 60-second bound and their TanStack
cancellation signal. Existing retries remain; 60 seconds is not a guarantee for
the whole user interaction across retries. Row execution retains its existing
team timeout policy, including an explicitly unlimited setting.

The shared client accepts an optional owning signal so its internal settings
reads are cancelled too. Each scope owns pending metadata reads and client
cleanup; completed cache values remain shared. Cancelled scopes cannot publish
late results or optional empty fallbacks over another request's successful cache
value. Ordinary clients without an owning signal retain their existing behavior.
Source query settings and metadata row limits remain in place.

The table prerequisite now exposes pending/error state to the existing results
loading and `ChartErrorState` controls. The original config-only hook remains
available to other consumers. No visual redesign, SQL predicate, literal-match,
time-range, ordering, histogram or retention change is included.

## Verification

- Reproduced cancelled preparation dispatching rows and stalled preparation
  missing the team deadline before the fix; the new cases then passed.
- App suites: 74 tests passed across offset pagination, metadata hooks and row
  projection. This includes the existing independent-reader and last-observer
  cancellation cases.
- Common utility suites: 167 tests and one snapshot passed across metadata and
  ClickHouse cancellation. New coverage checks owning signals on Node and
  browser clients and rejects a cancelled late fallback while an independent
  reader publishes successfully.
- Common-utils CJS, ESM and declaration build passed against this source.
- ESLint with the repository configuration passed for all changed TypeScript
  files; formatting and `git diff --check` passed.
- Full app type checking failed in unchanged fixtures in
  `DBSearchPageFilters.test.tsx`, `useChartConfig.test.tsx` and
  `useLiveLogQuery.test.tsx`. Candidate and baseline each produce the same 37
  diagnostics (same file, code and message). The comparison used the TypeScript
  compiler host to read base-revision source without replacing worktree files.
  This is not a passing full type check.
- Independent source review covered cancellation ownership, internal metadata
  cache forks, late fallback writes and prerequisite error plumbing. No blocking
  finding remained after the cache guard correction.

Tests reused installed dependencies through local symlinks. Jest explicitly
resolved this worktree's compiled common-utils and app sources: the initial
shared-workspace resolution otherwise loaded stale common-utils and a different
app metadata module. No assertions were weakened to resolve that environment
problem. One-off comparison tooling and generated build output remain ignored.

The common-utils check used
`node ../../node_modules/jest/bin/jest.js --config jest.config.js --runInBand --watchman=false --silent src/__tests__/clickhouseCancellation.test.ts src/__tests__/metadata.test.ts`
from that package. The app check ran its existing Jest configuration with
`--runInBand --watchman=false --silent` for
`src/hooks/__tests__/useOffsetPaginatedQuery.test.tsx`,
`src/hooks/__tests__/useMetadata.test.tsx` and
`src/components/__tests__/DBRowTable.traceProjection.test.tsx`, with
`@hyperdx/common-utils/dist/*` mapped to this worktree's common-utils output and
`@hyperdx/app/src/*` mapped to this worktree's app source.

`ai-spec check` reported ready after adding the two missing local scaffold
support files without overwriting existing files. `ai-setup check-project`
passed. The repository uses its existing AW hooks instead of the central Git
guard; `ai-setup guard status` reports that enforcement gap. Hooks were not
changed.

## Release limits and acceptance

No production queries, DDL or permissions changes were performed for this source
fix. Unit/fixture checks do not prove server-side query termination or deployed
30-day IP completion. Full production image build, authenticated browser
rehearsal, live screenshots and the Helm image companion remain pending until
the exact candidate image is built and published. Do not point a chart at an old
image and imply that it contains this fix.

Before release, exercise the real UI with a cold metadata cache: a valid search,
a stalled metadata read, a failed required table lookup, a replaced search and
two concurrent searches. Verify the existing loading/error controls, absence of
late superseded rows, the surviving search's results and server-side query
cleanup. Verify 30-day free-text IP, structured IP and service/message results
separately against aligned time, retention, field and literal-match contracts.
Indexing and provider-corpus differences remain independent concerns.

Rollback is a normal source revert and rebuild of the previous reviewed image;
this change contains no schema migration or persisted-data transformation.

## Published candidate checkpoint — 20 December 2026

The initial PR verification and pending items above describe the source-review
checkpoint. The following evidence advances the image-build status only; it does
not establish deployment or completion of the browser/provider acceptance
checks.

[Staging Jenkins build 1](https://jenkins.platform.stg.msgsndr.net/job/staging/job/platform/job/hyperdx-search-metadata-36e043e6/1/)
finished successfully at **14:08:35 IST on 20 December 2026**. It built the
exact source commit `36e043e6e57ab7e5293d3c79c501512d4d7d558c` from
[draft application PR 41](https://github.com/GoHighLevel/hyperdx/pull/41).

- Published tag: `2.38.0-custom.84-search-metadata-36e043e6`.
- Digest:
  `sha256:827672cec2494ebbdd143e0cfaa6322e459d5a2c16e73c1262b222bef9cfa888`,
  independently checked through the registry by the release coordinator.
- Three compiled-image smoke checks passed for asset HTTP 200 responses and the
  lazy guide; literal-IP and ordered-search guards and source revision; ngram
  handling, closed-client dispatch prevention, source execution budgets,
  overflow rejection and stalled-metadata deadlines.
- The pipeline checked runtime user `node`, platform `linux/amd64` and the
  absence of SQL migration files from the image.

These are compiled-image checks, not authenticated browser interaction or a
production search benchmark. Browser/live screenshots, GCP result parity,
production index execution and server-side cancellation remain unverified. The
production registry mirror and draft Helm companion are recorded below. These
three Jenkins smoke checks are additional to the 241 local source tests above.
No source change or new test was added for this evidence update.

The PR's **Code Quality Gates** check failed at `hardcoded_api_keys`; **Orca
Security - Secrets** passed and **Sonarqube Code Scan** was queued at this
checkpoint. The exact scanner findings have not been established as pre-existing
or resolved. The successful image build does not override that failed check.

### Pipeline preparation correction

The first one-off preparation helper removed smoke assertions and attempted to
query the image digest before publication. Review caught both issues before
pipeline execution. The corrected preparation copied the working pipeline
exactly except for its four intended inputs. The failed helper remains preserved
in ignored task evidence. The successful build above used the corrected
pipeline; no weakened assertion is counted as verification.

### Production registry mirror

[Production mirror build 1](https://jenkins.platform.prd.msgsndr.net/job/production/job/platform/job/hyperdx-search-metadata-prod-mirror-36e043e6/1/)
finished successfully at **14:10:31 IST on 20 December 2026**. The destination
is `gcr.io/highlevel-backend/hyperdx:2.38.0-custom.84-search-metadata-36e043e6`.
The release coordinator independently verified the destination through
`gcloud container images describe`: its digest is the same
`sha256:827672cec2494ebbdd143e0cfaa6322e459d5a2c16e73c1262b222bef9cfa888`. This
mirrors the already-built image without rebuilding or deploying it. The
executable source remains commit `36e043e6e57ab7e5293d3c79c501512d4d7d558c`;
this later evidence update changes documentation only.

### Draft Helm companion

[Helm PR 1835](https://github.com/GoHighLevel/platform-infra-helm-charts/pull/1835)
targets `main` at commit `617bb046`. Its only configuration change is the
production image-tag line pointing to the verified `custom.84` image above. Helm
lint and template checks passed. The release coordinator independently compared
the rendered objects and found only the application image changed. The PR
remains draft; neither the source nor chart is merged or deployed by this
checkpoint. Browser, GCP parity and production indexing execution remain
unverified.
