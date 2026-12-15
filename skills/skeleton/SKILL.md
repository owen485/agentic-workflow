---
name: skeleton
description: Build the skeleton — a new Firebase + Next.js app the same way every time — GitHub-backed from the first commit, Node.js, Firestore, Google and email sign-in, AI Logic, Storage, App Check, four test rectangles that prove each service, three environments (local, preview, live), and the branch-preview-approve-deploy loop with its guards. Use when the user names a new folder under ~/development and says in a sentence what it is going to be ("new folder Ledger — it's gonna be a thing for tracking invoices"), when they say "build the skeleton" or "set up the skeleton", when they ask to scaffold or start a new app, or to put an existing project on this footing.
---

# The skeleton

The user builds the same shape every time. Build it without making them spell it
out again, and stop to ask only where a decision is genuinely theirs.

**Their accounts:** Firebase and Google Cloud as `<your Google account>`. GitHub as
`<your-github-user>` (the `gh` CLI is already authenticated).

## How it starts

The user makes a folder under `~/development` and says, in one sentence, what it is
going to be:

> "new folder Ledger — it's gonna be a thing for tracking invoices"

**That sentence is the entire interview.** The folder name gives the repo name,
the Firebase project id and the page title. Slug it: lowercase, hyphens, no
spaces, and expect to prefix with `<yourname>-` because Firebase project ids are
globally unique. Build in the folder they made — do not create a new one
alongside it.

If they did not give a one-liner, ask for that and nothing else. Never re-ask
what the table below already settles.

**The target is minutes, not a session.** Everything scriptable is scripted;
the only pauses are the three console clicks they have to make themselves. Do not
stop to confirm decisions they settled a dozen apps ago.

## `<your-template>` is the reference implementation

`~/development/<your-template>` — `<you>/<your-template>` (your own reference app; build one with this skill the first time).
It is a working, deployed instance of everything in this skill: the four
rectangles, the rules, the guards, the App Check wiring, `SETUP.md`,
`CLAUDE.md`, the lot.

**Copy from it. Do not re-derive it.** Reading its `src/` and `SETUP.md` is
faster and more accurate than reasoning from this document, and its history
shows the order the pieces went in. When something here is ambiguous, what that
repo actually does is the answer.

Keep it current: if a new app teaches you something, fix it there too, or the
reference quietly rots into a lie.

## The run, in order

Roughly twenty minutes, most of it waiting on Google. **Steps 5 and 8 are theirs**
— everything else is yours. Hand them step 5's list the moment you start, so they
is clicking while you build.

| # | What | Who |
| --- | --- | --- |
| 0 | Check both CLI logins are still valid | you |
| 1 | Repo on GitHub, before a line of code | you |
| 2 | Firebase project, web app, APIs, Firestore | you |
| 3 | reCAPTCHA Enterprise key, registered as App Check provider | you |
| 4 | Scaffold copied from `<your-template>`, built, pushed | you |
| 5 | **Console: start Auth + both providers; Blaze if they want Storage** | **them** |
| 6 | Storage bucket, rules, CORS; App Check enforced on AI Logic | you |
| 7 | Preview channel, preview domain onto the allowlists | you |
| 8 | **They try the preview and say whether to ship** | **them** |

Do not serialise on step 5. Everything except Storage and sign-in works without
it, so build straight through and fold their clicks in when they land.

**Step 0 takes five seconds and saves a run dying half-built.** Both CLI
credentials expire after a few days of not being used, and the failure does not
look like an auth failure — `firebase` reports *"Failed to get Firebase project
&lt;id&gt;. Please make sure the project exists and your account has permission to
access it"*, which reads as a deleted project or a typo:

```bash
firebase projects:list >/dev/null 2>&1 && echo "firebase ok" || echo "run: firebase login --reauth"
```

```bash
gcloud projects list --limit=1 >/dev/null 2>&1 && echo "gcloud ok" || echo "run: gcloud auth login"
```

