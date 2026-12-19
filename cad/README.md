# PackPilot-Teach CAD and mechanical files

All dimensions are in millimetres.

| Path | Contents | Open with |
|---|---|---|
| [`fusion360/PackPilotTeach_Assembly.f3z`](fusion360/PackPilotTeach_Assembly.f3z) | Editable Fusion 360 archive of the machine assembly (base and side plates, hopper and feed throat, wheel coupler, slider, support plates and the 28BYJ-48 motor model) | Autodesk Fusion 360: *File → Open → Open from my computer* |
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
