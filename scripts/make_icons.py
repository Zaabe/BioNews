"""Genera le icone PNG dell'app (stesso disegno di icons/icon.svg) senza librerie esterne.

Uso:  python scripts/make_icons.py
"""
import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icons"

BG = (10, 88, 194)
WHITE = (255, 255, 255)
LIGHT = (156, 195, 245)


def strand(sign):
    def x_at(y):
        return 256 + sign * -80 * math.cos(math.pi * (y - 112) / 192)

    def slope(y):
        return sign * 80 * math.pi / 192 * math.sin(math.pi * (y - 112) / 192)

    return x_at, slope


def dist_to_strand(px, py, x_at, slope):
    yc = min(max(py, 112), 496)
    if py != yc:  # oltre le estremità: distanza dal punto finale (estremità arrotondata)
        return math.hypot(px - x_at(yc), py - yc)
    return abs(px - x_at(py)) / math.sqrt(1 + slope(py) ** 2)


def dist_to_segment(px, py, x1, x2, y):
    cx = min(max(px, x1), x2)
    return math.hypot(px - cx, py - y)


def blend(base, color, a):
    return tuple(round(b + (c - b) * a) for b, c in zip(base, color))


def render(size):
    scale = 512 / size
    strand_a = strand(1)   # bianco
    strand_b = strand(-1)  # azzurro
    rows = []
    for j in range(size):
        row = bytearray([0])  # filtro PNG "none"
        for i in range(size):
            px, py = (i + 0.5) * scale, (j + 0.5) * scale
            aa = 0.5 * scale
            color = BG
            for (x_at, sl), col in ((strand_a, WHITE), (strand_b, LIGHT)):
                d = dist_to_strand(px, py, x_at, sl)
                a = min(max((18 - d) / (2 * aa) + 0.5, 0), 1)
                if a:
                    color = blend(color, col, a)
            for x1, x2, y in ((200, 312, 176), (200, 312, 432), (220, 292, 304)):
                d = dist_to_segment(px, py, x1, x2, y)
                a = min(max((10 - d) / (2 * aa) + 0.5, 0), 1)
                if a:
                    color = blend(color, WHITE, a)
            row += bytes(color)
        rows.append(bytes(row))
    return b"".join(rows)


def write_png(path, size):
    raw = render(size)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    path.write_bytes(png)
    print(f"scritto {path.name} ({size}x{size})")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    write_png(OUT / "apple-touch-icon.png", 180)
    write_png(OUT / "icon-192.png", 192)
    write_png(OUT / "icon-512.png", 512)