Both are sign-in flows they have to run themselves — tell them, do not try to work
around it.

Everything else is already decided:

| | |
| --- | --- |
| Firebase / Google Cloud account | `<your Google account>` |
| GitHub | `<your-github-user>`, private repo, `gh` is already signed in |
| Framework | Next.js, App Router, JavaScript, Node.js |
| Hosting | Firebase **Hosting**, static export |
| Auth | Google **and** email/password |
| Services | Firestore, Storage, AI Logic, App Check |
| Screens | one, with four test rectangles |

Confirm the account only if something looks off — a different `gcloud`
account is active, `firebase login:list` shows somebody else, or they say so.
Do not ask them to reconfirm what they have already settled a dozen times.

## Copying the scaffold, concretely

Step 4 is a copy, not a re-write. The reference lives at
`~/development/<your-template>`; clone it if the laptop does not have it:

```bash
git clone https://github.com/<you>/<your-template>.git /tmp/template-ref
```

Copy the whole shape across, then change only what identifies the project:

```bash
rsync -a --exclude .git --exclude node_modules --exclude .next --exclude out --exclude .env.local ~/development/<your-template>/ ~/development/<Name>/
```

Then, in the new folder:

- `src/config.js` — replace `FIREBASE_CONFIG` with the new project's
  `firebase apps:sdkconfig WEB <APP>` output, and `RECAPTCHA_SITE_KEY` with the
  new key. Leave `SAME_ORIGIN_AUTH` empty.
- `.firebaserc` — the new project id.
- `package.json` — `name`, `description`, and the project id in the `rules`,
  `deploy` and `deploy:preview` scripts.
- `cors.json` — every origin, including the preview channel once it exists.
- `src/app/layout.js` and `src/app/page.js` — title, description, heading.
- `CLAUDE.md` and `SETUP.md` — the project id, both URLs, the reCAPTCHA key.
- `tools/authuris.mjs` — the fallback project id near the top.

Then `npm install && npm run build` before the first commit, so the first push
is a scaffold that is known to build.

**Grep for leftovers before pushing** — a copied skeleton that still points at
the old project is the one failure mode of this approach, and it fails quietly
because every call succeeds against the wrong project:

```bash
grep -rn "<your-template>\|<your-recaptcha-site-key-prefix>" --exclude-dir=node_modules --exclude-dir=.git .
```

Nothing should come back but the new project's own name if it happens to share
a prefix.

## The one genuine question: Blaze

**A new project cannot have Storage without billing.** Spark stopped allowing
a default bucket; the API answers *"The billing account for the owning project
is disabled in state absent"*. Vertex AI, which is what AI Logic ends up
running on, also bills through the project.

So the question is not "AI Logic free tier or more" — that framing is dead.
It is:

- **Blaze**, and all four rectangles work. The free tier inside Blaze covers a
  skeleton at zero cost — 5 GB stored, 1 GB/day out, and Vertex calls at a
  skeleton's volume are pennies. It is the card on file that is required, not
  a charge.
- **Spark**, and the Storage rectangle shows its real error. Everything else
  works. A project cloned later can add Storage without touching the code.

Ask once, state the cost plainly, and **never attach billing on their behalf.**
Build everything else while they decide — none of the rest depends on it.

## Order matters: GitHub before anything else

**The repo comes first, before the first line of code.** The whole point is
that nothing of theirs lives only on the laptop. A scaffold that exists for an
hour before its first push is an hour of work that a dead disk takes with it.

```bash
mkdir -p ~/development/<Name> && cd ~/development/<Name>
git init -b main
gh repo create <your-github-user>/<slug> --private --source=. --remote=origin
```

Commit and push after the scaffold lands, then after every meaningful step.
`git push -u origin main` the first time.

## Two things that are never optional

**Node.js.** Every app the user has is Node.js and every app built from here is
Node.js. Do not offer Python, Go, or a different runtime, and do not switch an
existing one.

