---
"@hyperdx/app": patch
---

Keep row-details requests small when a log contains a large string map. Use a
compact payload fingerprint in the row lookup and continue returning the full
payload for display.
