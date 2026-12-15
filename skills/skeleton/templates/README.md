# Templates

Copy into the new project's `tools/` and wire into `package.json`:

```json
"committed": "node tools/committed.mjs",
"authuris":  "node tools/authuris.mjs",
"cors":      "node tools/cors.mjs",
"predeploy":         "npm run committed && npm run build",
"predeploy:preview": "npm run committed && npm run build",
"build": "NEXT_PUBLIC_BUILD=\"1.0 · $(git rev-parse --short HEAD 2>/dev/null || echo dev)\" next build"
```

npm runs `predeploy` and `predeploy:preview` on its own before `deploy` and
`deploy:preview` — they do not need to be called. Add `npm run test:ipad` or
whatever suite the project has into those lines once it has one.

- **`committed.mjs`** works unchanged — it derives the repo URL from `origin`.
  Prove it blocks before trusting it: dirty the tree, then make an unpushed
  commit, then restore. All three states, not just the happy one.
- **`authuris.mjs`** reads `SAME_ORIGIN_AUTH` out of `src/config.js` and the
  project id out of `.firebaserc`. Only add it to `predeploy` once the app
  actually serves its own `/__/auth/handler`. Change the `|| "<project-id>"`
  fallback to the new project id.
- **`cors.mjs`** reads the bucket from `src/config.js` and applies
  `cors.json`. Run it once per new serving domain.
- **`cors.json`** has placeholders, and the ports are Next's `3000` — change
  them for a Vite project (`5173`/`4173`). Replace every origin before running
  it: applying it writes the whole list, so a stale file silently removes a
  domain that was working.

## Not templated, but needed every time

- **`.env.local.example`** for the App Check debug token, with `.env*.local`
  in `.gitignore`. Without a registered token, localhost cannot sign in once
  App Check is enforced on Auth — see `reference/provisioning.md`.
- **`SETUP.md`** in the repo, listing the console steps that have no API, so
  they survive the session that discovered them.