**The code lives on GitHub.** A private repo under `<your-github-user>`, pushed before
the first line of code and again after every commit. This is not about
collaboration — it is the only copy that survives the laptop. An app that
exists solely on the disk in front of them is not finished, whatever it does.

Note the distinction they sometimes blur: **GitHub holds the code; Firebase
Hosting serves it.** They are separate, and the code being on GitHub does not
mean anything auto-deploys. See `reference/hosting.md` — auto-deploy from
GitHub is App Hosting, and it is deliberately not the default.

## The stack, settled

- **Node.js. Always.** Next.js, App Router, JavaScript (not TypeScript —
  match what they already run).
- **`output: "export"` in `next.config.mjs`** — a static export on Firebase
  **Hosting**, not App Hosting. No server, no container, no build minutes, a
  deploy in about twenty seconds. App Hosting is for apps that need a server;
  see `reference/hosting.md` before suggesting it.
- **One screen to start.** A single page that proves the wiring, not a
  half-built product. They build the real thing from there.

## Four services, each proven on screen

Firestore, Authentication (**Google and email/password**), Storage, and AI
Logic. Wire all four end to end, then put **four test rectangles** on the one
screen — one per service, each actually exercising it:

| Rectangle | Proves it by |
| --- | --- |
| Auth | signing in and showing the account, both providers |
| Firestore | writing a doc and reading it back |
| Storage | uploading a file and fetching it again |
| AI | asking the model something and printing the reply |

Each shows its own state and its own error. A broken wire has to be visible
on load, not at feature time three weeks later.

Rules are the access control, not the UI: deny by default, scoped to
`users/{uid}`, deployed with the app.

## Read `reference/wiring.md` before writing the app

It is the highest-value file here: config shape, `authDomain`, when App Check
may start, popup-then-redirect sign-in, rules, `firebase.json` headers,
service workers, and the small traps. Every line of it was paid for on an earlier app.
**Reading it replaces an afternoon of reasoning, and re-deriving it produces a
scaffold that is subtly wrong in ways that only show up on their iPad.**

The two that are easiest to get wrong and worst to debug:

- **Never initialise App Check at module load.** A failed attestation still
  attaches its token to every call, and Identity Toolkit rejects an *invalid*
  token whether or not Auth is enforced — so eager init takes Google sign-in
  down on a path that never needed App Check, and every rectangle is gated on
  sign-in. Export `ensureAppCheck()` and call it before the first AI call.
- **Popup first, redirect as a silent fallback** — except
  `popup-closed-by-user` (the person decided) and `unauthorized-domain` (fails
  the same way full-page, so surface it). A home-screen app has no popup at
  all and goes straight to redirect.

## Provisioning: what actually works

`reference/provisioning.md` has the whole sequence as runnable commands, in
order, with the traps. **Read it before creating anything** — three of these
steps fail in a way that looks like a billing or permissions problem and is
not. The short version of what bites:

- **The Storage bucket cannot be created with gcloud.** Google owns
  `*.firebasestorage.app`, so `gcloud storage buckets create` answers *"Another
  user owns the domain"* however billing is set. Provision it through the
  Firebase Storage API instead.
- **Auth does not exist until they start it in the console.** Every Auth admin
  API answers `CONFIGURATION_NOT_FOUND`, and `identityPlatform:initializeAuth`
  is the wrong door — it is the paid product and demands billing.
- **App Check's name for AI Logic is `firebaseml.googleapis.com`.** Both
  `firebasevertexai.googleapis.com` and `aiplatform.googleapis.com` are
  rejected as "Service not supported".
- **The reCAPTCHA Enterprise key can be made from the CLI, on Spark, before
  anything else.** Do it early and put every domain on it at once.

## App Check is not optional any more

**Firebase AI Logic answers nothing at all until App Check is enforced.** It
returns:

> Firebase AI Logic has been deactivated in this project. To resume using
> Firebase AI Logic, you must enforce Firebase App Check.

