"""Placas de regulamentação que saem da rede de ruas: conversões, rotatórias, mão única e escolas.

Trabalha sobre o que já está em web/ (rede.bin.gz e os blocos), no fim de convert.py ou sozinho:

    python3 tools/sinais.py web

Do mapa vêm as conversões proibidas e obrigatórias, as rotatórias, o sentido das ruas e o lugar das
escolas. O ponto exato de cada poste é estimado: à direita de quem chega, fora do asfalto e dos prédios.
Rodar de novo troca as placas que este módulo pôs, sem repetir.
"""
import array
import collections
import gzip
import hashlib
import json
import math
import pathlib
import sys

from geo import TILE, Grid, crossings_of, seg_dist, tile_of
from ruas import LOMBADA, PARE, PEDESTRE, PREFERENCIA, SEMAFORO

# Continuam a lista de tipos de ruas.py; a ordem é a mesma de web/street.js.
NAO_ESQUERDA, NAO_DIREITA, NAO_RETORNA, SO_ESQUERDA, SO_DIREITA, SO_FRENTE, ROTATORIA, MAO_ESQUERDA, MAO_DIREITA, ESCOLA = range(13, 23)
NOMES = {NAO_ESQUERDA: "proibido virar à esquerda", NAO_DIREITA: "proibido virar à direita", NAO_RETORNA: "proibido retornar", SO_ESQUERDA: "vire à esquerda",
         SO_DIREITA: "vire à direita", SO_FRENTE: "siga em frente", ROTATORIA: "rotatória", MAO_ESQUERDA: "mão única para a esquerda",
         MAO_DIREITA: "mão única para a direita", ESCOLA: "área escolar", PREFERENCIA: "dê a preferência, na rotatória"}
ONE, ROUND = 1, 16
TURN = .6  # radianos: menos que isso é seguir em frente
wrap = lambda a: math.atan2(math.sin(a), math.cos(a))


class Net:
    """web/rede.bin.gz em Python; o formato está em rede.py. Arco = trecho * 2, ou + 1 ao contrário."""

    def __init__(self, raw):
        size = int.from_bytes(raw[:4], "little")
        head, self.at = json.loads(raw[4:4 + size]), 4 + size

        def take(kind, n):
            a = array.array(kind)
            a.frombytes(raw[self.at:self.at + n * a.itemsize])
            self.at += n * a.itemsize
            if sys.byteorder == "big":
                a.byteswap()
            return a

        def total(d):
            s, out = 0, []
            for v in d:
                s += v
                out.append(s)
            return out

        N, E = head["nos"], head["trechos"]
        x, y = total(take("i", N)), total(take("i", N))
        self.p = [(a / 10, b / 10) for a, b in zip(x, y)]
        self.a = total(take("i", E))
        self.b = [a + d for a, d in zip(self.a, take("i", E))]
        bans, mid = take("i", head["proibidas"] * 2), take("h", head["pontos"] * 2)
        self.name, count, self.flag = take("H", E), take("H", E), take("B", E)
        self.bans, self.places, self.names = set(zip(bans[::2], bans[1::2])), head["lugares"], head["nomes"]
        self.shapes, i = [], 0
        for e in range(E):
            (px, py), pts = self.p[self.a[e]], [self.p[self.a[e]]]
            for _ in range(count[e]):
                px, py = px + mid[i] / 10, py + mid[i + 1] / 10
                pts.append((px, py))
                i += 2
            self.shapes.append(pts + [self.p[self.b[e]]])
        self.out = collections.defaultdict(list)
        for k in range(E * 2):
            if not (k & 1 and self.flag[k >> 1] & ONE):
                self.out[self.tail(k)].append(k)

    def tail(self, k):
        return self.b[k >> 1] if k & 1 else self.a[k >> 1]

    def head(self, k):
        return self.a[k >> 1] if k & 1 else self.b[k >> 1]

    def shape(self, k):
        return self.shapes[k >> 1][::-1] if k & 1 else self.shapes[k >> 1]

    def prio(self, k):
        return self.flag[k >> 1] >> 1 & 7

    def heading(self, k, end):
        """Rumo ao entrar no arco, ou ao sair dele (end), medido a 12 m da ponta."""
        p = self.shape(k)[::-1] if end else self.shape(k)
        q = next((q for q in p[1:] if math.dist(p[0], q) >= 12), p[-1])
        return math.atan2(q[1] - p[0][1], q[0] - p[0][0]) + (math.pi if end else 0)

    def bend(self, j, k):
        return wrap(self.heading(k, False) - self.heading(j, True))


