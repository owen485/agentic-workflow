---
name: freecad
description: Drive FreeCAD from Claude Code for files already in FreeCAD (.FCStd): open, inspect, edit parametric parts, measure, screenshot the viewport, and regenerate STEP/STL. Use when the user names FreeCAD or an existing .FCStd file. New 3D models go to Fusion (the fusion skill), not here.
---

# FreeCAD

FreeCAD runs as a GUI app with an RPC server inside it. You send it Python; it
executes in FreeCAD's own interpreter and the user watches the model appear on
screen. That shared-screen quality is the point — prefer changes the user can
see and then keep editing themselves over throwaway geometry.

## Preflight

Always start here. The bridge is useless if the server isn't listening, and the
failure is silent (a dead port, no error dialog).

```bash
python3 ~/agentic-workflow/skills/freecad/scripts/fcad.py up
```

`up` returns immediately if FreeCAD is already serving, otherwise it launches the
app and waits for the port. The addon is configured to auto-start the RPC server,
so no toolbar click is needed.

## Driving it

`fcad.py` wraps the XML-RPC calls so you don't rewrite boilerplate. It exits
non-zero on failure — trust that instead of eyeballing output.

| Command | Purpose |
| --- | --- |
| `up` | Ensure FreeCAD is running and serving |
| `ping` | Server + GUI-dispatch health |
| `exec <file.py>` \| `exec -` | Run Python inside FreeCAD (stdin with `-`) |
| `shot out.png [--view Isometric]` | Screenshot the active 3D view |
| `docs` | List open documents |
| `objects <doc>` | List objects and their types |
| `measure <doc> <obj>` | Size, volume, validity, centre of mass, printed mass |
| `export <doc> <obj> <outdir> <stem>` | Write .FCStd + .stl + .step, refusing invalid shapes |

`<doc>` is FreeCAD's internal document **`Name`**, which is not always the label
shown in the tree or the filename — `docs` prints the names to use. `export`
writes a copy and leaves the open document pointing at its own file, so exporting
under a new stem won't silently relocate the user's work. `shot` puts a 3D view
forward and fits the model before capturing (pass `--no-fit` to keep the current
camera, `--width/--height` to change the 1100x800 default); without that, a
freshly created spreadsheet tab can be frontmost and there is nothing renderable
to capture.

Write scripts to a file in the scratchpad and `exec` that file rather than piping
long heredocs — `%` format strings and quotes get mangled through several layers
of shell and XML escaping otherwise.

The native MCP tools (`create_object`, `edit_object`, …) do the same job when
loaded. They're fine for single objects, but `exec` is usually better: one script
can build, bind expressions, recompute, and self-check in a single round trip.

## Build parametric by default

When someone asks for a part, they almost always want to adjust it later — a
battery that's 5 mm wider shouldn't mean rebuilding. Hardcoded numbers look
identical on screen and quietly aren't parametric at all.

Drive dimensions from a spreadsheet, which gives the user a table of named values
they can edit in the GUI without touching code:

```python
import FreeCAD as App
doc = App.newDocument("Part")

sh = doc.addObject("Spreadsheet::Sheet", "Params")
for i, (name, val, desc) in enumerate([
    ("length", 120.0, "overall length (mm)"),
    ("thickness", 4.0, "plate thickness (mm)"),
], start=1):
    sh.set(f"A{i}", name)
    sh.set(f"B{i}", str(val))
    sh.setAlias(f"B{i}", name)      # the alias is what expressions reference
    sh.set(f"C{i}", desc)           # a units note here saves future-you a guess
doc.recompute()                      # aliases must exist before binding

box = doc.addObject("Part::Box", "Base")
box.setExpression("Length", "Params.length")
box.setExpression("Height", "Params.thickness")
box.setExpression(".Placement.Base.x", "(Params.length - 20) / 2")
doc.recompute()
```

Cell values go in as strings, so reading one back for a calculation needs
`float(sh.get("length"))`.

