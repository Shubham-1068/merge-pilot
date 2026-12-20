# Threat model

PR titles, bodies, patches, comments, labels, and filenames are untrusted. The sequencing and safety LLMs treat supplied PR content as data and never merge or override policy. Non-functional PR diffs are sent to the safety provider only after deterministic rules and branch protection pass; missing or oversized diffs are not sent. Functional code is not sent through the safety gate and can only be merged through a maintainer action.

GitHub webhook signatures use HMAC-SHA256 over the raw request body. Delivery ids are unique in PostgreSQL. The webhook body is size limited. GitHub App installation tokens are cached in memory and secrets are read from environment variables. Logs should not include tokens or raw webhook bodies.

Automatic merging is fail-safe: only a non-functional PR with an approved deterministic rules result, no protected paths, a current analyzed SHA, satisfied live merge preconditions, enabled repository, and disabled dry-run can be merged. GitHub branch protection remains authoritative, and every merge sends the expected head SHA. Never run PR code in workers.
