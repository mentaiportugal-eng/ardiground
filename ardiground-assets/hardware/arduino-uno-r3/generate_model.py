"""Build the Arduino Uno Rev3 (A000066) model in Blender, render it, and export a GLB.

Run after make_textures.py:
    blender --background --factory-startup --python generate_model.py -- [--no-render]

Geometry is built in millimetres in the coordinates of Arduino's official board file: x along
the long edge, y across it, z up from the PCB's underside. The root node carries the scale to
metres and moves the origin to the middle of the PCB, so the GLB is in glTF's standard units.

Part positions come from the official file. Every height and body size that isn't in that
file is an estimate, and hardware.json says which is which.
"""
import json
import math
import os
import sys
import xml.etree.ElementTree as ET

import bmesh
import bpy
from mathutils import Matrix, Vector, geometry

HERE = os.path.dirname(os.path.abspath(__file__))
BRD = os.path.join(HERE, "source", "arduino_Uno_Rev3-02-TH.brd")
TEX = os.path.join(HERE, "textures")
RENDERS = os.path.join(HERE, "renders")

LENGTH, WIDTH, THICK = 68.58, 53.34, 1.6
SOLDERMASK_SPECULAR = 0.12  # keeps the studio from washing the blue out, as polarised product shots do
WORLD_STRENGTH = float(os.environ.get("WORLD_STRENGTH", "0.78"))
KEY_ENERGY = float(os.environ.get("KEY_ENERGY", "0.3"))
TOP = THICK
HEADER_H = 8.5  # from the official part value "8x1F-H8.5"
HOLES = [(66.04, 35.56), (66.04, 7.62), (15.24, 50.8), (13.97, 2.54)]
HOLE_D = 3.2
GROUPS = [
    "PCB", "Microcontroller", "Connectors", "PowerComponents", "Capacitors", "Resistors",
    "LEDs", "Buttons", "Oscillators", "PinHeaders", "Semiconductors", "Silkscreen", "MountingHoles",
]

# ---------------------------------------------------------------- materials


