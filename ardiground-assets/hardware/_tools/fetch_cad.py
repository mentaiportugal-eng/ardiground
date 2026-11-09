"""Download each board's official CAD archive and, where it is a STEP file, convert it to GLB.

The archives stay in a local cache: the repository records where they came from, not copies.
Run with the ardiground-3d Python:  python fetch_cad.py [slug ...]
"""
import gzip
import io
import json
import os
import re
import sys
import tarfile
import urllib.request
import zipfile
import zlib

import cascadio
import olefile

from boards import BOARDS

CACHE = os.path.join(os.environ['LOCALAPPDATA'], 'ardiground-3d', 'cad-cache')


def unpack(data: bytes, target: str) -> None:
    if data[:2] == b'\x1f\x8b':
        data = gzip.decompress(data)
    buffer = io.BytesIO(data)
    if zipfile.is_zipfile(buffer):
        with zipfile.ZipFile(buffer) as archive:
            members = [m for m in archive.namelist() if '..' not in m and not m.startswith('/') and '__MACOSX' not in m]
            archive.extractall(target, members=members)
        return
    buffer.seek(0)
    with tarfile.open(fileobj=buffer) as archive:
        archive.extractall(target, filter='data')


MIL = 0.0254


def extract_altium(path: str, target: str) -> None:
    """Writes each embedded STEP model as GLB, and bodies.json saying where each one sits."""
    ole = olefile.OleFileIO(path)
    models = {}
    data = ole.openstream('Models/Data').read()
    pos = index = 0
    while pos < len(data):
        size = int.from_bytes(data[pos:pos + 4], 'little')
        text = data[pos + 4:pos + 4 + size].decode('latin1')
        pos += 4 + size
        identifier = re.search(r'ID=([^|\x00]+)', text).group(1)
        models.setdefault(identifier, index)
        index += 1
    component = ole.openstream('Components6/Data').read().decode('latin1')
    placed = [(float(x) * MIL, float(y) * MIL, layer) for layer, x, y in re.findall(r'LAYER=(\w+)\|.*?\|X=([-\d.]+)mil\|Y=([-\d.]+)mil', component)]
    body = ole.openstream('ComponentBodies6/Data').read().decode('latin1')
    pattern = (r'MODELID=([^|]+)\|MODEL.CHECKSUM=[^|]*\|MODEL.EMBED=TRUE\|MODEL.NAME=([^|]*)\|MODEL.2D.X=([-\d.]+)mil\|MODEL.2D.Y=([-\d.]+)mil\|'
               r'MODEL.2D.ROTATION=([-\d.]+)\|MODEL.3D.ROTX=([-\d.]+)\|MODEL.3D.ROTY=([-\d.]+)\|MODEL.3D.ROTZ=([-\d.]+)\|MODEL.3D.DZ=([-\d.]+)mil')
    bodies = []
    folder = os.path.join(target, 'models')
    os.makedirs(folder, exist_ok=True)
    for model_id, name, x, y, rot, rx, ry, rz, dz in re.findall(pattern, body):
        index = models.get(model_id)
        if index is None:
            continue
        glb = os.path.join(folder, f'{index}.glb')
        if not os.path.exists(glb):
            step = os.path.join(folder, f'{index}.step')
            with open(step, 'wb') as out:
                out.write(zlib.decompress(ole.openstream(f'Models/{index}').read()))
            cascadio.step_to_glb(step, glb, tol_linear=0.03, tol_angular=0.6)
            os.remove(step)
        mx, my = float(x) * MIL, float(y) * MIL
        nearest = min(placed, key=lambda c: (c[0] - mx) ** 2 + (c[1] - my) ** 2)
        bodies.append({'glb': f'models/{index}.glb', 'name': name, 'x': mx, 'y': my, 'rot': float(rot), 'rx': float(rx), 'ry': float(ry), 'rz': float(rz), 'dz': float(dz) * MIL, 'layer': nearest[2]})
    with open(os.path.join(target, 'bodies.json'), 'w', encoding='utf-8') as f:
        json.dump(bodies, f)
    print('altium bodies', len(bodies), 'models', len({b['glb'] for b in bodies}))


def main() -> None:
    for slug in sys.argv[1:] or BOARDS:
        board = BOARDS[slug]
        target = os.path.join(CACHE, slug)
        os.makedirs(target, exist_ok=True)
        request = urllib.request.Request(board['cad'], headers={'User-Agent': 'ardiground-asset-build'})
        unpack(urllib.request.urlopen(request, timeout=180).read(), target)
        if board['source'] == 'step':
            step = next(os.path.join(d, n) for d, _, names in os.walk(target) for n in names if n.lower().endswith(('.step', '.stp')))
            cascadio.step_to_glb(step, os.path.join(target, 'raw.glb'), tol_linear=0.03, tol_angular=0.5)
        if board['source'] == 'altium':
            doc = next(os.path.join(d, n) for d, _, names in os.walk(target) for n in names if n == board['file'])
            extract_altium(doc, target)
        print(slug, 'ok')


if __name__ == '__main__':
    main()
