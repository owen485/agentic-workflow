#!/usr/bin/env node
// Asks Google which of our /__/auth/handler URIs the OAuth client will
// actually accept, instead of trusting the Cloud Console screen.
//
// Why this exists: Firebase Auth's "Authorized domains" list and the OAuth
// client's "Authorized redirect URIs" list are DIFFERENT lists, and adding a
// domain to the first does not add the second. If config.js points authDomain
// at a host whose handler URI is not registered, Google answers
// redirect_uri_mismatch and sign-in is dead for everybody — on a page we do
// not control and cannot catch. So: verify, then ship.
//
//   npm run authuris
//
// A URI that prints NOT REGISTERED must be added under
// console.cloud.google.com/apis/credentials -> the Web client -> Authorized
// redirect URIs, before it may appear in SAME_ORIGIN_AUTH in src/config.js.

import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const rc = JSON.parse(readFileSync(new URL("../.firebaserc", import.meta.url), "utf8"));
const project = (rc.projects && rc.projects.default) || "<project-id>";

function clientId() {
  if (process.env.OAUTH_CLIENT_ID) return process.env.OAUTH_CLIENT_ID;
  const token = execSync("gcloud auth print-access-token", { encoding: "utf8" }).trim();
  const url = `https://identitytoolkit.googleapis.com/admin/v2/projects/${project}/defaultSupportedIdpConfigs/google.com`;
  const out = execSync(
    `curl -s -H "Authorization: Bearer ${token}" -H "x-goog-user-project: ${project}" "${url}"`,
    { encoding: "utf8" });
  const id = (JSON.parse(out) || {}).clientId;
  if (!id) throw new Error("Could not read the Google provider's clientId. Is gcloud signed in?");
  return id;
}

// The hosts src/config.js claims may serve their own handler. Read from the
// file rather than duplicated here, so the thing being verified is the thing
// that ships.
function sameOriginHosts() {
  const src = readFileSync(new URL("../src/config.js", import.meta.url), "utf8");
  const block = (src.match(/export const SAME_ORIGIN_AUTH\s*=\s*\[([\s\S]*?)\]/) || [])[1] || "";
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const HOSTS = sameOriginHosts();

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36";

async function check(cid, host) {
  const redirect = `https://${host}/__/auth/handler`;
  const q = new URLSearchParams({ client_id: cid, redirect_uri: redirect, response_type: "code", scope: "email" });
  const res = await fetch("https://accounts.google.com/o/oauth2/v2/auth?" + q, { headers: { "User-Agent": UA } });
  const body = await res.text();
  // Google lands on its own error page when the URI is not on the client's
  // list; a registered one goes on to the account chooser instead.
  return !(body.includes("redirect_uri_mismatch") || res.url.includes("/signin/oauth/error"));
}

const cid = clientId();
console.log(`OAuth web client: ${cid}\n`);
let missing = 0;
for (const host of HOSTS) {
  const ok = await check(cid, host);
  if (!ok) missing++;
  console.log(`  ${ok ? "REGISTERED    " : "NOT REGISTERED"}  https://${host}/__/auth/handler`);
}
if (missing) {
  console.log(`\n${missing} missing. Add them at:`);
  console.log(`  https://console.cloud.google.com/apis/credentials?project=${project}`);
  console.log("  -> OAuth 2.0 Client IDs -> the Web client -> Authorized redirect URIs");
  console.log("Until then those hosts must stay out of SAME_ORIGIN_AUTH in src/config.js.");
  process.exit(1);
}
console.log("\nAll registered.");
