---
'@hyperdx/common-utils': patch
'@hyperdx/api': patch
'@hyperdx/app': patch
---

Add optional log-source fields `kvItemsColumn` and `kvItemsMapColumn` for
sources that read through a view. Views expose no indexes, so the KV items
rewrite could not find the items column. When both fields are set, exact Map
equality renders as `has(items, 'k=v') AND map['k'] = 'v'`: the items text
index prunes on tables that have it, and the map predicate keeps bloom pruning
on tables that don't. Unset sources keep their existing SQL.