def linear(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba(hex_colour):
    h = hex_colour.lstrip("#")
    return (linear(int(h[0:2], 16)), linear(int(h[2:4], 16)), linear(int(h[4:6], 16)), 1.0)


MATERIALS = {}
# name: (photo-derived colour, metallic, roughness)
PALETTE = {
    "PCB_Edge_FR4": ("#ddd6bf", 0.0, 0.7),
    "Plastic_Black": ("#2b2b29", 0.0, 0.55),
    "Plastic_Black_Matte": ("#1f1f1e", 0.0, 0.75),
    "IC_Package_Black": ("#2f2f2e", 0.0, 0.5),
    "IC_Socket_Black": ("#1c1c1b", 0.0, 0.55),
    "IC_Mark_Dark": ("#191918", 0.0, 0.7),
    "Metal_USB_Nickel": ("#d8d3cc", 1.0, 0.42),
    "Metal_Button_Can": ("#cdd2d4", 1.0, 0.4),
    "Button_Cap_Cream": ("#dfdfd6", 0.0, 0.45),
    "Plastic_Black_Gloss": ("#20201f", 0.0, 0.3),
    "Metal_Tin": ("#c9c5b8", 1.0, 0.38),
    "Metal_Crystal_Can": ("#d6d3ce", 1.0, 0.3),
    "Metal_Contact_Gold": ("#c9a85c", 1.0, 0.35),
    "Socket_Contact_Dark": ("#4f4428", 1.0, 0.5),
    "Plastic_USB_White": ("#ece8dc", 0.0, 0.55),
    "Jack_Bore_Dark": ("#0c0c0c", 0.0, 0.8),
    "USB_Label_Black": ("#26241f", 0.0, 0.85),
    "Capacitor_Can": ("#d9d8d2", 0.3, 0.45),
    "Capacitor_Band_Black": ("#96968f", 0.3, 0.45),
    "Ceramic_Tan": ("#b59a72", 0.0, 0.6),
    "Fuse_Gold": ("#b6924a", 0.3, 0.45),
    "Ferrite_Grey": ("#4a4a48", 0.0, 0.6),
    "LED_Lens_Yellow": ("#f2dea0", 0.0, 0.2),
    "LED_Lens_Green": ("#d8e6a8", 0.0, 0.2),
    "LED_Body_White": ("#e8e4d8", 0.0, 0.5),
    "Button_Red": ("#d8522c", 0.0, 0.4),
    "Diode_Band_White": ("#d8d8d2", 0.0, 0.5),
}


def principled(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    return mat, mat.node_tree, mat.node_tree.nodes["Principled BSDF"]


def solid(name):
    if name in MATERIALS:
        return MATERIALS[name]
    colour, metallic, roughness = PALETTE[name]
    mat, _, bsdf = principled(name)
    bsdf.inputs["Base Color"].default_value = rgba(colour)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    MATERIALS[name] = mat
    return mat


def textured(name, file_name, roughness=0.42, metallic=0.0, alpha=False, specular=None):
    if name in MATERIALS:
        return MATERIALS[name]
    mat, tree, bsdf = principled(name)
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(os.path.join(TEX, file_name), check_existing=True)
    tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if specular is not None:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if alpha:
        # A Round node on alpha is what Blender's glTF exporter writes as alphaMode MASK.
        clip = tree.nodes.new("ShaderNodeMath")
        clip.operation = "ROUND"
        tree.links.new(tex.outputs["Alpha"], clip.inputs[0])
        tree.links.new(clip.outputs[0], bsdf.inputs["Alpha"])
    MATERIALS[name] = mat
    return mat


# ---------------------------------------------------------------- mesh helpers


class Part:
    """One selectable object being assembled from primitives."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.slots = []
        self.uv = self.bm.loops.layers.uv.new("UVMap")

    def slot(self, material):
        if material not in self.slots:
            self.slots.append(material)
        return self.slots.index(material)

    def box(self, centre, size, material, bevel=0.0):
        cx, cy, cz = centre
        sx, sy, sz = (s / 2 for s in size)
        v = [self.bm.verts.new((cx + x * sx, cy + y * sy, cz + z * sz))
             for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
        index = self.slot(material)
        faces = [
            self.bm.faces.new([v[a] for a in q])
            for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))
        ]
        for f in faces:
            f.material_index = index
        if bevel:
            edges = list({e for f in faces for e in f.edges})
            made = bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, offset_type="OFFSET",
                                   segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
            for f in made["faces"]:
                f.material_index = index
        return faces

    def prism(self, outline, z0, z1, material, cap=True):
        """Extrude a closed xy polygon, counter-clockwise, from z0 to z1."""
        index = self.slot(material)
        low = [self.bm.verts.new((x, y, z0)) for x, y in outline]
        high = [self.bm.verts.new((x, y, z1)) for x, y in outline]
        n = len(outline)
        for i in range(n):
            j = (i + 1) % n
            self.bm.faces.new((low[i], low[j], high[j], high[i])).material_index = index
        if cap:
            for tri in geometry.tessellate_polygon([[Vector((x, y, 0)) for x, y in outline]]):
                self.bm.faces.new((high[tri[0]], high[tri[1]], high[tri[2]])).material_index = index
                self.bm.faces.new((low[tri[2]], low[tri[1]], low[tri[0]])).material_index = index

    def lathe(self, profile, centre, segments, material, side_material=None, band=None):
        """Revolve (radius, z) points around a vertical axis, bottom to top.

        band=(direction, half_width) paints that arc of the side with side_material.
        """
        cx, cy = centre
        index = self.slot(material)
        rings = []
        for r, z in profile:
            rings.append([
                self.bm.verts.new((cx + r * math.cos(2 * math.pi * i / segments),
                                   cy + r * math.sin(2 * math.pi * i / segments), z))
                for i in range(segments)
            ])
        for a, b in zip(rings, rings[1:]):
            for i in range(segments):
                j = (i + 1) % segments
                face = self.bm.faces.new((a[i], a[j], b[j], b[i]))
                face.material_index = index
                if band:
                    mid = 2 * math.pi * (i + 0.5) / segments
                    delta = abs((mid - band[0] + math.pi) % (2 * math.pi) - math.pi)
                    if delta < band[1]:
                        face.material_index = self.slot(side_material)

    def disc(self, centre, r, z, segments, material, up=True):
        cx, cy = centre
        index = self.slot(material)
        ring = [self.bm.verts.new((cx + r * math.cos(2 * math.pi * i / segments),
                                   cy + r * math.sin(2 * math.pi * i / segments), z))
                for i in range(segments)]
        face = self.bm.faces.new(ring if up else list(reversed(ring)))
        face.material_index = index
        for loop in face.loops:
            co = loop.vert.co
            loop[self.uv].uv = ((co.x - cx) / (2 * r) + 0.5, (co.y - cy) / (2 * r) + 0.5)
        return face

    def cylinder(self, centre, r, z0, z1, segments, material):
        self.lathe([(r, z0), (r, z1)], centre, segments, material)
        self.disc(centre, r, z1, segments, material)
        self.disc(centre, r, z0, segments, material, up=False)

    def strip(self, path, width, thick, origin, direction, material):
        """A lead: a (run, height) path swept sideways, leaving `origin` along `direction`."""
        ox, oy = origin
        dx, dy = direction
        side = (-dy * width / 2, dx * width / 2)
        index = self.slot(material)
        top = [(s, z + thick / 2) for s, z in path]
        bottom = [(s, z - thick / 2) for s, z in reversed(path)]
        loop = top + bottom
        left = [self.bm.verts.new((ox + dx * s + side[0], oy + dy * s + side[1], z)) for s, z in loop]
        right = [self.bm.verts.new((ox + dx * s - side[0], oy + dy * s - side[1], z)) for s, z in loop]
        n = len(loop)
        for i in range(n):
            j = (i + 1) % n
            self.bm.faces.new((left[i], left[j], right[j], right[i])).material_index = index
        self.bm.faces.new(left).material_index = index
        self.bm.faces.new(list(reversed(right))).material_index = index

    def finish(self, group, location=(0, 0, 0), rot_deg=0.0, meta=None):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for material in self.slots:
            mesh.materials.append(material)
        for poly in mesh.polygons:
            poly.use_smooth = False
        obj = bpy.data.objects.new(self.name, mesh)
        collections[group].objects.link(obj)
        obj.parent = empties[group]
        obj.location = location
        obj.rotation_euler = (0, 0, math.radians(rot_deg))
        record(obj, group, meta)
        return obj


def stadium_outline(length, width, segments=10):
    r = width / 2
    half = length / 2 - r
    points = []
    for cx, start in ((half, -math.pi / 2), (-half, math.pi / 2)):
        for i in range(segments + 1):
            a = start + math.pi * i / segments
            points.append((cx + r * math.cos(a), r * math.sin(a)))
    return points


def rect_outline(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


# ---------------------------------------------------------------- scene


def fresh_scene():
    for block in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.curves,
                  bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            block.remove(item)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)


fresh_scene()
scene = bpy.context.scene
collections = {}
empties = {}
inventory = []
top_collection = bpy.data.collections.new("HardwareModel")
scene.collection.children.link(top_collection)
root = bpy.data.objects.new("HardwareModel", None)
top_collection.objects.link(root)
# Metres, with the origin at the middle of the PCB's underside.
root.scale = (0.001, 0.001, 0.001)
root.location = (-LENGTH / 2000, -WIDTH / 2000, 0)
root["product"] = "Arduino Uno Rev3"
for group in GROUPS:
    c = bpy.data.collections.new(group)
    top_collection.children.link(c)
    collections[group] = c
    e = bpy.data.objects.new(f"{group}_Group", None)
    e.parent = root
    c.objects.link(e)
    empties[group] = e


def record(obj, group, meta):
    meta = meta or {}
    inventory.append({
        "name": obj.name,
        "group": group,
        "position_mm": [round(v, 3) for v in obj.location],
        "rotation_deg": round(math.degrees(obj.rotation_euler.z), 1),
        "position_source": meta.get("position_source", "official_board_file"),
        "reference": meta.get("reference"),
        "value": meta.get("value"),
        "body_size_mm": meta.get("body_size_mm"),
        "body_size_status": meta.get("status", "estimated"),
    })
    for key, value in (("reference", meta.get("reference")), ("value", meta.get("value"))):
        if value:
            obj[key] = value


# ---------------------------------------------------------------- PCB


def arc(cx, cy, r, a0, a1, n=8):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def build_pcb():
    # Traced from layer 20 of the official board file, clockwise from the origin corner.
    outline = (
        arc(1, 1, 1, 180, 270)
        + arc(65.04, 1, 1, 270, 360)
        + [(66.04, 2.54), (68.58, 5.08), (68.58, 37.846), (66.04, 40.386), (66.04, 51.816),
           (64.516, 53.34)]
        + arc(1, 52.34, 1, 90, 180)
    )
    curve = bpy.data.curves.new("PCB_outline", "CURVE")
    curve.dimensions = "2D"
    curve.fill_mode = "BOTH"
    curve.extrude = THICK / 2
    curve.resolution_u = 1

    def add(points, reverse=False):
        spline = curve.splines.new("POLY")
        pts = list(reversed(points)) if reverse else points
        spline.points.add(len(pts) - 1)
        for p, (x, y) in zip(spline.points, pts):
            p.co = (x, y, 0, 1)
        spline.use_cyclic_u = True

    add(outline)
    for x, y in HOLES:
        add(arc(x, y, HOLE_D / 2, 0, 360, 32)[:-1], reverse=True)
    temp = bpy.data.objects.new("PCB_temp", curve)
    collections["PCB"].objects.link(temp)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(temp.evaluated_get(depsgraph))
    bpy.data.objects.remove(temp)
    bpy.data.curves.remove(curve)
    mesh.name = "PCB"
    top = textured("PCB_Soldermask_Top", "pcb_top_basecolor.png", specular=SOLDERMASK_SPECULAR)
    bottom = textured("PCB_Soldermask_Bottom", "pcb_bottom_basecolor.png", specular=SOLDERMASK_SPECULAR)
    edge = solid("PCB_Edge_FR4")
    for material in (top, bottom, edge):
        mesh.materials.append(material)
    # A mesh made from a curve already has a UV layer, and only the active one is exported.
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        n = poly.normal
        poly.material_index = 0 if n.z > 0.5 else 1 if n.z < -0.5 else 2
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv = (co.x / LENGTH, co.y / WIDTH)
    obj = bpy.data.objects.new("PCB", mesh)
    collections["PCB"].objects.link(obj)
    obj.parent = empties["PCB"]
    obj.location = (0, 0, THICK / 2)
    record(obj, "PCB", {"body_size_mm": [LENGTH, WIDTH, THICK], "status": "verified_outline_estimated_thickness"})

    silk = Part("Silkscreen_Top")
    index = silk.slot(textured("Silkscreen_White", "pcb_silkscreen.png", roughness=0.6, alpha=True))
    z = TOP + 0.03
    verts = [silk.bm.verts.new((x, y, z)) for x, y in ((0, 0), (LENGTH, 0), (LENGTH, WIDTH), (0, WIDTH))]
    face = silk.bm.faces.new(verts)
    face.material_index = index
    for loop in face.loops:
        co = loop.vert.co
        loop[silk.uv].uv = (co.x / LENGTH, co.y / WIDTH)
    silk.finish("Silkscreen", meta={"position_source": "store_photo"})

    under = Part("Silkscreen_Bottom")
    index = under.slot(textured("Silkscreen_White_Bottom", "pcb_silkscreen_bottom.png", roughness=0.6, alpha=True))
    z = -0.03
    verts = [under.bm.verts.new((x, y, z)) for x, y in ((0, 0), (0, WIDTH), (LENGTH, WIDTH), (LENGTH, 0))]
    face = under.bm.faces.new(verts)
    face.material_index = index
    for loop in face.loops:
        co = loop.vert.co
        loop[under.uv].uv = (1 - co.x / LENGTH, co.y / WIDTH)  # the texture is drawn as seen from below
    under.finish("Silkscreen", meta={"position_source": "store_photo"})

    for i, (x, y) in enumerate(HOLES, 1):
        marker = bpy.data.objects.new(f"MountingHole_{i}", None)
        marker["diameter_mm"] = HOLE_D
        collections["MountingHoles"].objects.link(marker)
        marker.parent = empties["MountingHoles"]
        marker.location = (x, y, THICK / 2)
        record(marker, "MountingHoles", {"body_size_mm": [HOLE_D], "status": "verified"})


# ---------------------------------------------------------------- headers


def female_header(name, ref, x, y, count):
    plastic = solid("Plastic_Black")
    gold = solid("Socket_Contact_Dark")
    tin = solid("Metal_Tin")
    body = Part(f"Header_{name}")
    contacts = Part(f"Header_{name}_Contacts")
    start = -(count - 1) * 1.27
    for i in range(count):
        px_ = start + i * 2.54
        # Four walls leave a real socket open at the top of each cell.
        wall = 0.72
        pitch = 2.54
        h = HEADER_H
        body.box((px_, 0, TOP + (h - 4.2) / 2), (pitch - 0.06, 2.5, h - 4.2), plastic, 0.03)
        for dx, dy, sx, sy in (
            (0, (2.5 - wall) / 2, pitch - 0.06, wall), (0, -(2.5 - wall) / 2, pitch - 0.06, wall),
            ((pitch - 0.06 - wall) / 2, 0, wall, 2.5 - 2 * wall),
            (-(pitch - 0.06 - wall) / 2, 0, wall, 2.5 - 2 * wall),
        ):
            body.box((px_ + dx, dy, TOP + h - 2.1), (sx, sy, 4.2), plastic, 0.02)
        contacts.box((px_, 0, TOP + h - 4.6), (0.96, 0.96, 0.9), gold)
        contacts.box((px_, 0, -1.3), (0.64, 0.64, 2.6), tin)
    meta = {"reference": ref, "value": f"{count}x1 female, 2.54 mm", "status": "pitch_and_height_verified",
            "body_size_mm": [round(count * 2.54, 2), 2.54, HEADER_H]}
    body.finish("PinHeaders", (x, y, 0), meta=meta)
    contacts.finish("PinHeaders", (x, y, 0), meta={"reference": ref, "value": "contacts"})


def male_header_2x3(name, ref, x, y):
    plastic = solid("Plastic_Black")
    tin = solid("Metal_Contact_Gold")
    body = Part(f"Header_{name}")
    for ix in (-2.54, 0.0, 2.54):
        for iy in (-1.27, 1.27):
            outline = [
                (ix + a, iy + b) for a, b in
                ((-0.9, -1.25), (0.9, -1.25), (1.25, -0.9), (1.25, 0.9), (0.9, 1.25),
                 (-0.9, 1.25), (-1.25, 0.9), (-1.25, -0.9))
            ]
            body.prism(outline, TOP, TOP + 2.54, plastic)
    meta = {"reference": ref, "value": "2x3 male, 2.54 mm", "status": "pitch_verified_height_estimated",
            "body_size_mm": [7.62, 5.08, 2.54]}
    body.finish("PinHeaders", (x, y, 0), meta=meta)
    for n, (ix, iy) in enumerate([(a, b) for a in (-2.54, 0, 2.54) for b in (-1.27, 1.27)], 1):
        pin = Part(f"Header_{name}_Pin{n}")
        pin.box((ix, iy, (TOP + 8.54 - 2.6) / 2 + 1.3 - 1.3), (0.64, 0.64, TOP + 8.54 + 2.6), tin, 0.06)
        pin.finish("PinHeaders", (x, y, 0), meta={"reference": ref, "value": f"pin {n}"})


# ---------------------------------------------------------------- connectors


def build_usb():
    # Local axes match the board; the mouth faces -x. Sizes are estimates for a USB-B socket.
    nickel = solid("Metal_USB_Nickel")
    white = solid("Plastic_USB_White")
    tin = solid("Metal_Tin")
    x0, x1 = -10.15, 5.6  # official package outline, relative to the placement point
    half_w, z0, z1 = 5.9, TOP, TOP + 10.9
    wall = 0.3
    usb = Part("USB_B_Connector_X2")

    def tube(outer, inner, a, b, material):
        index = usb.slot(material)
        n = len(outer)
        oa = [usb.bm.verts.new((a, y, z)) for y, z in outer]
        ob = [usb.bm.verts.new((b, y, z)) for y, z in outer]
        ia = [usb.bm.verts.new((a, y, z)) for y, z in inner]
        for i in range(n):
            j = (i + 1) % n
            usb.bm.faces.new((oa[i], oa[j], ob[j], ob[i])).material_index = index
            usb.bm.faces.new((ia[i], oa[i], oa[j], ia[j])).material_index = index
        ring = [usb.bm.verts.new((a + 11.5, y, z)) for y, z in inner]
        for i in range(n):
            j = (i + 1) % n
            usb.bm.faces.new((ia[j], ring[j], ring[i], ia[i])).material_index = index
        usb.bm.faces.new(ring).material_index = index
        usb.bm.faces.new(list(reversed(ob))).material_index = index

    outer = [(half_w, z0), (half_w, z1), (-half_w, z1), (-half_w, z0)]
    inner_h, inner_top = half_w - wall, z1 - wall
    inner_low = z0 + wall
    # The USB-B mouth has two chamfered corners at the top.
    outer8 = [outer[0], (half_w, z1 - 1.8), outer[1], (half_w - 1.8, z1), (-half_w + 1.8, z1), outer[2],
              (-half_w, z1 - 1.8), outer[3]]
    inner8 = [(inner_h, inner_low), (inner_h, inner_top - 1.6), (inner_h - 1.6, inner_top),
              (inner_h - 1.8, inner_top), (-inner_h + 1.8, inner_top), (-inner_h + 1.6, inner_top),
              (-inner_h, inner_top - 1.6), (-inner_h, inner_low)]
    tube(outer8, inner8, x0, x1, nickel)
    # Socket liner and tongue.
    usb.box((x0 + 6.15, 0, TOP + 5.3), (10.8, 8.0, 7.4), white)
    usb.box((x0 + 2.85, 0, TOP + 5.2), (5.8, 5.6, 2.1), white, 0.05)
    for side in (1, -1):
        usb.box((0, side * (half_w + 0.15), TOP + 0.6), (3.0, 0.3, 1.2), tin)
        usb.cylinder((0, side * (half_w + 0.1)), 0.5, -1.8, TOP, 8, tin)
    usb.box((3.7, 0, -0.9), (2.2, 3.0, 1.8), tin)
    usb.finish("Connectors", (3.81, 38.1, 0),
               meta={"reference": "X2", "value": "PN61729 USB-B", "body_size_mm": [16.4, 12.0, 10.9]})


def build_jack():
    # Local axes match the board; the barrel opens towards -x.
    plastic = solid("Plastic_Black_Matte")
    dark = solid("Jack_Bore_Dark")
    metal = solid("Metal_Tin")
    jack = Part("DC_Jack_X1")
    half = 4.5
    z_low, z_high = TOP, TOP + 11.0
    front0, front1, rear = -7.13, -3.3, 6.0
    bore_z, bore_r = TOP + 6.3, 3.15

    def outline_at(angle):
        """Where a ray from the bore centre leaves the front block's rectangle."""
        cy, sn = math.cos(angle), math.sin(angle)
        limits = [half / abs(cy) if abs(cy) > 1e-9 else 1e9,
                  ((z_high if sn > 0 else z_low) - bore_z) / sn if abs(sn) > 1e-9 else 1e9]
        reach = min(limits)
        return cy * reach, bore_z + sn * reach

    corners = [(half, z_low), (half, z_high), (-half, z_high), (-half, z_low)]
    angles = sorted({2 * math.pi * i / 32 for i in range(32)}
                    | {math.atan2(z - bore_z, y) % (2 * math.pi) for y, z in corners})
    index = jack.slot(plastic)
    bore_index = jack.slot(dark)
    outer = [outline_at(a) for a in angles]
    inner = [(bore_r * math.cos(a), bore_z + bore_r * math.sin(a)) for a in angles]
    front_outer = [jack.bm.verts.new((front0, y, z)) for y, z in outer]
    back_outer = [jack.bm.verts.new((front1, y, z)) for y, z in outer]
    front_inner = [jack.bm.verts.new((front0, y, z)) for y, z in inner]
    deep_inner = [jack.bm.verts.new((front0 + 9.0, y, z)) for y, z in inner]
    n = len(angles)
    for i in range(n):
        j = (i + 1) % n
        jack.bm.faces.new((front_outer[i], back_outer[i], back_outer[j], front_outer[j])).material_index = index
        jack.bm.faces.new((front_inner[i], front_outer[i], front_outer[j], front_inner[j])).material_index = index
        jack.bm.faces.new((deep_inner[i], front_inner[i], front_inner[j], deep_inner[j])).material_index = bore_index
    jack.bm.faces.new(deep_inner).material_index = bore_index
    jack.bm.faces.new(back_outer).material_index = index
    # Rear section: an arched top over a straight base.
    rear_half, radius = 4.35, 4.35
    centre_z = z_high - radius - 0.15
    profile = [(rear_half, z_low), (rear_half, centre_z)]
    profile += [(radius * math.cos(math.radians(a)), centre_z + radius * math.sin(math.radians(a)))
                for a in range(15, 180, 15)]
    profile += [(-rear_half, centre_z), (-rear_half, z_low)]
    barrel = jack.slot(solid("Plastic_Black_Gloss"))
    left = [jack.bm.verts.new((front1, y, z)) for y, z in profile]
    right = [jack.bm.verts.new((rear, y, z)) for y, z in profile]
    m = len(profile)
    for i in range(m):
        j = (i + 1) % m
        jack.bm.faces.new((left[i], left[j], right[j], right[i])).material_index = barrel
    jack.bm.faces.new(right).material_index = barrel
    jack.box((rear + 0.18, 0, z_low + 5.0), (0.36, 7.4, 7.0), metal)
    # Centre pin, standing in the bore.
    pin = Part("DC_Jack_Pin")
    pin_ring = 14
    tin_index = pin.slot(metal)
    near = [pin.bm.verts.new((front0 + 1.4, 1.0 * math.cos(2 * math.pi * i / pin_ring),
                              bore_z + 1.0 * math.sin(2 * math.pi * i / pin_ring))) for i in range(pin_ring)]
    far = [pin.bm.verts.new((front0 + 9.0, 1.0 * math.cos(2 * math.pi * i / pin_ring),
                             bore_z + 1.0 * math.sin(2 * math.pi * i / pin_ring))) for i in range(pin_ring)]
    for i in range(pin_ring):
        j = (i + 1) % pin_ring
        pin.bm.faces.new((near[i], near[j], far[j], far[i])).material_index = tin_index
    pin.bm.faces.new(list(reversed(near))).material_index = tin_index
    # Moulding slit and the metal solder tab on the side facing the board's edge, as in the photo.
    jack.box((3.4, -rear_half - 0.15, TOP + 1.9), (2.6, 0.3, 3.4), metal)
    jack.box((3.4, -rear_half - 0.15, -0.8), (1.0, 0.3, 1.6), metal)
    location = (5.334, 7.8, 0)  # centre of the official package outline
    jack.finish("Connectors", location, meta={"reference": "X1", "value": "2.1 mm DC jack", "body_size_mm": [13.55, 9.0, 11.0]})
    pin.finish("Connectors", location, meta={"reference": "X1", "value": "centre pin"})


# ---------------------------------------------------------------- small parts


def chip(name, group, x, y, rot, length, width, height, body, ref, value, cap=0.22):
    tin = solid("Metal_Tin")
    part = Part(name)
    part.box((0, 0, TOP + height / 2 + 0.02), (length - 2 * cap, width, height), solid(body), 0.03)
    for side in (1, -1):
        part.box((side * (length - cap) / 2, 0, TOP + height / 2 + 0.02), (cap, width, height), tin, 0.03)
    part.finish(group, (x, y, 0), rot, {"reference": ref, "value": value, "body_size_mm": [length, width, height]})


def led(ref, x, y, rot, lens, value):
    tin = solid("Metal_Tin")
    part = Part(f"LED_{ref}")
    part.box((0, 0, TOP + 0.3), (1.25, 2.0, 0.5), solid("LED_Body_White"), 0.03)
    for side in (1, -1):
        part.box((0, side * 0.85, TOP + 0.22), (1.25, 0.34, 0.42), tin)
    part.box((0, 0, TOP + 0.68), (0.95, 1.3, 0.3), solid(lens), 0.1)
    part.finish("LEDs", (x, y, 0), rot, {"reference": ref, "value": value, "body_size_mm": [1.25, 2.0, 0.83]})


def gull_leads(part, origin_y, count, pitch, reach, width, height, axis_sign, along_x=True):
    tin = solid("Metal_Tin")
    path = [(0, height), (0.2, height), (0.42, 0.14), (reach, 0.14)]
    for i in range(count):
        offset = -(count - 1) * pitch / 2 + i * pitch
        if along_x:
            origin, direction = (offset, origin_y * axis_sign), (0, axis_sign)
        else:
            origin, direction = (origin_y * axis_sign, offset), (axis_sign, 0)
        part.strip([(s, TOP + z) for s, z in path], width, 0.14, origin, direction, tin)


def ic_body(part, sx, sy, sz, z0=0.12):
    part.box((0, 0, TOP + z0 + sz / 2), (sx, sy, sz), solid("IC_Package_Black"), 0.06)


def pin_one_dot(part, x, y, top):
    part.disc((x, y), 0.32, TOP + top + 0.006, 12, solid("Ferrite_Grey"))


def mlf32(name, x, y, rot, meta):
    tin = solid("Metal_Tin")
    part = Part(name)
    ic_body(part, 5.0, 5.0, 0.85, 0.05)
    for i in range(8):
        offset = -1.75 + i * 0.5
        for sx in (1, -1):
            part.box((sx * 2.42, offset, TOP + 0.13), (0.3, 0.26, 0.12), tin)
        for sy in (1, -1):
            part.box((offset, sy * 2.42, TOP + 0.13), (0.26, 0.3, 0.12), tin)
    pin_one_dot(part, -1.6, 1.6, 0.9)
    part.finish("Microcontroller", (x, y, 0), rot, meta)


def build_mcu():
    """A narrow DIP-28 in a turned-pin socket. Package origin and pin positions are official."""
    tin = solid("Metal_Tin")
    socket_black = solid("IC_Socket_Black")
    x, y, rot = 46.355, 16.383, 180
    socket = Part("MCU_Socket_DIP28")
    socket.box((0, 0, TOP + 0.4), (35.9, 10.2, 0.8), socket_black, 0.05)
    for side in (1, -1):
        socket.box((0, side * 4.75, TOP + 1.9), (35.9, 0.7, 2.4), socket_black, 0.05)
        socket.box((side * 17.65, 0, TOP + 1.9), (0.6, 8.8, 2.4), socket_black, 0.05)
    for i in range(14):
        px_ = -16.51 + i * 2.54
        for side in (1, -1):
            socket.box((px_, side * 3.81, TOP + 2.45), (1.5, 1.05, 0.2), tin)
            socket.box((px_, side * 3.81, -1.2), (0.5, 0.3, 2.4), tin)
    socket.finish("Microcontroller", (x, y, 0), rot, {
        "reference": "ZU4", "value": "DIP-28 socket", "body_size_mm": [35.9, 10.2, 3.1], "status": "pin_positions_verified_body_estimated",
    })
    chip_part = Part("MCU_ATmega328P_DIP28")
    body_black = solid("IC_Package_Black")
    z0, z1 = TOP + 3.0, TOP + 6.4
    chip_part.box((0, 0, (z0 + z1) / 2), (34.7, 6.8, z1 - z0), body_black, 0.25)
    dark = solid("IC_Mark_Dark")
    chip_part.disc((-10.2, 0), 1.6, z1 + 0.006, 28, dark)
    chip_part.disc((10.2, 0), 1.6, z1 + 0.006, 28, dark)
    chip_part.disc((-17.2, 0), 0.8, z1 + 0.006, 20, dark)
    chip_part.disc((-16.3, -2.4), 0.3, z1 + 0.006, 12, dark)
    for i in range(14):
        px_ = -16.51 + i * 2.54
        for side in (1, -1):
            chip_part.strip([(0, z0 + 1.5), (0.45, z0 + 1.5), (0.45, TOP + 2.6)], 0.5, 0.25,
                            (px_, side * 3.4), (0, side), tin)
    mark = textured("IC_Marking_ATmega328P", "ic_marking_atmega328p.png", roughness=0.5)
    index = chip_part.slot(mark)
    w, h = 12.8, 3.2
    verts = [chip_part.bm.verts.new((u, v, z1 + 0.008)) for u, v in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2))]
    face = chip_part.bm.faces.new(verts)
    face.material_index = index
    for loop in face.loops:
        co = loop.vert.co
        loop[chip_part.uv].uv = (co.x / w + 0.5, co.y / h + 0.5)
    chip_part.finish("Microcontroller", (x, y, 0), rot, {
        "reference": "ZU4", "value": "ATMEGA328P-PU", "body_size_mm": [34.7, 6.8, 3.4], "status": "pin_positions_verified_body_estimated",
    })


