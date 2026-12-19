# PackPilot-Teach CAD and mechanical files

All dimensions are in millimetres.

| Path | Contents | Open with |
|---|---|---|
| [`fusion360/PackPilotTeach_Assembly.f3z`](fusion360/PackPilotTeach_Assembly.f3z) | Editable Fusion 360 archive of the machine assembly (base and side plates, hopper and feed throat, wheel coupler, slider, support plates and the 28BYJ-48 motor model) | Autodesk Fusion 360: *File → Open → Open from my computer* |
| [`step/`](step/) | STEP exports of the Fusion 360 parts (see the list below) | FreeCAD, SolidWorks, Onshape, Fusion 360 or any STEP viewer |
| [`drawings/PackPilotTeach_Design_Drawings.pdf`](drawings/PackPilotTeach_Design_Drawings.pdf) | Parametric design drawings: indexing wheel, base deck, motor hub, hopper and scraper, Y-chute with diverter flap, enclosure stack and assembly order | Any PDF viewer |
| [`stl/`](stl/) | Parametric reference models of the main parts and the full assembly (binary STL) | Any slicer or mesh viewer, or Fusion 360 *Insert → Insert Mesh* |
| [`dxf/`](dxf/) | 2D laser-cutting outlines for 3 mm acrylic: indexing wheels (M3 and M4 pockets), top frame and a pocket-tolerance test strip | Laser-cutting software, any DXF viewer |
| [`scripts/packpilot_fusion360_generator.py`](scripts/packpilot_fusion360_generator.py) | Fusion 360 script that rebuilds the parametric reference parts as editable components | Fusion 360: *Utilities → Scripts and Add-Ins* |
| [`screenshots/`](screenshots/) | Screenshots of the Fusion 360 model | Image viewer |

| Fusion 360 assembly | Y-chute and diverter servo | Indexing wheel |
|---|---|---|
| ![Fusion 360 machine assembly](screenshots/fusion360_assembly.jpg) | ![Fusion 360 Y-chute with diverter servo](screenshots/fusion360_y_chute_diverter.png) | ![Fusion 360 8-pocket indexing wheel](screenshots/fusion360_indexing_wheel.jpg) |

The STL, DXF and generator-script files are parametric references derived
from the design drawings. The Fusion 360 archive is the editable assembly
model.

## STEP parts

Each file is one part exported from the Fusion 360 model (AP214, millimetres).
The file names are the component names in the Fusion 360 design, with spaces
replaced by underscores.

| File | File | File |
|---|---|---|
| [`Base_plate.step`](step/Base_plate.step) | [`Side_plate.step`](step/Side_plate.step) | [`Supprt_plate.step`](step/Supprt_plate.step) |
| [`urpper_plate.step`](step/urpper_plate.step) | [`plate.step`](step/plate.step) | [`Hopper_plate.step`](step/Hopper_plate.step) |
| [`PackPilot_Part04_Manual_Slide_Gate.step`](step/PackPilot_Part04_Manual_Slide_Gate.step) | [`POCKET_COLLECTOR.step`](step/POCKET_COLLECTOR.step) | [`Coupler.step`](step/Coupler.step) |
| [`Slider.step`](step/Slider.step) | [`L_shape.step`](step/L_shape.step) | [`cover.step`](step/cover.step) |
| [`led_cover.step`](step/led_cover.step) | [`P1.step`](step/P1.step) | [`P2.step`](step/P2.step) |
| [`11.step`](step/11.step) | [`123.step`](step/123.step) | [`Untitled.step`](step/Untitled.step) |
| [`Untitled_Copy.step`](step/Untitled_Copy.step) | | |
