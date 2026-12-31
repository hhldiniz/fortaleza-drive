"""Altitude do terreno e altura das vias em viadutos, túneis e rampas.

O mapa só diz que uma via é ponte ou túnel e em que camada está. A altura sai daqui:
onde duas vias se cruzam em camadas diferentes há um vão mínimo entre elas, e entre um
cruzamento e a próxima esquina a rampa é uma reta.
"""
import array
import collections
import math

UNIT = 4           # a altitude é guardada em múltiplos de 4 cm
G = 25             # lado da célula da grade de altitude, em metros
CLEAR = 6.0        # do asfalto de baixo ao asfalto de cima
COVER = 6.0        # do chão ao asfalto do túnel
STEEP = 0.11       # rampa mais íngreme que isto empurra a esquina seguinte
REACH = {"road": 130, "rail": 450, "foot": 40}  # até onde a rampa se estende fora da ponte
EMBANK, BRIDGE, CUT, TUNNEL = range(4)


class Terrain:
    def __init__(self, x0, y0, nx, ny, cm):
        self.x0, self.y0, self.nx, self.ny, self.cm = x0, y0, nx, ny, cm

    @classmethod
    def read(cls, path, unproj, x0, y0, x1, y1):
        """Lê a grade ESRI ASCII (graus), suaviza e reamostra na grade métrica de G metros."""
        with open(path) as f:
            head = dict(f.readline().split() for _ in range(6))
            rows = [[v if v < 1e30 else 0.0 for v in map(float, line.split())] for line in f]
        w, h = len(rows[0]), len(rows)
        k = [math.exp(-(i / 1.3) ** 2 / 2) for i in range(-3, 4)]  # tira o ruído de casas e copas
        s = sum(k)
        k = [v / s for v in k]
        rows = [[sum(k[d + 3] * r[min(w - 1, max(0, i + d))] for d in range(-3, 4)) for i in range(w)] for r in rows]
        rows = [[sum(k[d + 3] * rows[min(h - 1, max(0, j + d))][i] for d in range(-3, 4)) for i in range(w)] for j in range(h)]
        c = float(head["cellsize"])
        lon0, lat0 = float(head["xllcorner"]) + c / 2, float(head["yllcorner"]) + c / 2
        nx, ny = round((x1 - x0) / G) + 1, round((y1 - y0) / G) + 1
        cm = array.array("i", bytes(4 * nx * ny))
        for j in range(ny):
            for i in range(nx):
                la, lo = unproj(x0 + i * G, y0 + j * G)
                u = min(w - 1.001, max(0, (lo - lon0) / c))
                v = min(h - 1.001, max(0, h - 1 - (la - lat0) / c))
                a, b = int(u), int(v)
                u, v = u - a, v - b
                z = (rows[b][a] * (1 - u) + rows[b][a + 1] * u) * (1 - v) + (rows[b + 1][a] * (1 - u) + rows[b + 1][a + 1] * u) * v
                cm[j * nx + i] = max(0, round(z * 100 / UNIT) * UNIT)
        return cls(x0, y0, nx, ny, cm)

    def flatten(self, ring, holes=()):
        """Lagoa é plana: nivela os nós dentro do contorno. Rio com desnível fica como está."""
        cells = []
        ys = [p[1] for p in ring]
        for j in range(max(0, math.ceil((min(ys) - self.y0) / G)), min(self.ny - 1, math.floor((max(ys) - self.y0) / G)) + 1):
            y, xs = self.y0 + j * G, []
            for r in (ring, *holes):
                xs += [(b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0] for a, b in zip(r[-1:] + r, r) if (a[1] > y) != (b[1] > y)]
            xs.sort()
            for a, b in zip(xs[::2], xs[1::2]):
                cells += [j * self.nx + i for i in range(max(0, math.ceil((a - self.x0) / G)), min(self.nx - 1, math.floor((b - self.x0) / G)) + 1)]
        if not cells:
            return False
        z = sorted(self.cm[c] for c in cells)
        if z[len(z) * 9 // 10] - z[len(z) // 10] > 500:
            return False
        level, inside = z[len(z) // 5], set(cells)
        for c in cells:
            self.cm[c] = level
        for c in cells:  # a margem não fica abaixo da água
            for d in (1, -1, self.nx, -self.nx, self.nx + 1, self.nx - 1, 1 - self.nx, -1 - self.nx):
                if c + d not in inside and 0 <= c + d < len(self.cm):
                    self.cm[c + d] = max(self.cm[c + d], level + 5 * UNIT)
        return True

    def bench(self, lines, reach=22):
        """Avenida não é inclinada de lado: os nós vizinhos tomam a altitude do eixo."""
        for _ in range(2):
            best = {}
            for pts in lines:
                for a, b in zip(pts, pts[1:]):
                    n = math.ceil(math.dist(a, b) / 6) or 1
                    for k in range(n):
                        x, y = a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n
                        i0, j0 = int((x - self.x0) / G), int((y - self.y0) / G)
                        for i, j in ((i0, j0), (i0 + 1, j0), (i0, j0 + 1), (i0 + 1, j0 + 1)):
                            d = math.hypot(self.x0 + i * G - x, self.y0 + j * G - y)
                            if d < reach and 0 <= i < self.nx and 0 <= j < self.ny and d < best.get(j * self.nx + i, (reach,))[0]:
                                best[j * self.nx + i] = d, x, y
            new = {c: self.at(x, y) for c, (_, x, y) in best.items()}
            for c, z in new.items():
                self.cm[c] = round(z * 100 / UNIT) * UNIT

    def at(self, x, y):
        """Altitude em metros; mesma divisão em triângulos de web/relief.js."""
        u = min(self.nx - 1.000001, max(0, (x - self.x0) / G))
        v = min(self.ny - 1.000001, max(0, (y - self.y0) / G))
        i, j = int(u), int(v)
        u, v, k = u - i, v - j, j * self.nx + i
        a, b, c, d = self.cm[k], self.cm[k + 1], self.cm[k + self.nx], self.cm[k + self.nx + 1]
        return (a + (b - a) * u + (d - b) * v if u > v else a + (d - c) * u + (c - a) * v) / 100

    def pack(self):
        """Diferença de segunda ordem em inteiros de tamanho variável: a grade é suave e encolhe bem."""
        out, nx, cm = bytearray(), self.nx, self.cm
        for k in range(len(cm)):
            left = cm[k - 1] if k % nx else 0
            up = cm[k - nx] if k >= nx else 0
            d = cm[k] - left - up + (cm[k - nx - 1] if k % nx and k >= nx else 0)
            d //= UNIT
            d = d * 2 if d >= 0 else -d * 2 - 1
            while d > 127:
                out.append(d & 127 | 128)
                d >>= 7
            out.append(d)
        return bytes(out)


def level_of(t, kind):
    """Camada em que a via corre: 0 = chão."""
    try:
        layer = int(float(t.get("layer", 0)))
    except ValueError:
        layer = 0
    if t.get("bridge", "no") != "no":
        return max(1, layer)
    if t.get("tunnel") in ("building_passage", "covered"):  # sob um prédio ou cobertura, no nível da rua
        return 0
    if t.get("tunnel", "no") not in ("no", "flooded"):
        return min(-1, layer) if kind == "road" and t.get("highway") != "service" else 0
    if kind == "road" and t.get("highway") == "service" or kind != "road":
        return max(0, layer)
    return layer


def dense(e, step, fresh):
    p, n = [e["p"][0]], [e["n"][0]]
    for a, b, m in zip(e["p"], e["p"][1:], e["n"][1:]):
        k = math.ceil(math.dist(a, b) / step)
        for i in range(1, k):
            p.append((a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k))
            n.append(next(fresh))
        p.append(b)
        n.append(m)
    e["p"], e["n"] = p, n


def solve(ways, ground, crossings_of, Grid, stats):
    """Dá r["z"] (altitude por ponto) e r["seg"] (tipo por trecho) às vias fora do chão.

    ways: dicts com kind (road, rail ou foot), p, n, L e tunnel. Trechos no chão e em rampa
    são separados. Devolve a nova lista.
    """
    H = ground.at
    grid = Grid(30)
    for e in ways:
        for k, (a, b) in enumerate(zip(e["p"], e["p"][1:])):
            grid.add_seg(a, b, (e, k))
    for e in ways:  # túnel curto de rua pequena, sem nada por cima: é a guarita de um condomínio
        if e["tunnel"] and e["prio"] <= 2 and sum(map(math.dist, e["p"], e["p"][1:])) < 40 and not any(
                q["L"] > e["L"] and q["kind"] != "foot" and not {q["n"][i], q["n"][i + 1]} & set(e["n"])
                for a, b in zip(e["p"], e["p"][1:]) for _, (q, i) in crossings_of(a, b, grid)):
            e["L"], e["tunnel"] = 0, False
            stats["níveis: guaritas mantidas no chão"] += 1
    fresh = iter(range(-10 ** 15, 0))
    by = collections.defaultdict(list)
    for e in ways:
        for m in e["n"]:
            by[e["kind"] == "foot", m].append(e)
    near = {id(e): e for e in ways if e["L"]}
    for _ in range(3):
        for e in list(near.values()):
            for m in (e["n"][0], e["n"][-1], *e["n"]):
                for q in by[e["kind"] == "foot", m]:
                    near[id(q)] = q
    for e in near.values():
        dense(e, 10, fresh)

    links, pos, arms, flag = collections.defaultdict(list), {}, collections.Counter(), collections.defaultdict(set)
    for e in near.values():
        f = e["kind"] == "foot"
        for k, (a, b) in enumerate(zip(e["n"], e["n"][1:])):
            d = max(.5, math.dist(e["p"][k], e["p"][k + 1]))
            links[f, a].append(((f, b), d, e))
            links[f, b].append(((f, a), d, e))
        for m, p in zip(e["n"], e["p"]):
            pos[f, m] = p
            flag[f, m].add(e["L"])
    for e in ways:  # vias fora da vizinhança também contam como esquina
        for i, m in enumerate(e["n"]):
            arms[e["kind"] == "foot", m] += 1 if i in (0, len(e["n"]) - 1) else 2

    lb, ub, need = {}, {}, []
    grid = Grid(30)
    for e in ways:
        for k, (a, b) in enumerate(zip(e["p"], e["p"][1:])):
            grid.add_seg(a, b, (e, k))
    covered = set()
    for e in near.values():
        if not e["L"]:
            continue
        for k, (a, b) in enumerate(zip(e["p"], e["p"][1:])):
            for t, (q, i) in crossings_of(a, b, grid):
                if q is e or q["L"] >= e["L"] and e["L"] > 0 or q["L"] <= e["L"] and e["L"] < 0:
                    continue
                if q["kind"] == "foot" and e["kind"] != "foot" or q["n"][i] in e["n"] or q["n"][i + 1] in e["n"]:
                    continue
                if e["L"] > 0 and q["L"] < 0:
                    continue  # a via de baixo já desce
                at = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                need.append((e, k, q, i, at))
                if e["L"] < 0 or not e["bridge"]:
                    covered |= {(id(e), k), (id(e), max(0, k - 1)), (id(e), k + 1)} if e["kind"] == "road" else set()

    free, start = set(), []
    for key, ls in flag.items():
        lift = [v for v in ls if v]
        if not lift:
            continue
        if 0 in ls or arms[key] == 1:
            start.append(key)
        else:
            free.add(key)
    side = {}  # sentido da rampa: +1 sobe, -1 desce
    for key in flag:
        s = {(v > 0) - (v < 0) for v in flag[key] if v}
        if len(s) == 1:
            side[key] = s.pop()

    def grow(key, first):
        """Libera a via no chão a partir de key até a próxima esquina ou o alcance da rampa."""
        todo, seen = [(0, key)], {key}
        while todo:
            d, u = todo.pop(0)
            level = [x for x in links[u] if not x[2]["L"]]
            others = arms[u] > 2
            if d > max((REACH[x[2]["kind"]] for x in links[u]), default=0) or (others or not level or arms[u] == 1) and not (first and u == key):
                continue
            free.add(u)
            for v, ln, _ in level:
                if v not in seen and v not in free:
                    seen.add(v)
                    side.setdefault(v, side.get(key, 1))
                    todo.append((d + ln, v))
    for key in start:
        if arms[key] == 2:
            grow(key, True)

    z = {}
    bases = {}
    for key in links:
        x, y = pos[key]
        bases[key] = z[key] = H(x, y)
    for e in near.values():
        f = e["kind"] == "foot"
        if e["L"] < 0 and e["tunnel"]:
            for m in e["n"]:
                ub[f, m] = min(ub.get((f, m), 1e9), bases[f, m] - COVER)
    for _ in range(5):
        for e, k, q, i, at in need:
            f, g = e["kind"] == "foot", q["kind"] == "foot"
            zq = [z.get((g, q["n"][i + o]), H(*q["p"][i + o])) for o in (0, 1)]
            other = sum(zq) / 2
            for m in e["n"][k:k + 2]:
                if e["L"] > 0:
                    lb[f, m] = max(lb.get((f, m), -1e9), other + CLEAR)
                else:
                    ub[f, m] = min(ub.get((f, m), 1e9), other - COVER)
        order = [key for key in free if links[key]]
        for sweep in range(700):
            worst = 0
            for key in order:
                s = w = 0
                for v, ln, _ in links[key]:
                    s += z[v] / ln
                    w += 1 / ln
                new = z[key] + 1.85 * (s / w - z[key])
                up = side.get(key, 0)
                new = max(new, lb.get(key, -1e9), bases[key] + .03 if up > 0 else -1e9)
                new = min(new, ub.get(key, 1e9), bases[key] if up < 0 else 1e9)
                worst = max(worst, abs(new - z[key]))
                z[key] = new
            if worst < .002:
                break
        tight = {key for key in links if key not in free and any(
            v in free and abs(z[v] - z[key]) / ln > STEEP and x["kind"] == "road" for v, ln, x in links[key])}
        for key in tight:
            side[key] = next((side[v] for v, _, _ in links[key] if v in free and v in side), 1)
            grow(key, True)
        stats["níveis: esquinas elevadas junto com a rampa"] += len(tight)

    for key in z:  # quase no chão é chão: a rampa encosta nele sem degrau
        if abs(z[key] - bases[key]) <= .15:
            z[key] = bases[key]
    out = []
    for e in ways:
        if id(e) not in near:
            out.append(e)
            continue
        f = e["kind"] == "foot"
        zs = [z[f, m] for m in e["n"]]
        hs = [bases[f, m] for m in e["n"]]
        kinds = []
        for k in range(len(zs) - 1):
            up = max(zs[k] - hs[k], zs[k + 1] - hs[k + 1])
            down = max(hs[k] - zs[k], hs[k + 1] - zs[k + 1])
            if e["L"] > 0 and (e["bridge"] or f or (id(e), k) in covered):
                kinds.append(BRIDGE)
            elif e["L"] < 0 and (e["tunnel"] or (id(e), k) in covered and down > COVER - 1):
                kinds.append(TUNNEL)
            elif up > .15:
                kinds.append(BRIDGE if f else EMBANK)
            elif down > .15:
                kinds.append(CUT)
            else:
                kinds.append(None)
        i = 0
        while i < len(kinds):
            j = i
            while j < len(kinds) and (kinds[j] is None) == (kinds[i] is None):
                j += 1
            piece = {**e, "p": e["p"][i:j + 1], "n": e["n"][i:j + 1]}
            if kinds[i] is not None:
                piece["z"], piece["seg"] = zs[i:j + 1], kinds[i:j]
                for k in range(i, j):
                    d = math.dist(e["p"][k], e["p"][k + 1])
                    stats["m de " + ("aterro", "ponte", "trincheira", "túnel")[kinds[k]] + " " + e["kind"]] += d
                    if d > 3 and e["kind"] == "road" and abs(zs[k + 1] - zs[k]) / d > .14:
                        stats["m de rampa acima de 14% (via)"] += d
            out.append(piece)
            i = j
    return out
