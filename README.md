# Agentic workflow

A plan, dispatch and verify workflow for coding agents, packaged so it works the same in Claude Code, OpenAI Codex CLI, Gemini CLI and Cursor. One instruction file (`AGENTS.md`), six agent roles, a set of skills, MCP server templates, two hooks and the reference docs they point to.

## What is in it

| Path | What it is |
|---|---|
| `AGENTS.md` | The instructions. Codex, Cursor and Gemini CLI read it; Claude Code reads it through `CLAUDE.md`. |
| `CLAUDE.md` | One line that imports `AGENTS.md`, for Claude Code. |
| `agents/` | Six roles: scout, researcher, implementer, reviewer, architect, cad-engineer. Each is a markdown file with YAML frontmatter (Claude Code subagent format). `install.sh` turns them into Codex agent files. |
| `skills/` | Skills as plain `SKILL.md` folders, plus `skills/README.md` listing the third-party skills and plugins to install from upstream. |
| `docs/` | `ANTI-SLOP.md` (UI rules), `STYLE_GUIDE.md` (long-form prose), `ENGINEERING.md` (CAD, PCB and firmware rules). |
| `mcp/` | MCP server templates for Claude Code (`.mcp.json`) and Codex (`config.toml`). Keys come from your environment. |
| `hooks/` | A guard that stops pushes to `main` and production deploys, and a prompt-rules hook that points the agent at the right doc. |
| `install.sh` | Links the kit into Claude Code, Codex and Gemini CLI. |

## Install

The paths inside the kit assume it lives at `~/agentic-workflow`.

```bash
git clone https://github.com/<owner>/agentic-workflow.git ~/agentic-workflow
```

```bash
~/agentic-workflow/install.sh
```

`install.sh` takes `claude`, `codex` or `gemini` to install for one tool only. It only creates symlinks (and generated Codex agent files), and it never overwrites a file that is already there: it prints `skip:` and you merge that file by hand.

### Claude Code

`install.sh claude` links the agents into `~/.claude/agents/`, the skills into `~/.claude/skills/`, and `AGENTS.md` and `CLAUDE.md` into `~/.claude/`. Then:

1. Merge `hooks/claude-settings.json` into `~/.claude/settings.json`.
2. Add the MCP servers you want from `mcp/claude.mcp.json` (see `mcp/README.md`).
3. Install the upstream plugins and skills you want from `skills/README.md`.

Agents use the model aliases `haiku`, `sonnet` and `opus`, so they follow the current models.

### Codex CLI

`install.sh codex` links `AGENTS.md` to `~/.codex/AGENTS.md`, the skills into `~/.agents/skills/`, and writes one agent file per role into `~/.codex/agents/` (`model_reasoning_effort` low, medium or high by tier; add `model = "..."` to pin a model). Then:

1. Add the MCP servers you want from `mcp/codex-config.toml` to `~/.codex/config.toml`.
2. Turn on hooks (`[features] hooks = true`) and copy `hooks/codex-hooks.json` to `~/.codex/hooks.json` (see `hooks/README.md`).

### Gemini CLI

`install.sh gemini` links `AGENTS.md` into `~/.gemini/`. Add `{"context":{"fileName":["AGENTS.md","GEMINI.md"]}}` to `~/.gemini/settings.json` so Gemini reads it. Gemini has no subagents: it runs each role itself by reading the role's file.

### Cursor

Cursor reads `AGENTS.md` at a project root. To use the kit in a project, copy or link `AGENTS.md` into it, and add MCP servers in `~/.cursor/mcp.json`.

### Your personal layer

Keep your own name, accounts, project list and machine paths out of this repo. Put them in `~/.codex/AGENTS.override.md` (Codex reads it instead of `AGENTS.md`, so start it with the contents of `AGENTS.md`) or `~/.claude/CLAUDE.local.md`-style files that stay on your machine.

## How the loop works

The main session is an orchestrator. It does not try to hold the whole job in its own context.

1. **Criteria first.** Before any work it writes 2 to 5 acceptance criteria that can be checked by running something.
2. **Dispatch.** Each task goes to the cheapest role that can do it, with a runnable done-when check: `scout` for lookups, `researcher` for docs and the web, `implementer` for code in its own branch or worktree, `architect` for hard design and hard bugs, `cad-engineer` for CAD and PCBs.
3. **Judge with fresh evidence.** The orchestrator reruns the checks itself. An agent saying "tests pass" is not evidence; the output is.
4. **Independent review.** Anything non-trivial goes to `reviewer`, which did not write the code.
5. **Re-dispatch only the gaps.** Stop when every criterion passes, after 3 rounds without progress, or when a criterion turns out to be wrong, and say which.

Around the loop: small changes (about 300 lines, one purpose), a commit after each verified step, nothing on `main` or in production without the user's word, and a hard rule never to spend money without asking.

## Licence

MIT for the files in this repo. Third-party skills and plugins listed in `skills/README.md` keep their own licences and are not included here.
