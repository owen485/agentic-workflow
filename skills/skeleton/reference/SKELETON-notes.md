# The skeleton — how to start a new app

## What to type

Open a Claude Code window in the app's folder and say:

```
Build the skeleton, but name it Invoice Tracker — a place to log invoices
and see which are unpaid.
```

Name, dash, one line on what it does. That's the whole interview.

"Build the skeleton" is what loads the skill. You don't need to mention
Firebase, GitHub, Next.js, auth, hosting or branches — that's all decided.
**If it asks anything beyond that one line, something is wrong with the skill.**

---

## Three environments, every app, from day one

Not one, not two. All three exist before the app is handed to you.

| | Address | What it is |
| --- | --- | --- |
| **Local** | `http://localhost:5173` | `npm run dev:local` — no account, nothing touches the cloud. What the tests drive. |
| **Preview** | `https://<project>--preview-XXXXXXXX.web.app` | The **real** project — real account, real data. Where you test before anyone sees it. |
| **Live** | `https://<project>.web.app` | What your users get. Deployed only when you say so. |

An earlier app's, as the worked example:

```
localhost:5173
https://<project>--preview-<hash>.web.app
https://<project>.web.app   (+ a custom domain on the same site)
```

The preview URL is stable — same channel every time, so you bookmark it once
and authorise it once. It's a **preview, not a sandbox**: it shares the live
project, which is exactly the point. You're testing the real thing.

A custom domain is a fourth address on the same Hosting site. It serves
identical bytes, so it can't drift from `.web.app`.

**Every one of these is a separate origin and needs all four allowlists** —
localhost and the preview channel included. They get done in one pass while
the console is open.

---

## Where it builds

**It builds where you are.** Whatever folder the session is opened in — or one
you hook up at the start — is the project folder. It won't create a folder
underneath or move you elsewhere, and it names the folder in its first reply
so a wrong guess gets caught before any files exist.

Only if you open it somewhere with no real folder does it fall back to
`~/development/<Name>`.

---

## The `skeleton` app itself

Keep one app built with this skill, with its own Firebase project and repo,
as your worked example (the skill calls it `<your-template>`). Open it to see
how the four rectangles are wired, how the rules are written, how the guards
hook in.

**It's for reading, not copying** — see "Don't clone an app to start another
one" below. Every new app is built fresh under its own name.

---

## What it builds, without being asked

| | |
| --- | --- |
| Firebase / Google Cloud | <your Google account> |
| GitHub | <your-github-user>, private repo, pushed before any code is written |
| Framework | Next.js, App Router, JavaScript, Node.js |
| Hosting | Firebase **Hosting**, static export — not App Hosting |
| Auth | Google **and** email/password |
| Services | Firestore, Storage, AI Logic (free tier) |
| Screens | one, with four test rectangles |

**The four test rectangles** are the point of the skeleton. One per service,
each actually exercising it — sign in, write a doc and read it back, upload a
file and fetch it, ask the model something and print the reply. A broken wire
shows on load, not three weeks later.

**GitHub comes first**, before the first line of code. A scaffold that exists
for an hour before its first push is an hour a dead disk can take with it.

---

## Two things that are never optional

**Node.js.** Every app is Node.js. Nothing gets built in anything else and
nothing existing gets switched.

**The code lives on GitHub** — a private repo under `<your-github-user>`, pushed before
the first line of code and after every commit. Not for collaboration: it's the
only copy that survives the laptop.

Worth keeping straight: **GitHub holds the code, Firebase Hosting serves it.**
Separate things. Code being on GitHub does not mean anything auto-deploys —
that would be App Hosting, deliberately not the default.

---

## The steps it follows

1. `git init` and `gh repo create <your-github-user>/<slug> --private` — repo before code
2. Next.js scaffold, `output: "export"`, Node.js
3. Firebase project, the four services wired end to end
4. Firestore and Storage rules: deny by default, scoped to `users/{uid}`
5. The four test rectangles on one screen
6. Preview channel created, all three environments on the allowlists
7. Guard scripts into `tools/`, wired into `predeploy`
8. Commit, push, and give you the console steps only you can do

---

## What you have to do in a console

It gives you all of these at once, with exact URLs — not one at a time.

