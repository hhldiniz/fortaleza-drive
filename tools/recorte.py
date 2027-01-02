"""Tira da pista o que o mapa desenha em cima dela: recorta o contorno dos prédios pelo asfalto das vias públicas.

No OSM, rua e prédio vêm de fontes diferentes e às vezes se cruzam. Usado por convert.py.
"""
import collections
import math

from geo import Grid, area, hit, in_ring, seg_dist
from relevo import BRIDGE, TUNNEL

DEEP = 0.05       # invasão da pista, em metros, tolerada: é o arredondamento das coordenadas publicadas
GAP = 0.4         # folga entre a parede nova e o asfalto
KEEP = 0.5        # o prédio que perderia mais que esta parte sai do mapa
LEAST = 10        # pedaço menor que isto (m²) não vira prédio
MARQUISE = 50     # cobertura aberta só é recortada se tapar mais que isto de asfalto (m²)


class Streets:
    """Asfalto das vias públicas que correm no nível do chão, na forma que web/tile.js desenha: faixa com as curvas em
    esquadria e pontas redondas. Em dead ficam as ruas sem saída: (via, ponta 0 ou 1, ponto, meia largura)."""

    def __init__(self, roads):  # [(pontos, largura, tipos dos trechos ou None)]
        self.grid, self.dead = Grid(40), []
        key = lambda p: (round(p[0] * 10), round(p[1] * 10))
        shared = collections.Counter(key(p) for pts, _, _ in roads for i, p in enumerate(pts) if not i or key(p) != key(pts[i - 1]))
        for n, (pts, w, kinds) in enumerate(roads):
            pts = [p for i, p in enumerate(pts) if not i or math.dist(p, pts[i - 1]) > .05] if kinds is None else pts
            free = lambda i: not (kinds and kinds[i] & 3 in (BRIDGE, TUNNEL))
            for i, (a, b) in enumerate(zip(pts, pts[1:])):
                d = math.dist(a, b)
                if d < .05 or not free(i):
                    continue
                # Cada trecho tem alguns milímetros de diferença na largura: lados que coincidem deixariam o recorte ambíguo.
                h, odd = w / 2, (n * 7 + i) % 11 * .003
                turns = [None if r is None or math.dist(q, r) < .05 else abs(math.remainder(math.atan2(r[1] - q[1], r[0] - q[0]) - math.atan2(q[1] - p[1], q[0] - p[0]), math.tau))
                         for p, q, r in ((b, a, pts[i - 1] if i else None), (a, b, pts[i + 2] if i + 2 < len(pts) else None))]
                ux, uy = (b[0] - a[0]) / d, (b[1] - a[1]) / d

                def quad(h, end):  # nas curvas o trecho avança até cobrir a cunha de fora
                    e, g = (end if t is None else end / 10 + h * min(1, math.tan(min(t, 2) / 2)) for t in turns)
                    a1, b1 = (a[0] - ux * e, a[1] - uy * e), (b[0] + ux * g, b[1] + uy * g)
                    return [(a1[0] + uy * h, a1[1] - ux * h), (b1[0] + uy * h, b1[1] - ux * h), (b1[0] - uy * h, b1[1] + ux * h), (a1[0] - uy * h, a1[1] + ux * h)]
                self.add(quad(h - DEEP, -min(DEEP, d / 3)), quad(h + GAP + odd, GAP))
            for end, i in ((0, 0), (1, -1)):
                if len(pts) > 1 and free(i):
                    if shared[key(pts[i])] > 1:  # esquina: a ponta redonda também é asfalto
                        self.add(disc(pts[i], w / 2 - DEEP, n), disc(pts[i], w / 2 + GAP + n % 11 * .003, n))
                    else:
                        self.dead.append((n, end, pts[i], w / 2))

    def add(self, core, full):
        self.grid.add_box(*box(full), (core, full))

    def near(self, ring):
        x0, y0, x1, y1 = box(ring)
        for s in self.grid.query(x0, y0, x1, y1):
            q = box(s[1])
            if q[0] < x1 and q[2] > x0 and q[1] < y1 and q[3] > y0:
                yield s


def disc(c, r, turn=0):
    """Polígono de 16 lados, anti-horário, em volta do círculo."""
    r /= math.cos(math.pi / 16)
    return [(c[0] + r * math.cos(k * math.pi / 8 + turn), c[1] + r * math.sin(k * math.pi / 8 + turn)) for k in range(16)]


def box(r):
    xs, ys = [p[0] for p in r], [p[1] for p in r]
    return min(xs), min(ys), max(xs), max(ys)


def overlaps(ring, shape):
    """O contorno e o polígono convexo têm área em comum?"""
    p, q = box(ring), box(shape)
    if p[0] >= q[2] or p[2] <= q[0] or p[1] >= q[3] or p[3] <= q[1]:
        return False
    return in_ring(shape[0], ring) or in_ring(ring[0], shape) or any(
        hit(a, b, c, d) is not None for a, b in zip(ring[-1:] + ring, ring) for c, d in zip(shape[-1:] + shape, shape))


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
    if not any(overlaps(rings[0], core) for core, _ in near):
        return None
    size = lambda s: abs(area(s[0])) - sum(abs(area(r)) for r in s[1:])
    whole = size(rings)
    for k in range(16):  # cantos que coincidem ao milímetro não fecham: tenta de novo com o asfalto uns milímetros ao lado
        left = minus(rings, [[(x + k * .004 * math.cos(k * 2.4 + n), y + k * .004 * math.sin(k * 2.4 + n)) for x, y in q] for n, (_, q) in enumerate(near)])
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


def blocked(streets, rings):
    """Ruas sem saída cuja ponta redonda entraria num prédio: {via: bits 1 (começo) e 2 (fim)}. O jogo as termina em reta."""
    grid, out = Grid(40), collections.Counter()
    for r in rings:
        grid.add_box(*box(r), r)
    for n, end, p, h in streets.dead:
        d = disc(p, h - DEEP)
        if any(overlaps(r, d) for r in grid.query(*box(d))):
            out[n] |= 1 << end
    return out
