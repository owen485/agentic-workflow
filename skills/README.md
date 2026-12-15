# Skills

A skill is a folder with a `SKILL.md`: YAML frontmatter (`name`, `description`) and plain markdown instructions. Any agent can read one. Claude Code and Codex also load them automatically from their skills folders (see the top-level README).

## Included here

| Skill | What it does |
|---|---|
| `skeleton` | Builds a new Firebase + Next.js app the same way every time: GitHub repo first, Firestore, Google and email sign-in, AI Logic, Storage, App Check, preview and live environments, deploy guards. |
| `web-deploy` | The full launch pipeline: security audit, live probe, API check, SEO and metadata, sitemap, Search Console, then preview, approval and deploy. |
| `web-deploy-check` | The script-backed last gate before production (`scripts/webcheck.mjs`, run as `npm run webcheck`). |
| `fusion` | Drives Autodesk Fusion through its built-in MCP server: parametric parts, measuring, screenshots, STEP/STL export. |
| `freecad` | Drives FreeCAD over XML-RPC for existing `.FCStd` files. |
| `reel-view` | Watches a short video link (Instagram, TikTok, YouTube Shorts, X): frames plus a transcript. Needs `yt-dlp`, `ffmpeg` and `whisper-cli`. |

## Install from upstream

These are other people's work. Install them from their own repos so you get updates and their licence terms.

| Skill or plugin | Source | Use |
|---|---|---|
| taste, soft, minimalist, brutalist, redesign, image-to-code | github.com/Leonxlnx/taste-skill and github.com/Leonxlnx/taste-skill-classics | UI direction. New UI: taste plus one direction skill. Existing UI: redesign. From a mockup: image-to-code. `docs/ANTI-SLOP.md` wins on any conflict. |
| web-design-guidelines | github.com/vercel-labs/agent-skills | UI audit before calling UI done. |
| humanizer | github.com/blader/humanizer | Rewrites prose so it reads less machine-made. |
| graphify | github.com/Graphify-Labs/graphify | Turns a codebase or folder into a queryable knowledge graph. |
| agent-reach | github.com/Panniantong/Agent-Reach | Read-only access to X, Reddit, YouTube transcripts, GitHub and more. |
| superpowers | Claude Code plugin marketplace `anthropics/claude-plugins-official` | Process skills: brainstorming, plans, TDD, debugging, verification. |
| exa, firecrawl, playwright | same marketplace | Search, scraping and a headless browser. |
| pyright, typescript, clangd, swift LSPs | same marketplace | Code intelligence. |
| caveman | github.com/JuliusBrussee/caveman | Terse chat replies. |
| ponytail | github.com/DietrichGebert/ponytail | "Write less code" discipline. |
| token-optimizer | github.com/alexgreensh/token-optimizer | Context and cost audits. |
| ui-ux-pro-max | github.com/nextlevelbuilder/ui-ux-pro-max-skill | UI and UX reference data. |
| obsidian skills | github.com/kepano/obsidian-skills | Obsidian markdown, bases and canvas. |
| DESIGN.md library | github.com/VoltAgent/awesome-design-md | Real brand design systems to start a look from. |

In Claude Code, add a marketplace with `/plugin marketplace add <owner/repo>` and install with `/plugin install <name>@<marketplace>`. For Codex, Cursor and Gemini CLI, clone the repo and copy or link its skill folders into your skills folder.
