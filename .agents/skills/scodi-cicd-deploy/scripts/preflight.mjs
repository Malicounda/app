#!/usr/bin/env node
/**
 * SCODI CI/CD Local Pre-Flight Gate
 * Mirrors .github/workflows/ci.yml checks locally before pushing to main.
 *
 * Usage:
 *   node preflight.mjs --repo <path> [--full]
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
let repoDir = process.cwd();
let fullMode = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--repo" && args[i + 1]) {
    repoDir = path.resolve(args[i + 1]);
    i++;
  } else if (args[i] === "--full") {
    fullMode = true;
  }
}

if (!fs.existsSync(path.join(repoDir, "package.json"))) {
  console.error(`[preflight] ERROR: package.json not found in ${repoDir}`);
  process.exit(1);
}

const isWin = process.platform === "win32";
const npmBin = isWin ? "npm.cmd" : "npm";

function runStep(label, cmd, cmdArgs, extraEnv = {}) {
  console.log(`\n[preflight] ==> ${label}`);
  const res = spawnSync(cmd, cmdArgs, {
    cwd: repoDir,
    stdio: "inherit",
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    console.error(`\n[preflight] FAILED at step: ${label} (exit ${res.status})`);
    process.exit(res.status || 1);
  }
}

// 1. Guard against accidentally staged forbidden paths
console.log(`[preflight] Checking staged files in ${repoDir}...`);
const stagedRaw = execFileSync("git", ["-C", repoDir, "diff", "--cached", "--name-only"], {
  encoding: "utf8",
}).trim();
const stagedFiles = stagedRaw ? stagedRaw.split(/\r?\n/).filter(Boolean) : [];
const forbiddenPatterns = [
  /^android\//,
  /^ios\//,
  /^DOCUMENTATION\//i,
  /^client\/src\/lib\/otaBuildInfo\.ts$/,
  /(^|\/)\.env(\.|$)/,
];
const forbiddenStaged = stagedFiles.filter((f) =>
  forbiddenPatterns.some((re) => re.test(f))
);
if (forbiddenStaged.length > 0) {
  console.error("[preflight] BLOCKED: Forbidden files are staged in git index:");
  for (const f of forbiddenStaged) console.error(`  - ${f}`);
  console.error("Run `git reset -- <file>` before committing.");
  process.exit(2);
}
console.log(`[preflight] Staged files check OK (${stagedFiles.length} staged).`);

// 2. Fast CI parity checks (always run)
runStep("Build shared types", npmBin, ["run", "build:shared"]);
runStep("Type-check root TypeScript (npm run check)", npmBin, ["run", "check"]);
runStep("Type-check client TypeScript (client type-check)", npmBin, ["--prefix", "client", "run", "type-check"]);
runStep("Validate OpenAPI spec", npmBin, ["run", "openapi:validate"]);

// 3. Full CI parity checks (tests + prod bundles)
if (fullMode) {
  runStep("Run backend tests (Jest)", npmBin, ["test"], {
    NODE_ENV: "test",
    JWT_SECRET: "ci-test-jwt-secret-not-for-prod-use-only",
    SESSION_SECRET: "ci-test-session-secret-not-for-prod-use-only",
  });
  runStep("Run frontend tests (Vitest)", npmBin, ["--prefix", "client", "test"]);
  runStep("Build server bundle", npmBin, ["run", "build:server"]);
  runStep("Build client production bundle", npmBin, ["--prefix", "client", "run", "build"]);
}

console.log(`\n[preflight] ALL CHECKS PASSED (${fullMode ? "full" : "fast"} mode). Safe to push.`);
