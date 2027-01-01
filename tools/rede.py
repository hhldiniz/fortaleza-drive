"""Rede de ruas da cidade inteira para o mapa e o GPS: web/rede.bin.gz.

Nós são cruzamentos, trechos ligam dois nós e guardam a forma, o nome, o sentido e a velocidade
provável. Vão junto as conversões proibidas do mapa e os lugares com nome, que são os destinos.
Quem lê é web/rede.js. Coordenadas em decímetros a partir de ORIGIN.
"""
import array
import collections
import json
import math
import re
import sys

from geo import seg_dist

SPEED = {6: 60, 5: 46, 4: 40, 3: 35, 2: 27, 1: 14, 0: 9}  # km/h de costume por prioridade (estimado)
KINDS = {  # o que o lugar é, para mostrar ao lado do nome
    "restaurant": "Restaurante", "fast_food": "Lanchonete", "cafe": "Café", "bar": "Bar", "pub": "Bar", "ice_cream": "Sorveteria", "pharmacy": "Farmácia",
    "hospital": "Hospital", "clinic": "Clínica", "doctors": "Clínica", "dentist": "Dentista", "school": "Escola", "kindergarten": "Creche",
    "university": "Universidade", "college": "Faculdade", "library": "Biblioteca", "place_of_worship": "Templo", "bank": "Banco", "fuel": "Posto",
    "police": "Polícia", "fire_station": "Bombeiros", "townhall": "Prefeitura", "courthouse": "Fórum", "post_office": "Correios", "theatre": "Teatro",
    "cinema": "Cinema", "marketplace": "Mercado", "bus_station": "Terminal de ônibus", "hotel": "Hotel", "guest_house": "Pousada", "hostel": "Albergue",
    "museum": "Museu", "gallery": "Galeria", "attraction": "Atração", "viewpoint": "Mirante", "artwork": "Obra de arte", "supermarket": "Supermercado",
    "mall": "Shopping", "bakery": "Padaria", "convenience": "Mercadinho", "clothes": "Roupas", "car_repair": "Oficina", "hairdresser": "Salão",
    "park": "Parque", "garden": "Jardim", "stadium": "Estádio", "sports_centre": "Centro esportivo", "fitness_centre": "Academia", "square": "Praça",
    "government": "Órgão público",
}
SKIP = {"parking", "bicycle_rental", "bicycle_parking", "bench", "atm", "taxi", "toilets", "parking_space", "charging_station", "pitch", "swimming_pool",
        "track", "fitness_station", "information", "recycling", "post_box", "parking_entrance", "waste_basket", "drinking_water", "parcel_locker"}


