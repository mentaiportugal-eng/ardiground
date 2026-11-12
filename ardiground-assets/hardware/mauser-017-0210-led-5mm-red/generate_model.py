"""Builds model.glb for Mauser 017-0210, a 5 mm red LED with a diffused lens.

Run headless from this folder:
    blender --background --factory-startup --python generate_model.py [-- --no-render]

The seller names no maker and gives no drawing, so the package follows the standard T-1 3/4
(5 mm) lamp as drawn in Kingbright's WP7113SRD/D datasheet: 5.0 mm lens, 5.9 mm rim 1.0 mm thick
with a flat on the cathode side, 8.6 mm tall, 0.5 mm square leads 2.54 mm apart, at least 27 mm
long. For this LED all of that is an estimate; hardware.json says so. Colours follow the seller's
photo.

Blender axes: Z up along the LED, leads down. The leads sit on X (anode at -X, cathode at +X).
The origin is the middle of the rim's underside. Units are millimetres here and metres in the GLB.
"""

import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
NO_RENDER = "--no-render" in sys.argv
MM = 0.001

LENS_D = 5.0
RIM_D = 5.9
RIM_H = 1.0
HEIGHT = 8.6
LEAD = 0.5
PITCH = 2.54
ANODE_LEN = 27.0
CATHODE_LEN = 25.5  # the cathode is normally the shorter lead
FLAT = 0.45  # how much of the rim the cathode flat removes

COLOURS = {"lens": "#d4232c", "lead": "#d6d8da"}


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


def cylinder(name, d, z0, z1, mat, vertices=64):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=d / 2 * MM, depth=(z1 - z0) * MM)
    obj = bpy.context.active_object
    obj.name = name
    obj.location = (0, 0, (z0 + z1) / 2 * MM)
    obj.data.materials.append(mat)
    return obj


def box(name, x0, y0, z0, x1, y1, z1, mat):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = ((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM)
    obj.location = ((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    return obj


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    lens = material("lens", COLOURS["lens"], 0.35)
    lead = material("leads", COLOURS["lead"], 0.25, 1.0)

    # Rim, with the flat on the cathode (+X) side.
    rim = cylinder("rim", RIM_D, 0, RIM_H, lens)
    cutter = box("flat_cut", RIM_D / 2 - FLAT, -RIM_D, -1, RIM_D, RIM_D, RIM_H + 1, lens)
    modifier = rim.modifiers.new("flat", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.object = cutter
    bpy.context.view_layer.objects.active = rim
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.data.objects.remove(cutter, do_unlink=True)

    # Lens: a cylinder with a round dome.
    dome_z = HEIGHT - LENS_D / 2
    cylinder("lens_body", LENS_D, RIM_H, dome_z, lens)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=LENS_D / 2 * MM)
    dome = bpy.context.active_object
    dome.name = "lens_dome"
    dome.location = (0, 0, dome_z * MM)
    dome.data.materials.append(lens)
    bpy.ops.object.mode_set(mode="EDIT")
    import bmesh

    mesh = bmesh.from_edit_mesh(dome.data)
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if v.co.z < -1e-6], context="VERTS")
    bmesh.update_edit_mesh(dome.data)
    bpy.ops.object.mode_set(mode="OBJECT")

    # Leads: anode at -X, cathode at +X.
    for name, x, length in (("anode", -PITCH / 2, ANODE_LEN), ("cathode", PITCH / 2, CATHODE_LEN)):
        box(f"lead_{name}", x - LEAD / 2, -LEAD / 2, -length, x + LEAD / 2, LEAD / 2, RIM_H, lead)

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
    scene.render.resolution_y = 900
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.92, 0.92, 0.92, 1)
    scene.world = world
    bpy.ops.object.light_add(type="SUN", location=(0, 0, 0.1), rotation=(0.8, 0.3, -0.6))
    bpy.context.active_object.data.energy = 3.0
    out = HERE / "renders"
    out.mkdir(exist_ok=True)
    bpy.ops.object.camera_add(location=(0.045, -0.06, 0.03))
    camera = bpy.context.active_object
    camera.data.clip_start = 0.001
    target = Vector((0, 0, -0.008))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 55
    scene.camera = camera
    scene.render.filepath = str(out / "perspective.png")
    bpy.ops.render.render(write_still=True)


build()
