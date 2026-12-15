# FreeCAD recipes

Patterns for work beyond boxes and booleans. All snippets assume they run inside
FreeCAD via `fcad.py exec`, with a `Params` spreadsheet already present.

## Contents

- [Choosing a modelling approach](#choosing-a-modelling-approach)
- [Sketch-based PartDesign](#sketch-based-partdesign)
- [Hole arrays and bolt patterns](#hole-arrays-and-bolt-patterns)
- [Drone mounting standards](#drone-mounting-standards)
- [Rounded outlines (parametric)](#rounded-outlines-parametric)
- [Cosmetic fillets and chamfers](#cosmetic-fillets-and-chamfers)
- [Measuring and inspecting existing parts](#measuring-and-inspecting-existing-parts)
- [Printability checks](#printability-checks)
- [Importing STEP/STL](#importing-stepstl)

## Choosing a modelling approach

`Part` primitives plus booleans (what the battery tray uses) are fast, robust,
and easy to verify by volume. They suit plates, blocks, and anything expressible
as slabs with holes.

`PartDesign` bodies with sketches are the right call when the shape has a profile
worth editing visually — organic outlines, curved arms, ribs, draft angles — or
when the user will open the model and drag geometry. Sketches carry constraints,
so the user edits shape and intent, not just numbers.

Mixing both in one document is fine, but keep each solid inside one paradigm; a
`Part::Cut` consuming a PartDesign body works, though it makes the tree harder
for the user to reason about later.

## Sketch-based PartDesign

```python
import FreeCAD as App, Sketcher

doc = App.getDocument("Part")
body = doc.addObject("PartDesign::Body", "Body")
sk = doc.addObject("Sketcher::SketchObject", "Profile")
body.addObject(sk)
sk.AttachmentSupport = [(doc.XY_Plane, "")]
sk.MapMode = "FlatFace"

# rectangle as four lines, then constrain it
import Part as P
pts = [(0, 0), (80, 0), (80, 40), (0, 40)]
for i in range(4):
    a, b = pts[i], pts[(i + 1) % 4]
    sk.addGeometry(P.LineSegment(App.Vector(*a, 0), App.Vector(*b, 0)), False)
for i in range(4):
    sk.addConstraint(Sketcher.Constraint("Coincident", i, 2, (i + 1) % 4, 1))
sk.addConstraint(Sketcher.Constraint("Horizontal", 0))
sk.addConstraint(Sketcher.Constraint("Vertical", 1))
doc.recompute()

pad = doc.addObject("PartDesign::Pad", "Pad")
body.addObject(pad)
pad.Profile = sk
pad.setExpression("Length", "Params.thickness")
doc.recompute()
print("fully constrained:", sk.FullyConstrained)
```

Check `sk.FullyConstrained` — an under-constrained sketch can drift when the user
drags it, which silently breaks downstream features. Report it if it's False.

A `PartDesign::Pocket` on a sketch mapped to an existing face is the sketch-based
equivalent of a boolean cut, and stays editable in the GUI.

## Hole arrays and bolt patterns

Build one cutter and fuse the array, then cut once — far faster to recompute than
chained cuts, and the tree stays flat.

```python
import FreeCAD as App
doc = App.getDocument("Part")

def hole(name, x_expr, y_expr):
    c = doc.addObject("Part::Cylinder", name)
    c.setExpression("Radius", "(Params.bolt_dia + Params.fit_clearance) / 2")
    c.setExpression("Height", "Params.thickness + 2")
    c.setExpression(".Placement.Base.x", x_expr)
    c.setExpression(".Placement.Base.y", y_expr)
    c.setExpression(".Placement.Base.z", "-1")
    return c

half = "Params.stack_spacing / 2"
holes = [hole(f"H{i}", f"Params.size / 2 {sx} {half}", f"Params.size / 2 {sy} {half}")
         for i, (sx, sy) in enumerate([("-", "-"), ("+", "-"), ("-", "+"), ("+", "+")])]

tool = doc.addObject("Part::MultiFuse", "HoleTool")
tool.Shapes = holes
cut = doc.addObject("Part::Cut", "Plate")
cut.Base = doc.Base
cut.Tool = tool
doc.recompute()
```

Note that every coordinate above is an expression, not a number. Writing
`c.Placement.Base = App.Vector(10, 10, -1)` is quicker and looks identical on
screen, but the bolt pattern then ignores `stack_spacing` — which is exactly the
silent non-parametric failure to avoid.

Clearance: keep `bolt_dia` as the **nominal** size (3.0 for M3) and put the whole
allowance in `fit_clearance`. A free fit needs roughly 0.2–0.4 mm total, and FDM
holes print undersize, so 0.4 is a sane default — giving Ø3.4 for M3. Both stay
parameters so the user can tune to their own printer rather than ask for a
re-model.

For a rotationally symmetric pattern, compute positions in Python from a
parameterized radius rather than hardcoding coordinates.

## Drone mounting standards

Common patterns, all square and measured centre-to-centre. Worth confirming
against the user's actual hardware — variants exist — but these cover most of it:

| Pattern | Spacing | Fastener | Typical use |
| --- | --- | --- | --- |
| 30.5 × 30.5 mm | 30.5 | M3 | Full-size flight controller / ESC stack |
| 25.5 × 25.5 mm | 25.5 | M2 | Mid-size stack |
| 20 × 20 mm | 20 | M2 | Micro stack, small quads |
| 16 × 16 mm | 16 | M2/M3 | Whoop-class, small motors |
| 19 × 19 mm | 19 | M3 | 22xx-class motor mounts |
| 12 × 12 mm | 12 | M2 | Small motor mounts |

Stack mounts often want soft-mount grommet clearance or standoff bosses rather
than bare through-holes, but grommet outside diameters vary by vendor (roughly
5–7 mm for M3) — measure the parts in hand instead of designing to a guess, and
if they are not available, say the hole is sized for a bare bolt. Strap slots for
battery retention run 20–25 mm long x 3 mm wide for typical velcro.

## Rounded outlines (parametric)

`Part::Fillet` cannot do this job parametrically. Its `Edges` property is a list
of `(edge_index, r1, r2)` tuples — plain data, not a bindable quantity — so a
radius stored in the `Params` sheet will not drive it. Change the parameter and
the model recomputes with a byte-identical volume and the old radius, which is
precisely the silent failure the parametric discipline exists to prevent.

When the rounded outline is part of the design intent, build it from geometry
that *can* be bound: two crossing slabs for the straight edges plus a cylinder at
each corner, fused once.

```python
import FreeCAD as App
doc = App.getDocument("Part")

sx = doc.addObject("Part::Box", "SlabX")
sx.setExpression("Length", "Params.size")
sx.setExpression("Width",  "Params.size - 2 * Params.radius")
sx.setExpression("Height", "Params.thickness")
sx.setExpression(".Placement.Base.y", "Params.radius")

sy = doc.addObject("Part::Box", "SlabY")
sy.setExpression("Length", "Params.size - 2 * Params.radius")
sy.setExpression("Width",  "Params.size")
sy.setExpression("Height", "Params.thickness")
sy.setExpression(".Placement.Base.x", "Params.radius")

corners = []
for nm, xe, ye in [
    ("C1", "Params.radius", "Params.radius"),
    ("C2", "Params.size - Params.radius", "Params.radius"),
    ("C3", "Params.radius", "Params.size - Params.radius"),
    ("C4", "Params.size - Params.radius", "Params.size - Params.radius"),
]:
    c = doc.addObject("Part::Cylinder", nm)
    c.setExpression("Radius", "Params.radius")
    c.setExpression("Height", "Params.thickness")
    c.setExpression(".Placement.Base.x", xe)
    c.setExpression(".Placement.Base.y", ye)
    corners.append(c)

plate = doc.addObject("Part::MultiFuse", "Plate")
plate.Shapes = [sx, sy] + corners
plate.Refine = True
doc.recompute()
```

`Refine = True` matters on any fuse: without it the result carries the coplanar
seams where the slabs meet the cylinders, leaving dozens of junk faces that make
later face selection and filleting unpredictable.

Verify a rounded outline against the closed form
`volume = (L*W - (4 - pi) * r**2) * thickness`, and confirm the arc radii actually
moved after changing the parameter:

```python
arcs = sorted({round(e.Curve.Radius, 3) for e in plate.Shape.Edges
               if hasattr(e.Curve, "Radius")})
```

If `arcs` still reports the old value after a recompute, the radius is not bound —
that check is what catches a fillet masquerading as a parameter.

## Cosmetic fillets and chamfers

`Part::Fillet` and `Part::Chamfer` are still the right tool for a finishing pass
The user will not parameterize — softening printed edges, breaking a sharp corner.
Apply them last, because they reference edges by index and any upstream change
renumbers those indices, silently moving the fillet elsewhere.

Selecting edges needs more care than matching length alone. On a 4 mm plate with
slots, `abs(e.Length - thickness) < 1e-6` matches **12** edges — the four outer
corners plus eight slot-wall edges — and all twelve are straight lines, so a
curve-type test does not rescue it either. Filter by position as well:

```python
import Part
doc = App.getDocument("Part")
src, r = doc.Plate, 1.0
L = float(doc.Params.get("size"))

edges, tol = [], 1e-6
for i, e in enumerate(src.Shape.Edges, start=1):
    if not isinstance(e.Curve, Part.Line):
        continue
    if abs(e.Length - float(doc.Params.get("thickness"))) > tol:
        continue
    p = e.Vertexes[0].Point
    if min(abs(p.x), abs(p.x - L)) < tol and min(abs(p.y), abs(p.y - L)) < tol:
        edges.append((i, r, r))        # on the outer boundary, not a slot wall

f = doc.addObject("Part::Fillet", "Filleted")
f.Base = src
f.Edges = edges
src.Visibility = False
doc.recompute()
print("filleted %d edges (expected 4), valid=%s" % (len(edges), f.Shape.isValid()))
```

Always print the count against what you expected. A radius larger than the local
material fails the recompute outright, which is easy to spot; landing four
fillets on the wrong four edges is not.

## Measuring and inspecting existing parts

```python
doc = App.getDocument("Part")
s = doc.Plate.Shape
bb = s.BoundBox
print("bbox %.2f x %.2f x %.2f mm" % (bb.XLength, bb.YLength, bb.ZLength))
print("volume %.2f mm3  area %.2f mm2" % (s.Volume, s.Area))
print("shapetype:", s.ShapeType)
# A boolean result is a Compound, which has no CenterOfMass of its own --
# reaching for s.CenterOfMass directly raises AttributeError. Go via the solid.
print("centre of mass:", s.Solids[0].CenterOfMass)
print("solids %d  faces %d  valid %s" % (len(s.Solids), len(s.Faces), s.isValid()))

# mass, given a density in g/cm^3 (PLA ~1.24, PETG ~1.27, ABS ~1.04, alu ~2.70)
print("PLA mass ~ %.1f g" % (s.Volume / 1000.0 * 1.24))

# cross-section through the middle, useful for checking internal features
sec = s.slice(App.Vector(0, 0, 1), bb.ZMax / 2)
print("section wires:", len(sec))
```

## Printability checks

Worth running before telling the user a part is ready to print:

- **Minimum wall** — thin walls below roughly 2 extrusion widths (~0.8 mm at a
  0.4 mm nozzle) won't print reliably. Check the smallest dimension of thin
  features directly.
- **Single solid** — `len(Shape.Solids) == 1`. Multiple lumps usually mean a
  boolean went wrong, not a deliberate multi-part.
- **Overhangs** — faces steeper than ~45° from horizontal need support. Inspect
  face normals if the part has sloped geometry.
- **Flat base** — a part with no face on the build plate needs a raft or
  reorientation; check whether any face lies at `BoundBox.ZMin`.
- **Hole shrinkage** — FDM holes print undersize; see the clearance note above.

These are guidance, not gospel — the user's printer and material decide. Surface
the numbers and let them judge.

## Importing STEP/STL

```python
import Import, Mesh
doc = App.getDocument("Part")
Import.insert("/path/to/part.step", doc.Name)   # solid geometry, stays editable
Mesh.insert("/path/to/part.stl", doc.Name)      # mesh only
doc.recompute()
```

STEP imports as real solids you can boolean against. STL imports as a mesh, which
booleans poorly — convert with `Part::Shape` from mesh only if the mesh is clean,
and tell the user if the result is too rough to machine cleanly. When a user wants
a part to fit existing hardware, importing the vendor's STEP and measuring it
beats trusting a spec sheet.
