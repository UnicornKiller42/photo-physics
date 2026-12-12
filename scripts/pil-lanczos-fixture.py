"""Writes test/fixtures/pil-lanczos-rgb.json: Pillow LANCZOS resizes of small
RGB images, and SHA-256 sums of the AI check's whole pixel chain on two larger
synthetic images, for test/detector-probe.test.js.

Run from the repository root with a Python that has Pillow 13 and numpy:
    python -I scripts/pil-lanczos-fixture.py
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


def sha(a):
    return hashlib.sha256(np.ascontiguousarray(a, np.uint8).tobytes()).hexdigest()


def centre(img):
    w, h = img.size
    if max(w, h) > 1024:
        s = 1024 / max(w, h)
        img = img.resize((round(w * s), round(h * s)), Image.LANCZOS)
    w, h = img.size
    s = 440 / min(w, h)
    img = img.resize((round(w * s), round(h * s)), Image.BILINEAR, reducing_gap=None)
    W, H = img.size
    l, t = (W - 384) // 2, (H - 384) // 2
    return img.crop((l, t, l + 384, t + 384))


def tiles(img):
    w, h = img.size
    if min(w, h) < 384:
        s = 384 / min(w, h)
        img = img.resize((max(384, round(w * s)), max(384, round(h * s))), Image.BILINEAR)
        w, h = img.size
    return [img.crop((x, y, x + 384, y + 384)) for x, y in [(0, 0), (w - 384, 0), (0, h - 384), (w - 384, h - 384)]]


rng = np.random.default_rng(13)
src = rng.integers(0, 256, size=(61, 97, 3), dtype=np.uint8)
im = Image.fromarray(src, 'RGB')
cases = []
for ow, oh in [(40, 25), (13, 9), (64, 61), (97, 30), (50, 61), (150, 90), (96, 60), (1, 1)]:
    out = np.asarray(im.resize((ow, oh), Image.LANCZOS))
    cases.append({'ow': ow, 'oh': oh, 'out': out.reshape(-1).tolist()})

chains = []
for w, h in [(1100, 700), (300, 500)]:
    img = Image.fromarray(synth(w, h), 'RGB')
    entry = {'w': w, 'h': h, 'centre': sha(np.asarray(centre(img))), 'tiles': [sha(np.asarray(t)) for t in tiles(img)]}
    if max(w, h) > 1024:
        s = 1024 / max(w, h)
        r = np.asarray(img.resize((round(w * s), round(h * s)), Image.LANCZOS))
        entry['lanczos'] = {'w': r.shape[1], 'h': r.shape[0], 'sha256': sha(r)}
    chains.append(entry)

doc = {
    'source': f'Pillow {Image.__version__} Image.resize(LANCZOS); random 97x61 RGB, numpy default_rng(13); chains on synth() images',
    'w': 97, 'h': 61, 'rgb': src.reshape(-1).tolist(), 'cases': cases, 'chains': chains,
}
with open('test/fixtures/pil-lanczos-rgb.json', 'w') as f:
    json.dump(doc, f, separators=(',', ':'))
print('wrote test/fixtures/pil-lanczos-rgb.json')
