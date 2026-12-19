# PackPilot-Teach PCB and wiring

Schematic, wiring and PCB manufacturing files of the machine controller board,
**`PackPilot_Carrier_V1`**.

| File | Contents |
|---|---|
| [`PackPilotTeach_Wiring_Schematic.pdf`](PackPilotTeach_Wiring_Schematic.pdf) | Wiring schematic, pin-to-pin connection table and power budget |
| [`PackPilotTeach_Dual_Controller_Architecture.png`](PackPilotTeach_Dual_Controller_Architecture.png) | Block diagram: machine controller and the separate Co-Pilot Pod controller |
| [`gerber/`](gerber/) | PCB manufacturing files (Gerber layers, drill files, pin and net list) |
| [`PackPilot_Carrier_V1_Gerber.zip`](PackPilot_Carrier_V1_Gerber.zip) | The same manufacturing files in one zip, ready to upload to a PCB manufacturer |

## Board

| | |
|---|---|
| Name | `PackPilot_Carrier_V1` |
| Layers | 2 (top and bottom copper), FR4 |
| Size | 75 × 65 mm (board outline in `Gerber_BoardOutlineLayer.GKO`) |
| Design tool | EasyEDA Pro (Gerbers generated 2026-12-17) |
| Parts | H2 and H3 sockets for the PCBCupid GLYPH C3, headers H4–H14, R1–R3 (2.2 kΩ), C1 (220 µF 50 V) |

## Manufacturing files (`gerber/`)

| File | Layer |
|---|---|
| `Gerber_TopLayer.GTL` | Top copper |
| `Gerber_BottomLayer.GBL` | Bottom copper |
| `Gerber_TopSolderMaskLayer.GTS` | Top solder mask |
| `Gerber_BottomSolderMaskLayer.GBS` | Bottom solder mask |
| `Gerber_TopSilkscreenLayer.GTO` | Top silkscreen |
| `Gerber_BottomSilkscreenLayer.GBO` | Bottom silkscreen |
| `Gerber_BoardOutlineLayer.GKO` | Board outline |
| `Gerber_DrillDrawingLayer.GDD` | Drill drawing |
| `Gerber_DocumentLayer.GDL` | Documentation layer |
| `Drill_PTH_Through.DRL` | Plated through-hole drill file |
| `Drill_PTH_Through_Via.DRL` | Plated via drill file |
| `FlyingProbeTesting.json` | Component positions and the pin / net list, used for electrical testing |
| `How-to-order-PCB.txt` | Link to the EasyEDA ordering guide |

To order the board, upload `PackPilot_Carrier_V1_Gerber.zip` to a PCB
manufacturer and choose 2 layers, 1.6 mm FR4 and 1 oz copper.

The header pin-out and the board photographs are in
[`../README.md`](../README.md#header-map-machine-controller).
