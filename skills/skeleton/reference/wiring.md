# Wiring that is already worked out — copy it, do not re-derive it

Every line here was paid for on an earlier app. Reading this should replace an
afternoon of reasoning.

## Config lives in one file with working defaults

`src/config.js` reads `NEXT_PUBLIC_*` from `.env.local` **and falls back to a
literal for every value**. `.env.local` is gitignored, so without the
fallbacks a fresh clone would not build. The Firebase web config is public by
design — protection is the security rules and App Check, not secrecy.

Next.js only inlines `NEXT_PUBLIC_*` where the full name is spelled out, so
list every one explicitly rather than looping over `process.env`.

## authDomain: start cross-origin, go same-origin later

Ship with `authDomain: "<project>.firebaseapp.com"`. That is the only redirect
URI Google's auto-created OAuth client knows, and anything else gives
`Error 400: redirect_uri_mismatch`.

Same-origin sign-in (which removes the visible double bounce on iPad) is a
**later phase**, after `https://<host>/__/auth/handler` is registered on the
OAuth client for every host. Gate it on a `SAME_ORIGIN_AUTH` list checked by
`authuris.mjs` before every deploy.

## App Check: required, but do NOT start it before sign-in

Firebase AI Logic gets **deactivated by Google** unless App Check is enforced,
so it is not optional on any app using Gemini.

But when attestation fails — a low reCAPTCHA score, a blocked frame, a school
proxy — the SDK still attaches the token it has to every call, and Identity
Toolkit rejects an *invalid* token whether or not enforcement is on. **A
failed attestation therefore takes Google sign-in down with it, on a path that
does not need App Check at all.**

So: export `ensureAppCheck()` and call it when the signed-in runtime is built
and before the first AI call — never at module load. Nothing before sign-in
needs it.

## Sign-in: popup first, redirect as a silent fallback

Try `signInWithPopup`. Await nothing before it or Safari treats the popup as
page-opened and blocks it. On failure:

- `popup-closed-by-user` / `cancelled-popup-request` → the person decided; do
  nothing.
- `unauthorized-domain` → will fail the same way full-page; surface it.
- anything else → `signInWithRedirect` without asking.

A home-screen app (`navigator.standalone` or `display-mode: standalone`) has
no popup at all — go straight to redirect.

## Storage: getBlob needs bucket CORS, and the error lies

`getBlob` is a cross-origin XHR. Without the bucket's CORS list the download
hangs and eventually fails.

When classifying storage errors, note that `storage/retry-limit-exceeded` and
`storage/unknown` are indistinguishable from a CORS failure at the SDK level.
Whatever message you show, **say both possibilities** — on an earlier app the
classifier confidently blamed CORS and sent two people looking in the wrong
place. Log the underlying `storage/*` code somewhere visible.

## Rules: deny by default, one tree per person

Firestore:

```
match /users/{uid} {
  allow read:           if request.auth != null && request.auth.uid == uid;
  allow create, update: if request.auth != null && request.auth.uid == uid
                        && request.resource.size() < 900 * 1024;
  allow delete:         if request.auth != null && request.auth.uid == uid;
  match /{document=**} { ...the same... }
}
match /{document=**} { allow read, write: if false; }
```

Storage: same ownership test, plus a size ceiling and a content-type
allowlist. **Include `audio/.*` and `video/.*` if the app records anything** —
MediaRecorder gives `audio/webm;codecs=opus` on most browsers and `audio/mp4`
on Safari, and every recording was rejected until both were allowed.

**Split `write` into `create, update` and `delete`.** A delete carries no
`request.resource`, so `allow write: if owns(uid) && request.resource.size() < …`
denies the owner's own delete with `permission-denied` and nothing says why.
Size- and type-check `create, update`; let `delete` need ownership only. Found
on one project 2026-09 by a round-trip probe that deleted what it wrote;
the reference skeleton carried the bug for its first four days.

The 1 MiB Firestore document cap is real; split anything that could approach
it before writing.

## firebase.json for a static export

```
"public": "out", "cleanUrls": true,
"rewrites": [{ "source": "**", "destination": "/index.html" }]
```

Headers that matter: `no-cache` on `**`, `/index.html` and `/sw.js`;
`public, max-age=31536000, immutable` on `/_next/static/**`. Without the
immutable rule every hashed chunk is re-fetched on every load.

## Service workers: only with a tombstone plan

A browser that installed a caching worker keeps running it — and keeps serving
the old build — until a **new** `/sw.js` replaces it. If you ever ship one,
ship the retirement path with it: an `install`/`activate` worker that
`skipWaiting`s, deletes every cache, unregisters itself and re-navigates its
clients. Otherwise a stale app is unreachable by deploying.

## Tests drive a local runtime, never the cloud

A second runtime (`?rt=local`, IndexedDB, no account) means the suite never
touches Firebase, needs no credentials and cannot corrupt real data. Build it
behind the same interface as the Firebase runtime from the start — retrofitting
it later is painful.

Gate deploys on a small real-device smoke test, not the whole suite.

## Small traps that cost real time

- **Firebase project IDs are globally unique.** `skeleton` is taken; expect to
  prefix with `<yourname>-`.
- **A running dev server holds `node_modules` open.** Before any reinstall:
  `pkill -f "next dev"; pkill -f "serve.mjs"`, then `rm -rf node_modules && npm ci`.
- **No trailing `#` comments on commands written for them to run** — npm
  forwards them to the script and the CLI dies on extra arguments.
- **A preview channel expires.** `--expires 30d` and re-deploying refreshes it;
  a dead channel looks like a broken app.
- **Guard against silently shadowed top-level functions** if the app grows into
  one large file — a build-time duplicate-name check catches the class of bug
  where a second definition quietly wins.
