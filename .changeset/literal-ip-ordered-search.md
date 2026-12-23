---
'@hyperdx/common-utils': patch
'@hyperdx/api': patch
'@hyperdx/app': patch
---

Require literal IP matches when searching views with text indexes and use
virtual-row reads for bounded timestamp-ordered searches on compatible
ClickHouse servers. Preserve the production query-cancellation, optional
historical-chart, manual-estimate and cache-compatibility fixes when building
from staging.
