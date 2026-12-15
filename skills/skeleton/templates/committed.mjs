#!/usr/bin/env node
// Refuses to deploy anything that is not committed AND on GitHub.
//
// Why: the repo is the only copy of this code that survives the laptop. A
// deploy from a dirty tree puts something live that exists nowhere else — and
// the day the machine dies, the running app is a version nobody can rebuild
// or roll back to. So every release is a commit, and every commit is pushed
// before it ships.
//
// It also stamps the short SHA into the build, so the live app can say which
// commit it is (Account -> Build) instead of anyone guessing from a file hash.

import { execSync } from "node:child_process";

const git = (cmd) => execSync("git " + cmd, { encoding: "utf8" }).trim();

// The repo's web address, derived rather than hardcoded, so this file can be
// copied into any project unchanged.
function repoUrl() {
  try {
    return git("remote get-url origin")
      .replace(/^git@github\.com:/, "https://github.com/")
      .replace(/\.git$/, "");
  } catch (e) { return ""; }
}

const dirty = git("status --porcelain");
if (dirty) {
  console.error("\nUncommitted changes. Commit them before deploying:\n");
  console.error(dirty.split("\n").map((l) => "  " + l).join("\n"));
  console.error("\nThe repo is the copy that survives the laptop — nothing ships ahead of it.\n");
  process.exit(1);
}

const branch = git("rev-parse --abbrev-ref HEAD");
const head = git("rev-parse HEAD");

try { execSync(`git fetch -q origin ${branch}`, { stdio: "ignore" }); } catch (e) {
  console.error(`\nBranch "${branch}" is not on GitHub yet. Push it first:\n`);
  console.error(`  git push -u origin ${branch}\n`);
  process.exit(1);
}

let remote = "";
try { remote = git(`rev-parse origin/${branch}`); } catch (e) {}
if (remote !== head) {
  console.error(`\n"${branch}" has commits that are not on GitHub. Push them first:\n`);
  console.error(`  git push origin ${branch}\n`);
  console.error(`  local  ${head.slice(0, 7)}`);
  console.error(`  GitHub ${remote ? remote.slice(0, 7) : "(nothing)"}\n`);
  process.exit(1);
}

console.log(`Deploying ${branch} @ ${head.slice(0, 7)} — ${git("log -1 --format=%s")}`);
console.log(`  ${repoUrl()}/commit/${head}`);
