"""Builds model.glb for Mauser 096-7806, a 0.96" 128x64 I2C OLED module.

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

No CAD model is published for this module. The outline (25 x 26 mm) is the seller's stated
size; every other position is measured from the seller's product photo, scaled to that outline.
Thicknesses are estimates. hardware.json says which is which.

Blender axes: X to the right and Y up in the seller's top-down photo, Z out of the board.
The origin is the middle of the PCB, on its underside. Units are millimetres here and metres
in the GLB.
"""

import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv

MM = 0.001

# ---- Stated by the seller (product page, "dimensões: 25 x 26 mm"). The wider side is the
# header edge in the photo.
PCB_W = 26.0
PCB_H = 25.0

# ---- Estimated (not stated anywhere).
PCB_T = 1.6  # Usual board thickness.
GLASS_T = 1.4  # Panel glass, on a thin foam tape.
TAPE_T = 0.3
PIN_PITCH = 2.54  # The seller's diagram plugs the module into a breadboard.

# ---- Measured from the seller's product photo, in mm from the PCB centre (about +/-0.4 mm).
HOLES = [(-11.35, 10.75), (11.35, 10.75), (-11.35, -10.75), (11.35, -10.75)]
HOLE_D = 1.9
RING_D = 3.1
HEADER_Y = 11.25
LABEL_Y = 9.55
LABEL_SIZE = 1.05
GLASS = (-12.55, -6.1, 12.6, 9.1)  # x0, y0, x1, y1
ACTIVE = (-11.2, -3.0, 11.5, 7.9)
FLEX = (-7.2, -12.4, 7.5, -6.1)
STIFFENERS = [(-6.9, -10.9, -5.6, -9.4), (5.6, -10.9, 7.1, -9.4)]
PIN_NAMES = ["GND", "VCC", "SCL", "SDA"]

# ---- Sampled from the product photo.
COLOURS = {
    "pcb": "#0e4377",
    "tin": "#c9cbcc",
    "silk": "#e8eef2",
    "glass": "#1a1b19",
    "active": "#0d0d0e",
    "flex": "#191615",
    "kapton": "#e3b04a",
    "plastic": "#151515",
    "pin": "#d8b25a",
}


def srgb(hex_colour: str) -> tuple[float, float, float, float]:
    def linear(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5))
    return (linear(r), linear(g), linear(b), 1.0)


