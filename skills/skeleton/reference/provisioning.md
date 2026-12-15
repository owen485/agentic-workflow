# Provisioning, in the order that works

Every command here was run against a real new project. Several fail in ways
that look like a billing or permissions problem and are not, so the traps sit
next to the step that triggers them.

Substitute `<slug>`; `<APP>` is the web app id.

## 1. GitHub, before any code

```bash
mkdir -p ~/development/<Name> && cd ~/development/<Name>
git init -b main
gh repo create <your-github-user>/<slug> --private --source=. --remote=origin
```

## 2. The Firebase project and web app

```bash
firebase projects:create <slug> --display-name "<Name>"
```

```bash
firebase apps:create WEB "<slug> web" --project=<slug>
```

```bash
firebase apps:sdkconfig WEB <APP> --project=<slug>
```

That config goes straight into `src/config.js`. Those values are public by
design — they identify the project, they do not authorise anything.

## 3. APIs

```bash
gcloud services enable firestore.googleapis.com identitytoolkit.googleapis.com firebasehosting.googleapis.com firebaserules.googleapis.com firebasestorage.googleapis.com storage.googleapis.com firebasevertexai.googleapis.com aiplatform.googleapis.com recaptchaenterprise.googleapis.com firebaseappcheck.googleapis.com --project=<slug>
```

All of these enable on Spark. Billing only bites when something is actually
provisioned.

## 4. Firestore

```bash
gcloud firestore databases create --location=nam5 --project=<slug>
```

**Trap.** `nam5` is a Firestore multi-region name and is not a valid GCS bucket
location. Reusing it for the bucket answers "The specified location constraint
is not valid", which reads like a quota problem. Buckets take `US` or a region.

## 5. The reCAPTCHA Enterprise key — early, every domain at once

```bash
gcloud recaptcha keys create --web --display-name="<slug> app check" --integration-type=SCORE --domains=<slug>.web.app,<slug>.firebaseapp.com,localhost --project=<slug>
```

This works on Spark, with no billing. The preview channel's hostname is not
knowable until the first channel deploy, so add it afterwards — it is
allowlist #2 and a domain missing from it fails App Check.

Register the key as the app's provider:

```bash
curl -s -X PATCH "https://firebaseappcheck.googleapis.com/v1/projects/<slug>/apps/<APP>/recaptchaEnterpriseConfig?updateMask=siteKey,tokenTtl" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" -H "Content-Type: application/json" -d '{"siteKey":"<SITE_KEY>","tokenTtl":"3600s"}'
```

## 6. Auth — console only

There is no CLI or API path. Every Auth admin call answers
`CONFIGURATION_NOT_FOUND` until they click **Get started** under Authentication
and enables Email/Password and Google.

**Trap.** `identityPlatform:initializeAuth` looks like the programmatic way in.
It is not — it provisions the paid Identity Platform and answers
`BILLING_NOT_ENABLED`. Do not send them to Blaze over it.

Confirm afterwards rather than believing the console screen:

```bash
curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" "https://identitytoolkit.googleapis.com/admin/v2/projects/<slug>/config"
```

`signIn.email.enabled` and `authorizedDomains` are both in there.

## 7. Storage — not with gcloud

```bash
curl -s -X POST "https://firebasestorage.googleapis.com/v1beta/projects/<slug>/defaultBucket" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" -H "Content-Type: application/json" -d '{"location":"us-central1","storageClass":"STANDARD"}'
```

**Trap.** `gcloud storage buckets create gs://<slug>.firebasestorage.app`
answers *"Another user owns the domain"* — Google owns that suffix — and says
so even when billing is fine, which sends you hunting the wrong problem.
Needs Blaze either way.

```bash
firebase deploy --only storage --project <slug>
```

```bash
npm run cors
```

## 8. App Check enforcement for AI Logic

```bash
curl -s -X PATCH "https://firebaseappcheck.googleapis.com/v1/projects/<slug>/services/firebaseml.googleapis.com?updateMask=enforcementMode" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" -H "Content-Type: application/json" -d '{"enforcementMode":"ENFORCED"}'
```

