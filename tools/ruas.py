"""Detalhes das ruas: placas, semáforos, pintura no asfalto, canteiros e vegetação.

Usado por convert.py, uma vez por região. O que está no mapa vem primeiro; o que é estimado por
regra está dito na função que o cria. Pontos em metros a partir de ORIGIN; rumos em graus, no
sentido de quem dirige e precisa ver a placa.
"""
import collections
import math

from geo import TILE, Grid, area, crossings_of, cut, in_ring, num, seg_dist, tile_of

# Tipos de poste e de pintura: a ordem é a mesma de web/street.js.
PARE, PREFERENCIA, VELOCIDADE, PROIBIDO, PEDESTRE, LOMBADA, ONIBUS, ABRIGO, RADAR, SEMAFORO, HIDRANTE, BANCO, LIXEIRA = range(13)
NOMES = ["pare", "dê a preferência", "velocidade", "sentido proibido", "travessia", "lombada", "ponto de ônibus", "abrigo de ônibus",
         "radar", "semáforo", "hidrante", "banco", "lixeira"]
RETENCAO, LETRAS, ONDULACAO, PLATAFORMA = range(4)
FOLHOSA, PALMEIRA, ARBUSTO, MANGUE = range(4)

NODE_KEEP = {"highway": {"stop", "give_way", "traffic_signals", "speed_camera", "bus_stop"}, "amenity": {"bench", "waste_basket"},
             "emergency": {"fire_hydrant"}, "natural": {"shrub"}}


def wanted(t):
    """O nó interessa a este módulo?"""
    return "traffic_calming" in t or any(t.get(k) in v for k, v in NODE_KEEP.items())


def surface(t):
    """0 asfalto, 1 calçamento, 2 terra, 3 concreto."""
    s = t.get("surface", "")
    if s.startswith(("sett", "paving_stones", "cobblestone", "unhewn", "bricks")):
        return 1
    if s in ("unpaved", "dirt", "sand", "ground", "gravel", "compacted", "earth", "fine_gravel", "mud", "grass"):
        return 2
    return 3 if s.startswith("concrete") else 0


def box(p, d):
    return p[0] - d, p[1] - d, p[0] + d, p[1] + d


def deg(u):
    return round(math.degrees(math.atan2(u[1], u[0])))


class Streets:
    """Ruas no chão, com os cruzamentos e a distância ao longo de cada uma."""

    def __init__(self, roads):
        self.at, self.cum, self.grid = collections.defaultdict(list), {}, Grid(40)
        for r in roads:
            if "z" in r:
                continue
            s = [0]
            for a, b in zip(r["p"], r["p"][1:]):
                s.append(s[-1] + math.dist(a, b))
                self.grid.add_seg(a, b, r)
            self.cum[id(r)] = s
            for i, n in enumerate(r["n"]):
                if r["prio"]:
                    self.at[n].append((r, i))

    def arms(self, n):
        return sum(1 if i in (0, len(r["n"]) - 1) else 2 for r, i in self.at[n])

    def spot(self, r, s):
        """Ponto e direção na distância s da rua."""
        c = self.cum[id(r)]
        s = max(0, min(c[-1], s))
        k = 0
        while k < len(c) - 2 and (c[k + 1] < s or c[k + 1] == c[k]):
            k += 1
        a, b, d = r["p"][k], r["p"][k + 1], c[k + 1] - c[k] or 1
        u = ((b[0] - a[0]) / d, (b[1] - a[1]) / d)
        return (a[0] + u[0] * (s - c[k]), a[1] + u[1] * (s - c[k])), u

    def back(self, r, s, way, hops=3):
        """Ponto na distância s de r; fora dela, segue pela rua que a continua. Devolve (rua, s, sentido) ou None."""
        c = self.cum[id(r)]
        if 0 <= s <= c[-1]:
            return r, s, way
        if not hops:
            return None
        end = 0 if s < 0 else -1
        over = -s if s < 0 else s - c[-1]
        _, u = self.spot(r, 0 if s < 0 else c[-1])
        out = (-u[0], -u[1]) if s < 0 else u
        best = None
        for q, i in self.at[r["n"][end]]:
            if q is r or i not in (0, len(q["n"]) - 1):
                continue
            first = i == 0
            _, v = self.spot(q, 0 if first else self.cum[id(q)][-1])
            v = v if first else (-v[0], -v[1])
            dot = v[0] * out[0] + v[1] * out[1]
            if dot > .8 and (best is None or dot > best[0]):
                best = (dot, q, first)
        if not best:
            return None
        _, q, first = best
        # O trânsito vinha de fora para r; em q ele anda para o começo se q sai do nó pelo começo.
        return self.back(q, over if first else self.cum[id(q)][-1] - over, -1 if first else 1, hops - 1)

    def legs(self, n):
        """Quem chega ao nó: (rua, distância do nó, sentido +1 ou -1)."""
        for r, i in self.at[n]:
            c = self.cum[id(r)]
            if i > 0:
                yield r, c[i], 1
            if i < len(r["n"]) - 1 and not r["one"]:
                yield r, c[i], -1

    def to_junction(self, r, i):
        """Sentido do cruzamento mais perto do nó i, para quem não traz a direção no mapa."""
        if r["one"]:
            return 1
        c, best = self.cum[id(r)], (math.inf, 1)
        for j, n in enumerate(r["n"]):
            if j != i and self.arms(n) > 2:
                best = min(best, (abs(c[j] - c[i]), 1 if j > i else -1))
        return best[1]


