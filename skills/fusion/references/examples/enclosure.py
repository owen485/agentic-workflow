import adsk.core, adsk.fusion, os
def run(_context: str):
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    root = design.rootComponent
    P = adsk.core.Point3D.create
    V = adsk.core.ValueInput.createByString
    up = design.userParameters
    for n, e in [("bw", "80 mm"), ("bd", "50 mm"), ("bh", "30 mm"), ("wall", "2 mm"),
                 ("r_edge", "3 mm"), ("boss_d", "6 mm"), ("pitch", "20 mm")]:
        up.add(n, V(e), "mm", "")
    # 1. new component (occurrence) to hold the box
    occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
    comp = occ.component
    comp.name = "Enclosure"
    # 2. box: two-point rectangle bound to params
    sk = comp.sketches.add(comp.xYConstructionPlane)
    r = sk.sketchCurves.sketchLines.addTwoPointRectangle(P(0, 0, 0), P(8, 5, 0))
    dims = sk.sketchDimensions
    dims.addDistanceDimension(r[0].startSketchPoint, r[0].endSketchPoint,
        adsk.fusion.DimensionOrientations.HorizontalDimensionOrientation, P(4, -1, 0)).parameter.expression = "bw"
    dims.addDistanceDimension(r[1].startSketchPoint, r[1].endSketchPoint,
        adsk.fusion.DimensionOrientations.VerticalDimensionOrientation, P(9, 2.5, 0)).parameter.expression = "bd"
    sk.geometricConstraints.addCoincident(r[0].startSketchPoint, sk.originPoint)
    ext = comp.features.extrudeFeatures.addSimple(sk.profiles.item(0), V("bh"),
        adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
    body = ext.bodies.item(0); body.name = "Shell"
    # 3. fillet vertical edges
    edges = adsk.core.ObjectCollection.create()
    for e in body.edges:
        g = e.geometry
        if isinstance(g, adsk.core.Line3D) and abs(g.startPoint.z - g.endPoint.z) > 1e-6:
            edges.add(e)
    fi = comp.features.filletFeatures.createInput()
    fi.edgeSetInputs.addConstantRadiusEdgeSet(edges, V("r_edge"), True)
    comp.features.filletFeatures.add(fi)
    # 4. shell: remove top face
    top = max(body.faces, key=lambda f: f.centroid.z)
    faces = adsk.core.ObjectCollection.create(); faces.add(top)
    si = comp.features.shellFeatures.createInput(faces, False)
    si.insideThickness = V("wall")
    comp.features.shellFeatures.add(si)
    # 5. boss on floor + rectangular pattern
    floor_z = 0.2  # cm, = wall
    pl_in = comp.constructionPlanes.createInput()
    pl_in.setByOffset(comp.xYConstructionPlane, V("wall"))
    pl = comp.constructionPlanes.add(pl_in)
    sk2 = comp.sketches.add(pl)
    c = sk2.sketchCurves.sketchCircles.addByCenterRadius(P(1.5, 1.5, 0), 0.3)
    sk2.sketchDimensions.addDiameterDimension(c, P(2, 2, 0)).parameter.expression = "boss_d"
    boss = comp.features.extrudeFeatures.addSimple(sk2.profiles.item(0), V("8 mm"),
        adsk.fusion.FeatureOperations.JoinFeatureOperation)
    ents = adsk.core.ObjectCollection.create(); ents.add(boss)
    pi = comp.features.rectangularPatternFeatures.createInput(ents, comp.xConstructionAxis,
        V("3"), V("pitch"), adsk.fusion.PatternDistanceType.SpacingPatternDistanceType)
    pi.setDirectionTwo(comp.yConstructionAxis, V("2"), V("pitch"))
    comp.features.rectangularPatternFeatures.add(pi)
    # 6. simple hole through a boss (hole feature at a sketch point)
    sk3 = comp.sketches.add(pl)
    pt = sk3.sketchPoints.add(P(1.5, 1.5, 0))
    hi = comp.features.holeFeatures.createSimpleInput(V("2.5 mm"))
    hi.setPositionBySketchPoint(pt)
    hi.setDistanceExtent(V("8 mm"))
    hi.isDefaultDirection = False
    comp.features.holeFeatures.add(hi)
    # 7. material + appearance
    lib = app.materialLibraries.itemByName("Fusion Material Library")
    mat = lib.materials.itemByName("ABS Plastic") if lib else None
    if mat: comp.bRepBodies.item(0).material = mat
    # 8. mirror copy of the component's body across YZ... just report
    print("bodies:", comp.bRepBodies.count, "features:", design.timeline.count,
          "material:", comp.bRepBodies.item(0).material.name)
    # 9. STEP import round-trip into a new component
    im = app.importManager
    step = os.path.expanduser('~/path/to/board.step')
    opts = im.createSTEPImportOptions(step)
    im.importToTarget(opts, root)
    print("occurrences after import:", [o.name for o in root.occurrences])