def build_usb_controller(x, y, rot):
    mlf32("USB_Controller_ATmega16U2", x, y, rot, {
        "reference": "U3", "value": "ATMEGA16U2-MU", "body_size_mm": [5.0, 5.0, 0.9],
        "status": "package_outline_verified_height_estimated",
    })


def sot223(x, y, rot):
    tin = solid("Metal_Tin")
    part = Part("Regulator_U1_SOT223")
    ic_body(part, 6.5, 3.5, 1.55, 0.15)
    part.box((0, 2.2, TOP + 0.13), (3.0, 1.2, 0.22), tin)
    gull_leads(part, 1.75, 3, 2.3114, 1.55, 0.72, 0.7, -1, True)
    part.finish("PowerComponents", (x, y, 0), rot, {"reference": "U1", "value": "NCP1117ST50T3G", "body_size_mm": [6.5, 3.5, 1.7]})


def sot23(name, group, x, y, rot, ref, value, five=False):
    part = Part(name)
    ic_body(part, 3.0 if five else 2.9, 1.6, 1.0, 0.12)
    tin = solid("Metal_Tin")
    if five:
        gull_leads(part, 0.8, 3, 0.95, 0.75, 0.42, 0.45, -1, True)
        gull_leads(part, 0.8, 2, 1.9, 0.75, 0.42, 0.45, 1, True)
    else:
        for offset, sign in ((-0.95, 1), (0.95, 1), (0.0, -1)):
            part.strip([(s, TOP + z) for s, z in [(0, 0.5), (0.2, 0.5), (0.4, 0.14), (0.75, 0.14)]],
                       0.42, 0.14, (offset, sign * 0.8), (0, sign), tin)
    part.finish(group, (x, y, 0), rot, {"reference": ref, "value": value})


