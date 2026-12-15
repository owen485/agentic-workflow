# Fusion API recipes (verified on Fusion 2705.1.25, 2026-09-25)

Everything here ran against a live Fusion through `fus.py exec`. Full scripts:

- `examples/param_plate.py` — plate with a centre hole, 4 user params, dimensions bound by
  name. Measured 60×40×5 mm, 11 748.7 mm³ (= 12 000 − π·4²·5 ✓); `param width "50 mm"` rebuilt
  it to 60×50×5.
- `examples/enclosure.py` — new component, rectangle constrained to origin, extrude, fillet
  vertical edges, shell (open top), offset construction plane, boss, 3×2 rectangular pattern,
  simple hole, ABS material, STEP import. `param bw "100 mm"` rebuilt cleanly.

Aliases used below: `P = adsk.core.Point3D.create`, `V = adsk.core.ValueInput.createByString`.
**Coordinates are cm.** Strings passed to `V()` carry their own units.

## Parameters

```python
up = design.userParameters
up.add("length", V("60 mm"), "mm", "plate X")      # name, value, units, comment
up.itemByName("length").expression = "75 mm"        # edit -> timeline recomputes
dim.parameter.expression = "length"                 # bind a sketch dimension by name
V("length / 2 + wall")                              # expressions work anywhere a ValueInput does
```

## Sketch → extrude

```python
sk = comp.sketches.add(comp.xYConstructionPlane)     # or a BRepFace / ConstructionPlane
lines = sk.sketchCurves.sketchLines
r = lines.addCenterPointRectangle(P(0,0,0), P(3,2,0))   # or addTwoPointRectangle(P1, P2)
c = sk.sketchCurves.sketchCircles.addByCenterRadius(P(0,0,0), 0.4)
d = sk.sketchDimensions
d.addDistanceDimension(r[0].startSketchPoint, r[0].endSketchPoint,
    adsk.fusion.DimensionOrientations.HorizontalDimensionOrientation, P(0,3,0)).parameter.expression = "length"
d.addDiameterDimension(c, P(1,1,0)).parameter.expression = "hole_d"
sk.geometricConstraints.addCoincident(r[0].startSketchPoint, sk.originPoint)

prof = max(sk.profiles, key=lambda p: p.areaProperties().area)  # nested loops: pick deliberately
ext = comp.features.extrudeFeatures.addSimple(prof, V("thick"),
        adsk.fusion.FeatureOperations.NewBodyFeatureOperation)   # Join / Cut / Intersect / NewComponent
ext.bodies.item(0).name = "Plate"
```

Symmetric / two-sided / to-object extents: use `extrudeFeatures.createInput(prof, op)` then
`inp.setSymmetricExtent(V("10 mm"), True)` or `inp.setOneSideExtent(adsk.fusion.ToEntityExtentDefinition.create(face, False), dir)`.

## Construction plane at an offset

```python
pi = comp.constructionPlanes.createInput()
pi.setByOffset(comp.xYConstructionPlane, V("wall"))
pl = comp.constructionPlanes.add(pi)
```

## Fillet / chamfer

```python
edges = adsk.core.ObjectCollection.create()
for e in body.edges:
    g = e.geometry
    if isinstance(g, adsk.core.Line3D) and abs(g.startPoint.z - g.endPoint.z) > 1e-6:
        edges.add(e)                                  # vertical edges only
fi = comp.features.filletFeatures.createInput()
fi.edgeSetInputs.addConstantRadiusEdgeSet(edges, V("r_edge"), True)   # True = tangent chain
comp.features.filletFeatures.add(fi)
# chamfer: ci = comp.features.chamferFeatures.createInput2(); ci.chamferEdgeSets.addEqualDistanceChamferEdgeSet(edges, V("1 mm"), True)
```

Select faces/edges geometrically (`max(body.faces, key=lambda f: f.centroid.z)` = top face),
never by index — indices shift when upstream features change.

## Shell

```python
top = max(body.faces, key=lambda f: f.centroid.z)
faces = adsk.core.ObjectCollection.create(); faces.add(top)
si = comp.features.shellFeatures.createInput(faces, False)
si.insideThickness = V("wall")
comp.features.shellFeatures.add(si)
```