def along(pts, s):
    """Ponto e direção na distância s da linha."""
    for a, b in zip(pts, pts[1:]):
        d = math.dist(a, b)
        if d and (s <= d or b is pts[-1]):
            u = ((b[0] - a[0]) / d, (b[1] - a[1]) / d)
            s = max(0, min(d, s))
            return (a[0] + u[0] * s, a[1] + u[1] * s), u
        s -= d
    return pts[-1], (1, 0)


def wanted(net):
    """[(tipos, arco, recuo até o fim do arco)] de cada lugar que pede placa, das mais certas às estimadas."""
    first, rest = [], []
    for e in range(len(net.a)):
        for j in (e * 2, e * 2 + 1):
            if j & 1 and net.flag[e] & ONE or net.prio(j) < 2:
                continue
            outs = [o for o in net.out[net.head(j)] if o != j ^ 1]
            banned = {o for o in net.out[net.head(j)] if (j, o) in net.bans}
            free, kinds = [o for o in outs if o not in banned], []
            if len(free) == 1 and len(banned) > 1:  # uma saída só: placa de obrigação
                d = net.bend(j, free[0])
                kinds.append(SO_FRENTE if abs(d) < TURN else SO_ESQUERDA if d > 0 else SO_DIREITA)
            else:
                for o in sorted(banned):
                    d = net.bend(j, o) if o != j ^ 1 else math.pi
                    kinds += [NAO_RETORNA] if abs(d) > 2.5 else [NAO_ESQUERDA if d > 0 else NAO_DIREITA] if abs(d) > TURN else []
            if kinds:
                first.append((sorted(set(kinds)), j, 0))
            if net.flag[e] & ROUND:
                continue
            if any(net.flag[o >> 1] & ROUND for o in outs):
                first += [([PREFERENCIA], j, 0), ([ROTATORIA], j, 14)]
                continue
            ways = {o: net.bend(j, o) for o in free if net.flag[o >> 1] & ONE and net.prio(o) >= 2 and max(net.prio(o), net.prio(j)) >= 3 and net.name[o >> 1] != net.name[e]}
            turns = {MAO_ESQUERDA if d > 0 else MAO_DIREITA for d in ways.values() if TURN < abs(d) < 2.5}
            if len(turns) == 1 and not kinds:
                rest.append((sorted(turns), j, 0))
    return first, rest


