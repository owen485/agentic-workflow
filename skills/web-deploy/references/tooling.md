# Web security and ops tooling (installed 2026-09-30)

- **Docker** via **Colima** (not Docker Desktop): `colima start` / `colima stop`,
  auto-starts at login via `brew services`. Plain `docker` CLI and
  `docker compose` work as normal.
- **OWASP ZAP** image pre-pulled: `docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t <url>`.
  For a local dev server use `http://host.docker.internal:3000`.
- **gitleaks** (`gitleaks detect --source . -v`), **trufflehog**
  (`trufflehog git file://. --only-verified`), **nuclei** (`nuclei -u <url>`).
- **Lighthouse** via `npx lighthouse <url> --view` (no global install).
- **firebase**, **gh**, and **node** CLIs are all on PATH.
- The `web-deploy` skill uses all of the above.
