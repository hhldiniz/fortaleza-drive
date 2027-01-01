"""Tira da pista o que o mapa desenha em cima dela: recorta o contorno dos prédios pelo asfalto das vias públicas.

No OSM, rua e prédio vêm de fontes diferentes e às vezes se cruzam. Usado por convert.py.
"""
import math

from geo import Grid, area, hit, in_ring, seg_dist
from relevo import BRIDGE, TUNNEL

DEEP = 0.5        # invasão da pista, em metros, a partir da qual o prédio é recortado
GAP = 0.4         # folga entre a parede nova e o asfalto
KEEP = 0.5        # o prédio que perderia mais que esta parte sai do mapa
LEAST = 10        # pedaço menor que isto (m²) não vira prédio
MARQUISE = 50     # cobertura aberta só é recortada se tapar mais que isto de asfalto (m²)


class Streets:
    """Asfalto das vias públicas que correm no nível do chão."""

    def __init__(self, roads):  # [(pontos, largura, tipos dos trechos ou None)]
        self.grid = Grid(40)
        for n, (pts, w, kinds) in enumerate(roads):
            pts = [p for i, p in enumerate(pts) if not i or math.dist(p, pts[i - 1]) > .05] if kinds is None else pts
            for i, (a, b) in enumerate(zip(pts, pts[1:])):
                d = math.dist(a, b)
                if d < .05 or kinds and kinds[i] & 3 in (BRIDGE, TUNNEL):
                    continue
                # Nas curvas o trecho avança até cobrir a cunha de fora. Cada um tem alguns milímetros de diferença na
                # largura: lados que coincidem deixariam o recorte ambíguo.
                h = w / 2 + GAP + (n * 7 + i) % 11 * .003
                ends = []
                for p, q, r in ((b, a, pts[i - 1] if i else None), (a, b, pts[i + 2] if i + 2 < len(pts) else None)):
                    if r is None or math.dist(q, r) < .05:
                        ends.append(GAP)
                        continue
                    turn = abs(math.remainder(math.atan2(r[1] - q[1], r[0] - q[0]) - math.atan2(q[1] - p[1], q[0] - p[0]), math.tau))
                    ends.append(.03 + h * min(1, math.tan(min(turn, 2) / 2)))
                ux, uy = (b[0] - a[0]) / d, (b[1] - a[1]) / d
                a1, b1 = (a[0] - ux * ends[0], a[1] - uy * ends[0]), (b[0] + ux * ends[1], b[1] + uy * ends[1])
                quad = [(a1[0] + uy * h, a1[1] - ux * h), (b1[0] + uy * h, b1[1] - ux * h), (b1[0] - uy * h, b1[1] + ux * h), (a1[0] - uy * h, a1[1] + ux * h)]
                self.grid.add_box(*box(quad), (a, b, w / 2, quad))

    def near(self, ring):
        x0, y0, x1, y1 = box(ring)
        for s in self.grid.query(x0, y0, x1, y1):
            q = box(s[3])
            if q[0] < x1 and q[2] > x0 and q[1] < y1 and q[3] > y0:
                yield s


def box(r):
    xs, ys = [p[0] for p in r], [p[1] for p in r]
    return min(xs), min(ys), max(xs), max(ys)


def reach(ring, a, b):
    """Distância entre o trecho ab e o contorno; 0 se ele entra no prédio."""
    if in_ring(a, ring) or in_ring(b, ring):
        return 0
    best = math.inf
    for p, q in zip(ring[-1:] + ring, ring):
        if hit(a, b, p, q) is not None:
            return 0
        best = min(best, seg_dist(a, p, q), seg_dist(b, p, q), seg_dist(p, a, b))
    return best


