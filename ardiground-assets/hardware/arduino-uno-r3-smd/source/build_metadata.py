"""Write hardware.json from the object inventory that generate_model.py records.

hardware.json describes this model file. It is not a second hardware database: `catalogue_slug`
points at the canonical record, which stays the source of truth for specifications and pins.
"""
import json
import os

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRD = "https://www.arduino.cc/en/uploads/Main/arduino_Uno_Rev3-02-TH.zip"
inventory = json.load(open(os.path.join(HERE, "source", "inventory.json"), encoding="utf-8"))

metadata = {
    "schema": "ardiground.hardware-model/1",
    "catalogue_slug": None,
    "product_name": "Arduino Uno R3 (SMD edition)",
    "manufacturer": "Arduino",
    "model": "Arduino Uno SMD",
    "revision": "R3 layout; the exact SMD board revision is not printed legibly in the reference",
    "catalogue_status": (
        "Not linked to a catalogue record yet. The matching record is arduino-uno-rev3-smd "
        "(A000073, imported from Arduino's documentation). arduino-uno-r3 is A000066, the "
        "through-hole board, and uses the model in ../arduino-uno-r3. The photo on that record "
        "does show this SMD edition."
    ),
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
        "Positions of parts come from the official through-hole Rev3 board file. The photo shows they "
        "also hold for the SMD edition, except the microcontroller and one fiducial.",
        "The SMD edition's own board file could not be retrieved, so the ATmega328P position, its "
        "5 x 5 mm package size and fiducial FD2 are measured from the photo (about +/-1 mm) and are "
        "estimates. Its package type could not be read from the photo.",
        "Copper tracks and vias on the texture are from the through-hole layout, without the tracks "
        "around the DIP socket; those near the microcontroller differ from the real SMD board.",
        "Heights and body sizes are estimates unless body_size_status says otherwise.",
        "The underside is not visible in the reference. It is inferred from the official board file.",
        "Markings that are unreadable in the reference are left out: chip markings, the crystal, "
        "the fuse, the regulator and the capacitor maker's text.",
    ],
    "assets": {
        "model": "model.glb", "blender_project": "model.blend", "generator": "generate_model.py",
        "texture_generator": "make_textures.py", "textures": "textures/", "reference": "reference.png",
        "renders": "renders/",
        "web_path": None,
    },
    "provenance": {
        "reference_image": {
            "file": "reference.png",
            "note": "Lossless PNG conversion of the catalogue photo (a 500 x 500 JPEG)",
            "credit": "SparkFun Electronics", "licence": "CC BY 2.0",
            "source": "https://commons.wikimedia.org/wiki/File:Arduino_Uno_-_R3.jpg",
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
        "status": "visually_compared_to_reference",
        "reference_camera": "source/reference_camera.json, solved from known board points",
        "comparison": "renders/comparison.png and renders/overlay.png",
        "manufacturer_cad_compared": False,
    },
    "colour_references": {
        "soldermask_blue": {"photo_median_srgb": [12, 80, 127], "render_srgb": [28, 82, 128]},
        "silkscreen": "#e3e4e6", "usb_shell": "#979388", "usb_label": "#2d2b27",
        "header_plastic": "#3c3e3d", "ic_package": "#32332d", "dc_jack": "#2c2c28",
        "capacitor_top": "#b3b0a9",
    },
    "materials": inventory["materials"],
    "components": inventory["objects"],
}

with open(os.path.join(HERE, "hardware.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump(metadata, f, indent=2)
print("components", len(metadata["components"]))