**Trap.** The obvious names are both rejected with "Service not supported":
`firebasevertexai.googleapis.com` and `aiplatform.googleapis.com`. The service
that gates AI Logic is `firebaseml.googleapis.com`. List what a project has:

```bash
curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" "https://firebaseappcheck.googleapis.com/v1/projects/<slug>/services"
```

Leave Firestore, Storage and Auth `UNENFORCED` unless they ask.

## 9. A debug token, or localhost cannot sign in

If App Check is enforced on Auth, localhost has no attestation to offer and
sign-in fails with `auth/internal-error` — a message that never mentions App
Check. Mint and register one in a single call rather than making them copy a
token out of a browser console:

```bash
UUID=$(python3 -c "import uuid;print(uuid.uuid4())") && curl -s -X POST "https://firebaseappcheck.googleapis.com/v1/projects/<slug>/apps/<APP>/debugTokens" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: <slug>" -H "Content-Type: application/json" -d "{\"displayName\":\"local dev\",\"token\":\"$UUID\"}" && echo "NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN=$UUID" >> .env.local
```

It goes in `.env.local`, gitignored — a debug token bypasses App Check for
whoever holds it. The create response does **not** echo the token back, and the
resource name is a different UUID, so do not try to read the value out of it.

## 10. Hosting

```bash
firebase deploy --only firestore:rules --project <slug>
```

```bash
npm run deploy:preview
```

Production waits for them. See `shipping.md`.

## Verifying AI Logic and App Check — from a browser, never curl

curl cannot test these. Without an App Check token, AI Logic returns *"Firebase
AI Logic has been deactivated in this project"* — the same message it returns
when the project really is blocked.

Worse, **three obvious probes all pass when they should fail**:

- `getToken()` returns a *dummy* token instead of throwing when a debug token
  is unregistered. Succeeding proves nothing.
- `self.FIREBASE_APPCHECK_DEBUG_TOKEN` is read once per page, so setting it a
  second time in the same page silently reuses the first value. Testing two
  tokens in one page tests one token twice.
- A CORS preflight against the bucket-listing endpoint answers any origin.

What actually works: a **fresh page** per token, calling a service that
enforces App Check.

```js
const ai = getAI(app, { backend: new VertexAIBackend("us-central1") });
const model = getGenerativeModel(ai, { model: "gemini-2.5-flash" });
(await model.generateContent("Reply with exactly: SKELETON OK")).response.text();
```

Controls that must fail: an unregistered debug token on a fresh page is
rejected `401`; minting from an origin outside the reCAPTCHA key's domain list
fails `appCheck/recaptcha-error`.

To check Auth is past App Check without signing anyone in, attempt
`signInWithEmailAndPassword` against a nonexistent account and read the code:
`auth/internal-error` means App Check is still blocking; `auth/invalid-credential`
means App Check passed and Auth simply said no.

## What each failure actually means

| Message | What it really is |
| --- | --- |
| `The specified location constraint is not valid` | `nam5` used for a bucket; use `US` |
| `The billing account ... is disabled in state absent` | genuinely needs Blaze |
| `403 The caller does not have permission` from the `defaultBucket` API | also Spark, not IAM — seen on one project 2026-09 before Blaze; the message names no billing at all |
| `403 This API method requires billing to be enabled` from Vertex | App Check passed (otherwise it would say "deactivated"); the project is on Spark |
| `Another user owns the domain ...firebasestorage.app` | wrong tool — use the Firebase Storage API |
| `CONFIGURATION_NOT_FOUND` | Auth has never been started in the console |
| `BILLING_NOT_ENABLED : Identity Platform` | wrong door; not a reason to enable billing |
| `Service not supported: firebasevertexai...` | App Check calls it `firebaseml.googleapis.com` |
| `AI Logic has been deactivated` | enforcement missing **or** no App Check token on the call |
| `Your prepayment credits are depleted` | `GoogleAIBackend`; switch to `VertexAIBackend` |
| `This model ... is no longer available to new users` | a Developer API model name on Vertex, or the reverse |
| `auth/internal-error` on localhost | App Check enforced on Auth, no registered debug token |
| `Unable to add channel domain to Firebase Auth` | Auth was not started yet; add the domain by hand |
