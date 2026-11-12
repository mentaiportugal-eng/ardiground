"""Builds model.glb for Espressif's ESP32-DevKitC V4 with the ESP32-WROOM-32E module.

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

Outline, header positions, the module's place and the parts' footprints come from Espressif's
dimension drawing (esp32_devkitc_v4_dimensions.pdf): board 27.94 x 48.26 mm, two rows of 19 pins
25.40 mm apart on a 2.54 mm pitch, the last pin 1.29 mm from the USB edge, and the 18.00 mm wide
module overhanging the other edge by 6.04 mm. The drawing gives no heights, so every height is
an estimate (hardware.json lists them). The printed pin labels are the drawing's.

Blender axes: X across the board (the 3V3...5V row at -X), Y along it (the antenna at +Y, USB at
-Y), Z up. The origin is the middle of the board outline, at the tips of the header pins, so the
board stands on its pins as it would in a breadboard. Units are millimetres here and metres in
the GLB.
"""

import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv
MM = 0.001

# ---- From Espressif's dimension drawing.
WIDTH, LENGTH = 27.94, 48.26
ROW_X = 25.40 / 2
PITCH = 2.54
LAST_PIN_FROM_EDGE = 1.29
MODULE_W, MODULE_OVERHANG = 18.00, 6.04
MODULE_BOTTOM_FROM_TOP = 19.43  # where the module's pads end, read off the same drawing
LEFT = ["3V3", "EN", "VP", "VN", "34", "35", "32", "33", "25", "26", "27", "14", "12", "GND", "13", "D2", "D3", "CMD", "5V"]
RIGHT = ["GND", "23", "22", "TX", "RX", "21", "GND", "19", "18", "5", "17", "16", "4", "0", "2", "15", "D1", "D0", "CLK"]

# ---- Estimated (the drawing gives no heights).
PCB_T = 1.6
PIN_BELOW = 8.0  # header pin length below the board
STRIP_T = 2.5
PIN_ABOVE = 1.6
MODULE_PCB_T, CAN_H = 0.8, 2.3

