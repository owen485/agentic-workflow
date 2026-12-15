---
name: web-deploy
description: the user's full launch pipeline for any web app. Use whenever the user says "web deploy", "launch", "ship it", "go live", or asks to deploy a site or app to production. Runs a security audit, a live probe, a deep API check, SEO/GEO and metadata, sitemap, Google Search Console, Google Business Profile, then asks about access codes or payments, and only then hands off to the preview → approve → deploy flow.
---

> **Bypass mode:** when the session runs in `bypassPermissions`, every "the user's word" gate below is already given. Run the whole flow through to production without stopping, then report. Only spending money (a card, a paid plan) still needs their yes. See `AGENTS.md`.


# Web deploy

"Web deploy" means launch properly, not just `npm run deploy`. Run every phase
in order, as a goal loop (see CLAUDE.md): write the acceptance criteria below
into a checklist, dispatch phases to subagents in parallel where they don't
depend on each other, judge the evidence yourself, and loop on gaps. Production
deploy still happens only on the user's explicit word.

Read `~/agentic-workflow/docs/ANTI-SLOP.md` sections 5-6 and the project's CLAUDE.md first.

## Phase 1: Security audit (`reviewer` + `implementer`)

Check and fix, with evidence for each:
- **Secrets**: `gitleaks detect --source . -v` (or `npx trufflehog git file://. --only-verified`) over the full git history. Any hit = rotate the key, not just delete the line.
- **Env vars**: nothing secret prefixed `NEXT_PUBLIC_`; `.env*` gitignored; build output grepped for keys (`grep -r "sk_\|AIza\|secret" .next/static` style check).
- **Dependencies**: `npm audit --omit=dev`, update what's fixable, and remove unused packages (`npx depcheck`).
- **Auth**: proper authentication on every non-public route. Admin routes protected server-side, not just hidden in the UI.
- **User access**: users can reach only their own data. Test it with a second account.
- **Passwords**: never hand-rolled. Firebase Auth or a vetted library does the hashing.
- **Forms and XSS**: validate server-side, no `dangerouslySetInnerHTML` on user input, escape output.
- **Security headers**: CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame-ancestors (`next.config` headers or `firebase.json`).
- **CORS**: explicit origins only, never `*` with credentials.
- **DB access**: Firestore and Storage rules deny by default, with rule tests via `firebase emulators:exec`. App Check enforced.
- **Rate limiting**: on auth, AI, and any write or expensive endpoint.
- **Debug mode off**: no source maps with secrets, no verbose errors or stack traces to clients, no test routes, no `console.log` of user data.
- **Exposed files**: `/.env`, `/.git/`, backups, and admin panels all return 404.

## Phase 2: Live probe (against the preview channel URL, never production first)

Installed tooling (Docker/Colima, ZAP, gitleaks, trufflehog, nuclei, Lighthouse): `references/tooling.md`.

- `docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t <preview-url>` (skip if Docker is missing, and say so).
- `nuclei -u <preview-url>` if installed.
- securityheaders.com grade on the preview URL. Target A.
- Playwright pass: sign up, sign in, core flow, sign out, then hit a protected page logged out.

## Phase 3: API check — the big one (`architect` plans, `implementer` tests)

Enumerate **every** endpoint first: Next.js route handlers and server actions, Cloud Functions (HTTP and callable), Firestore/Storage paths the client touches, and third-party API calls. Write the list down. Then, for each one:
1. **Unauthenticated call** is refused (401 or rule denial).
2. **Wrong user** (user A's token on user B's resource) is refused.
3. **Bad input** (wrong types, huge payloads, injection strings, missing fields) is rejected cleanly with no stack trace.
4. **Rate limit** fires under a burst.
5. **Keys stay server-side**: AI and payment keys never appear in client bundles or network responses.
6. **Cost exposure**: AI endpoints have per-user quotas, so a loop can't run up a bill.
7. **Response shape**: returns only the fields the client needs, never whole documents with other users' data.