So App Check is part of the skeleton now, not an extra: a reCAPTCHA Enterprise
key, registered as the provider for the web app, and enforcement on
`firebaseml.googleapis.com`.

**Enforce it on AI Logic alone unless they ask otherwise.** Enforcement is per
service, and the reCAPTCHA key's domain list is a separate allowlist that a new
domain is easy to forget. Enforced narrowly, a missing domain breaks one
rectangle. Enforced on Auth as well, sign-in dies — and since every rectangle
is gated on sign-in, the whole app looks dead with nothing saying why. If they
have already enforced Auth themselves, leave it and tell them what it costs.

## Localhost is the third environment, and App Check breaks it

Local, preview and live all have to work. App Check is what breaks local, and
it does so in a way that looks like something else entirely: with App Check
enforced on Auth, localhost has no attestation to offer and sign-in fails with
**`auth/internal-error`** — a message that never mentions App Check. Every
rectangle then sits at "sign in first" and the app looks broken on their machine
while preview and live are fine.

Do not make them copy a token out of a browser console. Mint and register one
from the CLI, put it in `.env.local` (gitignored — a debug token bypasses App
Check for whoever holds it), and ship a `.env.local.example` saying how. The
one-liner is in `reference/provisioning.md`.

Read it back the right way: the create call does **not** echo the token, and
the resource name is a *different* UUID, so the response cannot confirm what
was registered. Only an enforced service can.

## AI Logic runs on Vertex, not the Gemini Developer API

`getAI(app, { backend: new VertexAIBackend("us-central1") })`.

The `GoogleAIBackend` path answers *"Your prepayment credits are depleted"* on
a new project — the Gemini Developer API free tier is not available there, and
it bills through AI Studio, separately from Blaze. Vertex bills through the
project that already exists.

**The two backends publish different model names.** The Developer API has
closed `gemini-2.5-flash` to new users and points at `gemini-3.6-flash`, which
Vertex does not serve in `us-central1`. Do not copy a model name between them,
and do not update one on the strength of an error message from the other —
ask the live service which names it answers to.

## The console steps they have to do themselves

Some of this cannot be done from a terminal. Tell them plainly, in one list,
with exact URLs — do not discover them one at a time and send them back and
forth. Write the same list into `SETUP.md` in the repo so it survives the
session.

- **Starting Authentication**, and enabling **Email/Password** and **Google**
  (Google needs a support email and a public-facing brand name). Nothing else
  in Auth works until this is clicked, and three of the four rectangles sit at
  "sign in first".
- **Putting the project on Blaze**, if they want Storage.
- **Adding the preview channel to Authorized domains.** The channel deploy
  tries this itself and fails if Auth was not started yet — `Unable to add
  channel domain to Firebase Auth` — and it never retries.
- **The four allowlists** — read `reference/allowlists.md`. This is the single
  biggest source of wasted hours on their projects. A new domain that is not on
  all four comes up *half* working, which is far harder to read than a clean
  failure.

## Retrofitting an app that already exists

Same skill, shorter list. They will ask for this by name — "put <app> on the new
rules", "give it the same setup". Do not rebuild anything; add what is
missing:

1. **Check what is already true.** `git remote -v`, `git status`,
   `git log --oneline | wc -l`, and whether a preview channel exists. Report
   it as facts before changing anything — they may be in better shape than they
   thinks.
