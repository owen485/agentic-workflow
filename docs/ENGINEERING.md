# Engineering reference

Hardware, CAD, EDA and firmware rules. Keep a private copy of this file with your own install paths and versions next to it (for example `ENGINEERING.local.md`, which is git-ignored).

Routing: KiCad for schematics and PCB routing; Fusion for every mechanical part and every 3D model, PCB 3D included; FreeCAD only for files already in `.FCStd`. All of it goes to the `cad-engineer` role.

## KiCad

- `kicad-cli` is the only headless export path (ERC, DRC, gerbers, STEP). On macOS it is inside the app bundle: `/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli`.
- A KiCad MCP server (for example github.com/Seeed-Studio/kicad-mcp-server) gives ERC/DRC, net tracing, exports and schematic authoring. Argument names vary between tools (`file_path` vs `pcb_path`): read the schema.
- Live edits go through the IPC API (`kipy`) against a running KiCad.
- Eagle import, headless: `kicad-cli pcb import --format eagle -o out.kicad_pcb in.brd`. Eagle schematic import is GUI only.
- KiCad rewrites its preferences on quit; edit them only while KiCad is closed.

## Freerouting

`java -jar freerouting-<version>.jar ...`. Recent versions need a recent Java. Bulk-route with it, then clean up in KiCad and re-run DRC.

## Autodesk Fusion

- Fusion has a built-in MCP server (Preferences > General > API > Fusion MCP Server), HTTP on `http://127.0.0.1:27182/mcp`; it answers only while Fusion is open. Use the `fusion` skill and its `scripts/fus.py` wrapper.
- Scripts run in Fusion's Python; API units are cm.
- An open command dialog blocks write scripts: check `activeCommand` and cancel it first.
- Never save the document unless asked (it writes to the Autodesk cloud); export locally.
- Keep Fusion work serial. Known crashes: importing electronics with no electronics document open; one huge sketch (keep to about 12 polygons or 10 texts per sketch); closing a dirty document from a script.

## FreeCAD (existing files only)

Driven by the `freecad` skill through `scripts/fcad.py` (XML-RPC into the running GUI; `fcad.py up` starts it). The `.FCStd` is the source of truth, dimensions come from the `Params` spreadsheet, and `.step`/`.stl` must be regenerated after every edit.

## Firmware

- `arm-none-eabi-gcc` with objdump and size. Typical bare-metal flags: `-mcpu=cortex-m4 -mthumb -nostdlib -ffreestanding` (Cortex-M7 parts: `-mcpu=cortex-m7`).
- `openocd`, `st-flash` / `st-info`, STM32CubeMX.
- Verify by a clean compile plus `arm-none-eabi-size`, not by host tests alone. On a small machine run one firmware suite at a time (`cmake --build -j 4`, `cargo test -j 2`).

## PCB routing rules

- **Net classes, width by current.** Size each class by IPC-2221 (external, 1 oz, about 10 K rise). One width per class. Narrower only as a neck under 2 mm at a fine-pitch pad, listed in the routing report. Example classes: HighCurrent 1.2 mm (2.75 A), Power 0.6, Ground 0.4 stubs, Speaker 0.5, Default 0.15. Small boards still keep power nets wider than signals.
- **Bends at 45 degrees only.** No 90-degree corners, no acute angles, no staircases, no off-octilinear segments, no stubs. Measure before and after every re-lay and report the counts (target 0 / 0).
- **Group and run in parallel.** Tracks that leave the same part or area leave together as a bus: same layer, constant pitch, bends at the same points, vias lined up in a row or a staggered pair.
- **Vias:** size per class. At least 3 vias at every layer change on a HighCurrent net. No vias in assembled pads or test pads.
- **Ground:** pour on both outer layers (solid inner GND on 4-layer). Stitch the perimeter every 4 mm and the pour every 5 mm, a return via within 1.5 mm of every signal via where room allows. No islands, no dangling copper.
- **Decoupling:** each cap at its pin, with its own GND via straight down.
- **Protection parts first:** TVS and ESD parts sit first in the path, routed through their pads with no stub before them.
- **Antenna keep-out:** empty on every layer, enforced by a rule area, not by care.
- **Sensitive nets:** crystals as a short guarded pair; sense and analogue nets away from switch nodes.
- **Teardrops** on pad and via joints before release.
- **No part moves during routing.** Back up the board before each round. Write a routing report in `release/`.
- **Done means:** DRC 0 errors, 0 unconnected, 0 parity, 0 dangling; ERC 0; net-class, BOM/CPL/footprint and via-in-pad checks pass; route-quality counts reported; renders of both sides looked at.

## Schematic and release checks

- **The schematic follows the board.** Every part, net, pad and feature on the PCB is in the schematic before release, including test pads, programming pads, logo or status LEDs and jumpers. Proof: `kicad-cli pcb drc --schematic-parity` gives 0 parity errors.
- **Readable schematic.** One framed block per function (power, MCU, I/O, test). Net labels rather than long wires, no crossing or overlapping wires, no leftover labels. Proof: export the PDF fresh with `kicad-cli sch export pdf` and look at each block.
- **No mirrored chips.** For every bottom-side part, check that its pads are flipped against the library footprint and that pin 1 sits where the datasheet puts it. Check bottom-side rotations in the CPL against the assembler's footprint orientation before ordering.
- **No invented pins.** Check every module or IC pad number and function against the datasheet pin table, once after the schematic and again after routing. Spare pins are marked no-connect.
- **Fresh evidence only.** Re-export PDFs, renders and reports after the last change.