def msop8(x, y, rot):
    part = Part("OpAmp_U5_MSOP8")
    ic_body(part, 3.0, 3.0, 0.9, 0.1)
    for sign in (1, -1):
        gull_leads(part, 1.5, 4, 0.65, 0.95, 0.3, 0.5, sign, True)
    pin_one_dot(part, -0.95, -0.95, 1.0)
    part.finish("Semiconductors", (x, y, 0), rot, {"reference": "U5", "value": "LMV358IDGKR", "body_size_mm": [3.0, 3.0, 1.0]})


def resistor_array(ref, x, y, rot, value):
    part = Part(f"ResistorArray_{ref}")
    part.box((0, 0, TOP + 0.3), (3.2, 1.3, 0.5), solid("IC_Package_Black"), 0.03)
    tin = solid("Metal_Tin")
    for ix in (-1.2, -0.4, 0.4, 1.2):
        for side in (1, -1):
            part.box((ix, side * 0.72, TOP + 0.2), (0.46, 0.34, 0.36), tin)
    part.finish("Resistors", (x, y, 0), rot, {"reference": ref, "value": value, "body_size_mm": [3.2, 1.6, 0.55]})


def diode_smb(x, y, rot):
    part = Part("Diode_D1_SMB")
    tin = solid("Metal_Tin")
    part.box((0, 0, TOP + 1.25), (4.3, 3.6, 1.9), solid("IC_Package_Black"), 0.14)
    part.box((-1.5, 0, TOP + 2.215), (0.55, 3.2, 0.03), solid("Diode_Band_White"))
    for sign in (1, -1):
        part.strip([(s, TOP + z) for s, z in [(0, 1.2), (0.25, 1.2), (0.25, 0.12), (0.95, 0.12)]],
                   2.0, 0.2, (sign * 2.15, 0), (sign, 0), tin)
    part.finish("PowerComponents", (x, y, 0), rot, {"reference": "D1", "value": "M7", "body_size_mm": [4.3, 3.6, 2.3]})


