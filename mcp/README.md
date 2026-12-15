# MCP servers

Templates only. No keys live in this repo: each key comes from an environment variable you set yourself (for example in `~/.zshrc`), or from the server's own sign-in.

| Server | What for | Needs |
|---|---|---|
| exa | Web search and fetch | Exa account; signs in with OAuth on first use |
| firecrawl | Search, scrape, developer and research indexes | `FIRECRAWL_API_KEY` |
| playwright | Headless browser | Node |
| fusion | Autodesk Fusion's built-in MCP | Fusion open, with Preferences > General > API > Fusion MCP Server on |
| kicad | ERC/DRC, net tracing, exports | github.com/Seeed-Studio/kicad-mcp-server built in a venv; replace `/path/to/...` |
| obsidian | Notes vault search and write | replace `/path/to/your/vault` |
| codegraph | Code knowledge graph | the `codegraph` CLI |

## Claude Code

Per project: copy `claude.mcp.json` to the project root as `.mcp.json` and delete the servers you do not use. For every project: `claude mcp add --scope user <name> ...`, or merge the entries into `~/.claude.json`. Claude Code expands `${VAR}` from your environment.

## Codex

Paste the sections you want from `codex-config.toml` into `~/.codex/config.toml`. `env_vars` forwards a variable from your shell; for an HTTP server with a token use `bearer_token_env_var = "VAR_NAME"`. Or use the CLI: `codex mcp add <name> -- <command> <args>`.

## Gemini CLI and Cursor

Gemini CLI: the same entries go under `mcpServers` in `~/.gemini/settings.json` (stdio keys `command`, `args`, `env`; HTTP servers use `httpUrl`). Cursor: `~/.cursor/mcp.json` or a project's `.cursor/mcp.json`, in the same shape as `claude.mcp.json`.