2. **Repo, if there isn't one.** `gh repo create <your-github-user>/<slug> --private
   --source=. --remote=origin --push`.
3. **Push whatever is uncommitted or unpushed**, on a branch.
4. **Copy `templates/` into `tools/`** and wire `committed` into `predeploy`.
   Add `authuris` only if the app does its own `/__/auth/handler`; add `cors`
   only if it uses Storage.
5. **Stamp the commit SHA into the build** and surface it in the UI.
6. **Set up a preview channel** — `firebase hosting:channel:deploy preview
   --expires 30d` — and add that URL to all four allowlists
   (`reference/allowlists.md`). A preview channel is a new domain and every
   one of those traps applies to it.
7. **Check the four allowlists for every domain the app already serves**, not
   just the new one. This is where a half-working app is usually hiding.
8. **Write the loop into its `CLAUDE.md`**, so the rules survive this session.

Then hand it back on a branch and let them test. Retrofitting is still a phase,
and a phase still ends with them saying deploy.

## Guards, not good intentions

Copy `templates/` into `tools/` and wire them into `predeploy`. Each one
exists because something went wrong without it:

- **`committed.mjs`** — refuses to deploy a dirty tree or unpushed commits.
  Nothing goes live that GitHub has not got.
- **`authuris.mjs`** — asks Google which OAuth redirect URIs it will really
  accept, reading the host list out of the file that ships. Only needed once
  the app serves its own `/__/auth/handler`.
- **`cors.mjs`** + `cors.json` — applies the Storage bucket's CORS list.

Do not take a guard on trust either. Prove `committed.mjs` blocks by dirtying
the tree and by making an unpushed commit, then restore — all three states,
not just the happy one.

Stamp the commit SHA into the build (`NEXT_PUBLIC_BUILD`) and show it in the
UI, so "what is deployed?" is a question the app answers rather than a file
hash somebody compares.

## Always hand them both URLs

Every deploy, every status report, ends with **the preview link and the live
`*.web.app` link** — even when the app is half-configured and half of it is
failing. They are usually mid-setup with a console open and need to reload the
thing they are configuring. Say plainly what each one is serving, including
"404, nothing deployed there yet". A broken page that names the failing
service is useful to them; no link is not.

## Launching is a different skill

Going live is not `npm run deploy`. When the user says "web deploy", "launch" or
"ship it", load the **`web-deploy`** skill: security, live probe, the API
check, SEO/GEO, Search Console, Business Profile, then the
access-codes-or-payments question. Its last phase calls **`web-deploy-check`**,
the script-backed gate. This skill builds the thing; those launch it.

The scaffold carries the gate already:

- **`tools/webcheck.mjs`**, wired into `predeploy` (the live deploy only — the
  preview stays fast, because the preview is where the user looks at things). It
  is the same file an earlier app uses; copy it forward rather than writing a
  second one, and adapt only `DEFAULTS` and `KNOWN_HOSTS`. Everything else
  auto-detects from `.firebaserc` and `src/config.js`.
- **Security headers** in `firebase.json`: CSP scoped to the hosts Firebase
  Auth and App Check really use, `frame-ancestors 'none'`, nosniff, referrer
  and permissions policy.
- **`src/app/sitemap.js` and `robots.js`** — both need
  `export const dynamic = "force-static"` under `output: "export"` or the build
  fails — plus canonical, Open Graph, Twitter card and JSON-LD in `layout.js`.
  Do not also keep `public/sitemap.xml`; webcheck writes those when `app/` has
  none, and two sources of the same file drift apart.
- **`.deploy-manual.json`**, checked in, recording which Google steps the user has
  done by hand and any FAIL accepted on the record with its reasoning.

### Two traps this gate exists for

**`NEXT_PUBLIC_*` is inlined at BUILD time.** Never put a token in one, even
guarded: the value lands in the shipped bundle regardless, and a build on a
machine holding `.env.local` ships it. For the App Check debug token use the
SDK's own flow — `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` behind a
`NODE_ENV !== "production"` check. The SDK mints one, prints it, and keeps it
in localStorage, so it is registered once per browser and never enters a build.

**An unrestricted browser API key is billable by anybody.** Public by design is
not the same as safe unrestricted. Restrict every new project's key to its own
hosts and the APIs it actually calls, and verify the refusal, not just the
success:

```bash
gcloud services api-keys update <key> --allowed-referrers="https://<slug>.web.app/*,https://<slug>.firebaseapp.com/*,https://<slug>--*.web.app/*,http://localhost:3000/*" --api-target=service=identitytoolkit.googleapis.com --api-target=service=securetoken.googleapis.com --api-target=service=firestore.googleapis.com --api-target=service=firebasestorage.googleapis.com --api-target=service=firebaseappcheck.googleapis.com --api-target=service=firebasevertexai.googleapis.com --api-target=service=firebaseinstallations.googleapis.com --api-target=service=recaptchaenterprise.googleapis.com
```

A call from an unlisted origin must answer `403 Requests from referer ... are
blocked.` If it does not, the restriction has not taken.

**The `<slug>--*.web.app` pattern does not match preview channels.** Seen on
one project 2026-10-27: the preview host
`<slug>--preview-<hash>.web.app` was refused by the key with that wildcard in
place, so AI Logic and App Check's token exchange both answered 403 and the
app looked like it had no AI. After the first channel deploy, add the exact
preview host (`https://<slug>--preview-<hash>.web.app/*`) to the key, then
prove it with a listed and an unlisted `Referer` against
`firebaseinstallations.googleapis.com`. The update replaces the whole list,
so pass every referrer and every `--api-target` again.

