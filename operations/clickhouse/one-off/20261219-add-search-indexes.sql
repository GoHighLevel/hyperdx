-- Reviewed execution only; not a Helm hook or an application-startup migration.
-- Requires ClickHouse 26.6-compatible text indexes and an authorized DDL account.
-- Preflight: verify the eight MergeTree tables and confirm these index names are
-- absent or have exactly these expressions/tokenizers. IF NOT EXISTS is not a
-- substitute for checking an existing definition.
-- Existing parts require separately approved, partition-by-partition MATERIALIZE
-- INDEX operations. This file deliberately does not schedule a historical backfill.
-- Keep existing indexes, columns, views, retention and ingestion unchanged.
-- Do not execute this entire file as a first canary: ADD INDEX also affects new
-- parts, and background merges can build indexes on older parts. Verify effective
-- materialize_skip_indexes_on_merge/exclude_materialize_skip_indexes_on_merge
-- settings and follow ../search-index-rollout.md before selecting any statement.

ALTER TABLE prod_logs.fluentLogsBetaCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsPlatformCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsNewWorkersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsServersNewCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsTranscodingCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsWebUsersServersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsWorkersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsLiveCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal lowerUTF8(raw_log) TYPE text(tokenizer = ngrams(4)),
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip getSubcolumn(json_payload, 'key_payload.headers.cf-connecting-ip') TYPE bloom_filter(0.001) GRANULARITY 1,
  ADD INDEX IF NOT EXISTS idx_event_message getSubcolumn(json_payload, 'key_message') TYPE bloom_filter(0.001) GRANULARITY 1;