def minimelf(ref, x, y, rot, value):
    part = Part(f"Diode_{ref}_MiniMELF")
    tin = solid("Metal_Tin")
    part.box((0, 0, TOP + 0.75), (2.5, 1.5, 1.3), solid("IC_Package_Black"), 0.3)
    part.box((-0.75, 0, TOP + 1.42), (0.45, 1.1, 0.03), solid("Diode_Band_White"))
    for sign in (1, -1):
        part.box((sign * 1.5, 0, TOP + 0.65), (0.6, 1.5, 1.2), tin, 0.25)
    part.finish("PowerComponents", (x, y, 0), rot, {"reference": ref, "value": value, "body_size_mm": [3.6, 1.6, 1.5]})


def fuse(x, y, rot):
    part = Part("Fuse_F1_L1812")
    tin = solid("Metal_Tin")
    part.box((0, 0, TOP + 0.65), (4.4, 3.2, 1.0), solid("Fuse_Gold"), 0.08)
    for sign in (1, -1):
        part.box((sign * 1.95, 0, TOP + 0.3), (1.2, 3.25, 0.5), tin)
    part.finish("PowerComponents", (x, y, 0), rot, {"reference": "F1", "value": "MF-MSMF050-2 500 mA", "body_size_mm": [4.8, 3.3, 1.2]})