def minus(rings, quads):
    """[externo, *buracos] menos a união de quadriláteros convexos (anti-horários) -> [[externo, *buracos]], ou None se não fechar."""
    shapes = [r if (area(r) > 0) == (i == 0) else r[::-1] for i, r in enumerate(rings)]
    edges = [(a, b, None) for r in shapes for a, b in zip(r[-1:] + r, r) if a != b]
    edges += [(a, b, k) for k, q in enumerate(quads) for a, b in zip(q[-1:] + q, q)]
    cuts = [[] for _ in edges]
    for i, (a, b, k) in enumerate(edges):
        for j in range(i):
            c, d, m = edges[j]
            if k == m or max(a[0], b[0]) < min(c[0], d[0]) or max(c[0], d[0]) < min(a[0], b[0]) or max(a[1], b[1]) < min(c[1], d[1]) or max(c[1], d[1]) < min(a[1], b[1]):
                continue
            t, u = hit(a, b, c, d), hit(c, d, a, b)
            if t is not None and u is not None:
                p = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                cuts[i].append((t, p))
                cuts[j].append((u, p))
    # Fica a parede fora do asfalto, e a borda do asfalto dentro do prédio, ao contrário.
    out = {}
    covered = lambda p, k: any(m != k and all((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0 for a, b in zip(q, q[1:] + q[:1])) for m, q in enumerate(quads))
    for (a, b, k), at in zip(edges, cuts):
        stops = [a] + [p for _, p in sorted(at)] + [b]
        for p, q in zip(stops, stops[1:]):
            if p == q:
                continue
            m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
            if covered(m, k) or k is not None and sum(in_ring(m, r) for r in shapes) % 2 == 0:
                continue
            out.setdefault(p if k is None else q, []).append(q if k is None else p)
    loops = []
    while out:
        start = at = next(iter(out))
        loop = []
        while True:
            if at not in out:
                return None
            loop.append(at)
            to = out[at].pop()
            if not out[at]:
                del out[at]
            at = to
            if at == start:
                break
        loops.append(loop)
    solid = [[r] for r in loops if area(r) > 1e-3]
    for r in loops:
        if area(r) < -1e-3:
            host = [s for s in solid if in_ring(r[0], s[0])]
            if not host:
                return None
            min(host, key=lambda s: area(s[0])).append(r)
    return solid


def smooth(r):
    """Tira pontos a menos de 6 cm da reta entre os vizinhos: sobras das larguras desiguais."""
    i = 0
    while len(r) > 3 and i < len(r):
        if seg_dist(r[i], r[i - 1], r[(i + 1) % len(r)]) < .06:
            del r[i]
            i = max(0, i - 1)
        else:
            i += 1
    return r


def trim(rings, streets, canopy=False):
    """Contorno [externo, *buracos] fora do asfalto: None se não precisa de recorte, senão a lista do que sobra (pode ser vazia)."""
    near = list(streets.near(rings[0]))
    if not near or not any(reach(rings[0], a, b) < h - DEEP for a, b, h, _ in near):
        return None
    size = lambda s: abs(area(s[0])) - sum(abs(area(r)) for r in s[1:])
    whole = size(rings)
    for k in range(16):  # cantos que coincidem ao milímetro não fecham: tenta de novo com o asfalto uns milímetros ao lado
        left = minus(rings, [[(x + k * .004 * math.cos(k * 2.4 + n), y + k * .004 * math.sin(k * 2.4 + n)) for x, y in q] for n, (*_, q) in enumerate(near)])
        if left is not None:
            break
    if left is None or sum(map(size, left)) > whole + .1:
        return None
    if canopy and whole - sum(map(size, left)) < MARQUISE:
        return None
    left = [[smooth(r) for r in s] for s in left]
    length = lambda r: sum(math.dist(a, b) for a, b in zip(r[-1:] + r, r))
    left = [s for s in left if size(s) >= min(LEAST, whole / 2) and 2 * size(s) / length(s[0]) > .7]  # nem ciscos nem tiras de menos de 70 cm
    return left if sum(map(size, left)) >= whole * KEEP else []
