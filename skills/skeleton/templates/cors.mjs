#!/usr/bin/env node
// Applies cors.json to the Storage bucket so the web app can read PDFs back
// (getBlob is a cross-origin XHR — without this every sheet shows "Storage
// isn't set up for this website yet").
//
// Needs the Google Cloud SDK (gcloud / gsutil) signed in to the project, OR
// paste the printed command into Cloud Shell (console.cloud.google.com → >_).
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const rc = JSON.parse(readFileSync(new URL("../.firebaserc", import.meta.url), "utf8"));
const project = rc.projects && rc.projects.default;
let bucket = process.env.BUCKET || "";
if (!bucket) {
  try {
    const cfg = readFileSync(new URL("../src/config.js", import.meta.url), "utf8");
    bucket = (cfg.match(/storageBucket:[^"]*"([^"]+)"/) || [])[1] || "";
  } catch (e) {}
}
if (!bucket) { console.error("Set BUCKET=<your bucket> and run again."); process.exit(1); }

const cmdGsutil = `gsutil cors set cors.json gs://${bucket}`;
const cmdGcloud = `gcloud storage buckets update gs://${bucket} --cors-file=cors.json --project=${project}`;

function has(bin) { try { execSync(`${bin} --version`, { stdio: "ignore" }); return true; } catch (e) { return false; } }

if (has("gcloud")) {
  console.log("> " + cmdGcloud);
  execSync(cmdGcloud, { stdio: "inherit" });
} else if (has("gsutil")) {
  console.log("> " + cmdGsutil);
  execSync(cmdGsutil, { stdio: "inherit" });
} else {
  console.log(`No gcloud/gsutil here. Open Cloud Shell (console.cloud.google.com → project ${project} → the >_ icon) and paste:\n`);
  console.log(`cat > cors.json <<'EOF'\n${readFileSync(new URL("../cors.json", import.meta.url), "utf8").trim()}\nEOF\n${cmdGsutil}\n`);
}