def crystal(x, y, rot):
    can = solid("Metal_Crystal_Can")
    part = Part("Crystal_Y1_16MHz")
    part.prism(stadium_outline(10.4, 4.6), TOP, TOP + 0.5, can)
    part.prism(stadium_outline(10.0, 4.2), TOP + 0.5, TOP + 3.3, can)
    part.prism(stadium_outline(9.2, 3.4), TOP + 3.3, TOP + 3.5, can)
    part.finish("Oscillators", (x, y, 0), rot, {"reference": "Y1", "value": "16 MHz", "body_size_mm": [10.4, 4.6, 3.5]})


def resonator(x, y, rot):
    part = Part("Resonator_Y2")
    tin = solid("Metal_Tin")
    part.box((0, 0, TOP + 0.55), (3.2, 1.3, 0.9), solid("Metal_Crystal_Can"), 0.1)
    for ix in (-1, 0, 1):
        part.box((ix, 0, TOP + 0.1), (0.6, 1.35, 0.2), tin)
    part.finish("Oscillators", (x, y, 0), rot, {"reference": "Y2", "value": "CSTCE16M0V53-R0 16 MHz", "body_size_mm": [3.2, 1.3, 1.0]})


def electrolytic(ref, x, y, rot):
    can = solid("Capacitor_Can")
    band = solid("Capacitor_Band_Black")
    plastic = solid("Plastic_Black_Matte")
    tin = solid("Metal_Tin")
    top_print = textured("Capacitor_Top_47uF", "capacitor_top_47uF.png", roughness=0.42, metallic=0.5)
    part = Part(f"Capacitor_{ref}_47uF_25V")
    r = 3.15
    z0, h = TOP + 0.6, 5.2
    part.box((0, 0, TOP + 0.3), (6.6, 6.6, 0.6), plastic, 0.3)
    for sign in (1, -1):
        part.box((sign * 3.5, 0, TOP + 0.08), (1.2, 0.9, 0.14), tin)
    profile = [(r, z0), (r, z0 + 1.0), (r - 0.18, z0 + 1.2), (r - 0.18, z0 + 1.45), (r, z0 + 1.65),
               (r, z0 + h - 0.25), (r - 0.25, z0 + h)]
    # The band runs down the same side as the black segment printed on the top.
    part.lathe(profile, (0, 0), 32, can, band, band=(math.pi, 0.62))
    part.disc((0, 0), r - 0.25, z0 + h, 32, top_print)
    part.disc((0, 0), r, z0, 32, can, up=False)
    part.finish("Capacitors", (x, y, 0), rot, {"reference": ref, "value": "47 uF 25 V", "body_size_mm": [6.6, 6.6, 5.8]})


