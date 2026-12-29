---
'@hyperdx/common-utils': patch
'@hyperdx/api': patch
'@hyperdx/app': patch
---

Add the optional log-source field `textPrefilterMapColumn` to prefilter exact
Map equalities through a covering splitByNonAlpha text index. Enable it only
when Map values also appear verbatim in the implicit search column; OTel
attributes do not provide this guarantee. Unset sources retain their existing
SQL.
