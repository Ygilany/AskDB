---
"@askdb/studio": patch
---

Studio's **Execute Query** on MySQL explains `mysql2` 3.26's `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` instead of showing the driver's message. It names the same fixes as `askdb introspect`, safest first: connect over TLS, pass the server's public key, or, on a trusted local network only, add `allowPublicKeyRetrieval=true` to the URL.
