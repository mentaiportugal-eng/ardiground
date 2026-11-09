"""Write hardware.json from the object inventory that generate_model.py records.

hardware.json describes this model file. It is not a second hardware database: `catalogue_slug`
points at the canonical record, which stays the source of truth for specifications and pins.
"""
import json
import os

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRD = "https://www.arduino.cc/en/uploads/Main/arduino_Uno_Rev3-02-TH.zip"
STORE = "https://store.arduino.cc/products/arduino-uno-rev3"
inventory = json.load(open(os.path.join(HERE, "source", "inventory.json"), encoding="utf-8"))

metadata = {
    "schema": "ardiground.hardware-model/1",
    "catalogue_slug": "arduino-uno-r3",
    "product_name": "Arduino Uno Rev3",
    "manufacturer": "Arduino",
    "model": "A000066",
    "revision": "Rev3; the store photo's underside reads UNO TH Rev3e, the board file is Rev3-02",
    "units": "metres in model.glb (root node scale 0.001 over millimetres); millimetres in this file",
    "coordinate_system": {
        "millimetre_origin": "Corner of the official Arduino board file: x along the long edge, y across it",
        "model_origin": "Middle of the PCB outline, on the underside of the PCB",
        "gltf_axes": "+X board x; +Z is -board y; +Y up",
    },
    "physical_dimensions_mm": {
        "pcb_length": {"value": 68.58, "status": "verified", "source": "official_board_file"},
        "pcb_width": {"value": 53.34, "status": "verified", "source": "official_board_file"},
        "pcb_thickness": {
            "value": 1.6, "status": "estimated",
            "note": "Standard PCB thickness; not stated in the board file",
        },
        "mounting_holes": {
            "positions": [[66.04, 35.56], [66.04, 7.62], [15.24, 50.8], [13.97, 2.54]],
            "diameter": 3.2, "status": "verified",
            "source": "official_board_file, confirmed by the KiCad footprint already in the catalogue",
        },
        "header_pitch": {"value": 2.54, "status": "verified", "source": "official_board_file"},
        "female_header_height": {
            "value": 8.5, "status": "verified", "source": "official_board_file part value 8x1F-H8.5",
        },
    },
    "accuracy": [
        "Part positions, pads, tracks and vias come from the official Rev3-02 board file. The store's "
        "top and underside photos of a Rev3e board line up with it to within about a millimetre; "
        "small differences in routing between those revisions are possible.",
        "Printed text is placed from the store photos and reproduced only where it could be read.",
        "Heights and body sizes are estimates unless body_size_status says otherwise; no manufacturer "
        "3D file was compared.",
        "Left out because they vary by batch or are third-party logos: the ATMEL logo and date codes "
        "on the microcontroller, and the small certification marks on the underside. The RoHS, CE and "
        "FC marks are plain text, not the official symbols.",
    ],
    "assets": {
        "model": "model.glb", "blender_project": "model.blend", "generator": "generate_model.py",
        "texture_generator": "make_textures.py", "textures": "textures/", "renders": "renders/",
        "web_path": "models/hardware/arduino-uno-r3.glb",
    },
    "provenance": {
        "visual_reference": {
            "source": STORE,
            "note": (
                "The store's front and back product photos were viewed to place printed text and sample "
                "colours. They are not stored or redistributed here: their licence hasn't been reviewed."
            ),
        },
        "layout": {
            "file": "source/arduino_Uno_Rev3-02-TH.brd", "credit": "Arduino",
            "licence": "CC BY-SA 3.0 (reference design)", "source": BRD,
        },
        "trademark_note": (
            "The Arduino name and logo appear because they are printed on the real board. The official "
            "board file states that use of the Arduino name must follow Arduino's trademark policy, so "
            "review this before a commercial launch."
        ),
        "tools": {"blender": "5.1.2 (headless)", "pillow": "13.0.0", "skill": "reference-modeling"},
        "ai_generated_geometry": False,
    },
    "verification": {
        "status": "visually_compared_to_store_photos",
        "renders": ["renders/store_front.png", "renders/store_back.png"],
        "manufacturer_cad_compared": False,
    },
    "colour_references": {
        "note": "Sampled from the store photos",
        "soldermask_teal": "#018f8b", "usb_shell": "#d2cdca", "header_plastic": "#151513",
        "reset_switch": "#c8cfd3", "reset_cap": "#dbdbd4", "crystal": "#dad5d2",
    },
    "materials": inventory["materials"],
    "components": inventory["objects"],
}

with open(os.path.join(HERE, "hardware.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump(metadata, f, indent=2)
print("components", len(metadata["components"]))
