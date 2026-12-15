#!/bin/bash
# Link this kit into Claude Code, Codex and Gemini CLI. Safe to re-run.
# Never overwrites a real file: if something is already there, it says so and leaves it.
# Usage: ./install.sh [claude] [codex] [gemini]   (no arguments = all three)
set -euo pipefail
KIT="$(cd "$(dirname "$0")" && pwd)"
targets=("$@")
want() { [ ${#targets[@]} -eq 0 ] || [[ " ${targets[*]} " == *" $1 "* ]]; }

link() { # link <source> <destination>
  local src=$1 dst=$2
  mkdir -p "$(dirname "$dst")"
  if [ -L "$dst" ]; then ln -sfn "$src" "$dst"
  elif [ -e "$dst" ]; then echo "skip: $dst exists (not a link); merge it by hand"; return
  else ln -s "$src" "$dst"; fi
  echo "link: $dst"
}

skills() { for s in "$KIT"/skills/*/; do link "${s%/}" "$1/$(basename "$s")"; done; }

# Codex agent files are generated from agents/*.md: same instructions, effort by tier.
codex_agents() {
  mkdir -p "$1"
  for f in "$KIT"/agents/*.md; do
    python3 - "$f" "$1" <<'PY'
import re, sys, pathlib
src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
_, front, body = src.read_text().split('---', 2)
meta = dict(re.findall(r'^(\w+):\s*(.*)$', front, re.M))
effort = {'small': 'low', 'medium': 'medium', 'large': 'high'}[meta.get('tier', 'medium')]
q = lambda s: '"' + s.replace('\\', '\\\\').replace('"', '\\"') + '"'
toml = (f'# Generated from agents/{src.name} by install.sh. Edit the .md, not this file.\n'
        f'# Add model = "<model>" to pin a model for this role.\n'
        f'name = {q(meta["name"])}\ndescription = {q(meta["description"])}\n'
        f'model_reasoning_effort = "{effort}"\n'
        f"developer_instructions = '''\n{body.strip()}\n'''\n")
dst = out / f'{meta["name"]}.toml'
if dst.exists() and 'Generated from agents/' not in dst.read_text():
    print(f'skip: {dst} exists and was not made by this kit')
else:
    dst.write_text(toml); print(f'write: {dst}')
PY
  done
}

if want claude; then
  for f in "$KIT"/agents/*.md; do link "$f" "$HOME/.claude/agents/$(basename "$f")"; done
  skills "$HOME/.claude/skills"
  link "$KIT/AGENTS.md" "$HOME/.claude/AGENTS.md"
  link "$KIT/CLAUDE.md" "$HOME/.claude/CLAUDE.md"
fi
if want codex; then
  link "$KIT/AGENTS.md" "${CODEX_HOME:-$HOME/.codex}/AGENTS.md"
  skills "$HOME/.agents/skills"
  codex_agents "${CODEX_HOME:-$HOME/.codex}/agents"
fi
if want gemini; then
  link "$KIT/AGENTS.md" "$HOME/.gemini/AGENTS.md"
  echo 'gemini: add {"context":{"fileName":["AGENTS.md","GEMINI.md"]}} to ~/.gemini/settings.json'
fi
echo "Hooks and MCP servers are not installed automatically: see hooks/README.md and mcp/README.md."
