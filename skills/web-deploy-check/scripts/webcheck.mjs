#!/usr/bin/env node
// The web deploy final check: the last gate before anything goes live.
//
//   npm run webcheck                      full report, asks the access/payments question at the end
//   npm run webcheck -- --yes             never prompt (this is how deploy runs it)
//   npm run webcheck -- --offline         static checks only, no network
//   npm run webcheck -- --only=api,seo    security | live | api | seo | manual
//   npm run webcheck -- --url=https://x   probe this site instead of the production one
//   npm run webcheck -- --done=sitemapSubmitted      tick off a manual step (:na marks it not applicable)
//   npm run webcheck -- --accept=audit:next --reason="not used in a static export"
//                                         accept one FAIL, on the record, in .deploy-manual.json
//
// FAIL = genuinely dangerous, exits 1. WARN = advisory, exits 0. Every finding
// says what it is, where, and what to do about it.
//
// It only ever READS: probes are anonymous GETs/POSTs with empty bodies against
// this project's own services, nothing is written to any backend. It does write
// two local things: public/sitemap.xml + public/robots.txt if the project has
// none (pass --no-write to stop that), and .deploy-manual.json (what the user has
// done by hand, and what they answered about payments / access codes).
//
// The Firebase web config (apiKey, appId...) is public by design and is NOT a
// finding. What matters is what stands behind it: rules, App Check, key
// restrictions. The "api" group reads those for real instead of assuming.
//
// Plain Node ESM, no dependencies. Copy this file to a new project's tools/;
// the project-specific bits are the DEFAULTS and KNOWN_HOSTS below.

