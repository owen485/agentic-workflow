import adsk.core, adsk.fusion
def run(_context: str):
    app = adsk.core.Application.get()
    design = adsk.fusion.Design.cast(app.activeProduct)
    root = design.rootComponent
    up = design.userParameters
    for name, expr, note in [("length", "60 mm", "plate X"), ("width", "40 mm", "plate Y"),
                             ("thick", "5 mm", "plate Z"), ("hole_d", "8 mm", "centre hole")]:
        up.add(name, adsk.core.ValueInput.createByString(expr), "mm", note)
    sk = root.sketches.add(root.xYConstructionPlane)
    rect = sk.sketchCurves.sketchLines.addCenterPointRectangle(
        adsk.core.Point3D.create(0, 0, 0), adsk.core.Point3D.create(3, 2, 0))
    d = sk.sketchDimensions
    d.addDistanceDimension(rect[0].startSketchPoint, rect[0].endSketchPoint,
        adsk.fusion.DimensionOrientations.HorizontalDimensionOrientation,
        adsk.core.Point3D.create(0, 3, 0)).parameter.expression = "length"
    d.addDistanceDimension(rect[1].startSketchPoint, rect[1].endSketchPoint,
        adsk.fusion.DimensionOrientations.VerticalDimensionOrientation,
        adsk.core.Point3D.create(4, 0, 0)).parameter.expression = "width"
    c = sk.sketchCurves.sketchCircles.addByCenterRadius(adsk.core.Point3D.create(0, 0, 0), 0.4)
    d.addDiameterDimension(c, adsk.core.Point3D.create(1, 1, 0)).parameter.expression = "hole_d"
    prof = max(sk.profiles, key=lambda p: p.areaProperties().area)
    ext = root.features.extrudeFeatures.addSimple(prof,
        adsk.core.ValueInput.createByString("thick"),
        adsk.fusion.FeatureOperations.NewBodyFeatureOperation)
    ext.bodies.item(0).name = "Plate"
    print("ok", ext.bodies.item(0).name)
