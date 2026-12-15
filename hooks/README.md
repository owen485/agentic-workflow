# Hooks

| Hook | Event | What it does |
|---|---|---|
| `guard-main.sh` | PreToolUse on shell commands | Stops pushes to `main`, PR merges, `npm run deploy` / `firebase deploy`, and git changes while on `main`. Stands down in Claude Code's `bypassPermissions` mode. |
| `prompt-rules.mjs` + `prompt-rules.json` | UserPromptSubmit | Adds a pointer to the right doc (ENGINEERING, ANTI-SLOP, STYLE_GUIDE, web-deploy) when the prompt mentions CAD, UI, essays or deploys. Each rule fires once per session. Edit `prompt-rules.json` to add your own. |

Both scripts expect the kit at `~/agentic-workflow`. Needs `bash`, `python3` and `node`.

## Claude Code

Merge `claude-settings.json` into `~/.claude/settings.json` (or a project's `.claude/settings.json`). Claude Code shows the guard as an approval prompt.

## Codex

Codex reads the same hook format. Enable the feature and add the hooks:

1. In `~/.codex/config.toml`: `[features]` then `hooks = true`.
2. Copy `codex-hooks.json` to `~/.codex/hooks.json` (or merge it into an existing one).
3. Codex asks you to review and trust new hooks the first time they run.

Codex does not support the "ask" decision, so the Codex config runs the guard with `GUARD_DECISION=deny`: the agent is blocked and has to ask you in chat. A hook that errors or times out lets the command run, so treat the guard as a seatbelt, not a lock; Codex's own `approval_policy` and sandbox are the real gate.

## Gemini CLI and Cursor

Their hook systems differ. Use their built-in approval settings (Gemini: leave YOLO mode off; Cursor: keep command approval on) and rely on the rules in AGENTS.md.
