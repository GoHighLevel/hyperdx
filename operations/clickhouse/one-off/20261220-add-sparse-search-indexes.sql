-- Selected sparse-gram hybrid; manual, staged execution only.
-- Follow agent_docs/search-sparse-index-rollout-2026-12-20.md first.
-- Do not execute this file as a batch. Select one statement only after the
-- deployed application, table identity, capacity and ingest gates pass.
-- Before ADD, append these new names to the table's verified existing
-- exclude_materialize_skip_indexes_on_merge value. Preserve all old exclusions.
-- ADD still builds indexes on new inserts. No historical MATERIALIZE is
-- scheduled here; record and approve one closed partition at a time.
-- IF NOT EXISTS is not definition validation: preflight/read back every index.
-- Preserve the original four-gram canary and subcolumn-index definitions.

ALTER TABLE prod_logs.fluentLogsBetaCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsBetaCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsBetaCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsPlatformCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsPlatformCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsPlatformCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsNewWorkersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsNewWorkersCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsNewWorkersCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsServersNewCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsServersNewCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsServersNewCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsTranscodingCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsTranscodingCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsTranscodingCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsWebUsersServersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsWebUsersServersCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsWebUsersServersCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsWorkersCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsWorkersCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsWorkersCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;

ALTER TABLE prod_logs.fluentLogsLiveCluster
  ADD INDEX IF NOT EXISTS idx_raw_log_literal_sparse lowerUTF8(raw_log) TYPE text(tokenizer = sparseGrams(3,5,4));
ALTER TABLE prod_logs.fluentLogsLiveCluster
  ADD INDEX IF NOT EXISTS idx_cf_connecting_ip_map json_payload['payload.headers.cf-connecting-ip'] TYPE bloom_filter(0.001) GRANULARITY 1;
ALTER TABLE prod_logs.fluentLogsLiveCluster
  ADD INDEX IF NOT EXISTS idx_event_message_map json_payload['message'] TYPE bloom_filter(0.001) GRANULARITY 1;
