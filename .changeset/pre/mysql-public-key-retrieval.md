---
"@askdb/mysql": patch
---

Explain `mysql2` 3.26's `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` in AskDB's words. A MySQL 8 account on `caching_sha2_password` can need the server's RSA public key, and `mysql2` 3.26 and later won't fetch it over a connection without TLS, so `askdb introspect` with a plain `mysql://` URL failed with the driver's message. The catalog runner now throws an `AskDbError` that names the fixes, safest first: connect over TLS (`ssl=%7B%7D`), pass the server's key (`serverPublicKey`), or, on a trusted local network only, add `allowPublicKeyRetrieval=true` to the URL. The driver's error stays as `cause`. AskDB never turns the key fetch on for you.