import { execSync, spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, relative, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import tls from "node:tls";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const p = (...a) => join(ROOT, ...a);
const read = (f) => { try { return readFileSync(f, "utf8"); } catch (e) { return null; } };
const sh = (cmd) => execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
const today = () => new Date().toISOString().slice(0, 10);

// --- arguments --------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = (n) => argv.includes("--" + n);
const opt = (n) => {
  const i = argv.findIndex((a) => a === "--" + n || a.startsWith("--" + n + "="));
  if (i < 0) return null;
  return argv[i].includes("=") ? argv[i].split("=").slice(1).join("=") : argv[i + 1];
};
const OFFLINE = flag("offline");
const ONLY = opt("only") ? opt("only").split(",") : null;
const wants = (g) => !ONLY || ONLY.includes(g);

// --- the tracking file ------------------------------------------------------
// Checked in on purpose: "the user already did this" has to survive a new laptop.
const MANUAL_FILE = p(".deploy-manual.json");
const loadManual = () => { try { return JSON.parse(read(MANUAL_FILE)); } catch (e) { return null; } };
let manual = loadManual();
const saveManual = () => writeFileSync(MANUAL_FILE, JSON.stringify(manual, null, 2) + "\n");

function guessSite() {
  const cors = read(p("cors.json"));
  try {
    const o = JSON.parse(cors).flatMap((r) => r.origin || []).filter((x) => x.startsWith("https://") && !/\.(web\.app|firebaseapp\.com)$/.test(x) && !x.includes("--") && !x.includes("//www."));
    if (o[0]) return o[0];
  } catch (e) {}
  try { return `https://${JSON.parse(read(p(".firebaserc"))).projects.default}.web.app`; } catch (e) {}
  return "http://localhost:5173";
}
if (!manual) {
  manual = {
    site: guessSite(),
    schemaTypes: ["SoftwareApplication", "EducationalApplication", "WebApplication"],
    steps: {},
    access: null,
    accepted: {},
  };
  if (!flag("no-write")) saveManual();
}
manual.steps = manual.steps || {};
manual.accepted = manual.accepted || {};

const PRODUCT = (() => { try { return JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8")).name; } catch (e) { return "Product"; } })();
const SITE = (opt("url") || manual.site).replace(/\/$/, "");
const SITE_HOST = new URL(SITE).hostname;

if (opt("done")) {
  for (const k of opt("done").split(",")) {
    const [key, mark] = k.split(":");
    manual.steps[key] = { done: mark !== "na", na: mark === "na", at: today() };
  }
  saveManual();
  console.log("Recorded in .deploy-manual.json: " + opt("done"));
  process.exit(0);
}
if (opt("accept")) {
  const reason = opt("reason");
  if (!reason) { console.error('Give the reason: --accept=<id> --reason="why this is fine"'); process.exit(1); }
  manual.accepted[opt("accept")] = { reason, at: today() };
  saveManual();
  console.log(`Accepted ${opt("accept")}: ${reason}\nIt still prints, flagged ACCEPT, and the deploy stops blocking on it.`);
  process.exit(0);
}

// --- findings ---------------------------------------------------------------
const GROUPS = {
  security: "1. SECURITY (static, runs on the repo and the build)",
  live: "2. LIVE PROBE (the running site)",
  api: "3. API CHECK: can a stranger reach anyone's data or spend the money?",
  seo: "4. SEO / GEO / DISCOVERABILITY",
  manual: "5. MANUAL STEPS (a script cannot do these)",
};
const F = [];
// level: FAIL | WARN | ok | info.  id is stable so a FAIL can be accepted on the record.
function add(group, level, id, title, where = "", fix = "") {
  const acc = manual.accepted[id];
  if (level === "FAIL" && acc) { F.push({ group, level: "ACCEPT", id, title, where, fix: `accepted ${acc.at}: ${acc.reason}` }); return; }
  F.push({ group, level, id, title, where, fix });
}
const ok = (g, t, w) => add(g, "ok", "", t, w);
const info = (g, t, w) => add(g, "info", "", t, w);

// --- file helpers -----------------------------------------------------------
const BINARY = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".woff", ".woff2", ".ttf", ".otf", ".zip", ".gz", ".mp3", ".mp4", ".webm", ".wasm", ".icns", ".car", ".a", ".o", ".dylib"]);
function walk(dir, skip = /(^|\/)(node_modules|\.git|\.next)(\/|$)/) {
  const out = [];
  let ents = [];
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    const f = join(dir, e.name);
    if (skip.test(relative(ROOT, f))) continue;
    if (e.isDirectory()) out.push(...walk(f, skip)); else out.push(f);
  }
  return out;
}
const rel = (f) => relative(ROOT, f);
function textOf(f, max = 6 << 20) {
  if (BINARY.has(extname(f).toLowerCase())) return null;
  try { if (statSync(f).size > max) return null; return readFileSync(f, "utf8"); } catch (e) { return null; }
}
const isGit = existsSync(p(".git"));
const projectFiles = () => isGit ? sh("git ls-files -z --cached --others --exclude-standard").split("\0").filter(Boolean).filter((f) => existsSync(p(f))) : walk(ROOT).map(rel);
const trackedSet = () => isGit ? new Set(sh("git ls-files -z").split("\0").filter(Boolean)) : new Set();
const srcFiles = () => ["src", "app"].flatMap((d) => walk(p(d))).filter((f) => /\.(m?js|jsx|ts|tsx)$/.test(f));
const lineOf = (text, idx) => text.slice(0, idx).split("\n").length;
const redact = (s) => s.slice(0, 7) + "..(" + s.length + " chars)";

// =============================================================================
// 1. SECURITY
// =============================================================================
const G1 = "security";

// Secret shapes. A Google "AIza" key is handled separately: in a Firebase web
// app it is public by design, so it is reported as INFO and only becomes a
// finding if it is not the Firebase web key or if the API check shows it can
// reach something it should not.
const SECRET_RULES = [
  ["private key", /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ["service-account JSON", /"type"\s*:\s*"service_account"/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["AWS secret key", /aws_?secret_?access_?key["'\s:=]+[A-Za-z0-9\/+=]{40}/i],
  ["bearer token", /\bBearer\s+[A-Za-z0-9\-._~+\/]{24,}=*/],
  ["Stripe live key", /\b[sr]k_live_[0-9a-zA-Z]{16,}/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["LLM API key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ["Google OAuth client secret", /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
];
const GOOGLE_KEY = /\bAIza[0-9A-Za-z_-]{35}\b/g;
const SELF = "tools/webcheck.mjs";   // its own rule text would match itself

// names that must never be tracked, never be unignored, and never reach out/
const SECRET_NAME = /(^|\/)(\.env(\.[^/]+)?|[^/]*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|dsa|ecdsa|ed25519)|\.netrc|\.npmrc|credentials\.json|[^/]*service[-_]?account[^/]*\.json|[^/]*-firebase-adminsdk-[^/]*\.json)$/i;
const ENV_EXAMPLE = /\.env\.(example|sample|template)$/;
// harmless to keep in git, but serving them tells an attacker how the project is built
const LEAK_NAME = /(^|\/)(\.firebaserc|firebase\.json|package(-lock)?\.json|cors\.json|firestore\.(rules|indexes\.json)|storage\.rules|\.DS_Store|\.git(\/.*)?|[^/]*\.log|\.deploy-manual\.json)$/;

async function securitySecrets() {
  const files = projectFiles();
  const tracked = trackedSet();
  const treeValues = new Set();
  const hits = [];
  const gkeys = new Map();
  for (const f of files) {
    if (f === SELF || f.startsWith("public/vendor/")) continue;
    const text = textOf(p(f), 3 << 20);
    if (!text) continue;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.includes("webcheck:ignore")) continue;
      for (const [rule, re] of SECRET_RULES) {
        const m = re.exec(l);
        if (m) { hits.push({ rule, f, line: i + 1, val: m[0], tracked: tracked.has(f) }); treeValues.add(m[0]); }
      }
      for (const m of l.matchAll(GOOGLE_KEY)) { if (!gkeys.has(m[0])) gkeys.set(m[0], []); gkeys.get(m[0]).push(`${f}:${i + 1}`); }
    }
  }
  const seen = new Set();
  for (const h of hits) {
    const k = h.rule + h.f;
    if (seen.has(k)) continue; seen.add(k);
    add(G1, "FAIL", `secret:${h.rule}:${h.f}`, `${h.rule} in ${h.tracked ? "a tracked" : "an untracked, not-ignored"} file`,
      `${h.f}:${h.line}  (${redact(h.val)})`,
      "Remove it, then ROTATE it: a key that has touched git is burnt. " + (h.tracked ? "" : "It is not committed yet; add it to .gitignore or delete it before it is."));
  }
  if (!hits.length) ok(G1, `No private keys, tokens or service-account JSON in ${files.length} project files`);
  globalThis.__gkeys = gkeys;

  // history: what was ever committed and is still in the repo's past
  if (isGit && !flag("skip-history")) {
    const hist = new Map();
    await new Promise((res) => {
      const c = spawn("git", ["log", "-p", "--all", "--no-color", "-U0", "--no-ext-diff"], { cwd: ROOT });
      const rl = createInterface({ input: c.stdout });
      let sha = "", file = "", n = 0;
      rl.on("line", (l) => {
        if (l.startsWith("commit ") && /^commit [0-9a-f]{40}/.test(l)) { sha = l.slice(7, 14); return; }
        if (l.startsWith("diff --git ")) { file = (l.match(/ b\/(.*)$/) || [])[1] || ""; return; }
        if (l.startsWith("@@")) { n = parseInt((l.match(/\+(\d+)/) || [])[1] || "0", 10) - 1; return; }
        if (!l.startsWith("+") || l.startsWith("+++")) return;
        n++;
        if (file === SELF || BINARY.has(extname(file).toLowerCase()) || l.length > 400000) return;
        for (const [rule, re] of SECRET_RULES) {
          const m = re.exec(l);
          if (m && !treeValues.has(m[0])) { const k = rule + file; if (!hist.has(k)) hist.set(k, { rule, file, sha, n, val: m[0] }); }
        }
      });
      c.on("close", res); c.on("error", res);
    });
    for (const h of hist.values())
      add(G1, "FAIL", `history:${h.rule}:${h.file}`, `${h.rule} in git HISTORY (no longer in the tree)`,
        `${h.file}:${h.n} at commit ${h.sha}  (${redact(h.val)})`,
        "Deleting the line does not help; the commit is still on GitHub. Rotate the secret. Only rewrite history (git filter-repo) if you must, and only with the user's say-so.");
    if (!hist.size) ok(G1, "No secrets in git history (git log -p --all, every added line)");
    // sensitive file names that were ever added
    try {
      const ever = new Set(sh("git log --all --name-only --diff-filter=A --pretty=format:").split("\n").filter(Boolean));
      for (const f of ever) if (SECRET_NAME.test(f) && !ENV_EXAMPLE.test(f) && !tracked.has(f))
        add(G1, "FAIL", `history-file:${f}`, "A secret-type file was committed once and deleted", f, "Rotate whatever it held; it is still in history.");
    } catch (e) {}
  }

  // names that must not be tracked
  for (const f of files) if (SECRET_NAME.test(f) && !ENV_EXAMPLE.test(f))
    add(G1, "FAIL", `secretfile:${f}`, `${tracked.has(f) ? "Tracked" : "Untracked-but-not-ignored"} secret-type file`, f,
      (tracked.has(f) ? `git rm --cached ${f} && echo '${f}' >> .gitignore, then rotate what it held` : `echo '${f}' >> .gitignore`));
  if (tracked.has(".firebaserc")) info(G1, ".firebaserc is tracked: contains project aliases only, not a secret");
}

function securityBuild() {
  const out = p("out");
  if (!existsSync(out)) { add(G1, "WARN", "no-out", "No out/ build to inspect", "out/", "Run npm run build, then run this again. (deploy does this for you.)"); return; }
  const files = walk(out, /$^/);
  const maps = files.filter((f) => f.endsWith(".map"));
  // firebase.json `ignore` ("**/.*") keeps dotfiles off the server even if they are in out/
  let dotIgnored = false; try { dotIgnored = [].concat(JSON.parse(read(p("firebase.json"))).hosting || []).some((h) => (h.ignore || []).includes("**/.*")); } catch (e) {}
  const leak = files.filter((f) => (SECRET_NAME.test(rel(f)) || (LEAK_NAME.test(rel(f)) && !(dotIgnored && /(^|\/)\.[^/]+$/.test(rel(f))))) && !/\.map$/.test(f));
  for (const f of leak.slice(0, 10)) add(G1, "FAIL", `out-leak:${rel(f)}`, "File in the build output will be served to the internet", rel(f), "Remove it from public/ (or the build) and rebuild.");
  if (!leak.length) ok(G1, `out/ holds ${files.length} files, none of them config, keys or .env`);
  if (maps.length)
    add(G1, "FAIL", "sourcemaps", `${maps.length} source maps in the build: anyone can read the original source of the app`,
      `${rel(maps[0])} ... (next.config.mjs: productionBrowserSourceMaps)`,
      "Set productionBrowserSourceMaps: false in next.config.mjs and rebuild. If you keep them on purpose (for readable production stack traces), accept it on the record: npm run webcheck -- --accept=sourcemaps --reason=\"...\"");
  else ok(G1, "No source maps in the build");

  // env values must not appear in what ships
  const envVals = [];
  for (const f of readdirSync(ROOT).filter((n) => /^\.env/.test(n) && !ENV_EXAMPLE.test(n))) {
    for (const line of (read(p(f)) || "").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*["']?([^"'#]*?)["']?\s*(#.*)?$/);
      if (!m) continue;
      const [, k, v] = m;
      if (k.startsWith("NEXT_PUBLIC_")) {
        if (/SECRET|PRIVATE|PASSWORD|TOKEN|SERVICE_?ACCOUNT/i.test(k)) add(G1, "FAIL", `envname:${k}`, "NEXT_PUBLIC_ variable named like a secret: it is inlined into the browser bundle", `${f}: ${k}`, "Rename it and move the value server-side.");
        if (/^NEXT_PUBLIC_(APPCHECK_DEBUG|USE_EMULATORS)$/.test(k) && /^(1|true)$/i.test(v)) add(G1, "FAIL", `envflag:${k}`, `${k} is ON in ${f}: the next build ships with it`, f, "Unset it before building for production (App Check debug mode bypasses attestation; emulators point the app at nothing).");
        if (k === "NEXT_PUBLIC_RUNTIME" && v === "local") add(G1, "FAIL", "envflag:runtime-local", `NEXT_PUBLIC_RUNTIME=local in ${f}: the build would run with no account and no backend`, f, "Remove it for production builds.");
      } else if (v.length >= 8 && !/^(true|false|\d+)$/.test(v)) envVals.push([k, v, f]);
    }
  }
  for (const [k, v, f] of envVals) {
    const inBuild = files.find((x) => !x.endsWith(".map") && (textOf(x) || "").includes(v));
    if (inBuild) add(G1, "FAIL", `envleak:${k}`, `The value of ${k} (from ${f}) appears in the build output`, rel(inBuild), "A server-side secret reached the client. Remove it from the bundle and rotate it.");
  }
  if (envVals.length && !F.some((x) => x.id.startsWith("envleak:"))) ok(G1, `${envVals.length} non-public .env value(s) checked: none appear in out/`);
}

function securityDeps() {
  const pkg = JSON.parse(read(p("package.json")) || "{}");
  const deps = Object.keys(pkg.dependencies || {});
  const hay = ["src", "app", "tools"].flatMap((d) => walk(p(d))).concat(readdirSync(ROOT).filter((n) => /\.(config|setup)\.(m?js|cjs|ts)$|^next\.config/.test(n)).map((n) => p(n)))
    .map((f) => textOf(f) || "").join("\n");
  const implicit = new Set(existsSync(p("app")) || existsSync(p("next.config.mjs")) ? ["next", "react", "react-dom"] : []);
  const unused = deps.filter((d) => !implicit.has(d) && !new RegExp("[\"'`/]" + d.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&") + "[\"'`/]").test(hay));
  if (unused.length) add(G1, "WARN", "unused-deps", `${unused.length} dependenc${unused.length > 1 ? "ies" : "y"} never imported in src/, app/ or tools/: ${unused.join(", ")}`, "package.json", `npm uninstall ${unused.join(" ")}`);
  else ok(G1, `All ${deps.length} dependencies are referenced somewhere in src/, app/ or tools/`);
}

function run(cmd, args, timeout = 120000) { return spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, timeout }); }

function securityAudit() {
  if (OFFLINE) { info(G1, "npm audit / outdated skipped (--offline)"); return; }
  const prod = run("npm", ["audit", "--omit=dev", "--json"]);
  let j = null; try { j = JSON.parse(prod.stdout); } catch (e) {}
  if (!j || j.error) { add(G1, "WARN", "audit-failed", "npm audit could not run", (j && j.error && j.error.summary) || "no network or no lockfile", "npm audit --omit=dev"); }
  else {
    const byPkg = {};
    for (const v of Object.values(j.vulnerabilities || {})) for (const a of v.via) if (typeof a === "object") {
      const e = (byPkg[a.name] = byPkg[a.name] || { sev: "low", adv: [], range: a.range });
      if (["moderate", "high", "critical"].indexOf(a.severity) > ["moderate", "high", "critical"].indexOf(e.sev)) e.sev = a.severity;
      e.adv.push(a);
    }
    const rank = { low: 0, moderate: 1, high: 2, critical: 3 };
    let soft = 0;
    const lock = (() => { try { return JSON.parse(read(p("package-lock.json"))).packages; } catch (e) { return {}; } })();
    const staticExport = /output:\s*["']export["']/.test(read(p("next.config.mjs")) || read(p("next.config.js")) || "");
    // packages that run on a server or at install time; in a browser-only project they never reach a visitor
    const NODE_ONLY = new Set(["@grpc/grpc-js", "tar", "@mapbox/node-pre-gyp", "firebase-admin", ...(staticExport ? ["next"] : [])]);
    for (const [name, e] of Object.entries(byPkg)) {
      const loc = (j.vulnerabilities[name].nodes || [])[0] || "node_modules/" + name;
      const v = (() => { try { return JSON.parse(read(p(loc, "package.json"))).version; } catch (x) { return ((lock[loc] || {}).version) || "not installed"; } })();
      const notShipped = (lock[loc] && (lock[loc].optional || lock[loc].dev)) || NODE_ONLY.has(name);
      const worst = e.adv.slice().sort((a, b) => rank[b.severity] - rank[a.severity])[0];
      const fixv = (j.vulnerabilities[name] || {}).fixAvailable;
      const instMajor = fixv && typeof fixv === "object" ? +((() => { try { return JSON.parse(read(p("node_modules", fixv.name, "package.json"))).version; } catch (x) { return "0"; } })().split(".")[0]) : 0;
      const downgrade = fixv && typeof fixv === "object" && instMajor && +fixv.version.split(".")[0] < instMajor;
      const fix = downgrade ? `npm's only suggestion is a DOWNGRADE (${fixv.name}@${fixv.version}); ignore it. Upgrade ${fixv.name} to its latest release instead (npm view ${fixv.name} version) or pin a patched ${name} with an "overrides" entry in package.json`
        : fixv && typeof fixv === "object" ? `npm install ${fixv.name}@${fixv.version}${fixv.isSemVerMajor ? "  (semver-major: test it)" : ""}` : fixv === true ? "npm audit fix" : "no automatic fix: upgrade past the advisory range by hand";
      if (rank[e.sev] >= 2 && notShipped) add(G1, "WARN", `audit:${name}`, `${name}@${v}: ${e.adv.length} advisor${e.adv.length > 1 ? "ies" : "y"} up to ${e.sev.toUpperCase()}, but it is server-side / install-time code that does not reach a browser in this project (${staticExport && name === "next" ? "static export: no Next server runs" : "node-only or optional dependency"}): ${worst.title}`, worst.url, `Still worth fixing in a routine upgrade: ${fix}`);
      else if (rank[e.sev] >= 2) add(G1, "FAIL", `audit:${name}`, `${name}@${v}: ${e.adv.length} advisor${e.adv.length > 1 ? "ies" : "y"}, worst ${e.sev.toUpperCase()}: ${worst.title}`, worst.url, `${fix}. If it cannot be reached in this app (e.g. a server-only code path in a static export), accept it: --accept=audit:${name} --reason="..."`);
      else soft++;
    }
    if (soft) add(G1, "WARN", "audit-soft", `${soft} more package(s) with moderate/low advisories in production dependencies`, "npm audit --omit=dev", "npm audit fix");
    if (!Object.keys(byPkg).length) ok(G1, "npm audit: no known vulnerabilities in production dependencies");
  }
  const all = run("npm", ["audit", "--json"]);
  try { const m = JSON.parse(all.stdout).metadata.vulnerabilities, pm = (j && j.metadata && j.metadata.vulnerabilities) || {};
    const dev = (m.high + m.critical) - ((pm.high || 0) + (pm.critical || 0));
    if (dev > 0) add(G1, "WARN", "audit-dev", `${dev} more high/critical advisories in dev-only tooling (never shipped to users)`, "npm audit", "npm audit fix"); } catch (e) {}
  const out = run("npm", ["outdated", "--json"]);
  try {
    const o = JSON.parse(out.stdout || "{}");
    const major = Object.entries(o).filter(([, v]) => v.latest && v.current && v.latest.split(".")[0] !== v.current.split(".")[0]).map(([k, v]) => `${k} ${v.current} -> ${v.latest}`);
    const n = Object.keys(o).length;
    if (n) add(G1, "WARN", "outdated", `${n} package(s) behind; ${major.length} a major version behind`, major.join(", ") || "patch/minor only", "npm outdated   (upgrade deliberately, one at a time, with the tests)");
    else ok(G1, "npm outdated: everything is current");
  } catch (e) {}
}

function securityDebug() {
  const files = srcFiles();
  const dbg = [], logs = [], sw = [], envs = [];
  const SW = /[?&]debug\b|\.(has|get)\(\s*["']debug["']|window\.__?DEBUG\b|\bDEBUG\s*=\s*(true|1)\b|localStorage\.getItem\(\s*["'][^"']*debug/i;
  const USER = /\b(email|password|passwd|token|uid|displayName|credential|secret|apiKey|idToken|currentUser)\b/i;
  for (const f of files) {
    const t = textOf(f) || ""; if (!t) continue;
    t.split("\n").forEach((l, i) => {
      if (/^\s*debugger\b/.test(l)) dbg.push(`${rel(f)}:${i + 1}`);
      if (/console\.(log|debug|info)\(/.test(l) && USER.test(l)) logs.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 90)}`);
      if (SW.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l)) sw.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 90)}`);
      const m = l.match(/NODE_ENV\s*(===|!==|==|!=)\s*["'](production|development)["']/);
      if (m && /debug|verbose|log|devtool|mock|bypass|skip/i.test(l)) envs.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 100)}`);
      if (/FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*["'][^"']+["']/.test(l)) add(G1, "FAIL", `debugtoken:${rel(f)}`, "A hard-coded App Check debug token: anyone who reads the bundle can bypass attestation", `${rel(f)}:${i + 1}`, "Remove it, delete the token in the Firebase console (App Check -> Manage debug tokens).");
    });
  }
  if (dbg.length) add(G1, "WARN", "debugger", `${dbg.length} debugger statement(s)`, dbg.slice(0, 5).join(", "), "Delete them.");
  if (logs.length) add(G1, "WARN", "console-userdata", `${logs.length} console.log call(s) that look like they print user data`, logs.slice(0, 4).join("\n        "), "Remove them, or log a count / id prefix instead of the value.");
  if (sw.length) add(G1, "WARN", "debug-switch", `${sw.length} debug switch(es) reachable from the URL, storage or window in shipped code`, sw.slice(0, 4).join("\n        "), "Confirm each one only reveals UI state. A switch that unlocks data, skips a check or widens access must not ship.");
  if (envs.length) add(G1, "WARN", "node-env", "NODE_ENV checks gating debug behaviour: confirm the direction is not inverted", envs.slice(0, 3).join("\n        "), "production must be the quiet one.");
  if (!dbg.length && !logs.length && !sw.length && !envs.length) ok(G1, "No debugger statements, user-data logging or debug switches found in src/ and app/");
}

// What each header would block, written for THIS kind of app (static SPA + Firebase).
function securityHeaders() {
  const fj = JSON.parse(read(p("firebase.json")) || "{}");
  const hosting = [].concat(fj.hosting || []);
  if (!hosting.length) { info(G1, "No hosting block in firebase.json: header check skipped"); return; }
  const cfg = {};
  for (const h of hosting) for (const r of h.headers || []) if (/^(\*\*|\/\*\*|\*\*\/\*)$/.test(r.source)) for (const x of r.headers) cfg[x.key.toLowerCase()] = x.value;
  globalThis.__cfgHeaders = cfg;
  const code = srcFiles().map((f) => textOf(f) || "").join("\n") + (read(p("app/layout.jsx")) || "");
  const uses = { mic: /getUserMedia|MediaRecorder/.test(code), screen: /getDisplayMedia/.test(code), geo: /geolocation/.test(code), inline: /dangerouslySetInnerHTML/.test(code) || existsSync(p("out/index.html")), worker: /new Worker\(/.test(code), wasm: /WebAssembly|\.wasm/.test(code), evalFn: /\bnew Function\(|[^.\w]eval\(/.test(code) };
  const perms = `camera=(${uses.mic ? "self" : ""}), microphone=(${uses.mic ? "self" : ""}), geolocation=(${uses.geo ? "self" : ""}), payment=()`;
  const hostsIn = [...new Set(srcFiles().flatMap((f) => [...(textOf(f) || "").matchAll(/https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)].map((m) => m[1])))].filter((h) => !IGNORE_HOSTS.test(h) && !/\.(local|invalid|test)$/.test(h) && h !== SITE_HOST);
  const connect = ["'self'", ...hostsIn.map((h) => "https://" + h), ...(hostsIn.some((h) => /googleapis/.test(h)) ? ["https://*.googleapis.com"] : [])];
  const imgHosts = hostsIn.filter((h) => !/googleapis|google\.com|gstatic/.test(h)).map((h) => "https://" + h);
  const csp = [`default-src 'self'`, `script-src 'self' 'unsafe-inline'${uses.evalFn ? " 'unsafe-eval'" : ""}${uses.wasm ? " 'wasm-unsafe-eval'" : ""} https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`,
    `connect-src ${[...new Set(connect)].join(" ")} blob: data:`, `img-src 'self' data: blob:${imgHosts.length ? " " + imgHosts.join(" ") : ""}`, `media-src 'self' blob:`, `style-src 'self' 'unsafe-inline'`, `font-src 'self' data:`,
    `worker-src 'self' blob:`, `frame-src 'self' https://www.google.com/recaptcha/ https://*.firebaseapp.com`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`].join("; ");
  const WANT = [
    ["content-security-policy", "Content-Security-Policy-Report-Only", csp,
      `The big one against injected script. Start as Report-Only so nothing breaks: a static Next export emits inline scripts, so 'unsafe-inline' (or per-build hashes) is needed, which weakens it. It WOULD block: any origin not listed above${uses.evalFn ? "; 'unsafe-eval' is included only because the source calls new Function()/eval (the grapher), which also weakens the policy, so drop it if that code goes" : ""}; and inline scripts if you later drop 'unsafe-inline'. Watch the console for violations for a week, then rename the key to Content-Security-Policy.`],
    ["x-content-type-options", "X-Content-Type-Options", "nosniff", "Stops the browser guessing a file's type. Would block: a script or stylesheet served with the wrong Content-Type. Low risk."],
    ["referrer-policy", "Referrer-Policy", "strict-origin-when-cross-origin", "Limits what other sites learn. Do NOT use no-referrer: Google API keys restricted by HTTP referrer, and reCAPTCHA, need the origin."],
    ["strict-transport-security", "Strict-Transport-Security", "max-age=63072000; includeSubDomains", "Browsers refuse plain http for this host. Firebase already sends a shorter max-age by default. Only add 'preload' once EVERY subdomain is https, because it is very hard to undo."],
    ["x-frame-options", "X-Frame-Options", "SAMEORIGIN", "Stops other sites framing this one (clickjacking). Use SAMEORIGIN, never DENY: sign-in embeds /__/auth/iframe from this same origin and DENY would break it. (Or use CSP frame-ancestors 'self', already in the policy above.)"],
    ["permissions-policy", "Permissions-Policy", perms, `Turns off browser features the app does not use. ${uses.mic ? "This app records audio, so microphone (and camera) stay on for 'self'; blocking them would break the recorder." : "Nothing in the source needs camera/microphone/geolocation."}`],
  ];
  const missing = WANT.filter(([k]) => !cfg[k] && !(k === "content-security-policy" && cfg["content-security-policy-report-only"]) && !(k === "x-frame-options" && /frame-ancestors/i.test(cfg["content-security-policy"] || "")));
  globalThis.__wantHeaders = WANT.map(([k]) => k);
  for (const [k] of WANT) if (!missing.some((m) => m[0] === k)) ok(G1, `Header configured in firebase.json: ${k}`);
  if (missing.length) {
    const block = `      {\n        "source": "**",\n        "headers": [\n` + missing.map(([, name, val]) => `          { "key": "${name}", "value": ${JSON.stringify(val)} }`).join(",\n") + `\n        ]\n      }`;
    add(G1, "WARN", "headers-missing", `${missing.length} security header(s) not configured in firebase.json: ${missing.map((m) => m[1]).join(", ")}`, "firebase.json -> hosting.headers",
      "Add this entry to the hosting.headers array (check each with the app open, then redeploy):\n" + block + "\n        What each would block:\n" + missing.map(([, n, , why]) => `          ${n}: ${why}`).join("\n"));
  }
}

// --- Firestore / Storage rules ---------------------------------------------
function parseRules(file) {
  const src = read(p(file)); if (!src) return null;
  const text = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const fns = {};
  // ponytail: a function body is taken up to the first closing brace on its own line; nested braces in a helper would need a real parser
  for (const m of text.matchAll(/function\s+(\w+)\s*\(([^)]*)\)\s*\{([\s\S]*?)\n\s*\}/g)) fns[m[1]] = (m[3].match(/return\s+([\s\S]*?);/) || [])[1] || m[3];
  const rows = [], stack = [];
  const re = /(function\s+\w+\s*\([^)]*\)\s*\{)|(service\s+[\w.]+\s*\{)|(match\s+(\S+)\s*\{)|(allow\s+([\w,\s]+?)\s*(?::\s*if\s+([\s\S]*?))?;)|(\})/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] || m[2]) stack.push(null);
    else if (m[3]) stack.push(m[4]);
    else if (m[8]) stack.pop();
    else if (m[5]) {
      let cond = (m[7] || "true").trim();
      for (let d = 0; d < 4; d++) cond = cond.replace(/\b(\w+)\s*\(([^()]*)\)/g, (x, n) => (fns[n] ? `(${fns[n]})` : x));
      rows.push({ path: stack.filter(Boolean).join("").replace(/^\/databases\/\{database\}\/documents/, "").replace(/^\/b\/\{bucket\}\/o/, "") || "/", ops: m[6].replace(/\s/g, ""), cond });
    }
  }
  return rows;
}
function who(cond) {
  if (/^\(?\s*false\s*\)?$/.test(cond)) return "nobody";
  if (!/request\.auth/.test(cond)) return "ANYONE, no sign-in";
  if (/request\.auth\.uid\s*==|==\s*request\.auth\.uid/.test(cond)) return "owner only (auth.uid == the path's uid)";
  if (/request\.auth\.token\./.test(cond)) return "holders of a custom claim / token field";
  // isAdmin(): the caller's own access/{uid} record says role == 'admin'. Inlined it has no `uid ==`, so it used to read as "any signed-in user".
  if (/\.data\.get\('role',\s*''\)\s*==\s*'admin'/.test(cond) && !/\|\|/.test(cond)) return "admins only (role 'admin' on the caller's access record)";
  // a write tied to the caller's own record, e.g. a code's counter bumped in the request that redeems it
  if (/\b(?:getAfter|get)\(\/databases\/\$\(database\)\/documents\/\w+\/\$\(request\.auth\.uid\)\)\.data\.\w+\s*==/.test(cond)) return "owner only (bound to the caller's own record)";
  return "ANY signed-in user";
}
function securityRules() {
  const fj = JSON.parse(read(p("firebase.json")) || "{}");
  const files = [[fj.firestore && (fj.firestore.rules || "firestore.rules"), "Firestore"], [fj.storage && (fj.storage.rules || "storage.rules"), "Storage"]].filter(([f]) => f);
  globalThis.__rulesOwnerOnly = true;
  for (const [file, label] of files) {
    const rows = parseRules(file);
    if (!rows) { add(G1, "FAIL", `rules-missing:${file}`, `${label} rules file not found but firebase.json points at it`, file, "Deploy nothing until the rules exist: without them the database is open or locked by default."); continue; }
    const lines = [];
    for (const r of rows) {
      const w = who(r.cond), write = /write|create|update|delete|\bget\b|list|read/.test(r.ops);
      lines.push(`${r.path}  [${r.ops}]  ${w}`);
      const root = /^\/\{[\w]+=\*\*\}$/.test(r.path);
      if (w.startsWith("ANYONE") && write) add(G1, "FAIL", `rules-open:${file}:${r.path}:${r.ops}`, `${label} rule lets ANYONE ${r.ops} with no sign-in`, `${file}  ${r.path}  if ${r.cond}`, "Require request.auth (and usually request.auth.uid == the owner's uid). Deploy the rules the moment it is fixed: npm run deploy:rules");
      else if (w === "ANY signed-in user" && write) { globalThis.__rulesOwnerOnly = false; add(G1, root ? "FAIL" : "WARN", `rules-signedin:${file}:${r.path}:${r.ops}`, `${label} rule lets any signed-in user ${r.ops}${root ? " EVERYTHING" : ""}: a stranger who signs up can reach it`, `${file}  ${r.path}`, "Scope it to the owner: request.auth.uid == uid, or to a claim."); }
    }
    info(G1, `${label} rules, who can reach what (${file}):\n        ` + lines.join("\n        "));
    if (!F.some((x) => x.id.startsWith(`rules-open:${file}`) || x.id.startsWith(`rules-signedin:${file}`))) ok(G1, `${label} rules: no path is open to anonymous users; nothing readable/writable by "any signed-in user"`);
  }
}

function securityCors() {
  let rows = null; try { rows = JSON.parse(read(p("cors.json"))); } catch (e) {}
  if (!rows) { info(G1, "No cors.json: Storage CORS check skipped"); return; }
  const origins = rows.flatMap((r) => r.origin || []);
  globalThis.__corsOrigins = origins;
  if (origins.includes("*")) add(G1, "FAIL", "cors-star", 'cors.json allows origin "*": any website can read files from the bucket with the visitor\'s credentials', "cors.json", "List the real origins only, then npm run cors");
  const http = origins.filter((o) => o.startsWith("http://") && !/localhost|127\.0\.0\.1/.test(o));
  if (http.length) add(G1, "WARN", "cors-http", `cors.json allows plain-http origins: ${http.join(", ")}`, "cors.json", "Use https.");
  info(G1, `Storage CORS (cors.json) allows: ${origins.join(", ")}`);
  if (!origins.includes("*")) ok(G1, `cors.json has no wildcard (${origins.length} explicit origins)`);
  if (OFFLINE) return;
  // what the bucket really has, if gcloud is signed in
  const cfg = read(p("src/config.js")) || ""; const bucket = (cfg.match(/storageBucket:[^"]*"([^"]+)"/) || [])[1];
  if (!bucket) return;
  const r = run("gcloud", ["storage", "buckets", "describe", `gs://${bucket}`, "--format=json(cors_config)"], 25000);
  try {
    const live = JSON.parse(r.stdout).cors_config.flatMap((x) => x.origin || []);
    if (live.includes("*")) add(G1, "FAIL", "cors-live-star", "The LIVE bucket allows origin *", bucket, "npm run cors (applies cors.json)");
    const missing = origins.filter((o) => !live.includes(o)), extra = live.filter((o) => !origins.includes(o));
    if (missing.length || extra.length) add(G1, "FAIL", "cors-drift", `Live bucket CORS differs from cors.json (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"})`, bucket, "npm run cors");
    else ok(G1, "Live bucket CORS (read with gcloud) matches cors.json");
  } catch (e) { info(G1, "Could not read the live bucket's CORS with gcloud (not signed in? `gcloud auth login`). The probe in the API check tests it anonymously instead."); }
}

// =============================================================================
// network helpers
// =============================================================================
const UA = "Mozilla/5.0 (compatible; webcheck/1.0; pre-deploy self-check)";
async function get(url, { method = "GET", headers = {}, body, redirects = 8 } = {}) {
  const chain = []; let cur = url;
  for (let i = 0; i <= redirects; i++) {
    const r = await fetch(cur, { method, headers: { "user-agent": UA, ...headers }, body, redirect: "manual", signal: AbortSignal.timeout(20000) });
    chain.push(`${r.status} ${cur}`);
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) { cur = new URL(loc, cur).href; continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    return { url: cur, status: r.status, headers: Object.fromEntries(r.headers), ct: r.headers.get("content-type") || "", buf, text: buf.toString("utf8"), chain };
  }
  throw new Error("too many redirects");
}
const tryGet = async (...a) => { try { return await get(...a); } catch (e) { return { status: 0, error: String(e.message || e), headers: {}, ct: "", text: "", buf: Buffer.alloc(0), chain: [] }; } };
const isHtml = (r) => /text\/html/i.test(r.ct) && /<html|<!doctype/i.test(r.text.slice(0, 2000));
const errMsg = (r) => { try { const j = JSON.parse(r.text); return `${(j.error && j.error.status) || ""} ${(j.error && j.error.message) || ""}`.trim() || "(empty error body)"; } catch (e) { return r.text.slice(0, 120).replace(/\s+/g, " ") || "(empty body)"; } };
function tlsInfo(host) {
  return new Promise((res, rej) => {
    const s = tls.connect({ host, port: 443, servername: host }, () => {
      const c = s.getPeerCertificate(); const proto = s.getProtocol(); s.end();
      res({ issuer: (c.issuer && (c.issuer.O || c.issuer.CN)) || "?", subject: c.subject && c.subject.CN, validTo: c.valid_to, days: Math.floor((new Date(c.valid_to) - Date.now()) / 864e5), proto });
    });
    s.setTimeout(10000, () => { s.destroy(); rej(new Error("TLS handshake timed out")); });
    s.on("error", rej);
  });
}
const metaOf = (html, name) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*?content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*?(?:name|property)=["']${name}["']`, "i"));
  return a ? a[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'") : null;
};

// =============================================================================
// 2. LIVE PROBE
// =============================================================================
const G2 = "live";
async function liveProbe() {
  if (OFFLINE) { info(G2, "Live probe skipped (--offline)"); return; }
  const home = await tryGet(SITE + "/");
  if (!home.status) { add(G2, "WARN", "live-unreachable", `Could not fetch ${SITE}`, home.error, "Check the URL / your connection; everything in this group was skipped."); return; }
  globalThis.__home = home;
  if (home.status !== 200) add(G2, "FAIL", "live-status", `${SITE}/ answers HTTP ${home.status}`, home.chain.join(" -> "), "The site is down or misrouted.");
  else ok(G2, `${SITE}/ answers 200 after ${home.chain.length - 1} redirect(s)`, home.chain.join("  ->  "));
  // www / http behaviour
  const w = await tryGet(`http://${SITE_HOST}/`);
  if (w.status) { const last = new URL(w.url); if (last.protocol !== "https:") add(G2, "FAIL", "no-https-redirect", "http:// does not redirect to https://", w.chain.join(" -> "), "Firebase Hosting redirects by default; check the custom domain setup."); else ok(G2, "http:// redirects to https://", w.chain.join(" -> ")); }
  try {
    const t = await tlsInfo(SITE_HOST);
    const lvl = t.days < 7 ? "FAIL" : t.days < 21 ? "WARN" : "ok";
    add(G2, lvl, "tls-expiry", `TLS certificate for ${SITE_HOST}: ${t.issuer}, expires ${t.validTo} (${t.days} days left), ${t.proto}`, "", lvl === "ok" ? "" : "Managed certificates renew by themselves; if this is close, check the domain's DNS records in the Firebase console.");
  } catch (e) { add(G2, "WARN", "tls-fail", "Could not read the TLS certificate", String(e.message), ""); }

  // headers: served vs configured
  const cfg = globalThis.__cfgHeaders || {}, h = home.headers;
  const show = ["strict-transport-security", "content-security-policy", "content-security-policy-report-only", "x-content-type-options", "referrer-policy", "x-frame-options", "permissions-policy", "cache-control"];
  info(G2, "Response headers served for /:\n        " + show.map((k) => `${k}: ${h[k] || "(absent)"}`).join("\n        "));
  for (const k of Object.keys(cfg)) if (/^(content-security|x-content|referrer|strict|x-frame|permissions)/.test(k) && !h[k])
    add(G2, "WARN", `header-not-served:${k}`, `${k} is configured in firebase.json but the live site does not send it`, SITE, "Not deployed yet, or the `source` pattern does not match /. Deploy hosting and run this again.");
  if (h["strict-transport-security"] && !cfg["strict-transport-security"]) info(G2, "HSTS is sent by Firebase Hosting's platform default, not by firebase.json");

  // discoverability files + the SPA trap
  const spa = [];
  for (const [path, re, label] of [["/robots.txt", /text\/plain/i, "text/plain"], ["/sitemap.xml", /xml/i, "application/xml"], ["/llms.txt", /text\/(plain|markdown)/i, "text/plain"]]) {
    const r = await tryGet(SITE + path);
    if (r.status === 200 && isHtml(r)) { spa.push(path); add(G2, path === "/llms.txt" ? "info" : "WARN", `missing:${path}`, `${path} does not exist: the SPA rewrite answers 200 with the app's HTML instead`, SITE + path, path === "/llms.txt" ? "Optional, see the GEO notes." : "public/" + path.slice(1) + " (this script generates one when it is missing; then deploy)."); }
    else if (r.status === 200 && re.test(r.ct)) ok(G2, `${path} is served as ${r.ct.split(";")[0]}`);
    else if (r.status === 200) add(G2, "WARN", `ctype:${path}`, `${path} is served as ${r.ct}, expected ${label}`, SITE + path, "Set the Content-Type for it in firebase.json headers.");
    else add(G2, path === "/llms.txt" ? "info" : "WARN", `missing:${path}`, `${path} answers HTTP ${r.status}`, SITE + path, "");
  }

  // things that must never be reachable
  const PROBES = [["/.env", /^\s*[A-Z][A-Z0-9_]*\s*=/m], ["/.git/HEAD", /^ref:\s/], ["/.git/config", /\[core\]/], ["/.firebaserc", /"projects"/], ["/firebase.json", /"hosting"|"firestore"/],
    ["/package.json", /"dependencies"|"scripts"/], ["/package-lock.json", /lockfileVersion/], ["/firestore.rules", /rules_version|service cloud\.firestore/], ["/storage.rules", /rules_version|service firebase\.storage/],
    ["/cors.json", /"origin"/], ["/.deploy-manual.json", /"accepted"|"steps"/], ["/out/", null], ["/.DS_Store", /Bud1/]];
  let exposed = 0;
  for (const [path, sig] of PROBES) {
    const r = await tryGet(SITE + path);
    const real = r.status === 200 && !isHtml(r) && (!sig || sig.test(r.text));
    if (real) { exposed++; add(G2, "FAIL", `exposed:${path}`, `${path} is publicly readable`, SITE + path, "Remove it from the deployed files (firebase.json `ignore`, or move it out of public/) and redeploy immediately."); }
    else if (r.status === 200) spa.push(path);
  }
  if (!exposed) ok(G2, `${PROBES.length} sensitive paths probed (.env, .git, .firebaserc, firebase.json, package.json, rules, cors.json, out/...): none readable`);
  if (spa.length) info(G2, `${spa.length} probed path(s) answered 200 with the app's own index.html (SPA rewrite "**" -> /index.html). Not a leak, but every mistyped URL is a soft-404: fine for an app, bad for search.`);

  // source maps + weight
  const assets = [...home.text.matchAll(/(?:src|href)=["'](\/[^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g)].map((m) => m[1]);
  let mapHit = null;
  for (const a of assets.filter((x) => x.endsWith(".js")).slice(0, 4)) {
    const r = await tryGet(SITE + a.split("?")[0] + ".map");
    if (r.status === 200 && !isHtml(r) && /"version"\s*:\s*3/.test(r.text.slice(0, 2000))) { mapHit = a + ".map"; break; }
  }
  if (mapHit) add(G2, "FAIL", "sourcemaps", "Source maps are publicly served", SITE + mapHit, "productionBrowserSourceMaps: false in next.config.mjs, rebuild, redeploy.");
  else if (assets.length) ok(G2, "No source map served for the page's scripts");
  let js = 0, css = 0, big = [];
  await Promise.all([...new Set(assets)].slice(0, 40).map(async (a) => {
    const r = await tryGet(SITE + a); const n = r.buf.length; if (/\.css/.test(a)) css += n; else js += n; big.push([n, a]);
  }));
  big.sort((a, b) => b[0] - a[0]);
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  const lvl = js > 3 << 20 ? "WARN" : "info";
  add(G2, lvl, "weight", `Page weight (decoded): HTML ${kb(home.buf.length)}, JS ${kb(js)} in ${assets.filter((x) => x.endsWith(".js")).length} file(s), CSS ${kb(css)}. Heaviest: ${big.slice(0, 2).map(([n, a]) => `${a.split("/").pop()} ${kb(n)}`).join(", ")}`, "", lvl === "WARN" ? "Over 3 MB of script before the first paint on a school wifi iPad: split or lazy-load the heavy parts." : "");
}

// =============================================================================
// 3. API CHECK
// =============================================================================
const G3 = "api";
// host -> [what it is, credential it carries, what stands behind it]
const KNOWN_HOSTS = [
  [/(^|\.)firestore\.googleapis\.com$/, "Firestore", "Firebase ID token + App Check token + web API key", "Firestore rules (+ App Check enforcement)"],
  [/(^|\.)(firebasestorage|storage)\.googleapis\.com$/, "Cloud Storage", "Firebase ID token + App Check token + web API key", "Storage rules + bucket CORS (+ App Check enforcement)"],
  [/(^|\.)(identitytoolkit|securetoken)\.googleapis\.com$/, "Firebase Auth", "web API key (+ user credentials on sign-in)", "Auth settings, authorized domains, key restrictions"],
  [/(^|\.)firebasevertexai\.googleapis\.com$|(^|\.)generativelanguage\.googleapis\.com$/, "Gemini (Firebase AI Logic)", "App Check token + web API key (+ ID token if signed in)", "App Check enforcement, per-user rate limit, project billing"],
  [/(^|\.)firebaseappcheck\.googleapis\.com$/, "App Check token exchange", "attestation result (reCAPTCHA)", "the reCAPTCHA key's domain list"],
  [/(^|\.)firebaseinstallations\.googleapis\.com$/, "Firebase Installations", "web API key", "key restrictions"],
  [/(^|\.)google\.com$|(^|\.)gstatic\.com$/, "reCAPTCHA / Google static", "site key (public)", "the reCAPTCHA key's domain list"],
  [/(^|\.)googleapis\.com$/, "Other Google API", "web API key?", "key API restrictions"],
  [/(^|\.)(firebaseapp\.com|web\.app)$/, "This project's own hosting / auth handler", "none (same project)", "n/a"],
];
const IGNORE_HOSTS = /^([a-z0-9.-]+\.(local|invalid|test)|www\.w3\.org|schema\.org|example\.(com|org)|localhost|127\.0\.0\.1|github\.com|developer\.mozilla\.org|developer\.apple\.com|developers\.google\.com|console\.(cloud\.google|firebase\.google)\.com|stackoverflow\.com|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)$/;
const SDKS = {
  "firebase/app": ["Firebase core", "public web config"], "firebase/auth": ["Firebase Auth", "web API key + user credentials"], "firebase/firestore": ["Firestore", "ID token + App Check"],
  "firebase/storage": ["Cloud Storage", "ID token + App Check"], "firebase/ai": ["Gemini via Firebase AI Logic", "App Check (+ ID token)"], "firebase/app-check": ["App Check", "reCAPTCHA site key"],
  "firebase/functions": ["Cloud Functions callables", "ID token + App Check"], "firebase/analytics": ["Google Analytics", "measurement id"], "firebase/messaging": ["Push messaging", "web API key + VAPID"],
};
const SERVER_ONLY_SDK = /^(stripe|openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|firebase-admin|@supabase\/supabase-js)$/;

async function apiCheck() {
  // ---- 3a. enumerate what the client calls
  const files = srcFiles();
  const calls = [], hosts = new Map(), sdks = new Map(), throttles = [], credLines = new Set();
  for (const f of files) {
    const t = textOf(f) || ""; const lines = t.split("\n");
    lines.forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (/(?<![\w.])fetch\s*\(|new XMLHttpRequest|sendBeacon\s*\(|new EventSource|new WebSocket/.test(l)) calls.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 100)}`);
      for (const m of l.matchAll(/(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) { const h = m[1].toLowerCase(); if (IGNORE_HOSTS.test(h)) continue; if (!hosts.has(h)) hosts.set(h, new Set()); hosts.get(h).add(rel(f)); if (/\b(key|token|secret|authorization|api_?key|bearer)\b/i.test(l)) credLines.add(h); }
      const s = l.match(/(?:from\s+|import\(\s*)["']([^"']+)["']/); if (s && (SDKS[s[1]] || SERVER_ONLY_SDK.test(s[1]))) { if (!sdks.has(s[1])) sdks.set(s[1], new Set()); sdks.get(s[1]).add(rel(f)); }
      // only code that sits on the AI path counts: ai.js itself, or a line that calls AI(...) and mentions a limit
      if (/\b(rateLimit|throttle|cooldown|perMinute|dailyLimit|callsToday|MAX_(AI|CALLS|REQUESTS)\w*)\b/.test(l) && (f.endsWith("runtime/ai.js") || /\bAI(\.json)?\(/.test(l))) throttles.push(`${rel(f)}:${i + 1}  ${l.trim().slice(0, 90)}`);
    });
  }
  const rows = [];
  for (const [s, fl] of sdks) { if (SERVER_ONLY_SDK.test(s)) add(G3, "FAIL", `clientsdk:${s}`, `${s} is imported in client code: its key would ship to every browser`, [...fl][0], "Move the call behind a server (Cloud Function) and keep the key there."); else rows.push(`SDK  ${s.padEnd(20)} -> ${SDKS[s][0]}; credential: ${SDKS[s][1]}  (${[...fl].slice(0, 2).join(", ")})`); }
  for (const [h, fl] of hosts) { const k = KNOWN_HOSTS.find(([re]) => re.test(h)); const own = h === SITE_HOST || h === "www." + SITE_HOST; rows.push(`HOST ${h.padEnd(34)} ${own ? "this site itself" : k ? `${k[1]}; credential: ${k[2]}; behind it: ${k[3]}` : credLines.has(h) ? "THIRD PARTY, and the same line mentions a key/token: check it" : "third party, no credential visible on the line that names it"}  (${[...fl][0]})`); if (!k && !own && credLines.has(h)) add(G3, "WARN", `unknown-host:${h}`, `Client code talks to ${h} and the line mentions a key or token`, [...fl][0], "Identify what credential the call carries. A secret key in the browser is a FAIL."); }
  info(G3, `Everything the client talks to (${sdks.size} SDK entry points, ${hosts.size} hostnames, ${calls.length} raw fetch/XHR/socket call sites):\n        ` + rows.join("\n        "));
  if (calls.length) info(G3, "Raw network call sites (check each goes where you think):\n        " + calls.slice(0, 12).join("\n        ") + (calls.length > 12 ? `\n        ... and ${calls.length - 12} more` : ""));

  // ---- 3b. the keys in client code
  const cfg = read(p("src/config.js")) || "";
  const webKey = (cfg.match(/apiKey:[^"]*"(AIza[0-9A-Za-z_-]{35})"/) || [])[1] || (read(p(".env.local")) || "").match(/NEXT_PUBLIC_FIREBASE_API_KEY=(AIza[0-9A-Za-z_-]{35})/)?.[1];
  const project = (cfg.match(/projectId:[^"]*"([^"]+)"/) || [])[1] || (() => { try { return JSON.parse(read(p(".firebaserc"))).projects.default; } catch (e) { return null; } })();
  const bucket = (cfg.match(/storageBucket:[^"]*"([^"]+)"/) || [])[1];
  const siteKey = (cfg.match(/APPCHECK_SITE_KEY\s*=[^"]*"(6L[0-9A-Za-z_-]{38})"/) || [])[1];
  const gkeys = globalThis.__gkeys || new Map();
  const others = [...gkeys.keys()].filter((k) => k !== webKey);
  if (others.length) add(G3, "WARN", "other-google-keys", `${others.length} Google API key(s) in the tree that are not the Firebase web key`, others.map((k) => `${redact(k)} at ${gkeys.get(k)[0]}`).join(", "), "If it is a server key (Gemini, Maps...) it must not be in the repo. The probe below tests whether the web key can reach Gemini directly; run the same test on any other key.");
  info(G3, `Keys in client code: ${webKey ? `Google web API key ${redact(webKey)} (public by design: NOT a finding on its own)` : "no Google web key found"}${siteKey ? `; reCAPTCHA site key ${siteKey.slice(0, 8)}.. (public by design)` : ""}. What restricts each is read below.`);
  if (OFFLINE) { info(G3, "Live API probes skipped (--offline)"); return; }
  if (!project || !webKey) { info(G3, "No Firebase config found: Firebase-specific probes skipped. See the skill for the generic procedure."); return; }

  const origin = new URL(SITE).origin;
  const V = { fsRefused: null, stRefused: null, aiRefused: null, directBlocked: null };
  const J = { "content-type": "application/json", referer: origin + "/" };

  // ---- 3c. anonymous probes: does a stranger get anything?
  const fs1 = await tryGet(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users?pageSize=1&key=${webKey}`, { headers: { referer: origin + "/" } });
  const fs2 = await tryGet(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runQuery?key=${webKey}`, { method: "POST", headers: J, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "classes", allDescendants: true }], limit: 1 } }) });
  V.fsRefused = [fs1, fs2].every((r) => r.status === 401 || r.status === 403);
  if (V.fsRefused) ok(G3, `Stranger -> Firestore: refused. list users/ = HTTP ${fs1.status} "${errMsg(fs1)}"; collection-group query = HTTP ${fs2.status} "${errMsg(fs2)}"`);
  else add(G3, "FAIL", "firestore-open", "An anonymous request READ from Firestore", `list users/ = HTTP ${fs1.status}, collection-group query = HTTP ${fs2.status}`, "Fix firestore.rules now and run npm run deploy:rules.");
  // No storageBucket in the config means the app has no Storage: probing
  // "undefined" as a bucket name only manufactures a FAIL.
  if (!bucket) { V.stRefused = true; ok(G3, "Stranger -> Storage: not used (no storageBucket in src/config.js), probe skipped"); }
  else {
  const st1 = await tryGet(`https://firebasestorage.googleapis.com/v0/b/${bucket}/o?prefix=users%2F`, { headers: { referer: origin + "/" } });
  const st2 = await tryGet(`https://firebasestorage.googleapis.com/v0/b/${bucket}/o/users%2Fwebcheck-probe%2Fassets%2Fnothing?alt=media`, { headers: { referer: origin + "/" } });
  V.stRefused = [st1, st2].every((r) => r.status === 401 || r.status === 403);
  if (V.stRefused) ok(G3, `Stranger -> Storage: refused. list users/ = HTTP ${st1.status} "${errMsg(st1)}"; object read = HTTP ${st2.status} "${errMsg(st2)}"${/App Check/i.test(st1.text) ? "  (App Check is ENFORCED for Storage: refused before the rules even run)" : ""}`);
  else add(G3, "FAIL", "storage-open", "An anonymous request reached Cloud Storage", `list = HTTP ${st1.status}, object read = HTTP ${st2.status}`, "Fix storage.rules now and run npm run deploy:rules.");
  }

  // Gemini, the two ways in. Both with an EMPTY body: if it would be accepted it answers 400 "no contents", and nothing is generated or billed.
  const model = ((cfg.match(/gemini-[\w.-]+/) || [])[0]) || "gemini-flash-latest";
  let ai = await tryGet(`https://firebasevertexai.googleapis.com/v1beta/projects/${project}/locations/global/publishers/google/models/${model}:generateContent`, { method: "POST", headers: { ...J, "x-goog-api-key": webKey }, body: "{}" });
  if (ai.status === 404) ai = await tryGet(`https://firebasevertexai.googleapis.com/v1beta/projects/${project}/locations/global/publishers/google/models/gemini-flash-latest:generateContent`, { method: "POST", headers: { ...J, "x-goog-api-key": webKey }, body: "{}" });
  if (ai.status === 401 || ai.status === 403) { V.aiRefused = true; ok(G3, `Stranger -> Gemini through Firebase AI Logic: refused. HTTP ${ai.status} "${errMsg(ai)}"  (App Check is ENFORCED for AI Logic)`); }
  else if (ai.status === 400) { V.aiRefused = false; add(G3, "FAIL", "gemini-open", "Gemini via Firebase AI Logic accepted an anonymous request (no App Check token): anyone with the public key can run prompts on YOUR bill", `HTTP 400 "${errMsg(ai)}" means it got past authentication`, "Firebase console -> App Check -> APIs -> Firebase AI Logic -> Enforce. Then add a budget alert."); }
  else info(G3, `Gemini via AI Logic probe was inconclusive: HTTP ${ai.status} ${errMsg(ai)}`);
  const dg = await tryGet(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${webKey}`, { method: "POST", headers: J, body: "{}" });
  if (dg.status === 403 && /API_KEY_SERVICE_BLOCKED|SERVICE_DISABLED|has not been used|blocked/i.test(dg.text)) { V.directBlocked = true; ok(G3, `The public web key cannot call Gemini directly: HTTP 403 ${(dg.text.match(/"reason":\s*"(\w+)"/) || [])[1] || "blocked"}  (the key is API-restricted, so App Check cannot be bypassed by going straight to generativelanguage.googleapis.com)`); }
  else if (dg.status === 400 || dg.status === 200) { V.directBlocked = false; add(G3, "FAIL", "gemini-direct", "The public web API key can call the Gemini API DIRECTLY: no App Check, no sign-in, billed to you", `generativelanguage.googleapis.com answered HTTP ${dg.status}`, "console.cloud.google.com/apis/credentials -> the browser key -> API restrictions: remove Generative Language API (keep only Identity Toolkit, Token Service, Firestore, Cloud Storage, Firebase Installations, Firebase App Check, Firebase AI Logic). Do it today."); }
  else info(G3, `Direct-Gemini probe was inconclusive: HTTP ${dg.status} ${errMsg(dg)}`);

  // ---- 3d. what restricts the web key: referrer, and what Auth allows
  const cfgOf = (ref) => tryGet(`https://identitytoolkit.googleapis.com/v1/projects?key=${webKey}`, { headers: ref ? { referer: ref } : {} });
  const good = await cfgOf(origin + "/"), evil = await cfgOf("https://webcheck-probe.invalid/");
  if (evil.status === 200) add(G3, "WARN", "key-no-referrer", "The web API key has NO HTTP-referrer restriction: a request claiming to come from any website is accepted", `Identity Toolkit answered 200 for Referer: https://webcheck-probe.invalid/`,
    "Not fatal here (API restrictions + App Check + rules are the real defence), but free to fix: console.cloud.google.com/apis/credentials -> the browser key -> Application restrictions -> Websites: " + [...new Set([...(globalThis.__corsOrigins || [origin]).filter((o) => o.startsWith("https://")), ...(project ? [`https://${project}.firebaseapp.com`] : [])].map((o) => o + "/*"))].join(", ") + ". Keep localhost out of production keys (use a separate dev key).");
  else if (evil.status === 403) ok(G3, "The web API key is restricted by HTTP referrer: a request from another website was refused (403)");
  try {
    const domains = JSON.parse(good.text).authorizedDomains || [];
    const mine = [...new Set([SITE_HOST, ...(((cfg.match(/SAME_ORIGIN_AUTH\s*=\s*\[([\s\S]*?)\]/) || [])[1] || "").match(/"([^"]+)"/g) || []).map((x) => x.replace(/"/g, "")), ...(globalThis.__corsOrigins || []).filter((o) => o.startsWith("https://")).map((o) => new URL(o).hostname)])];
    const miss = mine.filter((d) => !domains.includes(d));
    for (const d of miss) add(G3, d === SITE_HOST ? "FAIL" : "WARN", `auth-domain:${d}`, `${d} is not in Firebase Auth's Authorized domains: Google sign-in fails there (auth/unauthorized-domain)`, "Authentication -> Settings -> Authorized domains", "Add it. This is allowlist #1 of the four in CLAUDE.md.");
    if (!miss.length) ok(G3, `Auth authorized domains (read anonymously) cover every serving host: ${domains.join(", ")}`);
    if (domains.includes("localhost")) info(G3, "Auth authorizes 'localhost': normal while developing; it lets any page on a visitor's own machine start a sign-in.");
  } catch (e) { info(G3, `Could not read Auth's authorized domains (HTTP ${good.status})`); }
  const eu = await tryGet(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${webKey}`, { method: "POST", headers: J, body: JSON.stringify({ identifier: "webcheck-probe@example.invalid", continueUri: origin + "/" }) });
  if (eu.status === 200 && /"registered"/.test(eu.text)) add(G3, "WARN", "email-enum", "Email enumeration protection is OFF: anyone can ask which email addresses have accounts", "Identity Toolkit createAuthUri returns `registered`", "Authentication -> Settings -> User actions -> Email enumeration protection: turn ON.");
  else ok(G3, `Email enumeration: createAuthUri does not reveal whether an address is registered (HTTP ${eu.status})`);

  // ---- 3e. reCAPTCHA key domain list (allowlist #2) and bucket CORS (allowlist #3), tested from outside
  if (siteKey) {
    const anchor = async (o) => {
      const co = Buffer.from(new URL(o).protocol === "http:" ? `${o}:80` : `${o}:443`).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") + ".";
      for (const kind of ["enterprise", "api2"]) { const r = await tryGet(`https://www.google.com/recaptcha/${kind}/anchor?ar=1&k=${siteKey}&co=${co}&hl=en&size=invisible`); if (!/Invalid site key/i.test(r.text)) return !/Invalid domain for site key/i.test(r.text); }
      return null;
    };
    const evilOk = await anchor("https://webcheck-probe.invalid");
    if (evilOk === true) add(G3, "WARN", "recaptcha-any-domain", "The reCAPTCHA key accepts ANY domain: another website can earn App Check tokens for your project", `site key ${siteKey.slice(0, 8)}.. answered for https://webcheck-probe.invalid`, "console.cloud.google.com/security/recaptcha -> the key -> list only your real domains.");
    else if (evilOk === false) ok(G3, "The reCAPTCHA key rejects an unlisted domain (\"Invalid domain for site key\")");
    const origins = [...new Set((globalThis.__corsOrigins || [origin]).filter((o) => o.startsWith("https://")))];
    for (const o of origins) { const r = await anchor(o); if (r === false) add(G3, new URL(o).hostname === SITE_HOST ? "FAIL" : "WARN", `recaptcha-domain:${new URL(o).hostname}`, `${new URL(o).hostname} is NOT on the reCAPTCHA key's domain list: App Check fails there, Firestore answers permission-denied`, "console.cloud.google.com/security/recaptcha -> the key starting " + siteKey.slice(0, 8), "Add the domain (allowlist #2 in CLAUDE.md)."); }
    if (!F.some((x) => x.id.startsWith("recaptcha-domain:"))) ok(G3, `reCAPTCHA key lists all ${origins.length} https serving origin(s)`);
  }
  if (bucket) {
    const origins = [...new Set((globalThis.__corsOrigins || []).filter((o) => o.startsWith("https://")))];
    const bad = [];
    for (const o of origins) { const r = await tryGet(`https://storage.googleapis.com/${bucket}/webcheck-probe`, { headers: { origin: o } }); if (r.headers["access-control-allow-origin"] !== o) bad.push(new URL(o).hostname); }
    const ev = await tryGet(`https://storage.googleapis.com/${bucket}/webcheck-probe`, { headers: { origin: "https://webcheck-probe.invalid" } });
    if (ev.headers["access-control-allow-origin"]) add(G3, "FAIL", "bucket-cors-open", "The live bucket answers CORS for an unlisted origin", `access-control-allow-origin: ${ev.headers["access-control-allow-origin"]}`, "Edit cors.json and run npm run cors.");
    for (const d of bad) add(G3, d === SITE_HOST ? "FAIL" : "WARN", `bucket-cors:${d}`, `The live bucket does not allow ${d}: PDFs will not load there ("Storage isn't set up for this website yet")`, bucket, "npm run cors (allowlist #3 in CLAUDE.md)");
    if (!bad.length && !ev.headers["access-control-allow-origin"]) ok(G3, `Live bucket CORS (tested with Origin headers): all ${origins.length} listed origins allowed, an unlisted one refused`);
  }

  // ---- 3f. credentialed reads, only if gcloud is signed in
  const tok = run("gcloud", ["auth", "print-access-token"], 20000);
  const token = tok.status === 0 ? tok.stdout.trim() : "";
  if (!token) info(G3, "gcloud is not signed in (`gcloud auth login`): App Check enforcement and key restrictions were inferred from the probes above instead of read directly.");
  else {
    const H = { authorization: `Bearer ${token}`, "x-goog-user-project": project };
    const ac = await tryGet(`https://firebaseappcheck.googleapis.com/v1/projects/${project}/services`, { headers: H });
    try { const s = JSON.parse(ac.text).services || []; info(G3, "App Check enforcement per service (read with gcloud):\n        " + s.map((x) => `${x.name.split("/").pop()}: ${x.enforcementMode}`).join("\n        "));
      for (const x of s) if (x.enforcementMode !== "ENFORCED") {
        const svc = x.name.split("/").pop();
        if (/firebasevertexai|firebaseml/.test(svc)) add(G3, "FAIL", "appcheck-ai-unenforced", "App Check is not enforced for the AI service: anyone with the public key can spend your money", svc, "Firebase console -> App Check -> APIs -> Firebase AI Logic -> Enforce.");
        else if (/identitytoolkit/.test(svc)) add(G3, "WARN", "appcheck-auth-unenforced", "App Check is not enforced for Firebase Auth: a script can create accounts in bulk without a real browser", svc, "Enforce it once sign-in is known to pass App Check everywhere (test the iPad app and every serving domain first), or rely on a gate such as access codes.");
        else add(G3, "WARN", `appcheck-unenforced:${svc}`, `App Check is not enforced for ${svc}`, "", "Firebase console -> App Check -> APIs.");
      } } catch (e) {}
    const ks = await tryGet(`https://apikeys.googleapis.com/v2/projects/${project}/locations/global/keys`, { headers: H });
    if (ks.status === 403 && /SERVICE_DISABLED/.test(ks.text)) info(G3, `API key restrictions could not be read: the API Keys API is not enabled on the project. The probes above (referrer, direct-Gemini) measured them from outside. To read them directly: gcloud services enable apikeys.googleapis.com --project=${project}`);
    try { for (const k of JSON.parse(ks.text).keys || []) { const ksr = await tryGet(`https://apikeys.googleapis.com/v2/${k.name}/keyString`, { headers: H }); if (JSON.parse(ksr.text).keyString !== webKey) continue;
      const r = k.restrictions || {}; const refs = (r.browserKeyRestrictions || {}).allowedReferrers, apis = (r.apiTargets || []).map((t) => t.service);
      info(G3, `Web key restrictions (read with gcloud): referrers = ${refs ? refs.join(", ") : "NONE"}; APIs = ${apis.length ? apis.join(", ") : "NONE (any API)"}`);
      if (apis.includes("generativelanguage.googleapis.com")) add(G3, "FAIL", "key-allows-gemini", "The web key is allowed to call the Generative Language API", k.displayName || k.name, "Remove it from the key's API restrictions."); } } catch (e) {}
  }

  // ---- 3g. abuse: rate limits and what the bill looks like
  const aiSrc = read(p("src/runtime/ai.js")) || "";
  const usesAI = /firebase\/ai|generateContent|getGenerativeModel/.test(aiSrc) || sdks.has("firebase/ai");
  if (usesAI) {
    const maxImg = +((read(p("src/config.js")) || "").match(/GEMINI_MAX_IMAGES\s*=\s*(\d+)/) || [])[1] || 16;
    const gated = /currentUser|onAuthStateChanged|getAuth\(|request\.auth/.test(aiSrc);
    const IN = 0.30, OUT = 2.50, TOK_IMG = 1100, OUT_TOK = 8000;   // ASSUMED list prices, USD per 1M tokens; edit to match ai.google.dev/pricing for the model in use
    const per = (maxImg * TOK_IMG * IN + OUT_TOK * OUT) / 1e6;
    add(G3, gated ? "info" : "WARN", "ai-no-gate", `Gemini is ${gated ? "gated on sign-in in code" : "reachable by any browser that passes App Check, signed in or not"}: Firebase AI Logic has no server-side sign-in requirement of its own`, "src/runtime/ai.js",
      `What an abuser's bill looks like (ASSUMED prices: $${IN}/M input, $${OUT}/M output; one max request = ${maxImg} images ~ ${(maxImg * TOK_IMG / 1000).toFixed(0)}k input tokens + ${OUT_TOK / 1000}k output ~ $${per.toFixed(3)}): 1 request/second for a day ~ $${(per * 86400).toFixed(0)}. A script still needs an App Check token from a real browser session, which is the brake; the other brakes are below. Verify the real price for the model in use.`);
    if (throttles.length) ok(G3, `App-level throttle/quota code on the AI path:\n        ${throttles.slice(0, 4).join("\n        ")}`);
    else add(G3, "WARN", "no-throttle", "No per-user throttle or quota on the AI path in the app's own code", "src/runtime/ai.js", "Add one client-side for politeness, but the real limits must live server-side: Firebase console -> AI Logic -> per-user rate limit, a Generative Language API quota cap, and a Cloud Billing budget alert (console.cloud.google.com/billing/budgets).");
  }
  add(G3, "info", "rate-limits", "Rate limiting that exists: App Check (attested browsers only), Firestore/Storage rules (owner-only paths, 900 KB document cap, 200 MB per Storage object), Gemini project quota. What does NOT exist: a per-user Storage or write quota (a signed-in stranger can store 200 MB objects until billing notices), and any cap on sign-ups. Cannot be read from outside: Auth sign-up settings, billing budgets, AI Logic per-user limit.", "", "Set a billing budget + alert today; it is the only cap that stops a bill.");

  // ---- the answer
  const dataOk = V.fsRefused && V.stRefused, moneyOk = V.aiRefused === true && V.directBlocked === true;
  const dataBad = V.fsRefused === false || V.stRefused === false, moneyBad = V.aiRefused === false || V.directBlocked === false;
  const owner = globalThis.__rulesOwnerOnly !== false;
  add(G3, dataBad || moneyBad ? "FAIL" : "answer", "verdict",
    `ANSWER. Stranger, anyone's data: ${dataOk ? "NO. Firestore and Storage both refused anonymous reads (evidence below)." : dataBad ? "YES, see the FAILs." : "UNKNOWN, a probe was inconclusive."}  Stranger, your money: ${moneyOk ? "NOT through Gemini. AI Logic demands App Check and the public key cannot reach Gemini directly." : moneyBad ? "YES, see the FAILs." : "UNKNOWN, a probe was inconclusive."}  Signed-in stranger: ${owner ? "sees only their own tree (every rule is owner-scoped)" : "NOT SAFE: a rule lets any signed-in user through"}, but can still run Gemini and fill Storage within the limits listed.`,
    "", "Not tested from here: a second account reading the first's data (creating one is a write). Cover it with rules tests under the emulator: firebase emulators:exec.");
}

// =============================================================================
// 4. SEO / GEO
// =============================================================================
const G4 = "seo";
function routes() {
  const found = new Set();
  for (const f of walk(p("app"))) {
    const m = rel(f).match(/^app\/(.*?)\/?page\.(jsx?|tsx?|mdx)$/);
    if (!m) continue;
    const segs = m[1].split("/").filter(Boolean);
    if (segs.some((s) => /^\[/.test(s) || s.startsWith("_") || s === "api")) continue;
    found.add("/" + segs.filter((s) => !/^\(.*\)$/.test(s)).join("/"));
  }
  for (const f of walk(p("out"), /$^/)) { const r = rel(f).replace(/^out\//, ""); if (/\.html$/.test(r) && !/^(404|_not-found)/.test(r) && !r.startsWith("_next")) found.add("/" + r.replace(/(^|\/)index\.html$/, "").replace(/\.html$/, "")); }
  return [...found].sort();
}
function writeIfAbsent(file, content, what) {
  if (flag("no-write")) return false;
  mkdirSync(dirname(p(file)), { recursive: true }); writeFileSync(p(file), content);
  info(G4, `Generated ${file} (${what}). Review it, commit it, rebuild (it only ships in the next build), deploy.`); return true;
}
async function seoFiles() {
  const rs = routes().length ? routes() : ["/"];
  const hasSitemap = existsSync(p("public/sitemap.xml")) || walk(p("app")).some((f) => /app\/sitemap\.(m?js|ts)$/.test(rel(f)));
  if (!hasSitemap) {
    const lastmod = (r) => { try { return sh(`git log -1 --format=%cs -- app${r === "/" ? "" : r}`).trim() || today(); } catch (e) { return today(); } };
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` + rs.map((r) => `  <url><loc>${SITE}${r}</loc><lastmod>${lastmod(r)}</lastmod></url>`).join("\n") + `\n</urlset>\n`;
    if (!writeIfAbsent("public/sitemap.xml", xml, `${rs.length} route(s) from app/ and out/`)) add(G4, "WARN", "no-sitemap", "No sitemap.xml", "public/sitemap.xml", "Run without --no-write to generate one.");
  }
  const sm = read(p("public/sitemap.xml"));
  if (sm) {
    const locs = [...sm.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    const valid = /^<\?xml[\s\S]*<urlset[^>]+sitemaps\.org[\s\S]*<\/urlset>\s*$/.test(sm.trim()) && locs.length > 0;
    if (!valid) add(G4, "FAIL", "sitemap-invalid", "public/sitemap.xml is not a valid sitemap (needs <?xml, a sitemaps.org <urlset>, and at least one <loc>)", "public/sitemap.xml", "Delete it and re-run to regenerate.");
    else ok(G4, `public/sitemap.xml is valid XML with ${locs.length} URL(s)`);
    const wrong = locs.filter((l) => new URL(l).host !== new URL(SITE).host);
    if (wrong.length) add(G4, "WARN", "sitemap-host", `Sitemap lists URLs on another host: ${wrong.join(", ")}`, "public/sitemap.xml", `Use ${SITE}`);
    if (!OFFLINE && valid) { const bad = []; for (const l of locs.slice(0, 40)) { const r = await tryGet(l); if (r.status !== 200 || r.chain.length > 1) bad.push(`${l} -> ${r.chain.join(" / ") || r.error}`); } if (bad.length) add(G4, "WARN", "sitemap-urls", `${bad.length} sitemap URL(s) do not return a plain 200`, bad.join("; "), "Sitemaps must list final, canonical, 200 URLs only."); else ok(G4, "Every sitemap URL returns 200 without redirecting (live)"); }
  }
  const robots = read(p("public/robots.txt"));
  if (robots === null && !walk(p("app")).some((f) => /app\/robots\.(m?js|ts)$/.test(rel(f))))
    writeIfAbsent("public/robots.txt", `User-agent: *\nAllow: /\nDisallow: /__/\n\nSitemap: ${SITE}/sitemap.xml\n`, "allow all, keep crawlers out of Firebase's /__/ handler paths, point at the sitemap");
  else if (robots !== null) { if (/^\s*sitemap:/im.test(robots)) ok(G4, "robots.txt references the sitemap"); else add(G4, "WARN", "robots-no-sitemap", "robots.txt does not reference the sitemap", "public/robots.txt", `Add a line: Sitemap: ${SITE}/sitemap.xml`); if (/^\s*disallow:\s*\/\s*$/im.test(robots)) add(G4, "FAIL", "robots-blocks-all", "robots.txt disallows the whole site", "public/robots.txt", "Remove 'Disallow: /'"); }
}

function pagesToCheck() {
  const out = [];
  for (const f of walk(p("out"), /$^/)) { const r = rel(f).replace(/^out\//, ""); if (/\.html$/.test(r) && !/^(404|_not-found)/.test(r) && !r.startsWith("_next")) out.push({ route: "/" + r.replace(/(^|\/)index\.html$/, "").replace(/\.html$/, ""), html: read(f), src: "out/" + r }); }
  if (!out.length && globalThis.__home && isHtml(globalThis.__home)) out.push({ route: "/", html: globalThis.__home.text, src: "live " + SITE });
  return out;
}
function seoMeta() {
  const pages = pagesToCheck();
  if (!pages.length) { add(G4, "WARN", "no-pages", "No built pages to inspect", "out/", "npm run build, then run this again."); return; }
  const titles = new Map(), descs = new Map();
  const sugg = (x) => `e.g. "${x}"`;
  for (const pg of pages) {
    const h = pg.html, where = `${pg.route}  (${pg.src})`, miss = [], fix = [];
    const title = ((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
    const desc = metaOf(h, "description") || "";
    if (!title) { miss.push("title"); fix.push("title (<60 chars)"); } else { titles.set(title, [...(titles.get(title) || []), pg.route]); if (title.length > 60) add(G4, "WARN", `title-long:${pg.route}`, `<title> is ${title.length} chars (over ~60, gets cut off in results)`, where, sugg(title.slice(0, 57) + "...")); else if (title.length < 15 && pg.route === "/") add(G4, "WARN", `title-short:${pg.route}`, `<title> "${title}" is only ${title.length} chars: it says the name but not what the product does`, where, sugg(`${title}: ${(desc.split(/[,.—-]/)[0] || "what it does").toLowerCase().slice(0, 40)}`)); else ok(G4, `${pg.route} <title> (${title.length} chars)`); }
    if (!desc) { miss.push("meta description"); } else { descs.set(desc, [...(descs.get(desc) || []), pg.route]); if (desc.length < 120 || desc.length > 160) add(G4, "WARN", `desc-length:${pg.route}`, `meta description is ${desc.length} chars (aim for 120-160): "${desc}"`, where, "Write one sentence that says what it is, who it is for and the one thing it does better. Current text is fine as a base; add who and why."); else ok(G4, `${pg.route} meta description (${desc.length} chars)`); }
    const canon = (h.match(/<link[^>]+rel=["']canonical["'][^>]*?href=["']([^"']+)["']/i) || h.match(/<link[^>]+href=["']([^"']+)["'][^>]*?rel=["']canonical["']/i) || [])[1];
    if (!canon) miss.push("canonical link");
    else if (pg.src.startsWith("out/") && canon.replace(/\/$/, "") !== (SITE + pg.route).replace(/\/$/, "")) add(G4, "WARN", `canonical-wrong:${pg.route}`, `Canonical link points at ${canon}, not at this page`, where, `Every page must name itself. In Next's Metadata API use alternates: { canonical: "./" } (relative to the page), not "/".`);
    for (const k of ["og:title", "og:description", "og:image", "og:url", "og:type"]) if (!metaOf(h, k)) miss.push(k);
    if (!metaOf(h, "twitter:card")) miss.push("twitter:card");
    if (!/<html[^>]*\slang=["'][a-z-]+["']/i.test(h)) miss.push("<html lang>");
    if (!/<link[^>]+rel=["'](?:shortcut )?icon["']/i.test(h)) miss.push("favicon");
    if (!/<link[^>]+rel=["']apple-touch-icon["']/i.test(h)) miss.push("apple-touch-icon");
    if (!/<meta[^>]+name=["']viewport["']/i.test(h)) miss.push("viewport");
    if (miss.length) add(G4, "WARN", `meta-missing:${pg.route}`, `${pg.route} is missing: ${miss.join(", ")}`, where, "Set them in app/layout.jsx `metadata` (Next's Metadata API writes the tags into the static HTML). og:image wants a real 1200x630 picture.");
    else ok(G4, `${pg.route} has canonical, og:*, twitter:card, lang, favicon, apple-touch-icon`);

    // JSON-LD
    const ld = [...h.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
    if (!ld.length) add(G4, "WARN", `jsonld:${pg.route}`, "No JSON-LD structured data", where, `Add a ${manual.schemaTypes[0]} block (a <script type="application/ld+json"> in app/layout.jsx's <head>).`);
    else for (const raw of ld) {
      try { const j = JSON.parse(raw); const items = [].concat(j["@graph"] || j); const types = items.flatMap((x) => [].concat(x["@type"] || []));
        if (!/schema\.org/.test(String(j["@context"] || ""))) add(G4, "WARN", "jsonld-context", "JSON-LD has no schema.org @context", where, "");
        if (!types.some((t) => manual.schemaTypes.includes(t))) add(G4, "WARN", "jsonld-type", `JSON-LD types [${types.join(", ")}] do not include any of ${manual.schemaTypes.join("/")}`, where, "");
        else { const it = items.find((x) => [].concat(x["@type"]).some((t) => manual.schemaTypes.includes(t))); const need = ["name", "description", "url", "applicationCategory", "operatingSystem"].filter((k) => !it[k]); ok(G4, `JSON-LD is valid ${types.join("+")}${need.length ? `; recommended fields missing: ${need.join(", ")}` : ""}`); if (!it.offers && !globalThis.__noOffers) { globalThis.__noOffers = 1; info(G4, "JSON-LD has no `offers`: Google's software-app rich result needs a price (0 if free). Left out on purpose rather than invent one."); } }
      } catch (e) { add(G4, "FAIL", "jsonld-invalid", "JSON-LD does not parse", where, "Fix the JSON in the ld+json script."); }
    }

    // GEO: is this quotable by an answer engine that does not run JavaScript?
    const body = (h.match(/<body[\s\S]*<\/body>/i) || [h])[0].replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
    const visible = body.replace(/<[^>]+hidden[^>]*>[\s\S]*?<\/\w+>/gi, (m) => m).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const h1 = (body.match(/<h1[\s>]/gi) || []).length, h2 = (body.match(/<h2[\s>]/gi) || []).length;
    const para = (body.match(/<p[^>]*>([\s\S]*?)<\/p>/gi) || []).map((x) => x.replace(/<[^>]+>/g, "").trim()).find((x) => x.length >= 80);
    const gaps = [];
    if (h1 !== 1) gaps.push(h1 === 0 ? "no <h1>: nothing says what this page is about" : `${h1} <h1> elements (want exactly one)`);
    if (!para) gaps.push("no answerable summary paragraph (80+ characters of plain text) in the static HTML");
    else if (/hidden/.test(body.slice(0, body.indexOf(para.slice(0, 30))).split("<").slice(-6).join("<"))) gaps.push("the only summary paragraph sits inside a `hidden` container (signed-out gate), which crawlers may ignore");
    const home = pg.route === "/";
    if (home && visible.length < 300) gaps.push(`only ${visible.length} characters of text before any script runs: to a crawler that does not execute JavaScript (most AI answer engines) this page is an empty shell`);
    if (home && !/<main[\s>]/i.test(body)) gaps.push("no <main> landmark");
    if (home && !h2) gaps.push("no <h2> sections to quote from");
    const hasLlms = existsSync(p("public/llms.txt"));
    if (home && !hasLlms) gaps.push("no /llms.txt (optional, cheap: a plain-text summary and link list for AI crawlers)");
    if (gaps.length) add(G4, "WARN", `geo:${pg.route}`, `GEO: what keeps ${pg.route} from being cited by AI answer engines`, where, gaps.map((g) => "- " + g).join("\n        ") + (!home ? "" : `\n        Fix: a crawlable, signed-out landing section (server-rendered h1 + one 40-60 word paragraph that states what it is, who it is for and what it does, then a few h2 sections: features, how it works, privacy, FAQ). Then public/llms.txt:\n          # ${PRODUCT}\n          > <the same one-paragraph summary>\n          - [Home](${SITE}/)`));
    else ok(G4, `${pg.route} has one h1, a summary paragraph, semantic headings and llms.txt`);
  }
  for (const [t, r] of titles) if (r.length > 1) add(G4, "WARN", "dup-title", `Same <title> on ${r.join(", ")}`, t, "Make each page's title unique.");
  for (const [t, r] of descs) if (r.length > 1) add(G4, "WARN", "dup-desc", `Same meta description on ${r.join(", ")}`, t, "Make each page's description unique.");
}

// =============================================================================
// 5. MANUAL STEPS + the question
// =============================================================================
const G5 = "manual";
function manualSteps() {
  const dom = SITE_HOST.replace(/^www\./, "");
  const S = [
    ["searchConsole", `Open https://search.google.com/search-console and Add property -> "Domain" -> ${dom}`],
    ["dnsVerified", `Verify ownership with the DNS TXT record Google shows you: add it (Type TXT, Host @, the value google-site-verification=...) wherever ${dom}'s DNS is managed (the same registrar/DNS panel you used for the Firebase Hosting records), wait a few minutes, press Verify. A Domain property can ONLY be verified by DNS, and it covers www, http/https and every subdomain. (Alternative: a URL-prefix property for ${SITE}/ can verify with the HTML file: put the googleXXXX.html Google gives you in public/, deploy, then press Verify. Prefer DNS: it survives redeploys.)`],
    ["sitemapSubmitted", `Sitemaps -> "Add a new sitemap" -> enter: ${SITE}/sitemap.xml -> Submit (deploy first so it exists; this check generated public/sitemap.xml)`],
    ["homeIndexed", `URL Inspection (top bar) -> paste ${SITE}/ -> "Request indexing". Then look at Pages / Enhancements a few days later for errors.`],
    ["businessProfile", `Google Business Profile: https://business.google.com/create . ONLY if there is a real business with a location customers can visit or a service area. A web app alone usually does not qualify; if that is the case mark it n/a. If yes: use the exact business name, category, description and ${SITE}/ as the website, and make name/phone/address match the JSON-LD on the site.`],
  ];
  let open = 0;
  const lines = S.map(([k, text], i) => { const st = manual.steps[k]; const box = st && st.na ? "[n/a ]" : st && st.done ? "[done]" : "[    ]"; if (!(st && (st.done || st.na))) open++; return `${String(i + 1).padStart(2)}. ${box} ${text}${st && (st.done || st.na) ? `   (recorded ${st.at})` : `\n            mark it done: npm run webcheck -- --done=${k}${k === "businessProfile" ? "   (or --done=businessProfile:na)" : ""}`}`; });
  add(G5, open ? "WARN" : "ok", "manual-open", open ? `${open} of ${S.length} manual steps still open` : "All manual Google steps are recorded as done", "", lines.join("\n        "));
}

async function ask() {
  const a = manual.access;
  const prev = a ? `last answer: ${a.answer} (${a.at})` : "not answered yet";
  if (flag("yes") || !process.stdin.isTTY || !process.stdout.isTTY) { console.log(`\nAccess / payments: ${prev}. (Not asking: non-interactive.)`); return; }
  console.log(`\nBEFORE YOU GO LIVE: turn on payments or access codes for this deploy?  (${prev})`);
  console.log("  1) neither: open to everyone     2) access codes (invite-only beta)     3) payments     4) both     Enter = keep last");
  console.log("  This only records your answer in .deploy-manual.json. It does not build either.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ans = await new Promise((r) => { rl.on("close", () => r("")); rl.question("> ", r); }); rl.close();
  const map = { 1: "open", 2: "access-codes", 3: "payments", 4: "access-codes+payments" };
  if (map[ans.trim()]) { manual.access = { answer: map[ans.trim()], at: today() }; saveManual(); console.log(`Recorded: ${manual.access.answer}`); }
  else console.log("Kept: " + prev);
}

// =============================================================================
// run + report
// =============================================================================
async function guarded(group, name, fn) { try { await fn(); } catch (e) { add(group, "WARN", `crashed:${name}`, `The "${name}" check crashed and was skipped`, String((e && e.stack) || e).split("\n").slice(0, 2).join(" | "), "This is a bug in webcheck, not in the project."); } }

if (wants("security")) {
  await guarded(G1, "secrets", securitySecrets); await guarded(G1, "build output", securityBuild); await guarded(G1, "dependencies", securityDeps);
  await guarded(G1, "audit", securityAudit); await guarded(G1, "debug", securityDebug); await guarded(G1, "headers", securityHeaders);
  await guarded(G1, "rules", securityRules); await guarded(G1, "cors", securityCors);
} else { // the later groups read values the security scan collects
  await guarded(G1, "secrets", async () => { globalThis.__gkeys = new Map(); securityCors(); securityHeaders(); });
  F.length = 0;
}
if (wants("live")) await guarded(G2, "live probe", liveProbe);
if (wants("api")) await guarded(G3, "api check", apiCheck);
if (wants("seo")) { await guarded(G4, "files", seoFiles); await guarded(G4, "meta", seoMeta); }
if (wants("manual")) manualSteps();

const COL = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c, s) => (COL ? `\x1b[${c}m${s}\x1b[0m` : s);
const TAG = { answer: paint(1, "ANSWER"), FAIL: paint(31, "FAIL  "), WARN: paint(33, "WARN  "), ACCEPT: paint(36, "ACCEPT"), ok: paint(32, "ok    "), info: paint(90, "info  ") };
console.log(`\nWEB DEPLOY FINAL CHECK  ${SITE}  ${today()}${OFFLINE ? "  (offline)" : ""}`);
for (const [g, title] of Object.entries(GROUPS)) {
  const rows = F.filter((x) => x.group === g);
  if (!rows.length) continue;
  console.log(`\n=== ${title}`);
  for (const r of ["answer", "FAIL", "ACCEPT", "WARN", "info", "ok"].flatMap((lv) => rows.filter((x) => x.level === lv))) {
    console.log(`  ${TAG[r.level]} ${r.title}`);
    if (r.where) console.log(`        ${r.where}`);
    if (r.fix) console.log(`        -> ${r.fix}`);
  }
}
const n = (lv) => F.filter((x) => x.level === lv).length;
console.log(`\n${"=".repeat(72)}\n${n("FAIL")} FAIL, ${n("ACCEPT")} accepted, ${n("WARN")} warnings, ${n("ok")} ok.   ${n("FAIL") ? paint(31, "NOT SAFE TO GO LIVE: fix the FAILs (or accept them on the record).") : paint(32, "No blocking failures.")}`);
if (n("FAIL")) { console.log("\nBlocking:"); for (const f of F.filter((x) => x.level === "FAIL")) console.log(`  - [${f.id}] ${f.title}`); }
if (n("FAIL") === 0) await ask().catch(() => {});
process.exit(n("FAIL") ? 1 : 0);