def button(x, y, rot):
    part = Part("Button_RESET")
    part.box((0, 0, TOP + 1.2), (6.3, 6.3, 2.2), solid("Metal_Button_Can"), 0.08)
    part.cylinder((0, 0), 1.55, TOP + 2.3, TOP + 3.1, 24, solid("Button_Cap_Cream"))
    tin = solid("Metal_Tin")
    for sx, sy in ((1, 2.25), (-1, 2.25), (1, -2.25), (-1, -2.25)):
        part.box((sx * 4.0, sy, TOP + 0.09), (1.5, 1.0, 0.16), tin)
    part.finish("Buttons", (x, y, 0), rot, {"reference": "RESET", "value": "TS42 tactile switch", "body_size_mm": [6.3, 6.3, 3.1]})


# ---------------------------------------------------------------- assemble


def element_rotation(element):
    return float((element.get("rot") or "R0").lstrip("MSR") or 0)


def build_all():
    build_pcb()
    build_usb()
    build_jack()
    build_mcu()
    board = ET.parse(BRD).getroot().find("drawing/board")
    elements = {e.get("name"): e for e in board.find("elements")}

    for name, count in (("IOL", 8), ("IOH", 10), ("AD", 6), ("POWER", 8)):
        e = elements[name]
        female_header(name, name, float(e.get("x")), float(e.get("y")), count)

    chips = {
        "C0603-ROUND": ("Capacitors", "Capacitor", 1.6, 0.8, 0.8, "Ceramic_Tan"),
        "R0603-ROUND": ("Resistors", "Resistor", 1.6, 0.8, 0.5, "IC_Package_Black"),
        "CT/CN0603": ("Semiconductors", "Varistor", 1.6, 0.8, 0.8, "Ceramic_Tan"),
        "0805": ("PowerComponents", "Ferrite", 2.0, 1.25, 0.85, "Ferrite_Grey"),
    }
    leds = {"ON": ("LED_Lens_Green", "Green"), "L": ("LED_Lens_Yellow", "Yellow"),
            "TX": ("LED_Lens_Yellow", "Yellow"), "RX": ("LED_Lens_Yellow", "Yellow")}
    skipped = []
    for name, e in elements.items():
        if (e.get("rot") or "").startswith("M"):
            continue
        package, value = e.get("package"), e.get("value")
        x, y, rot = float(e.get("x")), float(e.get("y")), element_rotation(e)
        if package in chips:
            group, label, length, width, height, body = chips[package]
            chip(f"{label}_{name}", group, x, y, rot, length, width, height, body, name, value)
        elif package == "CHIP-LED0805":
            led(name, x, y, rot, leds[name][0], leds[name][1])
        elif package == "CAY16":
            resistor_array(name, x, y, rot, value)
        elif package == "2X03":
            male_header_2x3(name, name, x, y)
            if rot:
                bpy.data.objects[f"Header_{name}"].rotation_euler.z = math.radians(rot)
                for n in range(1, 7):
                    bpy.data.objects[f"Header_{name}_Pin{n}"].rotation_euler.z = math.radians(rot)
        elif package == "MLF32":
            build_usb_controller(x, y, rot)
        elif package == "SOT223":
            sot223(x, y, rot)
        elif package == "SOT-23":
            sot23(f"Transistor_{name}", "Semiconductors", x, y, rot, name, value)
        elif package == "SOT23-DBV":
            sot23(f"Regulator_{name}_SOT23-5", "PowerComponents", x, y, rot, name, value, five=True)
        elif package == "MSOP08":
            msop8(x, y, rot)
        elif package == "SMB":
            diode_smb(x, y, rot)
        elif package == "MINIMELF":
            minimelf(name, x, y, rot, value)
        elif package == "L1812":
            fuse(x, y, rot)
        elif package == "QS":
            crystal(x, y, rot)
        elif package == "RESONATOR":
            resonator(x, y, rot)
        elif package == "PANASONIC_D":
            electrolytic(name, x, y, rot)
        elif package == "TS42":
            button(x, y, rot)
        else:
            skipped.append((name, package))
    print("Not modelled as geometry:", skipped)