**Vulnerabilities: prefer an `overrides` bump to an accepted FAIL.** Most
`npm audit` noise on a static export is build-time or Node-only, but pinning
`postcss` and `@grpc/grpc-js` forward took the project to zero rather than
carrying a permanent exception.

**Access codes are not scaffolded, on purpose.** Granting a claim needs the
Admin SDK, so a Cloud Function, so a server this shape does not have. It is a
per-app decision `web-deploy` asks at launch, and `.deploy-manual.json` records
the answer.

## How work ships

Read `reference/shipping.md`. In short: **a branch per phase, pushed
immediately; a preview channel; the user tests it; `main` is deployed only when they
says so in as many words.** A green suite is not permission to ship.

## Leave the git usable, not just correct

They will want to go back one day, and they should never need a commit hash to do
it. Set the repo up so that is easy, and prove it works before saying it does:

- **Merge every phase with `--no-ff`**, so the history reads as phases rather
  than one flat line. `git log --oneline --graph` should show the shape.
- **Delete merged branches, locally and on the remote.** A branch name is a
  pointer; once merged with `--no-ff` every commit lives in `main` for good, so
  deleting the name loses nothing. Say that plainly — they will ask, and they are
  right to.
- **Check the recovery actually works** rather than asserting it:
  `git show <old>:path/to/file` must return the *old* content, and a file that
  did not exist then must fail. If the control passes, the probe is broken.
- **Tell them about both histories.** Git holds every version of every file;
  Firebase Hosting → Release history rolls back a *deploy* in one click with no
  rebuild. The Hosting list is what they want at 9pm with users watching; git is
  what they want the next morning.

## When verifying anything, include a control that should fail

Three separate wrong turns in one day came from a probe that looked right.
A CORS preflight against the bucket-listing endpoint answers `*` to anybody.
Google's OAuth endpoint returns an ordinary-looking page for an unregistered
URI unless you follow the redirect chain. **If the control passes, the probe
is broken — not the config.** Verify by asking the live service, never by
reading a console screen and believing it.

Two that cost real time and are easy to repeat:

- **A file-list probe that misses the file.** Checking the deployed build for
  its commit SHA against a guessed chunk name reports MISSING when the build is
  fine. Read the chunk name out of the page's own HTML, per site — and rebuild
  before comparing, since the stamp changes the chunk's hash.
- **An error message that means two different things.** *"AI Logic has been
  deactivated"* appears both when the project is genuinely blocked and when the
  call simply carried no App Check token. curl cannot tell them apart. The only
  probe that can is a real token minted from an allowed origin — open the
  deployed site in a browser and run the SDK in the page.

A good control for App Check itself: try to mint a token from an origin that is
not on the reCAPTCHA key's domain list. It must fail with
`appCheck/recaptcha-error`. If it succeeds, the key is not restricting anything.
