"""Side-by-side and overlay of the reference photo and the render from its solved camera."""
import os
import sys
from PIL import Image

here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ref = Image.open(os.path.join(here, "reference.png")).convert("RGB").resize((1000, 1000), Image.LANCZOS)
src = Image.open(os.path.join(here, "renders", "reference_view.png")).convert("RGBA").resize((1000, 1000), Image.LANCZOS)
ren = Image.new("RGB", src.size, "white")
ren.paste(src, mask=src.getchannel("A"))
sheet = Image.new("RGB", (2000, 1000), "white")
sheet.paste(ref, (0, 0))
sheet.paste(ren, (1000, 0))
sheet.save(os.path.join(here, "renders", "comparison.png"))
Image.blend(ref, ren, 0.5).save(os.path.join(here, "renders", "overlay.png"))

import numpy as np
a, b = np.asarray(ref, float), np.asarray(ren, float)
for name, (x, y) in {"pcb_blue": (560, 330), "pcb_blue_2": (450, 575), "pcb_blue_3": (800, 470)}.items():
    p = a[y-8:y+8, x-8:x+8].reshape(-1, 3)
    q = b[y-8:y+8, x-8:x+8].reshape(-1, 3)
    print(name, "photo", np.median(p, axis=0).astype(int), "render", np.median(q, axis=0).astype(int))
