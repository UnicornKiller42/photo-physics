"""Writes test/fixtures/pil-siglip.json: the second model's (SigLIP 2) pixel
chain computed with Pillow on small synthetic images, for test/siglip.test.js.

The chain is research/ship/PREPROCESS_siglip2.md: Lanczos to a 1024 long side
when larger, BILINEAR (reducing_gap=None) to a 256 short side (never below
224), a 224 crop at the floor-centred offsets, then (v/255 - 0.5) / 0.5 in
float32, NCHW. The fixture keeps the sizes, the crop box, SHA-256 sums of the
uint8 crop and of the float32 tensor, and a few tensor values.

Run from the repository root with a Python that has Pillow 13 and numpy:
    python -I scripts/pil-siglip-fixture.py
"""
import hashlib
import json

import numpy as np
from PIL import Image


def synth(w, h):
    # The same integer formula as synth() in test/detector-probe.test.js.
    y, x = np.mgrid[0:h, 0:w].astype(np.int64)
    out = np.zeros((h, w, 3), np.uint8)
    for c in range(3):
        out[..., c] = (x * x * 31 + y * y * 7 + x * y * 13 + x * 5 + y * 3 + c * 59 + ((x // 7 + y // 5) % 2) * 120) % 256
    return out


def sha(b):
    return hashlib.sha256(b).hexdigest()


cases = []
for w, h in [(300, 260), (150, 200), (224, 500), (1100, 700), (700, 1300)]:
    img = Image.fromarray(synth(w, h), 'RGB')
    case = {'w': w, 'h': h}
    if max(w, h) > 1024:
        s = 1024 / max(w, h)
        img = img.resize((round(w * s), round(h * s)), Image.LANCZOS)
        case['long'] = list(img.size)
    w2, h2 = img.size
    s = 256 / min(w2, h2)
    img = img.resize((max(224, round(w2 * s)), max(224, round(h2 * s))), Image.BILINEAR, reducing_gap=None)
    W, H = img.size
    l, t = (W - 224) // 2, (H - 224) // 2
    crop = np.asarray(img.crop((l, t, l + 224, t + 224)), dtype=np.uint8)
    x = ((crop.astype(np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)
    assert x.dtype == np.float32
    flat = np.ascontiguousarray(x).reshape(-1)
    case.update({
        'resized': [W, H],
        'box': [l, t],
        'rgb_sha256': sha(np.ascontiguousarray(crop).tobytes()),
        'tensor_sha256': sha(flat.astype('<f4').tobytes()),
        'samples': {str(i): float(flat[i]) for i in [0, 1, 223, 224 * 224 - 1, 224 * 224, 2 * 224 * 224 + 5000, 3 * 224 * 224 - 1]},
    })
    cases.append(case)

with open('test/fixtures/pil-siglip.json', 'w') as f:
    json.dump({'pillow': Image.__version__, 'numpy': np.__version__, 'cases': cases}, f, indent=1)
    f.write('\n')
print(f'wrote test/fixtures/pil-siglip.json ({len(cases)} cases)')
