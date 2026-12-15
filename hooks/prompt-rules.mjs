#!/usr/bin/env node
// UserPromptSubmit hook: adds a rule snippet to the prompt only when the prompt matches that rule's keywords, so
// Claude carries ENGINEERING.md / ANTI-SLOP.md pointers only when they matter. Rules live in prompt-rules.json next
// to this file (or PROMPT_RULES_FILE): [{ id, match: [regex source…], text }]. Prints nothing when nothing matches
// or anything goes wrong; a bad rule never blocks the prompt. Each rule fires once per session (token diet: it used to
// repeat on every matching prompt).
//   echo '{"prompt":"fix the kicad schematic"}' | node hooks/prompt-rules.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The texts of the rules whose keywords appear in the prompt, in file order. `seen` (a Set of rule ids, optional) makes a
// rule fire once per session: rules already in it are skipped, the ones returned are added.
export function matchRules(prompt, rules, seen) {
  const hits = [];
  for (const r of Array.isArray(rules) ? rules : []) {
    if (!r || typeof r.text !== 'string' || !Array.isArray(r.match)) continue;
    if (seen && r.id && seen.has(r.id)) continue;
    const hit = r.match.some(src => { try { return new RegExp(src, 'i').test(prompt); } catch { return false; } });
    if (hit) { hits.push(r.text); if (seen && r.id) seen.add(r.id); }
  }
  return hits;
}

export function hookOutput(prompt, rules, seen) {
  const hits = matchRules(prompt, rules, seen);
  return hits.length ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: hits.join('\n') } } : null;
}

// Per-session memory of which rules fired: a small JSON array in the temp dir, keyed by session id (postcompact-rules.sh
// deletes it so the pointers come back once after a compaction). No session id, no memory: every match fires, as before.
const stateFile = (sid) => typeof sid === 'string' && /^[\w-]{8,}$/.test(sid)
  ? path.join(process.env.PROMPT_RULES_STATE_DIR || path.join(os.tmpdir(), 'hq-prompt-rules'), `${sid}.json`) : null;
function loadSeen(file) { try { return new Set(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return new Set(); } }

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const { prompt, session_id } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    const file = process.env.PROMPT_RULES_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompt-rules.json');
    const state = stateFile(session_id), seen = state ? loadSeen(state) : undefined, before = seen?.size;
    const out = typeof prompt === 'string' ? hookOutput(prompt, JSON.parse(fs.readFileSync(file, 'utf8')), seen) : null;
    if (out) {
      if (state && seen.size > before) { fs.mkdirSync(path.dirname(state), { recursive: true }); fs.writeFileSync(state, JSON.stringify([...seen])); }
      process.stdout.write(JSON.stringify(out) + '\n');
    }
  } catch { /* no rules is the same as no match */ }
}