## Rectangular / circular pattern

```python
ents = adsk.core.ObjectCollection.create(); ents.add(boss_feature)   # features or bodies
pi = comp.features.rectangularPatternFeatures.createInput(ents, comp.xConstructionAxis,
        V("3"), V("pitch"), adsk.fusion.PatternDistanceType.SpacingPatternDistanceType)
pi.setDirectionTwo(comp.yConstructionAxis, V("2"), V("pitch"))
comp.features.rectangularPatternFeatures.add(pi)
# circular: cp = comp.features.circularPatternFeatures.createInput(ents, comp.zConstructionAxis)
#           cp.quantity = V("6"); cp.totalAngle = V("360 deg"); comp.features.circularPatternFeatures.add(cp)
```

## Hole

```python
sk3 = comp.sketches.add(plane)
pt = sk3.sketchPoints.add(P(1.5, 1.5, 0))
hi = comp.features.holeFeatures.createSimpleInput(V("2.5 mm"))   # also createCounterboreInput / createCountersinkInput
hi.setPositionBySketchPoint(pt)            # many: setPositionBySketchPoints(ObjectCollection)
hi.setDistanceExtent(V("8 mm"))
hi.isDefaultDirection = False              # default drills *into* the sketch plane's normal side
comp.features.holeFeatures.add(hi)
```

## Components

```python
occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
comp = occ.component; comp.name = "Enclosure"   # sub-components CAN be renamed; root cannot
# move an occurrence: m = adsk.core.Matrix3D.create(); m.translation = adsk.core.Vector3D.create(5,0,0); occ.transform2 = m
```

Build features on `comp`, not `root`, so each part is its own component — needed for joints,
per-part export, and BOMs.

## Material / appearance

```python
lib = app.materialLibraries.itemByName("Fusion Material Library")
body.material = lib.materials.itemByName("ABS Plastic")   # also "PLA Plastic", "Aluminum 6061", "Steel"
# appearance: body.appearance = app.materialLibraries.itemByName("Fusion Appearance Library").appearances.itemByName("Plastic - Glossy (Red)")
```

Mass in `fus.py measure` comes from the material, so set it before trusting weights.

## Import (STEP / other CAD)

```python
opts = app.importManager.createSTEPImportOptions(os.path.expanduser("~/board.step"))
app.importManager.importToTarget(opts, root)    # lands as a new occurrence + a timeline Group
```

KiCad boards: `kicad-cli pcb export step board.kicad_pcb -o board.step` (see CLAUDE.md for the
kicad-cli path), then import as above for enclosure fit checks.

## Export (done for you by `fus.py export`)

```python
em = design.exportManager
em.execute(em.createSTEPExportOptions(path, root))
o = em.createSTLExportOptions(body_or_component, path); o.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementHigh
em.execute(o)
em.execute(em.createFusionArchiveExportOptions(path, root))   # .f3d keeps full parametric history
em.execute(em.createC3MFExportOptions(body_or_component, path))
```

## Camera / screenshots (done for you by `fus.py shot`)

```python
vp = app.activeViewport; cam = vp.camera
cam.viewOrientation = adsk.core.ViewOrientations.IsoTopRightViewOrientation
cam.isFitView = True; cam.isSmoothTransition = False
vp.camera = cam
```

The MCP `screenshot` query's own `direction` argument applies only to that capture and
doesn't fit the model, which is why `fus.py shot` sets the camera first.

## Timeline health

```python
for t in design.timeline:
    if not t.isGroup and t.healthState != adsk.fusion.FeatureHealthStates.HealthyFeatureHealthState:
        print(t.name, t.healthState, t.errorOrWarningMessage)
```

Groups (e.g. from an import) always report state 5; skip them.

## Looking things up

`fus.py api "<regex>" --category member --filter adsk.fusion.HoleFeatures` searches the
real API docs from the running Fusion. Type stubs for editors live in
`~/Library/Application Support/Autodesk/Autodesk Fusion 360/API/Python/defs/adsk/`
(`fusion.py`, `core.py`, `cam.py`) — grep them for exact signatures.
