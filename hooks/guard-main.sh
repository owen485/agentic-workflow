#!/bin/bash
# PreToolUse hook (Claude Code and Codex): stop before anything lands on main or ships to production.
# Everything else passes. Claude Code can "ask"; Codex cannot, so its hooks.json sets GUARD_DECISION=deny.
input=$(cat)
# Fast path: most Bash calls never mention git, gh or deploy. Skip the python parse for them.
case "$input" in *git*|*"gh pr"*|*deploy*) ;; *) exit 0 ;; esac
# Bypass mode is the user's standing "go" for everything (AGENTS.md): stand down.
case "$input" in *'"permission_mode":"bypassPermissions"'*|*'"permission_mode": "bypassPermissions"'*) exit 0 ;; esac
cmd=$(printf '%s' "$input" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null)
cwd=$(printf '%s' "$input" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("cwd",""))' 2>/dev/null)
[ -z "$cmd" ] && exit 0
branch=$(git -C "${cwd:-.}" rev-parse --abbrev-ref HEAD 2>/dev/null)
reason=""
# explicit main targets anywhere in the command
if printf '%s' "$cmd" | grep -qE 'git push[^;&|]*[ :](main|master)\b|git push[^;&|]*refs/heads/main'; then reason="push to main";
elif printf '%s' "$cmd" | grep -qE 'gh pr merge'; then reason="PR merge into main";
elif printf '%s' "$cmd" | grep -qE '(^|[;&|] *)(npm run deploy|firebase deploy)( |$|;|&)' ; then reason="production deploy";
elif [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
  printf '%s' "$cmd" | grep -qE '(^|[;&|] *)git (push|merge|commit|rebase|reset --hard|cherry-pick)\b' && reason="git change while on main"
fi
[ -z "$reason" ] && exit 0
printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"%s","permissionDecisionReason":"Lands on main / production: %s. The user approves this one."}}\n' "${GUARD_DECISION:-ask}" "$reason"