def apply(folder, raw, stats):
    """Põe as placas nos blocos da pasta. Devolve os blocos que mudaram."""
    net, files = Net(raw), {}
    for f in sorted(folder.glob("*.json.gz")):
        files[tuple(map(int, f.name[:-8].split("_")))] = f
    tiles = {t: json.loads(gzip.decompress(f.read_bytes())) for t, f in files.items()}
    before = {t: json.dumps(d.get("posts")) for t, d in tiles.items()}
    world = lambda t, x, y: (t[0] * TILE + x / 10, t[1] * TILE + y / 10)

    def line(t, p):
        x = y = 0
        for i in range(0, len(p), 2):
            x, y = x + p[i], y + p[i + 1]
            yield world(t, x, y)

    roads, taken, control = Grid(40), Grid(20), Grid(40)
    for t, d in tiles.items():
        d["posts"] = [v for v in d.get("posts", []) if v[0] < NAO_ESQUERDA and not (v[0] == PREFERENCIA and v[4])]
        for r in d.get("roads", []):
            p = list(line(t, r[5]))
            for a, b in zip(p, p[1:]):
                roads.add_seg(a, b, (r[2] / 10, r[3] / 10, r[1], len(r) > 6))
        for kind, x, y, deg, _ in d["posts"]:
            taken.add_seg(world(t, x, y), world(t, x, y), kind)
            if kind in (PARE, PREFERENCIA, SEMAFORO):
                control.add_seg(world(t, x, y), world(t, x, y), deg)
        for v in [(0, 0, *c[2:4]) for c in d.get("corners", [])] + [(0, 0, *c[:2]) for c in d.get("lamps", [])] + [(0, 0, *c[:2]) for c in d.get("trees", [])]:
            taken.add_seg(world(t, *v[2:4]), world(t, *v[2:4]), -1)
    box = lambda p, d: (p[0] - d, p[1] - d, p[0] + d, p[1] + d)
    near = lambda g, p, d, ok=lambda v: True: any(math.dist(p, a) < d and ok(v) for a, _, v in g.query(*box(p, d)))

    def road_at(c, u):
        """(largura, calçada, altura própria?) da rua que passa em c na direção u."""
        best = None
        for a, b, v in roads.query(*box(c, 2)):
            d, l = seg_dist(c, a, b), math.dist(a, b)
            if l and v[2] and d < 1.2 and abs(((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / l) > .95 and (best is None or d < best[0]):
                best = (d, v)
        return best and best[1]

    def leave(j):
        """Recuo até a beira da via que o arco j encontra no fim."""
        v, h, w = net.head(j), net.heading(j, True), 0
        for o in net.out[v]:
            d = net.heading(o, False)
            if abs(math.sin(d - h)) > .5:
                c, u = along(net.shape(o), 1)
                r = road_at(c, u)
                w = max(w, r[0] / 2 if r else 3.5)
        return w + 1

    first, rest = wanted(net)
    spots = []
    for name, kind, x, y in net.places:  # escolas: a rua mais perto, dos dois lados, a uns 50 m
        if kind in ("Escola", "Creche"):
            spots.append((x / 10, y / 10))
    lines = Grid(60)
    for e, p in enumerate(net.shapes):
        if 2 <= net.prio(e * 2) <= 5 and not net.flag[e] & ROUND:
            for a, b in zip(p, p[1:]):
                lines.add_seg(a, b, e)
    schools = []
    for q in spots:
        best = min(((seg_dist(q, a, b), e) for a, b, e in lines.query(*box(q, 70))), default=(99, 0))
        if best[0] < 70:
            schools += [([ESCOLA], k, None, q) for k in (best[1] * 2, best[1] * 2 + 1) if not (k & 1 and net.flag[best[1]] & ONE)]

    jobs = [(*v, None) for v in first] + schools + [(*v, None) for v in rest]
    cells = {(math.floor(p[0] / 40) + i, math.floor(p[1] / 40) + j) for _, k, _, _ in jobs for p in net.shape(k) for i in (-1, 0, 1) for j in (-1, 0, 1)}
    walls = Grid(20)
    for t, d in tiles.items():
        for b in d.get("bld", []):
            x, y = world(t, *b[5][:2])
            if not b[2] and (len(b[5]) > 16 or (math.floor(x / 40), math.floor(y / 40)) in cells):
                ring = list(line(t, b[5]))
                for a, c in zip(ring[-1:] + ring, ring):
                    walls.add_seg(a, c, None)

    def put(kind, j, back, side=1, extra=0):
        """Poste ao lado do arco j, a back metros do fim dele; procura um vão para trás."""
        p = net.shape(j)
        total = sum(math.dist(a, b) for a, b in zip(p, p[1:]))
        for more in (0, 1.6, -1, 3.2, 4.8, 6.4, 9, 12):
            s = total - back - more
            if not 1 <= s <= total:
                continue
            c, u = along(p, s)
            r = road_at(c, u)
            if not r or r[3]:
                continue
            o = r[0] / 2 + min(.6, max(.4, r[1] / 3))
            q = (c[0] + u[1] * o * side, c[1] - u[0] * o * side)
            deg = round(math.degrees(math.atan2(u[1], u[0])))
            if near(taken, q, 1.1) or any(v[2] and seg_dist(q, a, b) < v[0] / 2 + .3 for a, b, v in roads.query(*box(q, 9))):
                continue
            if tile_of(q) not in tiles or any(True for _ in crossings_of(c, q, walls)):
                continue
            t = tile_of(q)
            taken.add_seg(q, q, kind)
            tiles[t]["posts"].append([kind, round((q[0] - t[0] * TILE) * 10), round((q[1] - t[1] * TILE) * 10), deg, extra])
            stats["sinais: " + NOMES[kind]] += 1
            return q, deg
        stats["sinais: sem lugar"] += 1

    facing = lambda deg, lim: lambda v: abs((v - deg + 180) % 360 - 180) < lim
    seen = Grid(200)
    for kinds, j, back, school in jobs:
        end = net.shape(j)[-1]
        h = math.degrees(net.heading(j, True))
        if school:  # a placa avisa antes da escola
            p, s, best = net.shape(j), 0, (99, 0)
            for a, b in zip(p, p[1:]):
                best = min(best, (seg_dist(school, a, b), s + max(0, min(math.dist(a, b), ((school[0] - a[0]) * (b[0] - a[0]) + (school[1] - a[1]) * (b[1] - a[1])) / (math.dist(a, b) or 1)))))
                s += math.dist(a, b)
            if s < 20 or near(seen, school, 160, facing(h, 60)):
                continue
            if put(ESCOLA, j, min(s - 8, s - best[1] + 45)):
                seen.add_seg(school, school, h)
            continue
        gap = leave(j)
        for i, kind in enumerate(kinds):
            if kind == PREFERENCIA and near(control, end, gap + 14, facing(h, 50)):
                continue
            if kind in (MAO_ESQUERDA, MAO_DIREITA) and near(seen, end, 30, lambda v: v == (kind, round(h / 90) % 4)):
                continue
            done = put(kind, j, gap + back + i * 1.8, extra=int(kind == PREFERENCIA))
            if done and kind in (MAO_ESQUERDA, MAO_DIREITA):
                seen.add_seg(end, end, (kind, round(h / 90) % 4))
    changed = {}
    for t, d in tiles.items():
        if json.dumps(d["posts"] or None) != before[t]:
            data = gzip.compress(json.dumps({k: v for k, v in d.items() if v}, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0)
            files[t].write_bytes(data)
            changed[t] = len(data)
    return changed


def main(web):
    web, stats = pathlib.Path(web), collections.Counter()
    changed = apply(web / "tiles", gzip.decompress((web / "rede.bin.gz").read_bytes()), stats)
    base = json.loads(gzip.decompress((web / "base.json.gz").read_bytes()))
    digest = hashlib.sha256()
    for t in sorted(map(tuple, base["tiles"])):
        digest.update((web / "tiles" / f"{t[0]}_{t[1]}.json.gz").read_bytes())
    for f in ("relief.bin.gz", "rede.bin.gz"):
        digest.update((web / f).read_bytes())
    base["version"] = digest.hexdigest()[:10]
    (web / "base.json.gz").write_bytes(gzip.compress(json.dumps(base, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0))
    for k, v in sorted(stats.items()):
        print(f"{v:6d}  {k}")
    print(len(changed), "blocos mudaram; versão", base["version"])


if __name__ == "__main__":
    main(*sys.argv[1:2])
