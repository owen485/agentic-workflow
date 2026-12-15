# Hosting vs App Hosting

**Firebase Hosting** serves files from a CDN. `next build` with
`output: "export"` writes `out/`, those files get uploaded, and an edge node
near the user serves them. No server runs. Free at the user's volume, ~20s deploy.

**Firebase App Hosting** is for Next.js apps that need a *server* — SSR, API
routes, server actions, middleware, secrets that must not reach the browser.
It watches a GitHub branch and on every push runs Cloud Build and deploys into
Cloud Run.

## Default to Hosting

The user's apps are browser apps talking straight to Firebase. There is no server
code, so App Hosting would serve the same static files out of a container
instead of a CDN: slower, and metered on build minutes and Cloud Run time.

It also **auto-deploys on push**, which breaks the rule that nothing reaches
users until they have tried it. This already bit them once: an App Hosting backend
quietly served a stale scaffold at their domain for months because nobody was
watching it. If they ever does want App Hosting, point it at a `staging` branch,
never at `main`.

## When it would genuinely be worth it

- A secret the browser must never hold — a raw API key for something that has
  no client SDK. (Firebase AI Logic already solves this for Gemini: Google
  proxies the call and App Check authorises it, so there is no key to hide.)
- Pages that need to be in Google's index with their content already in the
  HTML.
- Work that happens with no browser open — scheduled email, webhooks, cron.
- A rule that cannot be trusted to the client. Usually Firestore rules cover
  this properly already.

It is a config change, not a rewrite: drop `output: "export"`, add
`apphosting.yaml`, connect the repo. The browser code is untouched. The fiddly
part is anything that touches `window`, `document` or `canvas` during server
rendering.