def furniture(els, roads, edges, lamps, zebra_nodes):
    """Postes [tipo, x, y, rumo, extra] e pintura [tipo, x, y, rumo, largura].

    Estimado: PARE onde rua local encontra via coletora ou avenida sem sinalização no mapa;
    "sentido proibido" no fim das ruas de mão única; placas de travessia e de lombada ao lado das
    que estão no mapa; em que lado da rua cada poste fica.
    """
    S = Streets(roads)
    posts, paint, taken, signals, stops = [], [], Grid(20), Grid(40), Grid(40)
    for p, *_ in lamps:
        taken.add_seg(p, p, None)
    near = lambda g, p, d, ok=lambda v: True: any(math.dist(p, a) < d and ok(v) for a, _, v in g.query(*box(p, d)))

    def clear(p, c):
        if any(seg_dist(p, a, b) < r["w"] / 2 + .3 for a, b, r in S.grid.query(*box(p, 16))):
            return False
        return not any(not b["open"] for _, b in crossings_of(c, p, edges))

    def put(kind, r, s, way, extra=0, side=1, slide=(0, -1.6, 1.6, -3.2, 3.2, -5), off=None):
        """Poste na beira da rua: à direita de quem vem no sentido way (side=-1: à esquerda)."""
        for d in slide:
            w = S.back(r, s + d * way, way)
            if not w:
                continue
            q, t, v = w
            c, u = S.spot(q, t)
            u = (u[0] * v, u[1] * v)
            o = q["w"] / 2 + (off if off is not None else min(.6, max(.4, q["walk"] / 3)))
            p = (c[0] + u[1] * o * side, c[1] - u[0] * o * side)
            if near(taken, p, 1.1) or not clear(p, c):
                continue
            taken.add_seg(p, p, None)
            posts.append([kind, p, deg(u), extra])
            return True
        return False

    zebra = collections.defaultdict(list)
    for r in roads:
        if "z" not in r:
            zebra[id(r)] = [S.cum[id(r)][i] for i, n in enumerate(r["n"]) if n in zebra_nodes]

    def before_zebra(r, s, way):
        """A linha de retenção fica antes da faixa de pedestres, não em cima dela."""
        for z in sorted(zebra[id(r)], key=lambda z: -z * way):
            if -2.8 < (z - s) * way < 2.8 or 0 <= (s - z) * way < 7:
                s = z - 2.8 * way
        return s

    def line(kind, r, s, way):
        w = S.back(r, s, way)
        if not w:
            return
        q, t, v = w
        c, u = S.spot(q, t)
        u = (u[0] * v, u[1] * v)
        half, wide = (0, q["w"]) if q["one"] else (q["w"] / 4, q["w"] / 2)
        lanes = 2 if kind == LETRAS and wide > 6 else 1  # um PARE por faixa
        for k in range(lanes):
            o = half + (k - (lanes - 1) / 2) * wide / lanes
            paint.append([kind, (c[0] + u[1] * o, c[1] - u[0] * o), deg(u), wide / lanes])

    def leave(n, r):
        """Recuo até a beira da via que r cruza no nó n."""
        _, u = S.spot(r, S.cum[id(r)][next(i for q, i in S.at[n] if q is r)])
        w = 0
        for q, i in S.at[n]:
            _, v = S.spot(q, S.cum[id(q)][i])
            if q is not r and abs(u[0] * v[0] + u[1] * v[1]) < .8:
                w = max(w, q["w"] / 2)
        return w + 2.2

    def axis(r, s, way):
        """0 se r segue a via principal do cruzamento à frente, 1 se a atravessa: a fase do semáforo."""
        c, u = S.spot(r, s)
        best = None
        for a, b, q in S.grid.query(*box((c[0] + u[0] * way * 12, c[1] + u[1] * way * 12), 22)):
            if q["prio"] and not q["round"]:
                d = math.dist(a, b) or 1
                k = (q["prio"], q["name"] or "", d)
                if best is None or k > best[0]:
                    best = (k, ((b[0] - a[0]) / d, (b[1] - a[1]) / d))
        return int(best is not None and abs(best[1][0] * u[0] + best[1][1] * u[1]) < .7)

    def signal(r, s, way):
        s = before_zebra(r, s, way)
        w = S.back(r, s, way)
        if not w:
            return
        r, s, way = w
        c, u = S.spot(r, s)
        h = deg((u[0] * way, u[1] * way))
        if near(signals, c, 16, lambda v: abs((v - h + 180) % 360 - 180) < 50):
            return
        arm = round(min(6, r["w"] * (.55 if r["one"] else .3)) * 10) if r["w"] >= 7 else 0
        if put(SEMAFORO, r, s, way, arm * 2 + axis(r, s, way), slide=(0, 1, -1, 2, -2, -3.5, -5)):
            signals.add_seg(c, c, h)
            line(RETENCAO, r, s - 1 * way, way)

    nodes = [e for e in els if e["type"] == "node"]
    sense = lambda t: {"forward": [1], "backward": [-1], "both": [1, -1]}.get(t.get("traffic_signals:direction") or t.get("direction"))
    for e in nodes:
        t, n = e["tags"], e["id"]
        if t.get("highway") != "traffic_signals" or not S.at.get(n):
            continue
        if S.arms(n) > 2:
            for r, s, way in S.legs(n):
                signal(r, s - leave(n, r) * way, way)
        else:
            r, i = S.at[n][0]
            for way in [1] if r["one"] else sense(t) or [S.to_junction(r, i)]:
                signal(r, S.cum[id(r)][i], way)
    for e in nodes:  # travessia com semáforo próprio, longe de cruzamento semaforizado
        t, n = e["tags"], e["id"]
        if t.get("highway") == "crossing" and t.get("crossing") == "traffic_signals" and S.at.get(n) and S.arms(n) <= 2 and not near(signals, e["c"], 30):
            r, i = S.at[n][0]
            for way in [1] if r["one"] else [1, -1]:
                signal(r, S.cum[id(r)][i] - 2.8 * way, way)

    # Cruzamento torto: quem ficou com a mesma fase de quem o atravessa troca de fase.
    heads = [v for v in posts if v[0] == SEMAFORO]
    near_heads = lambda v: [w for w in heads if w is not v and math.dist(v[1], w[1]) < 32]
    around = [near_heads(v) for v in heads]
    for _ in range(2):
        for v, others in zip(heads, around):
            clash = 0
            for w in others:
                turn = abs((v[2] - w[2] + 90) % 180 - 90)
                if turn > 60 or turn < 30:
                    clash += 1 if (v[3] & 1 == w[3] & 1) == (turn > 60) else -1
            if clash > 0:
                v[3] ^= 1

    def halt(kind, r, s, way):
        s = before_zebra(r, s, way)
        c, u = S.spot(r, s)
        h = deg((u[0] * way, u[1] * way))
        if near(stops, c, 14, lambda v: abs((v - h + 180) % 360 - 180) < 50) or near(signals, c, 25):
            return
        if put(kind, r, s - .6 * way, way):
            stops.add_seg(c, c, h)
            if kind == PARE:
                line(RETENCAO, r, s, way)
                line(LETRAS, r, s - 3.4 * way, way)

    for e in nodes:
        t, n = e["tags"], e["id"]
        if t.get("highway") not in ("stop", "give_way") or not S.at.get(n):
            continue
        kind = PARE if t["highway"] == "stop" else PREFERENCIA
        if S.arms(n) > 2:
            main = max((r["prio"], r["name"] or "") for r, _ in S.at[n])
            for r, s, way in S.legs(n):
                if (r["prio"], r["name"] or "") != main:
                    halt(kind, r, s - leave(n, r) * way, way)
        else:
            r, i = S.at[n][0]
            for way in [1] if r["one"] else sense(t) or [S.to_junction(r, i)]:
                halt(kind, r, S.cum[id(r)][i], way)
    for n, here in S.at.items():  # estimado: rua local que chega a via coletora ou avenida
        if max(r["prio"] for r, _ in here) < 3 or S.arms(n) < 3 or any(r["round"] for r, _ in here):
            continue
        for r, s, way in S.legs(n):
            if r["prio"] in (1, 2) and S.cum[id(r)][-1] > 14:
                halt(PARE, r, s - leave(n, r) * way, way)

    seen = Grid(200)
    for r in roads:  # limite de velocidade: só onde o mapa traz
        if "z" in r or not r["max"] or r["prio"] < 2 or S.cum[id(r)][-1] < 50:
            continue
        for way in [1] if r["one"] else [1, -1]:
            s = 22 if way == 1 else S.cum[id(r)][-1] - 22
            c, u = S.spot(r, s)
            key = (r["max"], r["name"], deg((u[0] * way, u[1] * way)))
            if not near(seen, c, 380, lambda v: v[:2] == key[:2] and abs((v[2] - key[2] + 180) % 360 - 180) < 60) and put(VELOCIDADE, r, s, way, r["max"]):
                seen.add_seg(c, c, key)

    for r in roads:  # estimado: fim de mão única, visto por quem tentaria entrar ao contrário
        n = r["n"][-1]
        if "z" in r or not r["one"] or r["prio"] not in (2, 3) or r["round"] or not r["name"] or S.cum[id(r)][-1] < 25 or S.arms(n) < 3:
            continue
        if any(q is not r and (q["name"] == r["name"] or q["round"]) for q, _ in S.at[n]):
            continue
        put(PROIBIDO, r, S.cum[id(r)][-1] - leave(n, r) - 1.5, -1)

    for e in nodes:
        t, n = e["tags"], e["id"]
        hit = S.at.get(n)
        calm = t.get("traffic_calming")
        if hit and calm in ("bump", "hump", "table", "mini_bumps", "cushion"):
            r, i = hit[0]
            s = S.cum[id(r)][i]
            c, u = S.spot(r, s)
            table = calm == "table" or n in zebra_nodes
            if S.arms(n) <= 2:
                paint.append([PLATAFORMA if table else ONDULACAO, c, deg(u), r["w"]])
                for way in [1] if r["one"] else [1, -1]:
                    put(LOMBADA, r, s - (4 if table else 2) * way, way)
        elif hit and n in zebra_nodes and t.get("crossing") != "traffic_signals" and hit[0][0]["prio"] >= 2 and not near(signals, e["c"], 30):
            r, i = hit[0]
            for way in [1] if r["one"] else [1, -1]:
                put(PEDESTRE, r, S.cum[id(r)][i] - 2.6 * way, way)

        hw = t.get("highway")
        if hw in ("bus_stop", "speed_camera"):
            best = None
            for a, b, r in S.grid.query(*box(e["c"], 25)):
                if r["prio"]:
                    d = seg_dist(e["c"], a, b)
                    if best is None or d < best[0]:
                        best = (d, r, a, b)
            if not best:
                continue
            d, r, a, b = best
            k = next(i for i, v in enumerate(zip(r["p"], r["p"][1:])) if v[0] is a and v[1] is b) if any(v is a for v in r["p"]) else 0
            l = math.dist(a, b) or 1
            s = S.cum[id(r)][k] + max(0, min(l, ((e["c"][0] - a[0]) * (b[0] - a[0]) + (e["c"][1] - a[1]) * (b[1] - a[1])) / l))
            left = (b[0] - a[0]) * (e["c"][1] - a[1]) - (b[1] - a[1]) * (e["c"][0] - a[0]) > 0 and d > .6
            way, side = (1, -1 if left else 1) if r["one"] else (-1 if left else 1, 1)
            if hw == "speed_camera":
                put(RADAR, r, s, way, side=side)
            else:
                roof = r["walk"] >= 1.9 and t.get("shelter") != "no" and (t.get("shelter") == "yes" or r["prio"] >= 4)
                done = roof and put(ABRIGO, r, s, way, int(side < 0), side, slide=(0, -4, 4, -8, 8), off=1.25)
                if not done:
                    put(ONIBUS, r, s, way, int(side < 0), side)
        kind = HIDRANTE if t.get("emergency") == "fire_hydrant" else {"bench": BANCO, "waste_basket": LIXEIRA}.get(t.get("amenity"))
        if kind is not None:
            p, d = e["c"], 1e9
            for a, b, r in S.grid.query(*box(p, 20)):
                v = seg_dist(p, a, b) - r["w"] / 2
                if v < d:
                    d, u = v, ((b[0] - a[0]), (b[1] - a[1]))
            if d > .3 and not near(taken, p, .6):
                taken.add_seg(p, p, None)
                posts.append([kind, p, round(num(t.get("direction")) or 0) if d > 1e8 else deg(u), 0])
    return posts, paint, taken


