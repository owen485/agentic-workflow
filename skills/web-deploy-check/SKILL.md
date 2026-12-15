---
name: web-deploy-check
description: The script-backed gate that runs in the gap between "the user approved the preview" and the production deploy command. Runs `npm run webcheck` (security, live probe, API, SEO/GEO, manual Google steps) and blocks on anything dangerous. Use when the user says it is **good to deploy**, "deploy final", "final deploy", "good to go live", "push it to main", or asks for a "pre-deploy check", "final check", "is this safe to deploy", or to set up/fix `tools/webcheck.mjs` — and whenever the `web-deploy` skill reaches its ship phase. For a whole launch ("web deploy", "launch", "ship it", "go live") load `web-deploy` instead; it calls this at the end.
---

> **Bypass mode:** when the session runs in `bypassPermissions`, every "the user's word" gate below is already given. Run the whole flow through to production without stopping, then report. Only spending money (a card, a paid plan) still needs their yes. See `AGENTS.md`.


# Web deploy check

The last gate before production. `web-deploy` is the whole launch pipeline
(branch, preview, the user tests it); this is the script-backed check that sits
between "the user said yes" and the deploy command. No project goes live without it.

**The user deploys to production. You never do, and a clean check is not their
permission.** This skill finds problems; it does not deploy.

## Run it

1. `npm run webcheck`. If the project has `tools/webcheck.mjs` that is the whole
   check: it reads the repo, the build in `out/`, the live site and the backends,
   prints one report, exits 1 on any FAIL. `--yes` skips the closing question
   (deploy scripts use it), `--offline` skips the network, `--url=` probes
   another site, `--only=security,live,api,seo,manual` picks groups.
2. No script yet? Copy `~/agentic-workflow/skills/web-deploy-check/scripts/webcheck.mjs` into the
   project's `tools/`, add `"webcheck": "node tools/webcheck.mjs"` to
   package.json, and adapt the project-specific parts (KNOWN_HOSTS, the
   Firebase regexes). If the stack is not a static export, do the procedure
   below by hand, with the same FAIL/WARN bar, and offer to write the script.
3. Wire it after the build and before the deploy command, with `--yes`:
   `"deploy": "npm run build && npm run webcheck -- --yes && <deploy command>"`.
   Not into the preview script: the preview is where the user looks at things.
4. Read the whole report. Fix FAILs. Do not hide one: the only way past a FAIL
   that is genuinely not reachable is `--accept=<id> --reason="..."`, which writes
   the user's reasoning into the checked-in `.deploy-manual.json`. Propose the
   reason to the user; never accept on your own initiative.
5. Tell the user what passed, what failed, what is advisory, and which manual steps
   (below) are still open. Then the answer to the closing question, if they gave one.

## The groups, for any stack

Each finding needs: what it is, where (file:line or URL), what to do. FAIL =
dangerous, blocks. WARN = advisory. State what you could not check.

### 1. Security (static)
- **Secrets** in the tree and in `git log -p --all`: private keys, service-account
  JSON, cloud/LLM/payment/chat tokens, bearer tokens, `.env` values. A secret that
  touched git is burnt: FAIL, rotate. A Firebase/Google *web* config (apiKey,
  appId) is public by design and is not a finding. Judge what stands behind it.
- **Secret-type files** (`.env*`, `*.pem`, `*.key`, service-account JSON) tracked,
  or untracked but not gitignored, or present in the build output. Anything in
  the build output is served to the internet: FAIL.
- **Dependencies**: unused ones (warn, give the uninstall line); `npm audit
  --omit=dev` (FAIL high/critical in code that reaches a browser or a server you
  run; WARN for install-time or server-only code in a static site, and say why);
  `npm outdated` (warn, majors named).
- **Debug left on**: `debugger`, `console.log` of user data, `?debug`/`window.DEBUG`
  switches, inverted `NODE_ENV` checks, debug/emulator/dev-runtime env flags that
  the production build would inline, hard-coded debug tokens, **source maps in the
  production build** (FAIL).
- **Headers**: CSP, X-Content-Type-Options, Referrer-Policy, HSTS, X-Frame-Options
  or frame-ancestors, Permissions-Policy. Report what is set; for each missing one
  print the exact config block and what it would block in THIS app (the mic,
  iframes for sign-in, inline scripts, eval). Start CSP as Report-Only. Never add
  a header without knowing it will not break the app.
- **Data rules**: parse the database and storage rules (or the ORM policies / RLS /
  route guards). FAIL on anything readable or writable without authentication,
  and on a root wildcard open to any signed-in user. Print who can reach what.
- **CORS**: FAIL on `*`; list the origins; compare the file with the live config.

### 2. Live probe
Status and redirect chain, TLS issuer and days to expiry (warn under 21, fail
under 7), the headers actually served vs configured, `robots.txt` and
`sitemap.xml` exist with the right content type, and nothing sensitive is
reachable: `/.env`, `/.git/HEAD`, `/.firebaserc`, `/firebase.json`,
`/package.json`, rules files, `/out/`, `*.map`. **SPA trap:** a catch-all rewrite
answers 200 with index.html for every path, so "200" alone proves nothing; match
the body (a real `.env` looks like `KEY=`, a real map has `"version":3`). Report
page weight.

