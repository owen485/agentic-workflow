# Worked example: a Firebase Hosting static export (from a real project)

Reference implementation: `~/agentic-workflow/skills/web-deploy-check/scripts/webcheck.mjs`. Everything
below is what it does, so it can be repeated by hand or ported.

## What is public and what is not

- `firebaseConfig` (apiKey `AIza...`, appId, measurementId) ships to every browser
  by design. **Never report it as a leaked secret.** The question is what stands
  behind it: Firestore/Storage rules, App Check enforcement, the key's API and
  referrer restrictions, Auth authorized domains.
- The reCAPTCHA site key is public too. Its *domain list* is the control.
- Server secrets would be a service-account JSON, an `sk-`/`GOCSPX-` token, a
  Generative Language API key of its own. Those are FAILs.

## Anonymous probes (all read-only, all against the project's own endpoints)

`K` = the web apiKey, `P` = projectId, `B` = storage bucket.

| Question | Request | Good answer |
|---|---|---|
| Can a stranger list Firestore? | `GET https://firestore.googleapis.com/v1/projects/P/databases/(default)/documents/users?key=K` | 403 PERMISSION_DENIED |
| ...via a collection-group query? | `POST .../documents:runQuery?key=K` body `{"structuredQuery":{"from":[{"collectionId":"classes","allDescendants":true}],"limit":1}}` | 403 |
| Storage list / object | `GET https://firebasestorage.googleapis.com/v0/b/B/o?prefix=users%2F` and `.../o/users%2Fx%2Fassets%2Fy?alt=media` | 401 "Firebase App Check token is invalid" (enforced) or 403 |
| Gemini through AI Logic, no App Check | `POST https://firebasevertexai.googleapis.com/v1beta/projects/P/locations/global/publishers/google/models/M:generateContent` header `x-goog-api-key: K`, body `{}` | 401/403. A **400** means it got past authentication: FAIL, it is an open door to the bill |
| Gemini directly with the public key | `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=K`, body `{}` | 403 `API_KEY_SERVICE_BLOCKED` / `SERVICE_DISABLED`. A 400 means the key can call Gemini directly and App Check is bypassed: FAIL |
| Is the key referrer-restricted? | `GET https://identitytoolkit.googleapis.com/v1/projects?key=K` with `Referer: https://evil.example/` | 403. A 200 means no referrer restriction (WARN; API restriction + App Check still protect) |
| Auth authorized domains | same request, read `authorizedDomains` | every serving host is listed |
| Email enumeration | `POST .../v1/accounts:createAuthUri?key=K` body `{"identifier":"probe@example.invalid","continueUri":"https://site/"}` | no `registered` field in the answer |

Empty `{}` bodies are deliberate: an accepted request answers "400 no contents",
nothing is generated, nothing is billed.

## The four domain allowlists (a new serving domain needs all four)

1. Auth -> Settings -> Authorized domains. Read anonymously (above).
2. The reCAPTCHA key's domain list. Read by requesting
   `https://www.google.com/recaptcha/enterprise/anchor?ar=1&k=SITEKEY&co=<base64url(origin:443)>.&hl=en&size=invisible`
   (use `/recaptcha/api2/anchor` for v3); "Invalid domain for site key" in the
   page means the domain is NOT listed. A key that accepts a made-up domain lets
   anyone mint App Check tokens.
3. Storage bucket CORS. Read by `GET https://storage.googleapis.com/B/probe`
   with `Origin:`; `access-control-allow-origin` echoes listed origins only. (Do
   not use the `firebasestorage.googleapis.com/v0` preflight: it answers `*`
   for everyone regardless of the bucket's config.)
4. The OAuth client's Authorized redirect URIs (`tools/authuris.mjs`).

## Credentialed reads (only when `gcloud auth print-access-token` works)

- `GET https://firebaseappcheck.googleapis.com/v1/projects/P/services` -> per-service
  `enforcementMode`. AI Logic (`firebaseml.googleapis.com`), Firestore and Storage
  should be ENFORCED; `identitytoolkit` unenforced is a WARN (bulk sign-ups).
- `GET https://apikeys.googleapis.com/v2/projects/P/locations/global/keys` ->
  `restrictions` (needs the API Keys API enabled; enabling it is the user's call).
- `gcloud storage buckets describe gs://B --format="json(cors_config)"` -> live
  CORS, compared with `cors.json`.

## Headers for this shape of app

Put in `firebase.json` -> `hosting.headers`, source `**`. Findings the script
prints with a paste-ready block:

- `X-Frame-Options: SAMEORIGIN`, never DENY: same-origin sign-in embeds
  `/__/auth/iframe`, and DENY breaks it.
- `Permissions-Policy` must keep `microphone=(self)` if the app records audio.
- `Referrer-Policy: strict-origin-when-cross-origin`; `no-referrer` breaks
  referrer-restricted API keys and reCAPTCHA.
- CSP starts as `Content-Security-Policy-Report-Only`. A static Next export has
  inline scripts (`'unsafe-inline'`), and code that calls `new Function()` needs
  `'unsafe-eval'`. List every third-party host the source names in `connect-src`
  and `img-src`.
- HSTS: Firebase already sends a default; add `preload` only when every
  subdomain is https.

## Static-export specifics

- `out/` is what ships; check it after `npm run build`, not before. Put the check
  between the build and `firebase deploy`, because `predeploy` runs before the build.
- `firebase.json` `ignore: ["**/.*"]` keeps dotfiles (`.env`, `.DS_Store`,
  `.deploy-manual.json`) off the server even if they are in `out/`.
- `next` advisories about `next/og`, middleware, server actions do not apply to
  `output: "export"`, and `@grpc/grpc-js`/`tar` are node-only. Downgrade those to
  WARN and say why; they are not blockers for a site with no server.
- `productionBrowserSourceMaps: true` publishes the original source: FAIL unless
  the user accepts it on the record.