def corners(roads, edges, taken):
    """Placas com os nomes das duas ruas, uma esquina por cruzamento (estimado: o lado da esquina)."""
    S, seen = Streets(roads), Grid(60)
    for n, here in S.at.items():
        by = {}
        for r, i in here:
            if r["name"] and not r["round"]:
                if r["name"] not in by or by[r["name"]][0]["prio"] < r["prio"]:
                    by[r["name"]] = (r, i)
        if len(by) < 2:
            continue
        (a, i), (b, j) = sorted(by.values(), key=lambda v: (-v[0]["prio"], v[0]["name"]))[:2]
        key = (a["name"], b["name"])
        c = a["p"][i]
        if any(v == key and math.dist(c, q) < 45 for q, _, v in seen.query(*box(c, 45))):
            continue
        _, u = S.spot(a, S.cum[id(a)][i])
        _, v = S.spot(b, S.cum[id(b)][j])
        k = u[0] * v[1] - u[1] * v[0]
        if abs(k) < .5:
            continue
        for sa, sb in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
            oa, ob = sa * (a["w"] / 2 + .75), sb * (b["w"] / 2 + .75)
            # Ponto a oa do eixo de a e a ob do eixo de b: c + u*x + v*y.
            x, y = ob / k * -1, oa / k
            p = (c[0] + u[0] * x + v[0] * y, c[1] + u[1] * x + v[1] * y)
            if any(seg_dist(p, e, f) < r["w"] / 2 + .3 for e, f, r in S.grid.query(*box(p, 16))):
                continue
            if any(math.dist(p, e) < .9 for e, _, _ in taken.query(*box(p, 1))) or any(not q["open"] for _, q in crossings_of(c, p, edges)):
                continue
            seen.add_seg(c, c, key)
            taken.add_seg(p, p, None)
            yield a["name"], b["name"], p, deg(u), deg(v)
            break


