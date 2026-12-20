# Runbook

1. Copy `.env.example` to `.env`, supply GitHub App credentials, webhook secret, and `NVIDIA_API_KEY` from NVIDIA Build. Keep `GLOBAL_KILL_SWITCH=true` and per-repository `dryRun: true` during setup.
2. Start dependencies with `docker compose up -d`; apply schema using `npm run db:migrate`.
3. Configure a GitHub App with PR/check read access and PR merge, checks, and issue comment write access. Set webhook content type to JSON and subscribe to pull request, check suite, check run, and commit status events. Point it to `/webhooks/github`.
4. Insert enabled repositories into `repositories` with their numeric GitHub repository id, owner, name, installation id, and default branch. Configure a GitHub OAuth app with `read:user` access, set `GITHUB_MAINTAINER_LOGINS` to a comma-separated allowlist, and send its user access token as `Authorization: Bearer <token>` for maintainer API requests. The API verifies the token with GitHub and denies users outside the allowlist.
5. Set `LLM_BUDGET_USD_PER_REPO` and `LLM_TOKEN_BUDGET_PER_REPO` for the worker. Usage is persisted in Postgres per repository and survives worker restarts; provider calls also share the Redis-backed NVIDIA request limiter.
6. Run `npm run dev` and `npm run worker`; use `/health` and `/docs` to inspect service status and API schema.
7. Validate changes with `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`. With Docker Compose services running and the schema migrated, also run `npm run test:integration` and `npm run test:api`.
8. Inspect audit rows and queues before enabling live merges. Turn off dry-run and the kill switch only when maintainers intentionally enable that repository.

Jobs retry with exponential backoff and remain in BullMQ after worker restarts, except plan and safety-analysis jobs, which are attempted once to avoid duplicate NVIDIA requests. Exhausted jobs appear as failed jobs and need operator inspection/retry. Invalid config cannot permit merge. NVIDIA API outage, invalid output, low confidence, insufficient context, and budget/circuit failures result in human review. All NVIDIA requests share a Redis-backed `NVIDIA_REQUESTS_PER_MINUTE` limiter across workers; its default is one request per minute. This reduces application-generated bursts but cannot guarantee avoidance of provider limits or free-quota exhaustion.