COLOURS = {
    "pcb": "#16171a", "silk": "#eef0f1", "gold": "#cfae5a", "plastic": "#1b1b1b",
    "module": "#1e2124", "can": "#c4c7cb", "chip": "#202022", "usb": "#c9cbcd",
    "button": "#e8e8e6", "cap": "#2b2b2d", "antenna": "#c9a24e",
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


def box(name, x0, y0, z0, x1, y1, z1, mat):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = ((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
    obj.location = ((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def cylinder(name, x, y, d, z0, z1, mat, vertices=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=d / 2 * MM, depth=(z1 - z0) * MM)
    obj = bpy.context.active_object
    obj.name = name
    obj.location = (x * MM, y * MM, (z0 + z1) / 2 * MM)
    obj.data.materials.append(mat)
    return obj


def label(text, x, y, z, size, mat, rotation=1.5708):
    bpy.ops.object.text_add(location=(x * MM, y * MM, z * MM), rotation=(0, 0, rotation))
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
    for k in ("gold", "can", "usb", "antenna"):
        m[k] = material(k + "_metal", COLOURS[k], 0.3, 1.0)

    hx, hy = WIDTH / 2, LENGTH / 2
    pcb_z = PIN_BELOW
    top = pcb_z + PCB_T
    box("pcb", -hx, -hy, pcb_z, hx, hy, top, m["pcb"])

    # Headers: plastic strips under the board, pins through it, labels inside each row.
    first_y = -hy + LAST_PIN_FROM_EDGE + (len(LEFT) - 1) * PITCH
    for side, names in ((-1, LEFT), (1, RIGHT)):
        x = side * ROW_X
        box(f"header_{'left' if side < 0 else 'right'}", x - PITCH / 2, first_y - (len(names) - 0.5) * PITCH + PITCH,
            pcb_z - STRIP_T, x + PITCH / 2, first_y + PITCH / 2, pcb_z, m["plastic"])
        for i, name in enumerate(names):
            y = first_y - i * PITCH
            cylinder(f"pad_{side}_{i}", x, y, 1.7, top, top + 0.04, m["gold"], 16)
            box(f"pin_{side}_{i}", x - 0.32, y - 0.32, 0, x + 0.32, y + 0.32, top + PIN_ABOVE, m["gold"])
            label(name, x - side * 2.15, y, top + 0.02, 0.85, m["silk"], 0.0)

    # ESP32-WROOM-32E: its board, the shield can, and the antenna past the edge.
    module_top = hy + MODULE_OVERHANG
    module_bottom = hy - MODULE_BOTTOM_FROM_TOP
    box("module_pcb", -MODULE_W / 2, module_bottom, top, MODULE_W / 2, module_top, top + MODULE_PCB_T, m["module"])
    box("shield_can", -MODULE_W / 2 + 0.9, module_bottom + 0.6, top + MODULE_PCB_T,
        MODULE_W / 2 - 0.9, module_top - 7.0, top + MODULE_PCB_T + CAN_H, m["can"])
    trace = [(-7.5, 0), (-7.5, 4.2), (-4.5, 4.2), (-4.5, 1.2), (-1.5, 1.2), (-1.5, 4.2), (1.5, 4.2), (1.5, 1.2),
             (4.5, 1.2), (4.5, 4.2), (7.5, 4.2)]
    base = module_top - 5.6
    for i, ((x0, y0), (x1, y1)) in enumerate(zip(trace, trace[1:])):
        box(f"antenna_{i}", min(x0, x1) - 0.25, base + min(y0, y1) - 0.25, top + MODULE_PCB_T,
            max(x0, x1) + 0.25, base + max(y0, y1) + 0.25, top + MODULE_PCB_T + 0.03, m["antenna"])
    label("ESP32-WROOM-32E", 0, (module_bottom + module_top - 7.0) / 2, top + MODULE_PCB_T + CAN_H + 0.01,
          1.4, material("can_print", "#555a60", 0.6))

    # Parts, at the places Espressif's drawing shows them (mm from the board's middle).
    box("regulator", -4.2, -8.1, top, 2.0, -1.6, top + 1.6, m["chip"])
    box("regulator_tab", 2.1, -6.4, top, 4.6, -3.2, top + 0.3, m["usb"])
    box("usb_uart", -2.2, -14.1, top, 2.8, -9.1, top + 0.9, m["chip"])
    box("micro_usb", -3.85, -hy - 0.85, top, 3.85, -17.8, top + 2.8, m["usb"])
    for name, x0, x1 in (("button_en", -9.5, -6.7), ("button_boot", 6.4, 9.5)):
        box(name, x0, -23.9, top, x1, -16.4, top + 2.0, m["button"])
        box(name + "_cap", (x0 + x1) / 2 - 0.8, -21.6, top + 2.0, (x0 + x1) / 2 + 0.8, -18.7, top + 3.0, m["cap"])
    label("EN", -8.1, -15.0, top + 0.02, 1.1, m["silk"], 0.0)
    label("Boot", 8.0, -15.0, top + 0.02, 1.1, m["silk"], 0.0)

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
    scene.render.resolution_x = 900
    scene.render.resolution_y = 1100
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.92, 0.92, 0.92, 1)
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1), rotation=(0.5, 0.25, -0.4))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    for name, location in {"perspective": (0.05, -0.07, 0.07), "top": (0, 0.003, 0.15)}.items():
        bpy.ops.object.camera_add(location=location)
        camera = bpy.context.active_object
        camera.data.clip_start = 0.001
        if name == "top":
            camera.data.type = "ORTHO"
            camera.data.ortho_scale = 0.062
            camera.rotation_euler = (0, 0, 0)
        else:
            camera.rotation_euler = (Vector((0, 0, 0.008)) - camera.location).to_track_quat("-Z", "Y").to_euler()
            camera.data.lens = 50
        scene.camera = camera
        scene.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


build()
