"""Builds model.glb for the NodeMCU V3 (LoLin, ESP-12E, CH340) sold by Mauser as 096-6784.

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

No maker publishes a drawing of this board, so every size here is an estimate from the seller's
photo, anchored on what the photo shows for certain: two rows of 15 header pins on the usual
2.54 mm pitch. The printed pin labels are copied from the photo. hardware.json lists the
estimates.

Blender axes: X along the board (USB at -X, antenna at +X), Y across it (the VIN...A0 row at +Y),
Z up. The origin is the middle of the PCB's underside. Units are millimetres here and metres in
the GLB.
"""

import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv
MM = 0.001

PITCH = 2.54
# ---- Estimated from the seller's photo.
LENGTH, WIDTH, PCB_T = 57.0, 31.0, 1.6
ROW_Y = 13.97  # rows 11 pitches apart
ROW_X0 = 2.0  # header centre, towards the antenna end
HOLE_D, HOLE_INSET = 3.0, 2.5
TOP_ROW = ["VIN", "G", "RST", "EN", "3V", "G", "SK", "SO", "SC", "S1", "S2", "S3", "VU", "G", "A0"]
BOTTOM_ROW = ["3V", "G", "TX", "RX", "D8", "D7", "D6", "D5", "G", "3V", "D4", "D3", "D2", "D1", "D0"]

COLOURS = {
    "pcb": "#141414",
    "silk": "#eceeef",
    "gold": "#d4b45c",
    "plastic": "#1b1b1b",
    "can": "#b9b2a3",
    "chip": "#202022",
    "usb": "#c4c6c8",
    "module": "#16181a",
    "button": "#2a2a2c",
    "cap": "#3a3a3c",
}


def srgb(hex_colour):
    def linear(c):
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


def box(name, cx, cy, z0, sx, sy, sz, mat):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (sx * MM, sy * MM, sz * MM)
    obj.location = (cx * MM, cy * MM, (z0 + sz / 2) * MM)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def cylinder(name, x, y, d, z0, z1, mat, vertices=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=d / 2 * MM, depth=(z1 - z0) * MM)
    obj = bpy.context.active_object
    obj.name = name
    obj.location = (x * MM, y * MM, (z0 + z1) / 2 * MM)
    obj.data.materials.append(mat)
    return obj


def cut(target, cutter):
    modifier = target.modifiers.new("cut", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def label(text, x, y, size, mat, rotation=0.0):
    bpy.ops.object.text_add(location=(x * MM, y * MM, (PCB_T + 0.02) * MM), rotation=(0, 0, rotation))
    obj = bpy.context.active_object
    obj.name = f"silk_{text}"
    obj.data.body = text
    obj.data.size = size * MM
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    obj.data.extrude = 0.005 * MM
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = {k: material(k, c, 0.5) for k, c in COLOURS.items()}
    for k in ("gold", "can", "usb"):
        m[k] = material(k + "_metal", COLOURS[k], 0.3, 1.0)

    hx, hy = LENGTH / 2, WIDTH / 2
    pcb = box("pcb", 0, 0, 0, LENGTH, WIDTH, PCB_T, m["pcb"])
    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        x, y = sx * (hx - HOLE_INSET), sy * (hy - HOLE_INSET)
        cut(pcb, cylinder(f"hole_{i}", x, y, HOLE_D, -1, PCB_T + 1, m["pcb"]))
        ring = cylinder(f"ring_{i}", x, y, HOLE_D + 1.4, PCB_T, PCB_T + 0.04, m["usb"])
        cut(ring, cylinder(f"ring_cut_{i}", x, y, HOLE_D, PCB_T - 1, PCB_T + 1, m["usb"]))

    # Headers: pins down through a plastic strip under the board, labels beside each row.
    for row, y, label_y in ((TOP_ROW, ROW_Y, ROW_Y - 2.4), (BOTTOM_ROW, -ROW_Y, -ROW_Y + 2.4)):
        x0 = ROW_X0 - (len(row) - 1) / 2 * PITCH
        box(f"header_{'top' if y > 0 else 'bottom'}", ROW_X0, y, -2.5, len(row) * PITCH, PITCH, 2.5, m["plastic"])
        for i, name in enumerate(row):
            x = x0 + i * PITCH
            cylinder(f"pad_{name}_{i}", x, y, 1.7, PCB_T, PCB_T + 0.05, m["gold"], 20)
            box(f"pin_{name}_{i}", x, y, -8.5, 0.64, 0.64, PCB_T + 9.3, m["gold"])
            label(name, x, label_y, 0.9, m["silk"], 1.5708)

    # ESP-12E module at the antenna end, its shield can, and the PCB antenna beyond it.
    box("esp12e", hx - 12.5, 0, PCB_T, 24.0, 16.0, 0.8, m["module"])
    box("shield_can", hx - 16.5, 0, PCB_T + 0.8, 15.0, 12.0, 2.4, m["can"])
    for i in range(5):
        box(f"antenna_{i}", hx - 4.2, -6 + i * 3, PCB_T + 0.8, 0.5, 2.6, 0.03, m["gold"])

    # USB, USB-serial chip, regulator, buttons and two capacitors.
    box("micro_usb", -hx + 2.4, 0, PCB_T, 5.6, 7.6, 2.8, m["usb"])
    box("ch340", -12.0, 5.0, PCB_T, 10.0, 4.0, 1.6, m["chip"])
    box("regulator", -11.0, -5.5, PCB_T, 6.5, 3.5, 1.6, m["chip"])
    box("regulator_tab", -11.0, -8.0, PCB_T, 3.0, 1.6, 0.4, m["usb"])
    for i, y in enumerate((9.0, -9.0)):
        box(f"button_{i}", -hx + 4.5, y, PCB_T, 3.4, 4.2, 1.6, m["button"])
        cylinder(f"button_cap_{i}", -hx + 4.5, y, 1.8, PCB_T + 1.6, PCB_T + 2.1, m["cap"])
    for i, (x, y) in enumerate(((-3.0, 3.5), (-1.0, -3.0))):
        box(f"capacitor_{i}", x, y, PCB_T, 3.4, 1.8, 1.4, material(f"tantalum_{i}", "#e3a82e", 0.6))
    label("LoLin", -hx + 9.0, 0, 2.2, m["silk"], 1.5708)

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


def render():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1000
    scene.render.resolution_y = 800
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.92, 0.92, 0.92, 1)
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1), rotation=(0.6, 0.2, -0.4))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    for name, location in {"perspective": (-0.03, -0.075, 0.06), "top": (0, 0, 0.12)}.items():
        bpy.ops.object.camera_add(location=location)
        camera = bpy.context.active_object
        camera.data.clip_start = 0.001
        if name == "top":
            camera.data.type = "ORTHO"
            camera.data.ortho_scale = 0.066
            camera.rotation_euler = (0, 0, 0)
        else:
            camera.rotation_euler = (Vector((0, 0, 0)) - camera.location).to_track_quat("-Z", "Y").to_euler()
            camera.data.lens = 50
        scene.camera = camera
        scene.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


build()
