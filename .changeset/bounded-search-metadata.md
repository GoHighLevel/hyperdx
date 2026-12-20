---
'@hyperdx/app': patch
'@hyperdx/common-utils': patch
---

Bound search metadata preparation, cancel its owned reads when a search is
replaced, and surface required table-metadata failures through the existing
results error state. Prevent cancelled metadata fallbacks from entering the
shared cache while independent searches continue normally.