def material(name: str, colour: str, roughness: float, metallic: float = 0.0) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(colour)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def box(name: str, x0: float, y0: float, x1: float, y1: float, z0: float, z1: float, mat) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = ((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
    obj.location = ((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def cylinder(name: str, x: float, y: float, d: float, z0: float, z1: float, mat, vertices: int = 24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=d / 2 * MM, depth=(z1 - z0) * MM)
    obj = bpy.context.active_object
    obj.name = name
    obj.location = (x * MM, y * MM, (z0 + z1) / 2 * MM)
    obj.data.materials.append(mat)
    return obj


def cut(target: bpy.types.Object, cutter: bpy.types.Object) -> None:
    modifier = target.modifiers.new("hole", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def label(text: str, x: float, y: float, z: float, size: float, mat) -> bpy.types.Object:
    bpy.ops.object.text_add(location=(x * MM, y * MM, z * MM))
    obj = bpy.context.active_object
    obj.name = f"label_{text}"
    obj.data.body = text
    obj.data.size = size * MM
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    obj.data.extrude = 0.01 * MM
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj


def build() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = {
        "pcb": material("pcb", COLOURS["pcb"], 0.45),
        "tin": material("tin", COLOURS["tin"], 0.3, 1.0),
        "silk": material("silkscreen", COLOURS["silk"], 0.6),
        "glass": material("glass", COLOURS["glass"], 0.08),
        "active": material("active_area", COLOURS["active"], 0.05),
        "flex": material("flex_cable", COLOURS["flex"], 0.5),
        "kapton": material("stiffener", COLOURS["kapton"], 0.4),
        "plastic": material("header_plastic", COLOURS["plastic"], 0.6),
        "pin": material("header_pins", COLOURS["pin"], 0.25, 1.0),
    }

    # PCB with its four mounting holes and the four header holes.
    pcb = box("pcb", -PCB_W / 2, -PCB_H / 2, PCB_W / 2, PCB_H / 2, 0, PCB_T, m["pcb"])
    for i, (x, y) in enumerate(HOLES):
        cut(pcb, cylinder(f"hole_cut_{i}", x, y, HOLE_D, -1, PCB_T + 1, m["pcb"]))
        ring = cylinder(f"mount_ring_{i}", x, y, RING_D, PCB_T, PCB_T + 0.04, m["tin"], 32)
        cut(ring, cylinder(f"ring_cut_{i}", x, y, HOLE_D, PCB_T - 1, PCB_T + 1, m["tin"]))

    pin_x = [(i - (len(PIN_NAMES) - 1) / 2) * PIN_PITCH for i in range(len(PIN_NAMES))]
    for name, x in zip(PIN_NAMES, pin_x, strict=True):
        pad = cylinder(f"pad_{name}", x, HEADER_Y, 1.7, PCB_T, PCB_T + 0.05, m["tin"])
        pad.name = f"pad_{name}"
        # Header pin: through the board, out of the underside (estimated length).
        box(f"pin_{name}", x - 0.32, HEADER_Y - 0.32, x + 0.32, HEADER_Y + 0.32, -8.5, PCB_T + 1.0, m["pin"])
        label(name, x, LABEL_Y, PCB_T + 0.03, LABEL_SIZE, m["silk"])
    # Header plastic, under the board.
    span = PIN_PITCH * len(PIN_NAMES) / 2
    box("header_body", -span, HEADER_Y - 1.27, span, HEADER_Y + 1.27, -2.5, 0, m["plastic"])

    # Display: tape, glass, the active area on top of the glass, then the flex cable folding
    # round the bottom edge with its stiffeners.
    x0, y0, x1, y1 = GLASS
    box("foam_tape", x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5, PCB_T, PCB_T + TAPE_T, m["flex"])
    glass_top = PCB_T + TAPE_T + GLASS_T
    box("glass", x0, y0, x1, y1, PCB_T + TAPE_T, glass_top, m["glass"])
    ax0, ay0, ax1, ay1 = ACTIVE
    box("active_area", ax0, ay0, ax1, ay1, glass_top, glass_top + 0.02, m["active"])
    fx0, fy0, fx1, fy1 = FLEX
    box("flex_cable", fx0, fy0, fx1, fy1, PCB_T, PCB_T + 0.12, m["flex"])
    # Where the cable wraps round the board edge, down to the underside.
    box("flex_fold", fx0, -PCB_H / 2 - 0.15, fx1, -PCB_H / 2, -0.12, PCB_T + 0.12, m["flex"])
    for i, (sx0, sy0, sx1, sy1) in enumerate(STIFFENERS):
        box(f"stiffener_{i}", sx0, sy0, sx1, sy1, PCB_T + 0.12, PCB_T + 0.3, m["kapton"])

    for obj in bpy.context.scene.objects:
        obj.select_set(obj.type == "MESH")
    bpy.ops.export_scene.gltf(
        filepath=str(HERE / "model.glb"),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )
    bpy.ops.wm.save_as_mainfile(filepath=str(HERE / "model.blend"))

    triangles = sum(
        len(p.vertices) - 2 for o in bpy.context.scene.objects if o.type == "MESH" for p in o.data.polygons
    )
    parts = sum(1 for o in bpy.context.scene.objects if o.type == "MESH")
    print(f"MODEL parts={parts} triangles={triangles}")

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
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    views = {
        "top": ((0, 0, 0.06), (0, 0, 0)),
        "perspective": ((0.035, -0.045, 0.04), (0, 0, 0)),
    }
    for name, (location, rotation) in views.items():
        bpy.ops.object.camera_add(location=location)
        camera = bpy.context.active_object
        # The board is a few centimetres across: the default 10 cm near clip would hide it.
        camera.data.clip_start = 0.001
        if name == "top":
            camera.data.type = "ORTHO"
            camera.data.ortho_scale = 0.03
            camera.rotation_euler = (0, 0, 0)
        else:
            direction = -camera.location
            camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
            camera.data.lens = 50
        scene.camera = camera
        scene.render.filepath = str(out / f"{name}.png")
        bpy.ops.render.render(write_still=True)


build()
