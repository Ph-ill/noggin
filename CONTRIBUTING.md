# Contributing

Thanks for helping with Noggin.

## Workflow

1. `main` is protected. Every change goes through a pull request, and CI (tests, frontend build and Docker build) must pass before merging.
2. Create a feature branch from `main`: `git checkout -b feat/short-name`.
3. Keep changes focused and add or update tests. Changes touching user data must keep every query scoped to the current user, and the isolation tests must keep passing.
4. Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages and PR titles, for example `fix: …`, `feat: …`, `docs: …`, `chore: …`.
5. Open a pull request using the template, wait for CI, then merge (squash is fine).
6. Tag releases on `main` with semantic versions such as `v0.1.0`.

## Local checks

```sh
npm ci
npm test
npm run build
```

## Secrets and privacy

Never commit `.env`, bot tokens, API keys, session secrets, private IP addresses, Telegram IDs or real user captures. Screenshots should only show example data.
