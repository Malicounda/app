---
name: scodi-cicd-deploy
description: >-
  Runbook and helper scripts for safe, non-blocking CI/CD commits, pushes,
  Staging/Production deployments, OTA verification, and troubleshooting on
  SCODI (Malicounda/app, https://syscodi.org, VPS 51.161.161.181). Use this
  skill whenever committing, pushing to main, dispatching GitHub Actions
  deploy.yml, verifying live production or OTA releases, or diagnosing why
  CI/CD failed or stalled.
---

# SCODI CI/CD & Production Deployment Skill

Use this skill to prevent every known CI failure, staging/production dispatch
confusion, and Windows Git Credential Manager hang on **SCODI (`Malicounda/app`)**.

## Golden Rules (Non-Negotiable)

1. **Never stage generated, mobile build, or local documentation artifacts.**
   - Forbidden paths: `android/`, `ios/`, `client/src/lib/otaBuildInfo.ts`, `DOCUMENTATION/` (all project documentation, audits, Word/PDF exports, and local portable tools like `AS000491_Fixi` MUST remain strictly local and never be committed or pushed to GitHub).
   - Always stage explicitly (`git add -- <file1> <file2> ...`), never `git add -A` or `git add .`.
2. **Always run local pre-flight BEFORE pushing to `main`.**
   - CI (`.github/workflows/ci.yml`) runs BOTH root `npm run check` AND `client` `npm run type-check`, plus OpenAPI validation, Jest (backend), Vitest (client), `npm audit` (critical), and Gitleaks.
   - Never run `npx vitest` at the repo root (it fails on missing `theme.json`). Backend tests use `npm test` (Jest); frontend tests use `npm --prefix client test` (Vitest).
3. **Never hang on `git credential fill` on Windows.**
   - Always pass `-C <repo>` (where `credential.https://github.com.username` is configured), `path=Malicounda/app.git`, `GCM_INTERACTIVE=never`, `GIT_TERMINAL_PROMPT=0`, and a `15s` timeout.
   - Never print tokens, passwords, or secrets.
4. **Distinguish Staging (`workflow_run`) from Production (`workflow_dispatch`).**
   - Pushing to `main` triggers **CI** → auto **Staging CD** (`event: workflow_run`).
   - Production ONLY deploys via `workflow_dispatch` on `deploy.yml` with:
     - `ref: "main"`
     - `deploy_target: "production-pipeline"`
     - `confirm_production: "DEPLOY-PRODUCTION"`
   - `deploy.yml` uses `concurrency: { group: cd-deploy-scodi, cancel-in-progress: false }`. If Staging CD is already running, a Production dispatch queues safely behind it (~5-6 min total).

---

## Standard Procedure

### Step 1 - Local Pre-Flight Gate (Required before commit/push)

Run the bundled pre-flight script against the target repo:

```powershell
node .agents/skills/scodi-cicd-deploy/scripts/preflight.mjs --repo "<REPO_PATH>"
```

Add `--full` whenever changing backend controllers/routes, dependencies, Vite/Rollup config, or shared schemas (runs Jest + Vitest + production builds):

```powershell
node .agents/skills/scodi-cicd-deploy/scripts/preflight.mjs --repo "<REPO_PATH>" --full
```

Pre-flight checks:
- Guard against accidentally staged `android/`, `ios/`, `DOCUMENTATION/`, or `client/src/lib/otaBuildInfo.ts`
- `npm run build:shared`
- `npm run check` (root TypeScript)
- `npm --prefix client run type-check` (client TypeScript - catches interface mismatches that root `tsc` misses)
- `npm run openapi:validate`
- With `--full`: `npm test` (Jest with test secrets), `npm --prefix client test` (Vitest), `npm run build:server`, `npm --prefix client run build`

### Step 2 - Clean Stage, Commit & Push

1. Stage only intended files:
   ```powershell
   git -C "<REPO_PATH>" add -- <path1> <path2> ...
   git -C "<REPO_PATH>" diff --cached --stat
   ```
2. Verify zero forbidden files in `--cached --stat`, then commit and push:
   ```powershell
   git -C "<REPO_PATH>" commit -m "<conventional-message>"
   git -C "<REPO_PATH>" push origin main
   ```

### Step 3 - Dispatch Production CD (Non-Blocking)

Use [cd_ops.py](./scripts/cd_ops.py) instead of ad-hoc curl/PowerShell commands:

```powershell
python .agents/skills/scodi-cicd-deploy/scripts/cd_ops.py --repo "<REPO_PATH>" dispatch-prod
```

What it does safely:
- Reads the cached GitHub token via `git -C <repo> credential fill` with `GCM_INTERACTIVE=never`, `GIT_TERMINAL_PROMPT=0`, `timeout=15`.
- Checks recent runs for the current `HEAD` SHA and refuses to create a duplicate `workflow_dispatch` if one is already `queued` or `in_progress`.
- Dispatches `deploy.yml` (`production-pipeline` + `DEPLOY-PRODUCTION`) and prints the HTTP status (`204`).

### Step 4 - Wait & Verify Live Production + OTA

Wait ~3-5 minutes (using a timer, never a shell sleep loop), then run:

```powershell
python .agents/skills/scodi-cicd-deploy/scripts/cd_ops.py --repo "<REPO_PATH>" verify
```

Confirm ALL 4 checks pass:
1. `CI - Build, Tests & Security` on `HEAD` SHA: `completed | success`.
2. `CD - Staging (auto) & Production (manual approval)` with `event=workflow_dispatch` on `HEAD` SHA: `completed | success`.
3. `https://syscodi.org/api/health/ready`: `200 OK` (`status: "ok"`, `db: "ok"`, `redis: "ok"`, `storage: "s3"`).
4. `https://syscodi.org/ota/chasse/manifest.json`: `200 OK` with updated `bundleId`.

---

## Troubleshooting Reference

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| `git credential fill` hangs forever on Windows | Invoked outside repo dir (missing `credential.https://github.com.username`) or without `GCM_INTERACTIVE=never` | Always use [cd_ops.py](./scripts/cd_ops.py) with `--repo "<REPO_PATH>"` |
| Production not updated even though CD is green | Only automatic Staging CD (`event: workflow_run`) ran after push | Run `cd_ops.py --repo "<REPO_PATH>" dispatch-prod` and check `event: workflow_dispatch` |
| CI fails on `client` TypeScript after root `tsc` passed | `client/tsconfig.json` checked separately by `npm --prefix client run type-check` | Always run `preflight.mjs` before pushing |
| `npx vitest` fails with `theme.json ENOENT` | Vitest invoked at repo root instead of `client/` | Run `npm test` for backend (Jest) and `npm --prefix client test` for frontend (Vitest) |
| Gitleaks fails CI | Secret/token/key committed in file or history | Remove secret, rotate if real, never commit `.env` or tokens |
| SSH bash script syntax errors from Windows PowerShell | CRLF (`\r\n`) line endings piped into Linux `bash -s` | Always strip CR: `($script -replace "`r","") \| ssh -i "$HOME\.ssh\id_ed25519_scodi_vps" -o BatchMode=yes -o ConnectTimeout=10 ubuntu@51.161.161.181 "bash -s"` |
| `psql: database "scodi" does not exist` on VPS | Production PostgreSQL database is named `scodi_prod` | Use `sudo -u postgres psql -d scodi_prod` |
