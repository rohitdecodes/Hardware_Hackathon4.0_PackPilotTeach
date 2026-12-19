"""PackPilot-Teach (#09) — Native Autodesk Fusion 360 Parametric 3D Model Generator.

HOW TO USE (Creates editable native .f3d model in 10 seconds):
1. Open Autodesk Fusion 360 -> New Design.
2. Go to Utilities -> Scripts and Add-Ins (Shift+S).
3. Click the '+' icon next to 'My Scripts' -> select the folder containing this script.
4. Select 'packpilot_fusion360_generator' and click 'Run'.
5. Save as File -> Export -> .f3d (Fusion 360 Archive).

Note: Fusion 360 API uses centimeters internally (1 cm = 10 mm).
"""

import adsk.core
import adsk.fusion
import math
import traceback


def mm(val):
    return val / 10.0


def run(context):
    ui = None
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        design = adsk.fusion.Design.cast(app.activeProduct)
        root = design.rootComponent
        xy = root.xYConstructionPlane

        def add_comp(name):
            occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
            comp = occ.component
            comp.name = name
            return comp

        def extrude_all(comp, sketch, height_mm, z_offset_mm=0.0):
            profs = adsk.core.ObjectCollection.create()
            for i in range(sketch.profiles.count):
                profs.add(sketch.profiles.item(i))
            ext_in = comp.features.extrudeFeatures.createInput(
                profs, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
            )
            ext_in.setDistanceExtent(False, adsk.core.ValueInput.createByReal(mm(height_mm)))
            if z_offset_mm != 0.0:
                ext_in.startExtent = adsk.fusion.OffsetStartDefinition.create(
                    adsk.core.ValueInput.createByReal(mm(z_offset_mm))
                )
            return comp.features.extrudeFeatures.add(ext_in)

        # 1. Part 6: Base Electronics Box (160x160x55 mm)
        c_box = add_comp("Part6_Base_Electronics_Box")
        sk = c_box.sketches.add(xy)
        sk.sketchCurves.sketchLines.addTwoPointRectangle(
            adsk.core.Point3D.create(0, 0, 0),
            adsk.core.Point3D.create(mm(160), mm(160), 0),
        )
        extrude_all(c_box, sk, 55.0, 0.0)

        # 2. Part 2: Matte-Black Base Deck Plate (160x160x3.5 mm at Z=55mm)
        c_deck = add_comp("Part2_Base_Deck_Plate")
        sk = c_deck.sketches.add(xy)
        sk.sketchCurves.sketchLines.addTwoPointRectangle(
            adsk.core.Point3D.create(0, 0, 0),
            adsk.core.Point3D.create(mm(160), mm(160), 0),
        )
        # Drop Window 12x12mm at R=40mm (-45 deg)
        dx = 80.0 + 40.0 * math.cos(math.radians(-45))
        dy = 80.0 + 40.0 * math.sin(math.radians(-45))
        sk.sketchCurves.sketchLines.addTwoPointRectangle(
            adsk.core.Point3D.create(mm(dx - 6), mm(dy - 6), 0),
            adsk.core.Point3D.create(mm(dx + 6), mm(dy + 6), 0),
        )
        # Extrude outer profile only (largest area)
        best_prof = max(
            [sk.profiles.item(i) for i in range(sk.profiles.count)],
            key=lambda p: p.areaProperties().area,
        )
        ext_in = c_deck.features.extrudeFeatures.createInput(
            best_prof, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
        )
        ext_in.setDistanceExtent(False, adsk.core.ValueInput.createByReal(mm(3.5)))
        ext_in.startExtent = adsk.fusion.OffsetStartDefinition.create(
            adsk.core.ValueInput.createByReal(mm(55.0))
        )
        c_deck.features.extrudeFeatures.add(ext_in)

        # 3. Part 1: 8-Pocket Indexing Wheel (M3: OD 106mm, 8x Ø7.0mm on PCD 80mm, at Z=58.9mm)
        c_wheel = add_comp("Part1_8Pocket_Wheel_M3")
        sk = c_wheel.sketches.add(xy)
        sk.sketchCurves.sketchCircles.addByCenterRadius(
            adsk.core.Point3D.create(mm(80), mm(80), 0), mm(53.0)
        )
        sk.sketchCurves.sketchCircles.addByCenterRadius(
            adsk.core.Point3D.create(mm(80), mm(80), 0), mm(4.0)
        )
        for k in range(8):
            a = math.radians(k * 45.0)
            sk.sketchCurves.sketchCircles.addByCenterRadius(
                adsk.core.Point3D.create(mm(80 + 40 * math.cos(a)), mm(80 + 40 * math.sin(a)), 0),
                mm(3.5),
            )
        for k in range(4):
            a = math.radians(k * 90.0)
            sk.sketchCurves.sketchCircles.addByCenterRadius(
                adsk.core.Point3D.create(mm(80 + 10 * math.cos(a)), mm(80 + 10 * math.sin(a)), 0),
                mm(1.6),
            )
        wheel_prof = max(
            [sk.profiles.item(i) for i in range(sk.profiles.count)],
            key=lambda p: p.areaProperties().area,
        )
        ext_in = c_wheel.features.extrudeFeatures.createInput(
            wheel_prof, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
        )
        ext_in.setDistanceExtent(False, adsk.core.ValueInput.createByReal(mm(3.0)))
        ext_in.startExtent = adsk.fusion.OffsetStartDefinition.create(
            adsk.core.ValueInput.createByReal(mm(58.9))
        )
        c_wheel.features.extrudeFeatures.add(ext_in)

        # 4. Part 7: Top Clear Acrylic Viewing Frame (160x160mm, 115x115 cutout, at Z=88.5mm)
        c_top = add_comp("Part7_Top_Acrylic_Frame")
        sk = c_top.sketches.add(xy)
        sk.sketchCurves.sketchLines.addTwoPointRectangle(
            adsk.core.Point3D.create(0, 0, 0),
            adsk.core.Point3D.create(mm(160), mm(160), 0),
        )
        sk.sketchCurves.sketchLines.addTwoPointRectangle(
            adsk.core.Point3D.create(mm(22.5), mm(22.5), 0),
            adsk.core.Point3D.create(mm(137.5), mm(137.5), 0),
        )
        frame_prof = max(
            [sk.profiles.item(i) for i in range(sk.profiles.count)],
            key=lambda p: p.areaProperties().area,
        )
        ext_in = c_top.features.extrudeFeatures.createInput(
            frame_prof, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
        )
        ext_in.setDistanceExtent(False, adsk.core.ValueInput.createByReal(mm(3.0)))
        ext_in.startExtent = adsk.fusion.OffsetStartDefinition.create(
            adsk.core.ValueInput.createByReal(mm(88.5))
        )
        c_top.features.extrudeFeatures.add(ext_in)

        ui.messageBox("PackPilot-Teach (#09) Parametric Components Created! Now Save As .f3d.")
    except Exception:
        if ui:
            ui.messageBox("Failed:\n" + traceback.format_exc())