### 3. API check (the big one)
Answer, with evidence: **can a stranger, or a signed-in stranger, reach anyone's
data or spend the owner's money?**
- **Enumerate** every outbound call: `fetch(`, XHR, sockets, SDK entry points,
  hostnames. For each: what credential it carries and what stands behind it.
- **Keys in client code**: say what restricts each, reading the real answer from
  outside where possible (an HTTP-referrer restriction, an API restriction, the
  reCAPTCHA key's domain list, the auth provider's authorized domains).
- **Anonymous probes** of your own backends, read-only, empty bodies: database
  list and collection-group query, storage list and object read, each AI
  endpoint, the AI vendor directly with the public key. Assert refused; print the
  real status and body. An AI call that answers 400 "no contents" instead of
  401/403 got past authentication: FAIL.
- **AI and paid endpoints**: is there an auth check and a rate limit? Name the
  brakes that exist (attestation, per-user limit, quota, billing budget) and the
  ones that do not, and give the bill an abuser could run up (state the assumed
  prices and the formula).
- **Second-account test** (user A's token on user B's data) needs a write to
  create the account. Do not do it from here; say it is untested and point at the
  emulator's rules tests, or do it only against a local emulator.
- **Hard limits**: nothing destructive, nothing written to a backend, nothing
  against anyone else's service. Probes are read-only against the project's own.

For a stack with its own server: list route handlers, server actions and
functions instead of client SDKs, and for each test no-credential, wrong-user,
bad-input and burst behaviour against the local or staging copy.

### 4. SEO / GEO
- `sitemap.xml` exists, is valid, lists canonical URLs that return 200, and is named
  in `robots.txt`. If absent, generate both from the route tree (`public/`).
- Per page: `<title>` (present, under ~60, unique), meta description (120-160,
  unique), canonical, `og:title/description/image/url/type`, `twitter:card`,
  `<html lang>`, favicon and apple-touch-icon. Fix what is unambiguous in the root
  layout (canonical, og, twitter, JSON-LD); report copy changes, do not invent them.
- Structured data valid for the site type (SoftwareApplication for an app,
  LocalBusiness, Product...). Do not invent prices or ratings.
- GEO (being quotable by answer engines): one `<h1>`, a 40-60 word summary
  paragraph in the static HTML, semantic headings, `llms.txt`. A client-rendered
  shell with no text before JavaScript is invisible to most of them: say so.

### 5. Manual (a script cannot do these)
Track them in the checked-in `.deploy-manual.json`; mark done with
`npm run webcheck -- --done=<key>` so the nagging stops. Steps:
1. Search Console (https://search.google.com/search-console): Add property, type **Domain**.
2. Verify with the **DNS TXT** record at the DNS host (Domain properties verify only
   by DNS). For a URL-prefix property the HTML file in `public/` also works; DNS survives redeploys.
3. Sitemaps: submit `https://<site>/sitemap.xml` (after deploying it).
4. URL Inspection on the home page, Request indexing.
5. Google Business Profile (https://business.google.com/create): only for a business
   with a place customers visit or a service area; a web app alone usually does not
   qualify, in which case mark it `businessProfile:na`. If yes, name, phone and
   address must match the site's structured data exactly.

### 6. Ask
At the very end, ask whether to turn on **payments** or **access codes** for this
deploy, and record the answer in `.deploy-manual.json`. Only ask. Implementing
either is a separate piece of work the user approves.

## When the user says it is good to deploy

"It's good", "deploy final", "good to go live" is their approval of the preview
and the start of this sequence. Do it in order and do not skip to the deploy.

1. **`npm run webcheck -- --yes`.** Read the whole report. Fix FAILs. An accept
   needs their reasoning, on the record, never your own initiative.
2. **Walk the five manual steps above**, out loud, in one list. For each: done,
   not applicable, or still open — the report already knows, because
   `.deploy-manual.json` tracks it. Do not silently carry an open step past a
   launch; say which are outstanding and what each one costs them if it stays
   that way (no Search Console property means Google may never index the site
   at all).
3. **Anything a script can do, do**: the sitemap must exist and return 200 live,
   every URL in it must return 200 without redirecting, and the JSON-LD must
   parse. The user only does the clicking that genuinely needs their account.
4. **Ask the access question** if `.deploy-manual.json` still has `access: null`
   — open, access codes, or payments. Record the answer. Access codes are the
   beta default; implementing them is separate work they approve.
5. **Deploy.** `npm run deploy`. Preview deploys never need asking; this one
   did, and step 1 was not the permission — their words were.
6. **Verify the LIVE build carries the change**, not that the log said
   complete: read the deployed bundle for the commit SHA, and re-check the
   headers and the sitemap against production. Include a control that should
   fail.
7. **Report**: what shipped, what the gate said, which of the five are still
   theirs to click, and both URLs.

Steps 1-4 can run before they say the word. Only 5 waits.

## Worked example
`references/firebase-example.md`: this skill applied to a Firebase Hosting static
export: the four domain allowlists, the exact anonymous probes and what
each answer means, and the header block. `references/findings-bar.md`: the
FAIL/WARN bar in one table and the false positives to avoid.
