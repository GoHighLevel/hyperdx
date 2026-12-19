---
'@hyperdx/common-utils': patch
---

Bypass query-result caching for requests with partial-result overflow modes.
Recover once from ClickHouse's cache/overflow conflict without changing filters
or limits, including settings-bootstrap requests. Preserve cache settings for
compatible queries.
