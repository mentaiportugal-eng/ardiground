"""Builds model.glb for the Omron B3F-1025, a 6 x 6 mm through-hole tactile switch (5 mm tall).

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

Dimensions come from the "Dimensions" page of Omron's B3F datasheet (6 x 6 mm models, Standard
Flat Plunger Type without ground terminal; B3F-1025 is 5 +/-0.2 mm tall). The top plate's studs,
the body's feet and the exact bends of the legs are drawn from the seller's photo and are
estimates; hardware.json lists them.

Blender axes: Z up from the PCB surface (the origin is the middle of the switch, on the PCB).
The legs leave the body on the -X and +X sides. Units are millimetres here and metres in the GLB.
"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv
MM = 0.001

# ---- From Omron's datasheet drawing.
BODY = 6.0  # 6 +/-0.2 square
BODY_TOP = 3.4  # top of the body and plate, above the PCB
HEIGHT = 5.0  # top of the plunger, above the PCB (B3F-1025: 5 +/-0.2)
PLUNGER_D = 3.5
LEG_PITCH_Y = 4.5  # legs 4.5 apart along Y
LEG_IN = 6.5  # where the legs enter the PCB, 6.5 apart along X
LEG_OUT = 7.7  # widest point of the bent legs
LEG_DOWN = 3.5  # below the PCB surface
LEG_W = 0.7
LEG_T = 0.3

# ---- Estimated from the seller's photo.
PLATE_T = 0.3
FOOT_H = 0.3
STUD_D = 1.0
STUD_INSET = 0.85
SKIRT_D = 4.1
KINK_Z = 1.0  # height where each leg leaves the body

COLOURS = {
    "body": "#262628",
    "plate": "#9799a4",
    "stud": "#1b191e",
    "plunger": "#ce8996",
    "leg": "#d8d4c4",
}


def srgb(hex_colour: str) -> tuple[float, float, float, float]:
    def linear(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return (linear(r), linear(g), linear(b), 1.0)


def material(name: str, colour: str, roughness: float, metallic: float = 0.0):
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


def cylinder(name, x, y, d, z0, z1, mat, vertices=40):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=d / 2 * MM, depth=(z1 - z0) * MM)
    obj = bpy.context.active_object
    obj.name = name
    obj.location = (x * MM, y * MM, (z0 + z1) / 2 * MM)
    obj.data.materials.append(mat)
    return obj


def strip(name, points, y, mat):
    """A flat metal leg through points in the XZ plane, LEG_W wide (Y) and LEG_T thick."""
    parts = []
    for i, (a, b) in enumerate(zip(points, points[1:])):
        start, end = Vector((a[0], y, a[1])), Vector((b[0], y, b[1]))
        length = (end - start).length
        bpy.ops.mesh.primitive_cube_add(size=1)
        seg = bpy.context.active_object
        seg.name = f"{name}_{i}"
        seg.scale = ((length + LEG_T) * MM, LEG_W * MM, LEG_T * MM)
        seg.location = ((start + end) / 2) * MM
        seg.rotation_euler = (0, -math.atan2(end.z - start.z, end.x - start.x), 0)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        seg.data.materials.append(mat)
        parts.append(seg)
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]


def build() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = {
        "body": material("body", COLOURS["body"], 0.55),
        "plate": material("top_plate", COLOURS["plate"], 0.3, 1.0),
        "stud": material("studs", COLOURS["stud"], 0.5),
        "plunger": material("plunger", COLOURS["plunger"], 0.45),
        "leg": material("legs", COLOURS["leg"], 0.25, 1.0),
    }
    half = BODY / 2
    plate_z = BODY_TOP - PLATE_T

    # Body on four small feet, then the metal plate with the plunger's opening.
    box("body", -half, -half, FOOT_H, half, half, plate_z, m["body"])
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        box(f"foot_{i}", sx * half - (0.9 if sx > 0 else 0), sy * half - (0.9 if sy > 0 else 0), 0,
            sx * half + (0.9 if sx < 0 else 0), sy * half + (0.9 if sy < 0 else 0), FOOT_H, m["body"])
    plate = box("top_plate", -half + 0.05, -half + 0.05, plate_z, half - 0.05, half - 0.05, BODY_TOP, m["plate"])
    opening = cylinder("opening", 0, 0, SKIRT_D, plate_z - 1, BODY_TOP + 1, m["plate"])
    modifier = plate.modifiers.new("opening", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.object = opening
    bpy.context.view_layer.objects.active = plate
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.data.objects.remove(opening, do_unlink=True)

    # Studs holding the plate (photo), and the plunger with its skirt.
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=STUD_D / 2 * MM)
        stud = bpy.context.active_object
        stud.name = f"stud_{i}"
        stud.scale = (1, 1, 0.45)
        stud.location = (sx * (half - STUD_INSET) * MM, sy * (half - STUD_INSET) * MM, BODY_TOP * MM)
        stud.data.materials.append(m["stud"])
    cylinder("plunger_skirt", 0, 0, SKIRT_D - 0.15, plate_z, BODY_TOP + 0.1, m["plunger"])
    cylinder("plunger", 0, 0, PLUNGER_D, BODY_TOP, HEIGHT, m["plunger"])

    # Legs: out of the body's side, bent out to their widest point, then down through the PCB.
    for side in (-1, 1):
        for y in (-LEG_PITCH_Y / 2, LEG_PITCH_Y / 2):
            points = [
                (side * (half - 0.4), KINK_Z),
                (side * LEG_OUT / 2, KINK_Z),
                (side * LEG_OUT / 2, 0.3),
                (side * LEG_IN / 2, -0.6),
                (side * LEG_IN / 2, -LEG_DOWN),
            ]
            strip(f"leg_{'L' if side < 0 else 'R'}_{'front' if y < 0 else 'back'}", points, y, m["leg"])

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
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 900
    scene.render.resolution_y = 900
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.92, 0.92, 0.92, 1)
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1), rotation=(0.6, 0.3, 0.4))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    for name, location in {"perspective": (0.018, -0.022, 0.017), "side": (0, -0.035, 0.0005)}.items():
        bpy.ops.object.camera_add(location=location)
        camera = bpy.context.active_object
        camera.data.clip_start = 0.001
        target = Vector((0, 0, 0.0008))
        camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.lens = 60
        scene.camera = camera
        scene.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


build()
