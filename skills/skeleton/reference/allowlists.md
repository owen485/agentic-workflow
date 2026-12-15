# Four allowlists, or the domain is dead on arrival

Every serving domain — the live one, `www`, the `.web.app`, the preview
channel — has to be on **four separate lists**, in four different consoles.
Each fails differently. A domain can be on one and not the others and come up
*half* working, which is the hardest kind of failure to read.

This has cost real hours on an earlier app more than once. **Check all four before
debugging anything else.**

### 1. Auth → Authorized domains
Firebase console → Authentication → Settings → Authorized domains.

Missing: Google sign-in fails outright with `auth/unauthorized-domain`.
Email and password still work, which makes it look like a Google problem.

### 2. The reCAPTCHA Enterprise key's domain list
console.cloud.google.com/security/recaptcha → Keys → the App Check key.

**No longer optional.** Firebase AI Logic refuses to answer at all unless App
Check is enforced, so every new skeleton has this key and this list.

Missing: App Check attestation fails, an INVALID token rides every Firebase
call, and whatever is enforced answers `permission-denied`. Surfaces as
"couldn't reach your data: missing or insufficient permissions".

Create the key from the CLI — it works on Spark, before any billing:

```bash
gcloud recaptcha keys create --web --display-name="<slug> app check" --integration-type=SCORE --domains=<slug>.web.app,<slug>.firebaseapp.com,localhost --project=<slug>
```

Enforce narrowly. Enforcement is per service: on AI Logic alone, a missing
domain breaks one rectangle. Add Auth and sign-in dies — and since every
rectangle is gated on sign-in, the whole app looks dead with nothing naming
the cause.

Localhost cannot attest at all and needs a registered debug token instead;
see `provisioning.md`.

### 3. The Storage bucket's CORS list
`cors.json`, applied with `gcloud storage buckets update gs://<bucket>
--cors-file=cors.json`.

**The sneaky one.** Firestore has no per-origin list, so the app looks fine —
data loads, writing works, sign-in works — and only *file downloads* hang and
then fail. It reads like a Storage outage rather than a domain problem. It is
a domain problem.

Beware: a CORS preflight against the bucket-*listing* endpoint answers `*` to
any origin and proves nothing. Read the bucket's actual config:

```bash
gcloud storage buckets describe gs://<bucket> --format="value(cors_config[0].origin)"
```

### 4. The OAuth client's Authorized redirect URIs
console.cloud.google.com/apis/credentials → OAuth 2.0 Client IDs → the Web
client → Authorized redirect URIs.

Needed only if the app serves its own `/__/auth/handler` to keep sign-in
same-origin. This is a **different list** from #1 — adding a domain there does
not add this.

Missing: `redirect_uri_mismatch` on Google's own error page. The app never
sees it and cannot recover from it, so sign-in is simply dead for everyone.
Never ship a host into that list without verifying — `tools/authuris.mjs`
asks Google directly and runs before every deploy.

## Why same-origin auth is worth the fourth list

A cross-origin `authDomain` (the default `<project>.firebaseapp.com`) makes
Safari treat the auth frame as third-party and partition its storage. The
popup cannot report back, the code falls through to a full-page redirect, and
The user watches sign-in happen **twice**. Firebase Hosting serves
`/__/auth/handler` on every domain attached to the site, so each host can
serve its own and the whole trip stays same-origin — one hop.

Gate it on a host list in config, verified before every deploy, with a
fallback to `<project>.firebaseapp.com` for every host not on it (localhost,
the tests, any new domain nobody has registered yet).
