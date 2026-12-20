# MergePilot - single-image deployment

This image runs Next.js frontend + Fastify backend + worker + PostgreSQL + Redis in one container.

## Local run
```bash
docker build -t mergepilot .
docker run --rm -p 10000:10000 --env-file .env.render mergepilot
```

## Render Blueprint
- Connect this repo in Render and use `render.yaml`.
- Set the secret env vars marked `sync: false`.
- The public app is served on Render's `PORT`; Next.js proxies backend API calls internally.
