"""Builds model.glb for the Hi-Link B0524S-1WR3, a 1 W isolated DC-DC converter in a 4-pin SIP.

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

Sizes come from the package drawing in Hi-Link's B_S-1WR3 datasheet (version 2021-4): body
11.50 x 6.0 x 10.0 mm, four pins at 2.54 mm with pin 1 at 1.94 mm from the end, pins 4.10 mm
long, 0.90 mm from the printed face. The pin cross-section isn't given and is estimated from the
seller's photo, as is the potting recess on the pin side. The maker's logo isn't modelled; the
printed part number is.

Blender axes: the module stands on the PCB with its pins down. X runs along the pin row (pin 1 at
-X), the printed face looks towards -Y, Z is up. The origin is the middle of the body's pin side,
on the PCB. Units are millimetres here and metres in the GLB.
"""

import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv
MM = 0.001

# ---- From Hi-Link's datasheet.
LENGTH = 11.50
WIDTH = 6.00
HEIGHT = 10.00
PITCH = 2.54
PIN1_FROM_END = 1.94
PIN_LENGTH = 4.10
PIN_FROM_FACE = 0.90

# ---- Estimated from the seller's photo.
PIN_W = 0.50
PIN_T = 0.25
RECESS_DEPTH = 0.4

COLOURS = {"case": "#1c1c1e", "pin": "#c9cbcc", "print": "#9a9ca2"}


def srgb(hex_colour: str) -> tuple[float, float, float, float]:
    def linear(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return (linear(r), linear(g), linear(b), 1.0)


def material(name, colour, roughness, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(colour)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def box(name, x0, y0, z0, x1, y1, z1, mat):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = ((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
    obj.location = ((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def text(name, body, x, z, size, mat):
    """Printed text on the face at -Y, reading left to right."""
    bpy.ops.object.text_add(location=(x * MM, (-WIDTH / 2 - 0.005) * MM, z * MM), rotation=(1.5708, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    obj.data.body = body
    obj.data.size = size * MM
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    obj.data.extrude = 0.005 * MM
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


def build() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = {
        "case": material("case", COLOURS["case"], 0.6),
        "pin": material("pins", COLOURS["pin"], 0.25, 1.0),
        "print": material("print", COLOURS["print"], 0.7),
    }
    hx, hy = LENGTH / 2, WIDTH / 2
    # The case, with the shallow potting recess on its pin side (photo).
    box("case", -hx, -hy, RECESS_DEPTH, hx, hy, HEIGHT, m["case"])
    box("case_rim_front", -hx, -hy, 0, hx, -hy + 0.5, RECESS_DEPTH, m["case"])
    box("case_rim_back", -hx, hy - 0.5, 0, hx, hy, RECESS_DEPTH, m["case"])
    box("case_rim_left", -hx, -hy, 0, -hx + 0.5, hy, RECESS_DEPTH, m["case"])
    box("case_rim_right", hx - 0.5, -hy, 0, hx, hy, RECESS_DEPTH, m["case"])

    pin_y = -hy + PIN_FROM_FACE
    for i in range(4):
        x = -hx + PIN1_FROM_END + i * PITCH
        box(f"pin_{i + 1}", x - PIN_W / 2, pin_y - PIN_T / 2, -PIN_LENGTH, x + PIN_W / 2, pin_y + PIN_T / 2,
            RECESS_DEPTH + 0.2, m["pin"])

    text("print_model", "B0524S-1WR3", 0, HEIGHT * 0.56, 1.25, m["print"])
    text("print_rohs", "• RoHS", -hx + 2.4, HEIGHT * 0.2, 0.95, m["print"])

    for obj in bpy.context.scene.objects:
        obj.select_set(obj.type == "MESH")
    bpy.ops.export_scene.gltf(
        filepath=str(HERE / "model.glb"), export_format="GLB", use_selection=True, export_apply=True, export_yup=True
    )
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE / "model.blend"))
    triangles = sum(
        len(p.vertices) - 2 for o in bpy.context.scene.objects if o.type == "MESH" for p in o.data.polygons
    )
    print(f"MODEL parts={sum(1 for o in bpy.context.scene.objects if o.type == 'MESH')} triangles={triangles}")
    if not NO_RENDER:
        render()


def render() -> None:
    from mathutils import Vector

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 900
    scene.render.resolution_y = 900
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.92, 0.92, 0.92, 1)
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1), rotation=(0.9, 0.2, -0.5))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    for name, location in {"perspective": (0.022, -0.04, 0.026), "front": (0, -0.06, 0.003)}.items():
        bpy.ops.object.camera_add(location=location)
        camera = bpy.context.active_object
        camera.data.clip_start = 0.001
        target = Vector((0, 0, 0.003))
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.lens = 60
        scene.camera = camera
        scene.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


build()
