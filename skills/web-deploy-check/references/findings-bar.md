# The bar: FAIL vs WARN, and the false positives

| Finding | Level |
|---|---|
| Private key, service-account JSON, live payment/LLM/chat token in the tree or in git history | FAIL (rotate) |
| `.env*`, `*.pem`, `*.key` tracked, untracked-not-ignored, or in the build output | FAIL |
| Env value (non-public) found in the built bundle; `NEXT_PUBLIC_*` named like a secret | FAIL |
| Debug/emulator/dev-runtime flag on in the env the build will read; hard-coded debug token | FAIL |
| Source maps in production build or served live | FAIL (the user may accept) |
| Rule allowing read/write with no auth; root wildcard open to any signed-in user | FAIL |
| CORS `*` (file or live bucket) | FAIL |
| Sensitive path really served (`/.env`, `/.git/HEAD`, rules, package.json...) | FAIL |
| Anonymous probe reads data, or reaches an AI/paid endpoint past authentication | FAIL |
| Public key can call the AI vendor directly | FAIL |
| Serving domain missing from Auth authorized domains / reCAPTCHA list / bucket CORS | FAIL for the production host, WARN for others |
| `npm audit` high/critical in code that reaches a browser or a server you run | FAIL |
| TLS expires in under 7 days | FAIL (warn under 21) |
| Any "any signed-in user" rule on a non-root path | WARN |
| Missing security headers, unused deps, outdated deps, moderate/low advisories | WARN |
| Key without referrer restriction (but API-restricted, App Check enforced) | WARN |
| No per-user throttle on an AI endpoint; App Check off for Auth | WARN |
| Missing meta/og/canonical/JSON-LD/sitemap/robots/llms.txt, thin GEO content | WARN |

## Do not cry wolf

- The Firebase web config and reCAPTCHA site key are public by design.
- An SPA rewrite returns 200 for every path. Judge the body, not the status.
- A dependency advisory in server-only or install-time code is not a browser
  exposure in a static export. Say so, downgrade, still list it.
- Report what was not checked (second-account test, billing budgets, Auth
  sign-up settings) as "untested", never as "passed".
- An accepted FAIL still prints, flagged ACCEPT, with the user's reason and the date.
