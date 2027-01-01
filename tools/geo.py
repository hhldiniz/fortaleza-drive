"""Contas de geometria no plano, usadas por convert.py e ruas.py. Pontos em metros a partir de ORIGIN: x = leste, y = norte."""
import collections
import math
import re

ORIGIN = (-3.7265, -38.5050)
TILE = 500           # lado do bloco, em metros

_phi = math.radians(ORIGIN[0])
KY = 111132.95 - 559.85 * math.cos(2 * _phi) + 1.18 * math.cos(4 * _phi)
KX = 111412.88 * math.cos(_phi) - 93.5 * math.cos(3 * _phi)


def proj(lat, lon):
    return ((lon - ORIGIN[1]) * KX, (lat - ORIGIN[0]) * KY)


def unproj(x, y):
    return (y / KY + ORIGIN[0], x / KX + ORIGIN[1])


def tile_of(p):
    return (math.floor(p[0] / TILE), math.floor(p[1] / TILE))


def num(v):
    """Primeiro número de um valor OSM ('12.5 m', '3.3;3.2'), ou None."""
    m = re.match(r"\s*(\d+(?:[.,]\d+)?)", str(v or ""))
    return float(m.group(1).replace(",", ".")) if m else None


def area(r):
    return sum(r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1] for i in range(len(r))) / 2


def centroid(r):
    a = area(r)
    if abs(a) < 1e-6:
        return r[0]
    ox, oy = r[0]
    cx = cy = 0
    for i in range(len(r)):
        (x0, y0), (x1, y1) = r[i - 1], r[i]
        x0, y0, x1, y1 = x0 - ox, y0 - oy, x1 - ox, y1 - oy
        c = x0 * y1 - x1 * y0
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    return (cx / (6 * a) + ox, cy / (6 * a) + oy)


def in_ring(p, r):
    x, y = p
    hit = False
    for i in range(len(r)):
        (x0, y0), (x1, y1) = r[i - 1], r[i]
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            hit = not hit
    return hit


def pack(pts):
    """Anel/linha -> lista plana de deltas em decímetros, sem pontos repetidos."""
    out, px, py = [], 0, 0
    for x, y in pts:
        ix, iy = round(x * 10), round(y * 10)
        if out and ix == px and iy == py:
            continue
        out += [ix - px, iy - py]
        px, py = ix, iy
    return out


def rings(e):
    """[(externo, [buracos])] de um way fechado ou relation multipolygon."""
    if e["type"] == "way":
        g = e["p"]
        if len(g) < 4 or e["nodes"][0] != e["nodes"][-1]:
            return []
        return [(g[:-1], [])]
    parts = {"outer": [], "inner": []}
    for role, g in e.get("members", []):
        if len(g) > 1:
            parts["inner" if role == "inner" else "outer"].append(g)
    done = {}
    for role, segs in parts.items():
        done[role] = []
        while segs:
            r = segs.pop()
            grew = True
            while grew and math.dist(r[0], r[-1]) > 0.01:
                grew = False
                for i, s in enumerate(segs):
                    if math.dist(s[0], r[-1]) < 0.01:
                        r = r + s[1:]
                    elif math.dist(s[-1], r[-1]) < 0.01:
                        r = r + s[::-1][1:]
                    else:
                        continue
                    segs.pop(i)
                    grew = True
                    break
            if len(r) > 3 and math.dist(r[0], r[-1]) < 0.01:
                done[role].append(r[:-1])
    return [(o, [h for h in done["inner"] if in_ring(h[0], o)]) for o in done["outer"]]


class Grid:
    def __init__(self, size):
        self.s, self.c = size, collections.defaultdict(list)

    def add_box(self, x0, y0, x1, y1, item):
        s = self.s
        for i in range(math.floor(x0 / s), math.floor(x1 / s) + 1):
            for j in range(math.floor(y0 / s), math.floor(y1 / s) + 1):
                self.c[i, j].append(item)

    def add_seg(self, a, b, tag):
        self.add_box(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]), (a, b, tag))

    def query(self, x0, y0, x1, y1):
        s, seen = self.s, set()
        for i in range(math.floor(x0 / s), math.floor(x1 / s) + 1):
            for j in range(math.floor(y0 / s), math.floor(y1 / s) + 1):
                for it in self.c.get((i, j), ()):
                    if id(it) not in seen:
                        seen.add(id(it))
                        yield it


def hit(p, q, a, b):
    """Fração de pq em que cruza ab, ou None."""
    rx, ry, sx, sy = q[0] - p[0], q[1] - p[1], b[0] - a[0], b[1] - a[1]
    d = rx * sy - ry * sx
    if abs(d) < 1e-9:
        return None
    t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / d
    u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / d
    return t if 0 <= t <= 1 and 0 <= u <= 1 else None


def crossings_of(p, q, grid):
    for a, b, tag in grid.query(min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1])):
        t = hit(p, q, a, b)
        if t is not None:
            yield t, tag


def seg_dist(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    d = dx * dx + dy * dy
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d)) if d else 0
    return math.dist(p, (a[0] + dx * t, a[1] + dy * t))


def foot(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
    return (a[0] + dx * t, a[1] + dy * t)


def cut(pts, a, b):
    """Trecho da linha entre as distâncias a e b."""
    out, s = [], 0
    for p, q in zip(pts, pts[1:]):
        d = math.dist(p, q)
        if d > 0 and s + d > a and s < b:
            f0, f1 = max(0, (a - s) / d), min(1, (b - s) / d)
            pt = lambda f: (p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f)
            if not out:
                out.append(pt(f0))
            out.append(pt(f1))
        s += d
    return out


def offset(pts, o):
    out = []
    for i, p in enumerate(pts):
        a, b = pts[max(0, i - 1)], pts[min(len(pts) - 1, i + 1)]
        d = math.dist(a, b) or 1
        out.append((p[0] - (b[1] - a[1]) / d * o, p[1] + (b[0] - a[0]) / d * o))
    return out