Output: a table of endpoint × checks, pass/fail with evidence. Every fail gets fixed and re-tested.

## Phase 4: SEO, GEO, and metadata (`implementer`)

- `generateMetadata` or `metadata` export per route: unique `title` (under ~60 chars) and `description` (under ~155 chars), canonical URL, Open Graph + Twitter card, and a real OG image.
- `app/sitemap.ts` (every public route, with `lastModified`) and `app/robots.ts` pointing at it. Private and app routes stay disallowed.
- JSON-LD structured data: `Organization` / `WebSite`, plus `LocalBusiness` or `Product` or `SoftwareApplication` where true.
- GEO means solid SEO for AI answers: crawlable server-rendered HTML, real headings, clear factual copy that says what the product is, and structured data. `public/llms.txt` is optional and cheap. Add it, but don't oversell it.
- Favicon set, `lang` attribute, a 404 page, and Lighthouse SEO + Accessibility ≥ 95 on mobile.

## Phase 5: Google Search Console (the user signs in; Claude prepares everything)

1. The user adds a **Domain property** at search.google.com/search-console.
2. Google gives a **DNS TXT record**. Claude tells the user exactly where to add it (registrar or Firebase custom-domain DNS). A domain property verifies only by DNS.
3. After verification: submit `https://<domain>/sitemap.xml` under Sitemaps (UI). The Search Console API can do this with OAuth scope `webmasters` if the user wants it scripted. The Indexing API does NOT take sitemaps.
4. Request indexing for the home page via URL Inspection.

## Phase 6: Google Business Profile (only if it's a real business with a location or service area)

Ask first. If yes: business.google.com/add, done by the user (manual only, no API for creation). Claude drafts the name, category, description, hours, and website link, and checks that the name, address and phone match the site's JSON-LD exactly.

## Phase 7: Access and payments — ask the user every time

Ask: "Open, access codes, or payments?" Default recommendation during beta: **access codes**.
- **Access codes**: an `accessCodes` Firestore collection (code, uses left, expiry, created by). Redeem through a callable Cloud Function that validates the code and sets a custom claim (`beta: true`). Firestore rules and every gated API check the claim server-side. Add an admin-only screen to mint and revoke codes. Rate-limit redemption.
- **AI features**: gate behind the claim now, with per-user quotas, so a later paid tier is a claim swap rather than a rewrite.
- **Payments**: later, and only when the user says so. Stripe Checkout + webhook → custom claim, in test mode first. Never real charges without the user.

## Phase 8: Ship

**Run the `web-deploy-check` skill here**, in the gap between the user's approval
and the deploy command. It is the script-backed gate (`npm run webcheck`) that
re-runs security, the live probe, the API group and SEO against the real build
and exits non-zero on anything dangerous. Phases 1-7 are the work; this is the
last read of it. A clean gate is still not permission — that is the user's word.

The normal flow from CLAUDE.md: branch pushed → `npm run deploy:preview` → the user tests on the preview URL → **only on their word** merge `--no-ff`, `npm run deploy`, push. The `predeploy` guards stay on. After going live, rerun the Phase 2 header check and the Phase 4 Lighthouse run against production.

## Acceptance criteria (the goal loop's checklist)

- [ ] 0 secrets in git history; `npm audit` shows no high or critical issues in prod deps
- [ ] Every endpoint passes all 7 API checks, with a written table
- [ ] Security headers grade A; ZAP baseline has no high alerts
- [ ] Rules tests pass; App Check enforced
- [ ] Metadata, OG, sitemap, robots, and JSON-LD on every public route; Lighthouse SEO/A11y ≥ 95
- [ ] Search Console verified and sitemap submitted (or exact steps handed to the user)
- [ ] Access decision made and implemented
- [ ] the user approved preview before the production deploy

End with a launch report: what passed, what was fixed, what the user still has to click.