**Alias names collide with the expression language.** `floor` is a built-in
function, and names like `clear` also fail to resolve. A colliding alias does not
error when you set it — `setExpression` succeeds, then the recompute reports
"Unsupported operator" and *aborts at that object*, leaving every later object in
the document at its default size with a null shape. The giveaway is a cascade:
the first few objects look right and everything after is 10x10x10. Check
`obj.getStatusString()` for the real message, and prefix aliases (`base_t`,
`gap_x`) rather than using bare English words.

Bind derived positions as *expressions*, not precomputed numbers — that's what
makes features follow when a parameter changes. Then prove it followed: change a
cell, recompute, and check a dependent value actually moved. This step is not
ceremony — some properties silently refuse to bind. `Part::Fillet.Edges` is the
common trap: it holds plain `(index, r1, r2)` tuples, so a radius in the Params
sheet does nothing and the recompute succeeds with the old geometry. See
`references/recipes.md` for a rounded outline that is genuinely parametric.

Three practical notes: cut tools should overshoot the material they pass through
(height `thickness + 2`, placed at `z = -1`) so coplanar faces don't leave
zero-thickness slivers; fuse multiple cutters into one `Part::MultiFuse` before a
single `Part::Cut`, which keeps the tree readable; and set `Refine = True` on a
fuse, or the result keeps the coplanar seams where the pieces meet and carries
dozens of junk faces that make later edge selection unpredictable.

## Verify before reporting done

CAD failures are quiet. A boolean can "succeed" and return an empty solid, a
fused blob, or two disconnected lumps, and `execute_code` still reports success.
So check the geometry, not the exit code:

- `Shape.isValid()` — topology is sane
- `Shape.BoundBox` — overall size matches the spec
- `Shape.Volume` against a hand-computed expectation — this is the strongest
  single check, because it catches cuts that missed, double-cut, or did nothing
- `len(Shape.Solids)` — should be 1 for a single printable part

`fcad.py measure` reports all of these. Note that a boolean result's `ShapeType`
is `Compound`, not `Solid`, so `Shape.CenterOfMass` raises `AttributeError` —
go through `Shape.Solids[0]`.

Then take a screenshot and actually look at it. Numbers can agree while the part
is visibly wrong (slot on the wrong axis, feature off the edge).

## Files

Save alongside the project, not in a temp directory — these are deliverables the
user opens and re-edits. A `cad/` subdirectory per project works well. Export
three formats: `.FCStd` is the editable source of truth, `.step` for sharing with
other CAD, `.stl` for the slicer. `fcad.py export` does all three and refuses to
export an invalid shape.

## Troubleshooting

**Port 9875 not listening after launch.** The addon must be in FreeCAD's
*version-scoped* data dir: `~/Library/Application Support/FreeCAD/v1-1/Mod/FreeCADMCP`
(match `v1-1` to the installed version). The unversioned `FreeCAD/Mod` path that
most guides give is FreeCAD 1.0's and is ignored by 1.1+ — the workbench simply
never loads. Only `addon/FreeCADMCP` from the repo goes in `Mod/`, not the whole clone.

**Addons ignored, or odd read-only behaviour.** Check for `AppTranslocation` in
`pgrep -fl freecad`. macOS runs quarantined apps from a randomized read-only
path. Fix with `xattr -dr com.apple.quarantine /Applications/FreeCAD.app` and relaunch.

**Calls hang or time out.** `ping` reports `gui_dispatch` state; work runs on
FreeCAD's GUI thread, so a modal dialog waiting for a click blocks everything.
Look at the screen. For genuinely long operations use `execute_code_async` and
poll `get_async_status`.

**Auto-start off.** Set `auto_start_rpc: true` in
`~/Library/Application Support/FreeCAD/v1-1/freecad_mcp_settings.json`.

## Going further

`references/recipes.md` has worked patterns for sketch-based PartDesign
modelling, hole arrays and bolt patterns, fillets and chamfers, measuring and
cross-sectioning existing parts, and printability checks. Read it when the part
needs more than boxes and booleans.