# ---------------------------------------------------------------- canteiros

def medians(roads, edges):
    """Canteiros centrais, deduzidos do vão entre duas pistas de mão única em sentidos opostos.

    Devolve (contorno, eixo com a largura em cada ponto, nome da rua).
    """
    grid = Grid(40)
    for r in roads:
        for a, b in zip(r["p"], r["p"][1:]):
            grid.add_seg(a, b, r)
    for r in roads:
        if not r["one"] or r["prio"] < 2 or r["round"] or "z" in r:
            continue
        run, s0 = [], 0
        runs = [run]
        for a, b in zip(r["p"], r["p"][1:]):
            d = math.dist(a, b)
            if d < .01:
                continue
            u = ((b[0] - a[0]) / d, (b[1] - a[1]) / d)
            if not (u[1] > 0 or u[1] == 0 and u[0] > 0):  # só uma das duas pistas cria o canteiro
                run = []
                runs.append(run)
                continue
            m = max(1, round(d / 4))
            for k in range(m):
                p = (a[0] + (b[0] - a[0]) * (k + .5) / m, a[1] + (b[1] - a[1]) * (k + .5) / m)
                g = gap(r, p, u, grid, edges)
                if g:
                    l = (-u[1], u[0])
                    run.append((p, l, r["w"] / 2, g))
                elif run:
                    run = []
                    runs.append(run)
        for run in runs:
            if len(run) < 3:
                continue
            at = lambda q, o: (q[0][0] + q[1][0] * o, q[0][1] + q[1][1] * o)
            inset = lambda q: min(.4, q[3] * .15)  # o meio-fio, desenhado por cima
            near = [at(q, q[2] + inset(q)) for q in run]
            far = [at(q, q[2] + q[3] - inset(q)) for q in run]
            mid = [(*at(q, q[2] + q[3] / 2), q[3]) for q in run]
            yield near + far[::-1], mid, r["name"] or ""
    # Miolo das rotatórias: trechos emendados até fechar o anel.
    parts = {r["n"][0]: r for r in roads if r["round"] and "z" not in r}
    done = set()
    for first in sorted(parts):
        ring, n, used = [], first, set()
        while n in parts and n not in used and n not in done:
            used.add(n)
            ring += [(q, parts[n]["w"]) for q in parts[n]["p"][:-1]]
            n = parts[n]["n"][-1]
        if n != first or len(ring) < 4:
            continue
        done |= used
        c = (sum(q[0] for q, _ in ring) / len(ring), sum(q[1] for q, _ in ring) / len(ring))
        out = []
        for q, w in ring:
            d = math.dist(q, c)
            k = max(0, d - w / 2 - .4) / (d or 1)
            out.append((c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k))
        size = math.sqrt(abs(area(out)) / math.pi)
        if size < 1.2 or any(not r["round"] and in_ring(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), out) for a, b, r in grid.query(*box(c, size))):
            continue
        yield out, [(*c, 2 * size)], ""