# ---------------------------------------------------------------- render, export, record


def setup_render():
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = 900
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = "RGBA"
    world = bpy.data.worlds.new("Studio")
    world.use_nodes = True
    # Calibrated so the rendered solder mask matches the blue measured in the reference photo.
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.9, 0.9, 0.9, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = WORLD_STRENGTH
    scene.world = world
    for name, loc, energy, size in (("Key", (-0.12, -0.14, 0.2), KEY_ENERGY, 0.25),
                                    ("Fill", (0.16, 0.08, 0.14), KEY_ENERGY * 0.4, 0.3)):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.size = size
        light = bpy.data.objects.new(name, data)
        scene.collection.objects.link(light)
        light.location = loc
        light.rotation_euler = Vector(loc).to_track_quat("Z", "Y").to_euler()


def camera_at(location, target=(0, 0, 0.004), lens=85, ortho=None):
    data = bpy.data.cameras.new("Cam")
    data.lens = lens
    data.clip_start = 0.001
    data.clip_end = 5
    if ortho:
        data.type = "ORTHO"
        data.ortho_scale = ortho
    cam = bpy.data.objects.new("Cam", data)
    scene.collection.objects.link(cam)
    cam.location = location
    if abs(location[0]) < 1e-3 and abs(location[1]) < 1e-3:
        cam.rotation_euler = (0, 0, 0)  # straight down, with the board's y pointing up the image
    else:
        cam.rotation_euler = (Vector(location) - Vector(target)).to_track_quat("Z", "Y").to_euler()
    scene.camera = cam
    return cam


def render(path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def render_views():
    os.makedirs(RENDERS, exist_ok=True)
    views = {
        "top": ((0, 0.00001, 0.4), 0.095), "front": ((0, -0.4, 0.008), 0.095),
        "rear": ((0, 0.4, 0.008), 0.095), "left": ((-0.4, 0, 0.008), 0.095),
        "right": ((0.4, 0, 0.008), 0.095), "iso": ((-0.17, -0.2, 0.2), 0.1),
    }
    for name, (loc, scale) in ({} if "--reference-only" in sys.argv else views).items():
        cam = camera_at(loc, ortho=scale)
        render(os.path.join(RENDERS, f"{name}.png"))
        bpy.data.objects.remove(cam)
    # Framed to match the store's near-orthographic photos, at 7.52 px/mm.
    scene.render.resolution_x, scene.render.resolution_y = 1286, 964
    for name, loc, rotation in (("store_front", (-0.00377, -0.00007, 0.4), (0, 0, 0)),
                                ("store_back", (-0.0035, -0.00007, -0.4), (0, math.pi, 0))):
        data = bpy.data.cameras.new(name)
        data.type = "ORTHO"
        data.ortho_scale = 0.0855
        data.clip_start = 0.001
        data.clip_end = 5
        cam = bpy.data.objects.new(name, data)
        scene.collection.objects.link(cam)
        cam.location = loc
        cam.rotation_euler = rotation
        scene.camera = cam
        render(os.path.join(RENDERS, f"{name}.png"))
        bpy.data.objects.remove(cam)


def write_inventory():
    with open(os.path.join(HERE, "source", "inventory.json"), "w", encoding="utf-8") as f:
        json.dump({
            "objects": inventory,
            "materials": sorted(m.name for m in bpy.data.materials if m.users),
        }, f, indent=1)


def export():
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(HERE, "model.glb"), export_format="GLB", export_yup=True,
        export_apply=False, export_extras=True, export_cameras=False, export_lights=False,
        export_image_format="AUTO", export_materials="EXPORT", export_tangents=False,
    )


build_all()
write_inventory()
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "model.blend"), compress=True)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile(compress=True)
export()
tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
print("objects", sum(1 for o in bpy.data.objects if o.type == "MESH"), "polygons", tris)
if "--no-render" not in sys.argv:
    setup_render()
    render_views()
print("done")
