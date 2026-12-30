---
"@emisso/sii": minor
---

Add synchronous validateFactura33Draft and validateFactura33Material checks
before folio reservation. Material preflight returns public CAF metadata after
coherence checks. It does not establish CAF origin, environment, or signer authority.