def gap(r, p, u, grid, edges):
    """Largura livre entre r e a pista oposta à esquerda, ou None se não há canteiro ali."""
    l, reach = (-u[1], u[0]), 42
    q = (p[0] + l[0] * reach, p[1] + l[1] * reach)
    best = None
    for a, b, o in grid.query(min(p[0], q[0]), min(p[1], q[1]), max(p[0], q[0]), max(p[1], q[1])):
        if o is r and seg_dist(p, a, b) < .1:
            continue
        for t, _ in crossings_of(p, q, One(a, b)):
            if t > .01 and (best is None or t < best[0]):
                best = (t, a, b, o)
    if not best:
        return None
    t, a, b, o = best
    d = math.dist(a, b)
    if "z" in o or not o["one"] or o["round"] or o["prio"] < 2 or ((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / d > -.85:
        return None
    g = t * reach - r["w"] / 2 - o["w"] / 2
    if not .5 <= g <= 30:
        return None
    m = (p[0] + l[0] * (r["w"] / 2 + g / 2), p[1] + l[1] * (r["w"] / 2 + g / 2))
    for a, b, c in grid.query(*box(m, 20)):  # retorno ou rua que atravessa
        d = math.dist(a, b) or 1
        if abs((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / d < .9 and seg_dist(m, a, b) < c["w"] / 2 + 3:
            return None
    if any(True for _ in crossings_of(p, (p[0] + l[0] * t * reach, p[1] + l[1] * t * reach), edges)):
        return None
    return g


class One:
    """Um segmento só, com a interface de Grid que crossings_of usa."""
    def __init__(self, a, b):
        self.v = ((a, b, None),)

    def query(self, *_):
        return self.v


# ---------------------------------------------------------------- vegetação

CELL = 6.25                # malha da vegetação; divide TILE
SIDE = round(TILE / CELL)
PLANTS = {  # chance, em cada célula da malha, de cada planta: (folhosa, palmeira, arbusto, mangue)
    "mata": (.36, .03, .08, 0), "mangue": (0, 0, .02, .44), "capoeira": (.07, .015, .26, 0), "parque": (.13, .03, .05, 0),
    "praca": (.10, .03, .03, 0), "gramado": (.035, .01, .03, 0), "campo": (.012, .008, .05, 0), "brejo": (.004, .01, .05, 0),
    "nada": (0, 0, 0, 0),
}


def flora(t):
    """Tipo de vegetação de uma área do mapa; None se ela não diz nada sobre isso."""
    n, l, u = t.get("natural"), t.get("leisure"), t.get("landuse")
    if n in ("water", "beach", "sand", "bare_rock") or l in ("pitch", "swimming_pool", "track") or "building" in t or t.get("amenity") == "parking" or t.get("aeroway") == "apron":
        return "nada"
    if n == "wetland":
        return "mangue" if t.get("wetland") == "mangrove" else "brejo"
    if n == "wood" or u == "forest":
        return "mata"
    if n == "scrub":
        return "capoeira"
    if l in ("park", "garden", "common", "dog_park", "playground") or u in ("recreation_ground", "village_green"):
        return "parque"
    if t.get("place") == "square":
        return "praca"
    if u in ("grass", "cemetery", "flowerbed", "greenfield") or l == "golf_course":
        return "gramado"
    if n in ("grassland", "heath") or u in ("meadow", "farmland"):
        return "campo"
    return None


def scatter(i, j):
    """Três sorteios em [0, 1) para a célula i, j da cidade; web/tile.js repete a mesma conta."""
    h = (i * 73856093 ^ j * 19349663) & 0xffffffff
    h = (h ^ h >> 15) * 0x2c1b3c6d & 0xffffffff
    h = (h ^ h >> 12) * 0x297a2d39 & 0xffffffff
    h ^= h >> 15
    return (h & 1023) / 1024, (h >> 10 & 1023) / 1024, (h >> 20) / 4096


def spot_of(i, j):
    a, b, c = scatter(i, j)
    return ((i + .1 + .8 * a) * CELL, (j + .1 + .8 * b) * CELL), c


class Free:
    """Diz se uma planta cabe num ponto: longe de rua, caminho, prédio, poste e outra árvore."""

    def __init__(self, roads, paths, buildings, edges, taken, trees):
        self.roads, self.paths, self.build, self.edges, self.taken, self.trees = Grid(40), Grid(40), Grid(40), edges, taken, trees
        for r in roads:
            for k, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
                # Sob viaduto nada cresce: vale a pista inteira, com calçada e folga.
                self.roads.add_seg(a, b, r["w"] / 2 + (r["walk"] + 2.5 if "z" in r else 1.1))
        for w, g in paths:
            for a, b in zip(g, g[1:]):
                self.paths.add_seg(a, b, w / 2 + .6)
        for b in buildings:
            xs, ys = [q[0] for q in b["o"]], [q[1] for q in b["o"]]
            self.build.add_box(min(xs), min(ys), max(xs), max(ys), b)

    def __call__(self, p, tree=True, room=4):
        if any(seg_dist(p, a, b) < w for g in (self.roads, self.paths) for a, b, w in g.query(*box(p, 20))):
            return False
        if any(in_ring(p, b["o"]) for b in self.build.query(*p, *p)):
            return False
        d = 2.2 if tree else .9
        if any(seg_dist(p, a, b) < d for a, b, _ in self.edges.query(*box(p, d))):
            return False
        if any(math.dist(p, a) < (1.8 if tree else .9) for a, _, _ in self.taken.query(*box(p, 1.8))):
            return False
        return not any(math.dist(p, a) < (room if tree else 1.5) for a, _, _ in self.trees.query(*box(p, room)))


def paint_cells(ring_sets, tiles, cells, kind):
    """Marca com kind as células cujo ponto sorteado cai no polígono (anéis juntos, par ou ímpar)."""
    rows = collections.defaultdict(list)
    for ring in ring_sets:
        for a, b in zip(ring[-1:] + ring, ring):
            if a[1] != b[1]:
                for j in range(math.floor(min(a[1], b[1]) / CELL), math.floor(max(a[1], b[1]) / CELL) + 1):
                    rows[j].append((a, b))
    for j, segs in rows.items():
        x0, x1 = min(min(a[0], b[0]) for a, b in segs), max(max(a[0], b[0]) for a, b in segs)
        for i in range(math.floor(x0 / CELL), math.floor(x1 / CELL) + 1):
            if (i // SIDE, j // SIDE) not in tiles:
                continue
            (x, y), _ = spot_of(i, j)
            inside = False
            for a, b in segs:
                if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
                    inside = not inside
            if inside:
                cells[i, j] = kind


def woods(areas, mapped, tiles, free, stats):
    """Vegetação das áreas verdes: por bloco, uma letra para cada célula da malha.

    areas: (tipo, externo, buracos, tamanho). A área menor vale sobre a maior. Onde o mapa já
    traz as árvores uma a uma, só elas aparecem.
    """
    cells = {}
    for kind, o, hs, size in sorted(areas, key=lambda a: -a[3]):
        if kind in ("parque", "praca", "gramado") and size < 2e5:
            xs, ys = [q[0] for q in o], [q[1] for q in o]
            n = sum(1 for p, _, _ in mapped.query(min(xs), min(ys), max(xs), max(ys)) if in_ring(p, o))
            if n > 3 and n > size / 450:
                kind = "nada"
        paint_cells([o] + hs, tiles, cells, kind)
    out = collections.defaultdict(lambda: ["."] * (SIDE * SIDE))
    for (i, j), kind in cells.items():
        p, c = spot_of(i, j)
        for plant, chance in enumerate(PLANTS[kind]):
            if c < chance:
                if free(p, plant != ARBUSTO):
                    out[i // SIDE, j // SIDE][(j % SIDE) * SIDE + i % SIDE] = str(plant)
                    stats["saída: plantas em área verde"] += 1
                break
            c -= chance
    return {t: "".join(v) for t, v in out.items()}


def median_plants(mid, name, free):
    """Estimado: no canteiro, uma árvore a cada 10 m e arbustos entre elas; a espécie muda de rua para rua."""
    palm = sum(map(ord, name)) % 3 == 0
    if len(mid) == 1:  # rotatória
        x, y, w = mid[0]
        if w > 5:
            yield (x, y), PALMEIRA if int(x) % 2 else FOLHOSA
        for k in range(int(w / 2)):
            a = k / int(w / 2) * math.tau
            yield (x + math.cos(a) * w * .33, y + math.sin(a) * w * .33), ARBUSTO
        return
    s, tree, bush, side = 0, 8, 6, 1
    total = sum(math.dist(a[:2], b[:2]) for a, b in zip(mid, mid[1:]))
    for a, b in zip(mid, mid[1:]):
        d = math.dist(a[:2], b[:2])
        for f in (0, .5):
            t, w = s + d * f, a[2]
            x, y = a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f
            n = (-(b[1] - a[1]) / (d or 1), (b[0] - a[0]) / (d or 1))
            o = side * max(0, w / 2 - 2.5)
            if t > total - 6:
                break
            if t >= tree and w >= 2:
                tree, side = t + 10, -side
                yield (x + n[0] * o, y + n[1] * o), PALMEIRA if palm else FOLHOSA
            elif t >= bush and w >= 1.6:
                bush = t + 3.4
                yield (x - n[0] * o * .7, y - n[1] * o * .7), ARBUSTO
        s += d


def rows(e):
    """Árvores de uma fileira (tree_row) e arbustos de uma cerca viva (hedge), ponto a ponto."""
    t, g = e["tags"], e.get("p")
    hedge = t.get("barrier") == "hedge"
    if not g or len(g) < 2 or not hedge and t.get("natural") != "tree_row":
        return
    step, total = (1.5, 7)[not hedge], sum(map(math.dist, g, g[1:]))
    for k in range(int(total / step) + 1):
        m = cut(g, k * step - .01, k * step + .01)
        if m:
            yield m[0], ARBUSTO if hedge else FOLHOSA