def thin(pts, tol):
    """Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    keep, todo = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while todo:
        i, j = todo.pop()
        d, k = max(((seg_dist(pts[k], pts[i], pts[j]), k) for k in range(i + 1, j)), default=(0, 0))
        if d > tol:
            keep.add(k)
            todo += [(i, k), (k, j)]
    return [pts[k] for k in sorted(keep)]


def read_restrictions(path, opl):
    """[(tipo, via de origem, nó, via de destino)] das relações de conversão."""
    out = []
    with open(path) as f:
        for line in f:
            if line[0] != "r" or "type=restriction" not in line:
                continue
            _, _, t, rest = opl(line)
            role = collections.defaultdict(list)
            for m in rest.get("M", "").split(","):
                ref, _, r = m.partition("@")
                role[r].append((ref[:1], int(ref[1:])) if ref[1:].isdigit() else None)
            one = [role[k][0] if len(role[k]) == 1 else None for k in ("from", "via", "to")]
            if t.get("restriction", "")[:3] in ("no_", "onl") and all(one) and one[1][0] == "n":
                out.append((t["restriction"], one[0][1], one[1][1], one[2][1]))
    return out


def strong(n, arcs):
    """Maior conjunto de nós em que dá para ir de qualquer um a qualquer outro (Kosaraju, sem recursão)."""
    out, back = [[] for _ in range(n)], [[] for _ in range(n)]
    for a, b in arcs:
        out[a].append(b)
        back[b].append(a)
    seen, order = bytearray(n), []
    for s in range(n):
        if seen[s]:
            continue
        seen[s], stack = 1, [(s, iter(out[s]))]
        while stack:
            v, it = stack[-1]
            for w in it:
                if not seen[w]:
                    seen[w] = 1
                    stack.append((w, iter(out[w])))
                    break
            else:
                order.append(v)
                stack.pop()
    best, seen = [], bytearray(n)
    for s in reversed(order):
        if seen[s]:
            continue
        seen[s], group = 1, [s]
        for v in group:
            for w in back[v]:
                if not seen[w]:
                    seen[w] = 1
                    group.append(w)
        if len(group) > len(best):
            best = group
    return set(best)


def rings(at, edges):
    """Trechos de mão única que fecham um círculo à esquerda: rotatórias, mesmo sem a etiqueta no mapa."""
    shape = [[(at[e[0]][0] / 10, at[e[0]][1] / 10), *e[5], (at[e[1]][0] / 10, at[e[1]][1] / 10)] for e in edges]
    rumo = lambda a, b: math.atan2(b[1] - a[1], b[0] - a[0])
    leave, found, tried = collections.defaultdict(list), set(), set()
    for k, e in enumerate(edges):
        if e[3] & 1:
            leave[e[0]].append(k)
    for first, e in enumerate(edges):
        if not e[3] & 1 or first in tried:
            continue
        path, size = [first], 0
        while size < 500 and len(path) < 40:
            p = shape[path[-1]]
            size += sum(math.dist(a, b) for a, b in zip(p, p[1:]))
            if edges[path[-1]][1] == e[0]:
                break
            turns = [((rumo(*shape[k][:2]) - rumo(*p[-2:]) + math.pi) % math.tau - math.pi, k) for k in leave[edges[path[-1]][1]] if k not in path]
            turns = [t for t in turns if -.5 < t[0] < 1.1]  # quem sai da rotatória sai pela direita
            if not turns:
                break
            path.append(max(turns)[1])
        if edges[path[-1]][1] != e[0] or not 25 < size < 500:
            continue
        tried.update(path)
        loop = [q for k in path for q in shape[k][1:]]
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(loop, loop[1:] + loop[:1])) / 2
        if 4 * math.pi * area / size ** 2 > .8:
            found.update(path)
    return found


def places(named):
    """[nome, tipo, x, y] de cada lugar com nome; named: (etiquetas, (x0, y0, x1, y1))."""
    out, seen = [], set()
    for t, (x0, y0, x1, y1) in named:
        kinds = [t[k] for k in ("amenity", "tourism", "shop", "leisure", "office", "healthcare", "place") if k in t]
        if all(k in SKIP for k in kinds) or t.get("disused") == "yes" or len(t["name"]) < 3:
            continue
        x, y = (x0 + x1) / 2, (y0 + y1) / 2
        name = re.sub(r"\s+", " ", t["name"]).strip()
        key = (name.lower(), round(x / 60), round(y / 60))
        if key not in seen:
            seen.add(key)
            out.append([name, next((KINDS[k] for k in kinds if k in KINDS), ""), round(x * 10), round(y * 10)])
    return sorted(out)


def build(ways, play, cell, named, restrictions, stats):
    """Bytes do arquivo. play: quadrados de lado cell onde dá para dirigir."""
    inside = lambda p: (math.floor(p[0] / cell), math.floor(p[1] / cell)) in play

    def reachable(r):
        for a, b in zip(r["p"], r["p"][1:]):
            k = max(1, math.ceil(math.dist(a, b) / 40))
            if not all(inside((a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k)) for i in range(k + 1)):
                return False
        return True

    roads = [r for r in ways if r["kind"] == "road" and reachable(r)]
    used = collections.Counter(n for _, _, n, _ in restrictions)
    for r in roads:
        used.update(r["n"])
        used.update((r["n"][0], r["n"][-1]))
    ids, at, edges, names, by_way = {}, [], [], {None: 0}, collections.defaultdict(list)

    def node(n, p):
        if n not in ids:
            ids[n] = len(at)
            at.append((round(p[0] * 10), round(p[1] * 10)))
        return ids[n]

    for r in roads:
        i = 0
        for j in range(1, len(r["n"])):
            if used[r["n"][j]] < 2:
                continue
            a, b = node(r["n"][i], r["p"][i]), node(r["n"][j], r["p"][j])
            v = SPEED[r["prio"]] if not r["max"] or r["prio"] < 2 else r["max"] * .85
            v = v * .6 if r["surf"] == 2 else v
            if a != b or j - i > 1:
                by_way[r["id"], r["n"][i]].append((len(edges), 1))
                by_way[r["id"], r["n"][j]].append((len(edges), 0))
                edges.append([a, b, names.setdefault(r["name"], len(names)), int(r["one"]) | r["prio"] << 1 | bool(r["round"]) << 4, max(5, round(v)),
                              thin(r["p"][i:j + 1], .4)[1:-1]])
            i = j

    for k in rings(at, edges):
        stats["rede: trechos de rotatória sem etiqueta"] += not edges[k][3] & 16
        edges[k][3] |= 16

    arcs = [(e[0], e[1]) for e in edges] + [(e[1], e[0]) for e in edges if not e[3] & 1]
    core = strong(len(at), arcs)
    for e in edges:
        if e[0] not in core or e[1] not in core:
            e[3] |= 32  # ilha: aparece no mapa, mas não entra nas rotas
            stats["rede: trechos sem ligação"] += 1

    # Arco = trecho * 2 + 1 se percorrido ao contrário. Proibição = par de arcos que não se emendam.
    bans = set()
    leave = collections.defaultdict(list)
    for k, e in enumerate(edges):
        leave[e[0]].append(k * 2)
        if not e[3] & 1:
            leave[e[1]].append(k * 2 + 1)
    for kind, src, n, dst in restrictions:
        ins = [k * 2 + starts for k, starts in by_way.get((src, n), ()) if not (starts and edges[k][3] & 1)]
        outs = [k * 2 + 1 - starts for k, starts in by_way.get((dst, n), ()) if starts or not edges[k][3] & 1]
        if len(ins) == 1 and outs:
            bans.update((ins[0], o) for o in (outs if kind.startswith("no_") else [o for o in leave[ids[n]] if o not in outs]))

    col = lambda kind, v: array.array(kind, v)
    step = lambda v: [b - a for a, b in zip([0] + v, v)]
    pts = []
    for a, _, _, _, _, mid in edges:
        x, y = at[a]
        for p in mid:
            q = (round(p[0] * 10), round(p[1] * 10))
            pts += [q[0] - x, q[1] - y]
            x, y = q
    cols = [col("i", step([p[0] for p in at])), col("i", step([p[1] for p in at])), col("i", step([e[0] for e in edges])), col("i", [e[1] - e[0] for e in edges]),
            col("i", [v for b in sorted(bans) for v in b]), col("h", pts), col("H", [e[2] for e in edges]), col("H", [len(e[5]) for e in edges]),
            col("B", [e[3] for e in edges]), col("B", [e[4] for e in edges])]
    if sys.byteorder == "big":
        for c in cols:
            c.byteswap()
    lugares = places(named)
    head = json.dumps({"nos": len(at), "trechos": len(edges), "pontos": len(pts) // 2, "proibidas": len(bans), "nomes": [n or "" for n in names], "lugares": lugares},
                      ensure_ascii=False, separators=(",", ":")).encode()
    head += b" " * (-(len(head) + 4) % 4)
    stats["rede: cruzamentos"] += len(at)
    stats["rede: trechos"] += len(edges)
    stats["rede: conversões proibidas"] += len(bans)
    stats["rede: lugares com nome"] += len(lugares)
    return len(head).to_bytes(4, "little") + head + b"".join(c.tobytes() for c in cols)
