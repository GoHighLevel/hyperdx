# Production log search indexing

Status on 20 December 2026: execution authorized, **not executed**. The owner
subsequently requested continuing the PRs while operator access remains missing.
The deployed application is healthy but the 30-day search goal still fails. See
the measured results in the
[release record](../../agent_docs/releases/2026-12-20-search/release.md).

## Scope and dependencies

| Work                                                | State and acceptance                                                                                                                                                                         |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correctness and GCP comparison                      | Protocol below; existing webhook sample agrees, IP completion remains failed.                                                                                                                |
| Three search indexes on eight backing tables        | Definitions merged in [one-off SQL](one-off/20261219-add-search-indexes.sql); production execution pending operator access and bounded canary.                                               |
| Historical index materialization                    | Pending inventory, capacity baseline and canary; not scheduled by Helm or application startup.                                                                                               |
| Outer request timeout                               | [Terraform draft #246](https://github.com/GoHighLevel/platform-terraform-gcp-infra/pull/246), 120 to 360 seconds; shared backend, owner merge/apply still required.                          |
| Search preparation deadline and prerequisite errors | [HyperDX draft #41](https://github.com/GoHighLevel/hyperdx/pull/41), source `36e043e6`; focused checks passed, image/live verification pending. Verify public UI, MCP and API independently. |
| Search-oriented projection or dedicated table       | Conditional investigation only if measured pruning remains inadequate. No speculative duplicate storage or dual-write change.                                                                |

The application image and Helm release do not execute this operation. Keep
disposable executors and raw diagnostic evidence in the project's Git-ignored
`.ai-local/one-off/` directory. This maintained runbook and the reviewed SQL are
versioned; neither is a startup hook. Preserve log values, existing indexes,
columns, views, grants, ingestion routes and retention.

## Verified identity and access

The Production All Clusters source is `6aa77741acd7321c4deda7ba`, connection
`6aa77741acd7321c4deda7b4`, view `prod_logs.fluentLogs_Unified_view`. Runtime
version is `26.6.1.2759`. The reader endpoint
`yywbfp0hvf.us-central1.p.gcp.clickhouse.cloud` and ingestion endpoint
`c70qwyg5rk.us-central1.p.gcp.clickhouse.cloud` returned the same version and
the same table UUIDs through the existing production workload:

- `fluentLogsPlatformCluster`: `d48fcb78-eac8-4c1b-a738-aa8892f64e8d`.
- `fluentLogs_Unified_view`: `b49e3b40-57d9-44c3-9fd3-f3caab449130`.

Both private names failed DNS resolution on the operator's Mac; they resolved
from the existing HyperDX pod. The verified ingestion identity,
`fluentd_writer`, has INSERT/CREATE privileges but no ALTER INDEX authority. Its
reads of `system.parts`, `system.merge_tree_settings`, `system.mutations`,
`system.merges` and `system.metrics` returned ClickHouse code 497. The
application query account also cannot read the necessary partition inventory. No
DDL was attempted and no account's privileges were expanded.

Use an existing operator identity for the exact verified service. Confirm its
effective grants before execution: ADD INDEX and MATERIALIZE INDEX on only the
eight targets, SELECT for comparison, and the metadata/monitoring visibility
needed below. Do not reuse unrelated application's credentials or grant DDL to
the runtime reader/writer to bypass this prerequisite. Credentials stay in GSM
or the existing approved secret store and in memory during execution.

## Preflight and canary

1. Re-read the view and all eight target definitions. Verify SharedMergeTree
   compatibility, `toDate(timestamp)` partitions, the existing timestamp-leading
   ordering key, and the actual retention boundary. Confirm each proposed index
   is absent or exactly matches its expression, tokenizer and granularity;
   `IF NOT EXISTS` does not validate an existing definition.
2. Inventory active parts, rows, compressed bytes and age per table/partition.
   Observe active mutations/merges, ingestion lag/error rate, CPU, memory, disk
   headroom and normal search latency. Host-local `system` observations alone do
   not establish capacity across a managed ClickHouse service; use its service
   monitoring as well. Record the observation interval and available capacity.
3. Inspect effective `materialize_skip_indexes_on_merge` and
   `exclude_materialize_skip_indexes_on_merge`, including table overrides. **ADD
   INDEX is not a resource-free rollout:** new parts build indexes and
   background merges may build them on historical parts. Before ADD, establish a
   supported per-new-index exclusion from merge materialization if required for
   the canary, preserving existing exclusions and existing index behavior. If
   this cannot be verified on the actual version, stop before ADD. A query's
   `max_execution_time` does not bound the lifetime of a background mutation.
4. Select and record one table, one closed daily partition safely inside
   retention, and one index. Prefer a small representative partition; do not
   assume a day is small. Set numeric build/storage/ingestion-impact limits from
   the measured service headroom before starting. If no partition fits, revise
   the canary with the operator rather than launching an unrestricted backfill.
5. Capture the baseline exact-predicate result count and a multiset digest over
   a frozen, bounded interval in that partition, plus EXPLAIN indexes and query
   statistics. Use memory, scan and execution limits; a failed or truncated
   count is not a baseline. Record late-arrival/TTL activity; repeat or reject
   an unstable comparison rather than attributing changed rows to indexing.
6. Execute only the selected ADD INDEX clause from the reviewed SQL. Re-read its
   definition, then materialize only the selected partition using the actual
   recorded partition value. The command shape is:

   ```sql
   ALTER TABLE prod_logs.<verified_table>
     MATERIALIZE INDEX <verified_index>
     IN PARTITION '<verified_partition>';
   ```

   Placeholders are intentionally not an executable whole-table command. Track
   the returned/query-correlated mutation and its actual completion in
   `system.mutations`; a successful ALTER response alone is not completion.

7. Repeat exact-predicate correctness, EXPLAIN and read-volume checks. Require
   identical multisets on a stable corpus, observed index use/pruning, bounded
   resource overhead, and no unacceptable ingestion/search regression. Record
   index storage bytes and build duration. A synthetic 26.6.8.7 fixture is
   supporting evidence only, not a production 26.6.1.2759 acceptance result.

## Expansion and operational impact

Proceed one index/partition at a time only after the canary gate passes. Expand
to a representative larger partition before the retained history, and verify the
other two predicate types separately. Maintain a ledger of table, index,
partition, query/mutation IDs, start/end, status, index bytes and verification.
Never resubmit an uncertain mutation until its state is reconciled. Do not
schedule all 30 days or all eight tables concurrently.

Adding these indexes preserves query results, but costs storage, insertion CPU
and merge/build I/O. Those costs can affect every consumer sharing the same
ClickHouse service, including ingestion and alerts. The 4-gram text index is
especially sensitive to payload/token volume. Bloom filters may prune poorly
when values occur in most granules. CPU autoscaling on HyperDX app pods does not
fix a database scan bottleneck or prove database headroom.

Check matching index definitions across **all eight** UNION branches before
expecting HyperDX to inherit the text-index optimization. Definition visibility
is separate from historical part coverage. Metadata caches can retain pre-DDL
index lists: verify a fresh browser session/metadata fetch and the API's cached
metadata before the public-path comparison. Do not restart production merely to
refresh a cache without coordinating that action.

On pressure or failed parity, stop scheduling additional work, retain evidence,
and diagnose. Do not automatically DROP indexes, KILL mutations, reset table
settings or delete data. Such actions need a specific reviewed recovery decision
and the owner's required removal approval. An application rollback does not undo
index DDL. Leaving an additive index in place is not the same as eliminating its
insertion/merge overhead; assess that explicitly with the operator.

## GCP parity and public-path acceptance

- Freeze a common UTC interval with explicit inclusive start/exclusive end,
  resource/service filters and projected fields. Confirm both systems retain and
  ingest that corpus; record exclusions, delivery lag and sampling. If daily TTL
  has advanced, use a fresh common interval rather than reuse an expired
  baseline.
- Keep three contracts distinct: literal free-text IP substring, structured
  header equality, and service plus exact webhook message. GCP free-text and
  HyperDX raw-log search cover different field populations; they cannot be
  declared equivalent without reconciling that difference.
- Compare stable event identities and multiplicity, handling timestamp precision
  and ties explicitly. Matching newest 50 is a first-page check, not full-corpus
  parity. Add bounded daily counts and hash-based reconciliation over the shared
  retained interval; retain failed/incomplete counts as failures.
- Exercise normal matches, genuine absence, IPv4/IPv6, punctuation decoys,
  negation, missing Map keys, duplicate keys and large rows without broadening
  the exact predicate merely to gain speed. Use controlled fixtures for cases
  not safely represented in production.
- Through each public UI/MCP/API path, distinguish first visible results,
  completed 50-row page, exhaustive count, cancellation and timeout. Use the
  same projection/page size for the primary GCP comparison; retain smaller-page
  recovery as a separate series. Run sequentially and record cache state and
  concurrent production load. Report all attempts, not successful medians alone.
- Acceptance requires reliable completion and correct results before speed. A
  longer backend timeout is not acceptance. If indexed plans still scan most
  data, use the measured selectivity and query workload to propose a projection
  or dedicated search table in a separate reviewed design, including storage,
  ingestion consistency, historical fill and rollback costs.

## Evidence and references

The read-only operator check is retained locally as
`operator-preflight-1797754583605209000.json` in the ignored search-reliability
task directory. It contains grants, sanitized error codes and query statistics,
not credential values or customer log bodies. Production indexing and its
after-results remain **NOT RUN**.

Official documentation supports
[partition materialization](https://clickhouse.com/docs/reference/statements/alter/skipping-index),
[skip-index tradeoffs](https://clickhouse.com/docs/concepts/features/performance/skip-indexes/skipping-indexes),
and
[text-index behavior](https://clickhouse.com/docs/reference/engines/table-engines/mergetree-family/textindexes).
Verify features against the actual engine and effective settings before using
them; current documentation does not establish a particular production patch's
observed behavior.