- Enabling **Google sign-in** (needs a support email and brand name)
- Putting the project on **Blaze**, if Storage or AI needs it
- **The four allowlists**, below

---

## The four allowlists — every origin needs all four

Each lives in a different console and each fails differently. An origin on
some but not all comes up *half* working, far harder to read than a clean
failure. This has cost real hours.

**1. Auth → Authorized domains** (Firebase console)
Missing → Google sign-in fails with `auth/unauthorized-domain`. Email still
works, so it looks like a Google problem.

**2. The reCAPTCHA Enterprise key's domain list** (Cloud console → Security)
Missing → App Check fails, an invalid token rides every call, everything
answers `permission-denied`.

**3. The Storage bucket's CORS list** (`cors.json`, `npm run cors`)
Missing → **the sneaky one.** Data loads, writing works, sign-in works, and
only file downloads hang and then fail. Looks like a Storage outage. It's a
domain problem. *This is what broke the custom domain on 21 Sept.*

**4. The OAuth client's Authorized redirect URIs** (Cloud console →
Credentials) — only if the app serves its own `/__/auth/handler`.
A **different list** from #1. Missing → `redirect_uri_mismatch` on Google's
own page, which the app never sees and cannot recover from. Sign-in is dead
for everyone.

---

## Don't clone an app to start another one

Tempting, but it works against you. **The code is the cheap part.**

Wrong in any copy and needing a hand edit: the git remote, package name,
Firebase project id, and in `config.js` the apiKey, projectId, storageBucket,
messagingSenderId, appId, measurementId and App Check key. Then the CORS
origins, the sign-in host list, the manifest, the page title, the CLAUDE.md.

And after all that — **all four allowlists still have to be done from
scratch**, because they belong to the new Firebase project.

Miss one and you get a half-working app, the hardest kind of failure to read.
Saying the sentence again takes about the same time and can't leave a stale
value behind.

---

## Retrofitting an app you already have

Open a window in that app's folder and say:

```
Put this on the skeleton rules — GitHub, the guards, a preview channel, and
check the four allowlists.
```

It won't rebuild anything. It checks what's already true, reports it, then
adds only what's missing. Then hands it back on a branch for you to test —
a retrofit is still a phase, and a phase still ends with you saying deploy.

---

## How work ships, on every project

```
you ask   →  a branch, pushed immediately
          →  built, full suite run
          →  npm run deploy:preview
          →  YOU test it on the preview URL
          →  only when you say so: merge to main, deploy, push
          →  verify the LIVE build, not the deploy log
```

**A green suite is not approval.** It proves nothing broke. It does not prove
the thing is right — twice in one session a change passed 300+ tests and was
still wrong, and both times a person looking at it is what caught it.

`main` is never deployed on anyone's initiative but yours.

---

## The guards, so none of this depends on memory

| Script | What it stops |
| --- | --- |
| `npm run committed` | deploying a dirty tree or unpushed commits — nothing goes live that GitHub hasn't got |
| `npm run authuris` | shipping a sign-in host Google hasn't registered |
| `npm run cors` | (run once per new serving origin) |

The build stamps the commit SHA into the app, so **Account → Build** tells you
exactly what's deployed. No hash comparing.

---

## Going back

Two histories, doing different jobs.

**Git** — every version of every file.

```
git checkout <commit> -- path/to/file
```

**Firebase Hosting → Release history** — every deploy, one-click rollback, no
rebuild. Git is the source; that list is the undo button.

You don't need to memorise either. Say "put the ink engine back to how it was
before the stamps change" and it gets found and done.

---

## Hosting vs App Hosting

**Hosting** serves files from a CDN. No server, free at your volume, ~20s
deploy. The default, and right for everything you've built.

**App Hosting** runs a server in a container and auto-deploys on every push.
Worth it only when you need a real server — a secret the browser must never
hold, pages Google must index, work that happens with no browser open. It's a
config change, not a rewrite. If you ever use it, point it at a `staging`
branch, never `main`, or auto-deploy will ship something you haven't looked
at.

---

## One rule that would have saved a whole morning

**When verifying anything, include a control that should fail.** A CORS
preflight against the bucket-listing endpoint answers "allowed" to anybody.
Google's OAuth endpoint returns an ordinary-looking page for an unregistered
URI. Both looked like passes and both were wrong.

If the control passes, the probe is broken — not the config.
