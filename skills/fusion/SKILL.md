---
name: fusion
description: Drive Autodesk Fusion (Fusion 360) from Claude Code through its built-in MCP server — build parametric parts with sketches, extrudes, fillets and user parameters, inspect and measure bodies, screenshot the viewport, and export STEP/STL/F3D/3MF. Use this skill whenever the user mentions Fusion, Fusion 360, Autodesk, .f3d, Fusion CAM, sheet metal, or Fusion Electronics, or asks to model / modify / export a part "in Fusion". Also use it when they want to see a design live on screen while chatting, or when a CAD task needs Fusion-only features (CAM toolpaths, sheet metal, generative design, cloud project files). For the FreeCAD drone projects under ~/Projects and other FreeCAD-sourced work, use the freecad skill instead.
---

# Autodesk Fusion

Fusion runs as a desktop app with a **built-in MCP server** (Autodesk's official one).
You send it Python; it runs inside Fusion's own interpreter (Python 3.14, `adsk.*` API)
against the active document, and the user watches the model appear on screen. Build
things they can keep editing — parametric timeline features driven by named user
parameters, not throwaway geometry.

## Preflight

```bash
python3 ~/agentic-workflow/skills/fusion/scripts/fus.py up     # launches Fusion if needed, waits for the port
python3 ~/agentic-workflow/skills/fusion/scripts/fus.py ping   # version, open docs, units, design type
```

The server lives at `http://127.0.0.1:27182/mcp` and only exists while Fusion is open.
It is switched on in **Preferences › General › API › "Fusion MCP Server"** (already
ticked on this machine). If `up` times out with Fusion open, that box got unticked.

## Two ways in

1. **MCP tools** (`mcp__fusion__*`, registered user-scope as `fusion`) — load them via
   ToolSearch `fusion`. Four tools:
   - `fusion_mcp_execute` — `featureType: "script"` runs Python (`object.script`, must define
     `def run(_context: str)`); also `document` open/close/save.
   - `fusion_mcp_read` — `screenshot` (returns the image inline — best for *you* to look),
     `apiDocumentation` (search the real API docs), `document` (open/recent/search),
     `projects`, `activeCommand`.
   - `fusion_mcp_update` — undo / redo.
   - `fusion_mcp_electronics_read` — schematic/board queries on Electronics docs.
2. **`fus.py`** — the same server from the shell. Exits non-zero on failure; better for
   multi-step work, file output, and anything you want to script.

| Command | Purpose |
| --- | --- |
| `up` / `ping` | Ensure running / health + active doc summary |
| `new` | New **parametric** design document (becomes active) |
| `exec <file.py>` [`--ro`] | Run Python in Fusion. Bare code is auto-wrapped in `run()` with `app`, `design`, `root` pre-bound |
| `shot out.png [--dir iso-top-right] [--width --height] [--opaque]` | Screenshot, fitted to the model |
| `params` / `param <name> "<expr>"` | List / set-or-create user parameters |
| `measure` | Every body: size, min corner, volume, area, mass, material (mm/g) + unhealthy timeline items |
| `export <dir> <stem> [--formats step,stl,f3d,3mf,obj,iges] [--body NAME]` | Write files locally; refuses if the timeline has errors, verifies files are non-empty |
| `api <regex> [--category member] [--filter adsk.fusion.X]` | Search Fusion API docs |
| `call <tool> '<json>'` | Raw MCP call |

Write scripts to a file in the scratchpad and `exec` it — don't pipe long heredocs.

## Rules that bite

- **Internal units are centimetres** (and radians), whatever the UI shows. `Point3D.create(3, 2, 0)`
  is 30 mm × 20 mm. Use `ValueInput.createByString("12 mm")` or a parameter name to stay sane;
  `createByReal(x)` is cm. `fus.py measure` converts to mm for you.
- **A command dialog open blocks write scripts** ("Cannot perform 'script' while a command
  dialog is open"). Check with `fus.py call fusion_mcp_read '{"queryType":"activeCommand"}'`
  (`SelectCommand` = idle). Read-only scripts (`--ro` / `readOnly: true`) still work. Ask the
  user to hit Esc / Cancel, or click Cancel via computer-use (bundle `com.autodesk.fusion360`).
- **Don't catch exceptions** in `run()` — the traceback is the only error signal you get back.
- **The root component can't be renamed**; it takes the document name on first save. Name bodies
  and sub-components instead.
- **Don't save unless asked.** `document save` writes to the user's Autodesk cloud project.
  Local copies go through `fus.py export` (f3d keeps the full parametric history).
- Profiles: when a sketch has nested loops (plate + hole), pick the profile deliberately —
  e.g. largest area is the ring *with* the hole; index order is not stable.
- Fusion won't resize narrower than ~1200 pt wide.

## Build parametric by default

Drive every meaningful dimension from `design.userParameters` and bind sketch dimensions /
feature distances to them by *name*. The user then edits them in **Modify › Change
Parameters** and the whole timeline rebuilds. See `references/recipes.md` for a verified
plate-with-hole script and the common feature calls (extrude, fillet, shell, hole, pattern,
mirror, components, joints, appearance/material).

## Verify, don't eyeball

After building: `fus.py measure` (check sizes/volume against what you intended, and that
`unhealthy_timeline` is empty), then `fus.py shot` and actually look at the image. After
changing a parameter, measure again to prove the model rebuilt. Only then export.

## Relationship to the other CAD tools

- **FreeCAD** (`freecad` skill) — open-source, `.FCStd` is the source of truth for
  existing FreeCAD projects. Do not migrate those to Fusion unless asked.
- **KiCad → Fusion**: export the board as STEP (`kicad-cli pcb export step`) and insert it
  with `design.rootComponent.occurrences` import (`app.importManager.createSTEPImportOptions`)
  for enclosure fit checks.
- **Slicers** (BambuStudio / OrcaSlicer installed): export `stl` or `3mf` and open with
  `open -a BambuStudio file.3mf`.
