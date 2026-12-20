# Architecture

The application is a TypeScript modular monolith. `domain` contains pure classification, decision, state-machine, rule, and sequencing logic. `application` coordinates use cases using `ports`; integrations live in `adapters`. The Fastify API verifies and records GitHub deliveries, then enqueues id and head SHA only. Workers discard jobs when that SHA is no longer current.

Functional changes always enter a maintainer review plan. They cannot enter `AUTO_MERGE_APPROVED` without an explicit maintainer action and configured approval. Non-functional changes require deterministic rules and a high-confidence LLM safety approval; the model is called once only after the deterministic gates pass. Missing or oversized diffs, provider errors, invalid output, or low confidence fail closed to human review. The merge executor retrieves the current PR and file list and checks SHA, branch state, CI, pause state, dry-run, protected paths, and GitHub branch-protection requirements before calling GitHub's merge API with the expected SHA.

PostgreSQL is the durable store and audit log; BullMQ/Redis is the job transport. API and worker processes are separate. No PR scripts or code are executed.
