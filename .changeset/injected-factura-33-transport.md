---
"@emisso/sii": minor
---

Implement type 33 EnvioDTE upload and status queries with a required caller-provided transport,
bounded responses, deadlines and sanitized errors. Replace the unimplemented positional signatures
and expose normalized status results. Enforce the SII limits for GiroRecep (40) and GiroEmis (80)
characters without truncation.
