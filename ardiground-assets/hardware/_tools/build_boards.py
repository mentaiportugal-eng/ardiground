"""Turn official CAD data into a finished GLB for each board.

Run after fetch_cad.py:
    blender --background --factory-startup --python build_boards.py -- [slug ...] [--no-render]
"""
import json
import math
import os
import re
import xml.etree.ElementTree as ET
import subprocess
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from boards import BOARDS  # noqa: E402

ASSETS = os.path.dirname(HERE)
WEB = os.path.join(os.path.dirname(os.path.dirname(ASSETS)), 'frontend', 'angular-app', 'public', 'models', 'hardware')
LOCAL = os.path.join(os.environ['LOCALAPPDATA'], 'ardiground-3d')
CACHE = os.path.join(LOCAL, 'cad-cache')
PYTHON = os.path.join(LOCAL, 'venv', 'Scripts', 'python.exe')
LICENCE = 'CC BY-SA 4.0'

# Which way round each model must turn to match the store's top-down photo.
ROTATE = {'modulino': -90, 'arduino-nano-motor-carrier': -90}


def linear(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba(hex_colour):
    h = hex_colour.lstrip('#')
    return (linear(int(h[0:2], 16)), linear(int(h[2:4], 16)), linear(int(h[4:6], 16)), 1.0)


def principled(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    return mat, mat.node_tree.nodes['Principled BSDF']


def solid(name, hex_colour, metallic=0.0, roughness=0.5):
    mat, bsdf = principled(name)
    bsdf.inputs['Base Color'].default_value = rgba(hex_colour)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat


def textured(name, path):
    mat, bsdf = principled(name)
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = bpy.data.images.load(path)
    mat.node_tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.42
    bsdf.inputs['Specular IOR Level'].default_value = 0.12
    return mat


def tune_cad_materials(skip, recolour):
    """STEP colours have no surface finish, so metals are recognised by their colour.

    `recolour` replaces CAD placeholder colours with the part's real colour from the store photo.
    """
    for mat in bpy.data.materials:
        if mat in skip or not mat.use_nodes:
            continue
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        if bsdf is None:
            continue
        r, g, b = bsdf.inputs['Base Color'].default_value[:3]
        replaced = False
        for (match, (colour, metal, rough)) in recolour.items():
            if all(abs(a - c) < 0.012 for a, c in zip((r, g, b), match)):
                bsdf.inputs['Base Color'].default_value = rgba(colour)
                bsdf.inputs['Metallic'].default_value = metal
                bsdf.inputs['Roughness'].default_value = rough
                replaced = True
                break
        if replaced:
            continue
        spread = max(r, g, b) - min(r, g, b)
        if r > 0.8 and 0.4 < g < 0.8 and b < 0.45:
            metal, rough = 1.0, 0.32  # gold plating
        elif spread < 0.05 and 0.3 < r < 0.86:
            metal, rough = 0.85, 0.36  # tin, nickel, can shields
        else:
            metal, rough = 0.0, 0.5
        bsdf.inputs['Metallic'].default_value = metal
        bsdf.inputs['Roughness'].default_value = rough


def bounds(objects):
    corners = [o.matrix_world @ Vector(c) for o in objects for c in o.bound_box]
    lo = Vector(min(c[i] for c in corners) for i in range(3))
    hi = Vector(max(c[i] for c in corners) for i in range(3))
    return lo, hi


def flatten():
    """Drops the CAD hierarchy, keeps every part where it is, and removes empty nodes."""
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    worlds = {o: o.matrix_world.copy() for o in meshes}
    for o in meshes:
        o.parent = None
        o.matrix_world = worlds[o]
    for o in [o for o in bpy.data.objects if o.type != 'MESH']:
        bpy.data.objects.remove(o)
    bpy.context.view_layer.update()
    return meshes


def find_pcb(meshes, thickness=(0.0007, 0.0023)):
    best, best_area = None, 0.0
    for o in meshes:
        lo, hi = bounds([o])
        size = sorted(hi - lo)
        if thickness[0] <= size[0] <= thickness[1] and size[1] * size[2] > best_area:
            best, best_area = o, size[1] * size[2]
    return best


def normalise(meshes, pcb, rotate_deg):
    """Component side up, PCB centred at the origin with its underside at z = 0."""
    lo, hi = bounds([pcb])
    axis = min(range(3), key=lambda i: hi[i] - lo[i])
    middle = (lo[axis] + hi[axis]) / 2
    others = [o for o in meshes if o is not pcb]
    above = sum(1 if (o.matrix_world.translation[axis] + sum(bounds([o])[k][axis] for k in (0, 1)) / 2) / 2 > middle else -1 for o in others)
    normal = Vector((0, 0, 0))
    normal[axis] = 1 if above >= 0 else -1
    turn = normal.rotation_difference(Vector((0, 0, 1))).to_matrix().to_4x4()
    spin = Matrix.Rotation(math.radians(rotate_deg), 4, 'Z')
    for o in meshes:
        o.matrix_world = spin @ turn @ o.matrix_world
    bpy.context.view_layer.update()
    lo, hi = bounds([pcb])
    shift = Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    for o in meshes:
        o.matrix_world = shift @ o.matrix_world
    bpy.context.view_layer.update()
    return bounds([pcb])


def find_holes(pcb, width, height):
    """Round holes through the board, as (x, y, radius) in mm from the top-left of the photo."""
    bm = bmesh.new()
    bm.from_mesh(pcb.data)
    bm.transform(pcb.matrix_world)
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    side = {f for f in bm.faces if abs(f.normal.z) < 0.3}
    holes, seen = [], set()
    for start in side:
        if start in seen:
            continue
        seen.add(start)
        stack, island = [start], []
        while stack:
            face = stack.pop()
            island.append(face)
            for edge in face.edges:
                for other in edge.link_faces:
                    if other in side and other not in seen:
                        seen.add(other)
                        stack.append(other)
        xs = [v.co.x for f in island for v in f.verts]
        ys = [v.co.y for f in island for v in f.verts]
        dx, dy = max(xs) - min(xs), max(ys) - min(ys)
        if 0 < dx < 0.008 and abs(dx - dy) < 0.25 * max(dx, dy):
            cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
            # A hole's walls face its centre. A rounded outer corner's face away from it.
            inward = sum(f.normal.x * (cx - f.calc_center_median().x) + f.normal.y * (cy - f.calc_center_median().y) for f in island)
            if inward > 0:
                holes.append([round(cx * 1000 + width / 2, 3), round(height / 2 - cy * 1000, 3), round(dx * 500, 3)])
    bm.free()
    return holes


def dress_pcb(pcb, slug, spec, out_dir, width, height, pads=(), extra_holes=()):
    """The real mask colour and printed labels on the top face."""
    os.makedirs(os.path.join(out_dir, 'textures'), exist_ok=True)
    geometry = {'width_mm': round(width, 3), 'height_mm': round(height, 3), 'holes': find_holes(pcb, width, height) + list(extra_holes), 'pads': list(pads)}
    json_path = os.path.join(out_dir, 'textures', 'geometry.json')
    with open(json_path, 'w', encoding='utf-8') as f:
        json.dump(geometry, f)
    png = os.path.join(out_dir, 'textures', 'pcb_top.png')
    subprocess.run([PYTHON, os.path.join(HERE, 'make_board_textures.py'), slug, json_path, png], check=True)
    mesh = pcb.data.copy()
    pcb.data = mesh
    mesh.materials.clear()
    top = textured('PCB_Top', png)
    bottom = solid('PCB_Bottom', spec['mask'], 0.0, 0.45)
    edge = solid('PCB_Edge', '#ddd6bf', 0.0, 0.7)
    for material in (top, bottom, edge):
        mesh.materials.append(material)
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    uv = mesh.uv_layers.new(name='UVMap')
    world = pcb.matrix_world
    rotation = world.to_3x3()
    for poly in mesh.polygons:
        nz = (rotation @ poly.normal).z
        poly.material_index = 0 if nz > 0.5 else 1 if nz < -0.5 else 2
        poly.use_smooth = False
        for li in poly.loop_indices:
            co = world @ mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv = (co.x * 1000 / width + 0.5, co.y * 1000 / height + 0.5)
    pcb.name = 'PCB'
    return geometry, {top, bottom, edge}


def organise(meshes, pcb):
    root = bpy.data.objects.new('HardwareModel', None)
    bpy.context.scene.collection.objects.link(root)
    count = 0
    for o in meshes:
        world = o.matrix_world.copy()
        o.parent = root
        o.matrix_world = world
        if o is not pcb:
            count += 1
            o.name = f'Part_{count:03d}'
    return root


def quiet_light():
    scene = bpy.context.scene
    world = bpy.data.worlds.new('Studio')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.9, 0.9, 0.9, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 0.78
    scene.world = world
    data = bpy.data.lights.new('Key', 'AREA')
    data.energy = 0.14
    data.size = 0.2
    light = bpy.data.objects.new('Key', data)
    scene.collection.objects.link(light)
    light.location = (-0.1, -0.12, 0.18)
    light.rotation_euler = Vector(light.location).to_track_quat('Z', 'Y').to_euler()
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 28
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = 'Standard'
    scene.render.film_transparent = True
    scene.render.image_settings.color_mode = 'RGBA'


def render(out_dir, meshes):
    scene = bpy.context.scene
    os.makedirs(os.path.join(out_dir, 'renders'), exist_ok=True)
    quiet_light()
    lo, hi = bounds(meshes)
    span = max(hi.x - lo.x, hi.y - lo.y)
    centre = (lo + hi) / 2
    for name, location, rotation, scale in (
        ('top', (centre.x, centre.y, 0.4), (0, 0, 0), span * 1.08),
        ('iso', (centre.x - span * 1.6, centre.y - span * 1.9, span * 2.0), None, span * 1.45),
    ):
        data = bpy.data.cameras.new(name)
        data.type = 'ORTHO'
        data.ortho_scale = scale
        data.clip_start = 0.001
        data.clip_end = 5
        cam = bpy.data.objects.new(name, data)
        scene.collection.objects.link(cam)
        cam.location = location
        cam.rotation_euler = rotation or (Vector(location) - centre).to_track_quat('Z', 'Y').to_euler()
        scene.camera = cam
        scene.render.resolution_x = scene.render.resolution_y = 640
        scene.render.filepath = os.path.join(out_dir, 'renders', name + '.png')
        bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(cam)


def finish(slug, spec, meshes, pcb, out_dir, width, height, thickness, note, status):
    os.makedirs(out_dir, exist_ok=True)
    glb = os.path.join(out_dir, 'model.glb')
    bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', export_yup=True, export_cameras=False, export_lights=False, export_extras=True, export_image_format='AUTO', export_materials='EXPORT')
    os.makedirs(WEB, exist_ok=True)
    with open(glb, 'rb') as source, open(os.path.join(WEB, slug + '.glb'), 'wb') as copy:
        copy.write(source.read())
    lo, hi = bounds(meshes)
    tris = 0
    for o in meshes:
        tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
    meta = {
        'schema': 'ardiground.hardware-model/1',
        'catalogue_slug': slug, 'product_name': spec['product'], 'manufacturer': 'Arduino', 'model': spec['sku'],
        'units': 'metres in model.glb; millimetres in this file',
        'model_origin': 'Middle of the PCB, on its underside. +X and -glTF Z match the store top-down photo.',
        'pcb_mm': {'width': round(width, 2), 'height': round(height, 2), 'thickness': round(thickness, 2), 'status': 'from official CAD data' if status != 'generated' else 'from official layout data'},
        'overall_mm': [round((hi[i] - lo[i]) * 1000, 2) for i in range(3)],
        'parts': len(meshes), 'triangles': tris,
        'geometry': note,
        'printed_labels': 'Redrawn as vector text from the store photo; only readable text. Positions are measured from the photo (about +/-0.5 mm).',
        'provenance': {'cad': spec['cad'], 'cad_licence': LICENCE, 'credit': 'Arduino', 'visual_reference': spec['store'], 'visual_reference_note': 'Viewed to read labels and sample colours. Not stored or redistributed here.'},
        'web_path': f'models/hardware/{slug}.glb',
        'verification': {'status': status, 'compared_with_store_photo': 'visually, top-down'},
        'trademark_note': "The Arduino name and logo appear because they are printed on the real board. Review Arduino's trademark policy before a commercial launch.",
    }
    with open(os.path.join(out_dir, 'hardware.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(meta, f, indent=2)
    print('BUILT', slug, 'parts', len(meshes), 'tris', tris, 'pcb', round(width, 2), round(height, 2), 'all', meta['overall_mm'], 'holes', len(json.load(open(os.path.join(out_dir, 'textures', 'geometry.json')))['holes']), 'kB', os.path.getsize(glb) // 1024)


def build_step(slug, spec, renders):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(CACHE, slug, 'raw.glb'))
    meshes = flatten()
    pcb = find_pcb(meshes)
    lo, hi = normalise(meshes, pcb, ROTATE.get(slug, ROTATE.get('modulino' if 'modulino' in slug else 'nano', 0)))
    # Header strips are in some CAD files but not on the board the store sells.
    if spec.get('drop_tall_rows'):
        for o in [o for o in meshes if o is not pcb]:
            a, b = bounds([o])
            if max(b.x - a.x, b.y - a.y) > 0.015 and (b.z - a.z) > 0.008:
                meshes.remove(o)
                bpy.data.objects.remove(o)
    width, height, thickness = ((hi - lo)[i] * 1000 for i in range(3))
    out_dir = os.path.join(ASSETS, slug)
    _, skip = dress_pcb(pcb, slug, spec, out_dir, width, height)
    tune_cad_materials(skip, spec.get('recolour', {}))
    organise(meshes, pcb)
    finish(slug, spec, meshes, pcb, out_dir, width, height, thickness, "Arduino's official STEP model, converted without changing its geometry.", 'official_cad')
    if renders:
        render(out_dir, meshes)


def rounded_board(width, height, radius, holes, thickness=1.6):
    """A PCB with real mounting holes, in millimetres, as the object named PCB."""
    curve = bpy.data.curves.new('outline', 'CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'
    curve.extrude = thickness / 2000
    curve.resolution_u = 1

    def add(points):
        spline = curve.splines.new('POLY')
        spline.points.add(len(points) - 1)
        for point, (x, y) in zip(spline.points, points):
            point.co = (x / 1000, y / 1000, 0, 1)
        spline.use_cyclic_u = True

    w, h = width / 2, height / 2
    outline = []
    for cx, cy, start in ((w - radius, h - radius, 0), (-w + radius, h - radius, 90), (-w + radius, -h + radius, 180), (w - radius, -h + radius, 270)):
        outline += [(cx + radius * math.cos(math.radians(start + 10 * i)), cy + radius * math.sin(math.radians(start + 10 * i))) for i in range(10)]
    add(outline)
    for x, y, r in holes:
        add([(x + r * math.cos(math.radians(-a)), y + r * math.sin(math.radians(-a))) for a in range(0, 360, 12)])
    temp = bpy.data.objects.new('temp', curve)
    bpy.context.scene.collection.objects.link(temp)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(temp.evaluated_get(depsgraph))
    bpy.data.objects.remove(temp)
    pcb = bpy.data.objects.new('PCB', mesh)
    bpy.context.scene.collection.objects.link(pcb)
    pcb.location = (0, 0, thickness / 2000)
    bpy.context.view_layer.update()
    return pcb


def build_altium(slug, spec, renders):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with open(os.path.join(CACHE, slug, 'bodies.json'), encoding='utf-8') as f:
        bodies = json.load(f)
    # In the board file's own frame, the board's long side runs along y.
    W, H, thick = 50.0, 80.0, 1.6
    inset = 2.5
    pcb = rounded_board(W, H, 2.6, [(sx * (W / 2 - inset), sy * (H / 2 - inset), 1.6) for sx in (1, -1) for sy in (1, -1)], thick)
    meshes = [pcb]
    library = {}
    for body in bodies:
        # Connectors sit beside underside parts, so the nearest-part test can mislabel them.
        if body['layer'] != 'TOP' and 'Header' not in body['name']:
            continue
        if body['glb'] not in library:
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=os.path.join(CACHE, slug, body['glb']))
            imported = [o for o in bpy.data.objects if o not in before]
            parts = [(o.data, o.matrix_world.copy()) for o in imported if o.type == 'MESH']
            for o in imported:
                bpy.data.objects.remove(o)
            library[body['glb']] = parts
        rz = math.radians
        placement = (Matrix.Translation(((body['x'] - W / 2) / 1000, (body['y'] - H / 2) / 1000, (thick + body['dz']) / 1000))
                     @ Matrix.Rotation(rz(body['rot']), 4, 'Z') @ Matrix.Rotation(rz(body['rz']), 4, 'Z') @ Matrix.Rotation(rz(body['ry']), 4, 'Y') @ Matrix.Rotation(rz(body['rx']), 4, 'X'))
        for data, local in library[body['glb']]:
            o = bpy.data.objects.new(body['name'], data)
            bpy.context.scene.collection.objects.link(o)
            # glTF is y-up, and the importer turned that into z-up; the board file expects the STEP's own axes.
            o.matrix_world = placement @ Matrix.Rotation(math.radians(-90), 4, 'X') @ local
            meshes.append(o)
    bpy.context.view_layer.update()
    spin = Matrix.Rotation(math.radians(ROTATE.get(slug, 0)), 4, 'Z')
    for o in meshes:
        o.matrix_world = spin @ o.matrix_world
    bpy.context.view_layer.update()
    lo, hi = bounds([pcb])
    width, height = (hi.x - lo.x) * 1000, (hi.y - lo.y) * 1000
    out_dir = os.path.join(ASSETS, slug)
    _, skip = dress_pcb(pcb, slug, spec, out_dir, width, height)
    tune_cad_materials(skip, spec.get('recolour', {}))
    paint_parts(meshes, pcb, spec.get('part_colours', ()), width)
    organise(meshes, pcb)
    finish(slug, spec, meshes, pcb, out_dir, width, height, thick, "Each part is Arduino's own 3D model, placed where the official board file puts it. Mounting holes are estimated from the store photo; the small parts on the underside are not included.", 'official_cad')
    if renders:
        render(out_dir, meshes)


def paint_parts(meshes, pcb, rules, width):
    """Real plastic colours for parts that share one CAD model, chosen by name and place."""
    for o in meshes:
        if o is pcb:
            continue
        x = o.matrix_world.translation.x * 1000 + width / 2
        for pattern, colour, low, high in rules:
            if re.search(pattern, o.name) and low <= x <= high:
                data = o.data.copy()
                o.data = data
                new = solid(f'Plastic_{colour.lstrip("#")}', colour, 0.0, 0.5)
                if not data.materials:
                    data.materials.append(new)
                for i, material in enumerate(data.materials):
                    if material is not None and material.use_nodes and material.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value[0] > 0.9:
                        data.materials[i] = new
                break


class Library:
    """Plain materials for parts that have no CAD model."""

    def __init__(self):
        self.items = {}

    def get(self, name, colour, metal=0.0, rough=0.5):
        if name not in self.items:
            self.items[name] = solid(name, colour, metal, rough)
        return self.items[name]


def add_part(name, boxes, x, y, rot, meshes):
    """One object made of boxes: (cx, cy, z0, sx, sy, sz, material), in local millimetres."""
    bm = bmesh.new()
    mesh = bpy.data.meshes.new(name)
    slots = []
    for cx, cy, z0, sx, sy, sz, material in boxes:
        if material not in slots:
            slots.append(material)
            mesh.materials.append(material)
        made = bmesh.ops.create_cube(bm, size=1.0)
        verts = made['verts']
        bmesh.ops.scale(bm, vec=(sx / 1000, sy / 1000, sz / 1000), verts=verts)
        bmesh.ops.translate(bm, vec=(cx / 1000, cy / 1000, (z0 + sz / 2) / 1000), verts=verts)
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = slots.index(material)
    bm.to_mesh(mesh)
    bm.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    o.location = (x / 1000, y / 1000, 0)
    o.rotation_euler = (0, 0, math.radians(rot))
    meshes.append(o)
    return o


def package_size(package):
    match = re.search(r'(?:P|-|R|C)?(\d{3,4})X(\d{2,4})(?:X(\d{2,3}))?', package)
    if not match:
        return None
    a, b, c = match.groups()
    if len(a) == 4 and c is None:
        return int(a[:2]) / 10, int(a[2:]) / 10, int(b) / 100
    return int(a) / 100, int(b) / 100, (int(c) / 100 if c else 0.9)


NAMED = {'MPM3610': (3.0, 5.0, 1.6), 'LGA14L': (3.0, 2.5, 0.8), 'HCLGA': (4.0, 3.0, 1.0), 'LSM9DS1': (3.5, 3.0, 1.0), 'LPS22H': (2.0, 2.0, 0.8), 'HTS221': (2.0, 2.0, 0.9), 'APDS9960': (3.9, 2.4, 1.3),
         'TQFP48': (7.0, 7.0, 1.1), 'HVQFN24': (4.0, 4.0, 0.9), 'SOT363': (2.0, 1.3, 1.0), 'SOT25': (3.0, 1.6, 1.1), 'SMLP34RGB': (1.0, 1.0, 0.5)}
SKIP = ('FRAME', 'FD-', 'TP-', 'SJ', '1X15', '2X03', 'U.FL')


def small_parts(name, package, value, x, y, rot, meshes, lib):
    tin = lib.get('Metal_Tin', '#c9c5b8', 1.0, 0.38)
    black = lib.get('IC_Black', '#262624')
    if value and value.upper().startswith('DNP'):
        return
    if any(package.startswith(s) for s in SKIP):
        return
    if package.startswith('NINA'):
        can = lib.get('Metal_Can', '#c7c4bb', 1.0, 0.35)
        label = lib.get('Module_Label', '#f2f2ef', 0.0, 0.6)
        green = lib.get('Antenna_PCB', '#1d6b52', 0.0, 0.5)
        add_part(name, [(0, 0, 1.6, 11.6, 10.0, 2.2, can), (-0.9, 0, 3.8, 7.6, 7.4, 0.02, label), (5.7, 0, 1.6, 0.5, 10.0, 2.25, green)], x, y, rot, meshes)
        return
    if package.startswith('ZX62'):
        add_part(name, [(0, 0, 1.6, 7.6, 5.4, 2.9, lib.get('Metal_USB', '#d8d3cc', 1.0, 0.4))], x, y, rot, meshes)
        return
    if package.startswith('C&K'):
        add_part(name, [(0, 0, 1.6, 4.2, 3.2, 1.5, lib.get('Metal_Button', '#c9ced2', 0.9, 0.4)), (0, 0, 3.1, 1.8, 1.8, 0.6, lib.get('Button_Cap', '#e6e0d4', 0.0, 0.45))], x, y, rot, meshes)
        return
    size = next((v for k, v in NAMED.items() if k in package), None) or package_size(package)
    if size is None:
        print('UNSIZED', name, package)
        return
    sx, sy, sz = size
    z = 1.6
    prefix = re.match(r'[A-Z]+', name).group(0) if re.match(r'[A-Z]+', name) else ''
    if sx <= 2.2 and sy <= 1.4 and prefix in ('C', 'R', 'L', 'DL', 'LED', 'FB'):
        if prefix in ('DL', 'LED') or package.startswith('LED'):
            add_part(name, [(0, 0, z, sx, sy, sz * 0.6, lib.get('LED_Body', '#e8e4d8')), (0, 0, z + sz * 0.6, sx * 0.7, sy * 0.8, sz * 0.4, lib.get('LED_Lens', '#f2dea0', 0.0, 0.2))], x, y, rot, meshes)
            return
        body = lib.get('Ceramic_Tan', '#b59a72', 0.0, 0.6) if prefix == 'C' else black
        cap = sx * 0.16
        add_part(name, [(0, 0, z, sx - 2 * cap, sy, sz, body), (-(sx - cap) / 2, 0, z, cap, sy, sz, tin), ((sx - cap) / 2, 0, z, cap, sy, sz, tin)], x, y, rot, meshes)
        return
    add_part(name, [(0, 0, z, sx, sy, sz, black)], x, y, rot, meshes)


def nano_pad_marks(width, height):
    """Plated half-holes along both edges, printed on the texture for boards without CAD geometry."""
    pads = []
    for i in range(15):
        px_ = 3.81 + i * 2.54
        for y in (0.9, height - 0.9):
            pads.append([round(px_ * (width / 43.18), 3), y, 0.5])
    return pads


def build_generated(slug, spec, renders):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    root = None
    for d, _, names in os.walk(os.path.join(CACHE, slug)):
        if spec['file'] in names:
            root = os.path.join(d, spec['file'])
    lib = Library()
    meshes = []
    if root.endswith('.brd'):
        board = ET.parse(root).getroot().find('drawing/board')
        xs, ys = [], []
        for wire in board.find('plain').findall('wire'):
            if wire.get('layer') == '20':
                xs += [float(wire.get('x1')), float(wire.get('x2'))]
                ys += [float(wire.get('y1')), float(wire.get('y2'))]
        W, H = max(xs), max(ys)
        holes = [(float(h.get('x')) - W / 2, float(h.get('y')) - H / 2, float(h.get('drill')) / 2) for h in board.find('plain').findall('hole')]
        parts = [(e.get('name'), e.get('package'), e.get('value') or '', float(e.get('x')) - W / 2, float(e.get('y')) - H / 2, float((e.get('rot') or 'R0').lstrip('MSR') or 0)) for e in board.find('elements') if not (e.get('rot') or '').startswith('M')]
        note = "Part positions and package sizes come from Arduino's official board file. Part bodies are simplified boxes, since no 3D model is published."
    else:
        W, H = 43.18, 17.78
        holes = [(sx * (W / 2 - 1.27), sy * (H / 2 - 1.27), 0.825) for sx in (1, -1) for sy in (1, -1)]
        parts = []
        with open(root, encoding='latin1') as f:
            for line in f:
                bits = line.split()
                if len(bits) >= 5:
                    value, _, package = bits[4].lstrip('-').partition('-') if not bits[4].startswith('-') else ('', '', bits[4].lstrip('-'))
                    parts.append((bits[0], package, value, float(bits[1]) - W / 2, float(bits[2]) - H / 2, float(bits[3])))
        note = "Part positions come from Arduino's official placement file. Part bodies are simplified boxes sized from package names, since no 3D model is published."
    pcb = rounded_board(W, H, 0.5, holes)
    meshes.append(pcb)
    for name, package, value, x, y, rot in parts:
        small_parts(name, package, value, x, y, rot, meshes, lib)
    bpy.context.view_layer.update()
    out_dir = os.path.join(ASSETS, slug)
    pads = nano_pad_marks(W, H)
    os.makedirs(os.path.join(out_dir, 'textures'), exist_ok=True)
    _, skip = dress_pcb(pcb, slug, spec, out_dir, W, H, extra_holes=pads)
    organise(meshes, pcb)
    finish(slug, spec, meshes, pcb, out_dir, W, H, 1.6, note, 'generated')
    if renders:
        render(out_dir, meshes)


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    renders = '--no-render' not in args
    slugs = [a for a in args if not a.startswith('--')] or list(BOARDS)
    for slug in slugs:
        spec = BOARDS[slug]
        if spec['source'] == 'step':
            build_step(slug, spec, renders)
        elif spec['source'] == 'altium':
            build_altium(slug, spec, renders)
        else:
            build_generated(slug, spec, renders)


if __name__ == '__main__':
    main()
