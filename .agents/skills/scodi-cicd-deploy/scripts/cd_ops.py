#!/usr/bin/env python3
"""
SCODI GitHub Actions CD & Live Production Verification Helper.
Prevents Windows git-credential-manager hangs and Staging/Production confusion.

Usage:
  python cd_ops.py --repo <path> status
  python cd_ops.py --repo <path> dispatch-prod
  python cd_ops.py --repo <path> dispatch-staging
  python cd_ops.py --repo <path> verify
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

OWNER_REPO = "Malicounda/app"
PROD_BASE_URL = "https://syscodi.org"


def get_head_sha(repo_dir: str) -> str:
    p = subprocess.run(
        ["git", "-C", repo_dir, "rev-parse", "--short=7", "HEAD"],
        text=True,
        capture_output=True,
        timeout=10,
        check=True,
    )
    return p.stdout.strip()


def get_github_token(repo_dir: str) -> str:
    env = dict(os.environ)
    env["GCM_INTERACTIVE"] = "never"
    env["GIT_TERMINAL_PROMPT"] = "0"
    p = subprocess.run(
        ["git", "-C", repo_dir, "credential", "fill"],
        input=f"protocol=https\nhost=github.com\npath={OWNER_REPO}.git\n\n",
        text=True,
        capture_output=True,
        timeout=15,
        env=env,
        check=True,
    )
    tokens = [
        line.split("=", 1)[1].strip()
        for line in p.stdout.splitlines()
        if line.startswith("password=")
    ]
    if not tokens:
        raise RuntimeError(
            "No GitHub credential found. Check `git -C <repo> config credential.https://github.com.username`."
        )
    return tokens[0]


def gh_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "scodi-cicd-skill",
    }


def fetch_runs(token: str, per_page: int = 8) -> list:
    req = urllib.request.Request(
        f"https://api.github.com/repos/{OWNER_REPO}/actions/runs?per_page={per_page}",
        headers=gh_headers(token),
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8")).get("workflow_runs", [])


def print_runs(runs: list, head_sha: str) -> None:
    print(f"=== GITHUB ACTIONS RUNS (local HEAD: {head_sha}) ===")
    for r in runs:
        sha7 = (r.get("head_sha") or "")[:7]
        mark = "*" if sha7 == head_sha else " "
        print(
            f"{mark} {r.get('id')} | {r.get('event'):17s} | {sha7} | "
            f"{str(r.get('status')):11s} | {str(r.get('conclusion')):9s} | "
            f"{r.get('updated_at')} | {r.get('name')}"
        )


def dispatch_workflow(token: str, target: str, confirm: str, head_sha: str) -> None:
    runs = fetch_runs(token, per_page=8)
    print_runs(runs, head_sha)

    active_dispatch = [
        r
        for r in runs
        if (r.get("head_sha") or "")[:7] == head_sha
        and r.get("event") == "workflow_dispatch"
        and r.get("status") in ("queued", "in_progress")
    ]
    if active_dispatch:
        print(
            f"\n[cd_ops] A workflow_dispatch run (#{active_dispatch[0].get('id')}) "
            f"is already {active_dispatch[0].get('status')} for {head_sha}. Skipping duplicate dispatch."
        )
        return

    payload = {
        "ref": "main",
        "inputs": {
            "deploy_target": target,
            "confirm_production": confirm,
        },
    }
    req = urllib.request.Request(
        f"https://api.github.com/repos/{OWNER_REPO}/actions/workflows/deploy.yml/dispatches",
        data=json.dumps(payload).encode("utf-8"),
        headers={**gh_headers(token), "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        print(f"\n[cd_ops] Dispatched deploy.yml ({target}) -> HTTP {resp.status}")


def verify_live(token: str, head_sha: str) -> int:
    runs = fetch_runs(token, per_page=8)
    print_runs(runs, head_sha)

    ci_ok = any(
        (r.get("head_sha") or "")[:7] == head_sha
        and "CI" in (r.get("name") or "")
        and r.get("status") == "completed"
        and r.get("conclusion") == "success"
        for r in runs
    )
    prod_cd_ok = any(
        (r.get("head_sha") or "")[:7] == head_sha
        and r.get("event") == "workflow_dispatch"
        and "CD" in (r.get("name") or "")
        and r.get("status") == "completed"
        and r.get("conclusion") == "success"
        for r in runs
    )

    print("\n=== LIVE PRODUCTION CHECKS ===")
    health_ok = False
    try:
        req = urllib.request.Request(
            f"{PROD_BASE_URL}/api/health/ready",
            headers={"User-Agent": "scodi-cicd-skill"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            print(f"Health ({resp.status}): {body[:300]}")
            data = json.loads(body)
            health_ok = (
                resp.status == 200
                and data.get("status") == "ok"
                and data.get("db") == "ok"
            )
    except Exception as exc:
        print(f"Health ERROR: {exc}")

    try:
        req = urllib.request.Request(
            f"{PROD_BASE_URL}/", headers={"User-Agent": "scodi-cicd-skill"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
            m = re.search(r"<title>(.*?)</title>", html, re.S | re.I)
            print(f"Live HTML <title>: {m.group(1).strip() if m else 'N/A'}")
    except Exception as exc:
        print(f"HTML title ERROR: {exc}")

    ota_ok = False
    try:
        req = urllib.request.Request(
            f"{PROD_BASE_URL}/ota/chasse/manifest.json",
            headers={"User-Agent": "scodi-cicd-skill"},
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            ota = json.loads(resp.read().decode("utf-8"))
            print(
                f"OTA manifest ({resp.status}): bundleId={ota.get('bundleId')} "
                f"version={ota.get('version')}"
            )
            ota_ok = resp.status == 200 and bool(ota.get("bundleId"))
    except Exception as exc:
        print(f"OTA manifest ERROR: {exc}")

    print("\n=== SUMMARY ===")
    print(f"  CI green ({head_sha}):         {'OK' if ci_ok else 'PENDING/FAIL'}")
    print(f"  Prod CD green ({head_sha}):    {'OK' if prod_cd_ok else 'PENDING/FAIL'}")
    print(f"  Live health ready:             {'OK' if health_ok else 'FAIL'}")
    print(f"  Live OTA manifest:             {'OK' if ota_ok else 'FAIL'}")
    return 0 if (ci_ok and prod_cd_ok and health_ok and ota_ok) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="SCODI CD Operations Helper")
    parser.add_argument("--repo", required=True, help="Path to local git repository")
    parser.add_argument(
        "action",
        choices=["status", "dispatch-prod", "dispatch-staging", "verify"],
        help="Action to perform",
    )
    args = parser.parse_args()

    head_sha = get_head_sha(args.repo)
    token = get_github_token(args.repo)

    if args.action == "status":
        print_runs(fetch_runs(token, per_page=8), head_sha)
        return 0
    if args.action == "dispatch-prod":
        dispatch_workflow(token, "production-pipeline", "DEPLOY-PRODUCTION", head_sha)
        return 0
    if args.action == "dispatch-staging":
        dispatch_workflow(token, "staging", "", head_sha)
        return 0
    if args.action == "verify":
        return verify_live(token, head_sha)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except urllib.error.HTTPError as e:
        print(f"[cd_ops] HTTP Error {e.code}: {e.read().decode('utf-8', errors='ignore')}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"[cd_ops] ERROR: {e}", file=sys.stderr)
        sys.exit(1)
