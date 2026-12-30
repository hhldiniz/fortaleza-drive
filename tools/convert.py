#!/usr/bin/env python3
"""Converte a resposta do Overpass (OSM) no arquivo compacto lido pela página.

Uso: python3 -I tools/convert.py data/raw/osm.json data/raw/pois.json web/city.json.gz

Só usa a biblioteca padrão. Coordenadas de saída: decímetros inteiros,
x = leste, y = norte, a partir de ORIGIN.
"""
import collections
import gzip
import json
import math
import os
import re
import sys

ORIGIN = (-3.7265, -38.5050)
# Recorte desenhado (sul, oeste, norte, leste).
BOX = (-3.7430, -38.5340, -3.7060, -38.4710)

DRIVE = {  # classe OSM -> (prioridade, faixas padrão, calçada em metros)
    "trunk": (6, 2, 2.0), "primary": (5, 2, 2.5), "secondary": (4, 2, 2.5),
    "tertiary": (3, 2, 2.2), "unclassified": (2, 2, 2.0), "residential": (2, 2, 2.0),
    "living_street": (1, 1, 1.5), "service": (0, 1, 0.0),
    "trunk_link": (4, 1, 1.5), "primary_link": (4, 1, 1.5),
    "secondary_link": (3, 1, 1.5), "tertiary_link": (3, 1, 1.5),
}
LANE = 3.2

_phi = math.radians(ORIGIN[0])
KY = 111132.95 - 559.85 * math.cos(2 * _phi) + 1.18 * math.cos(4 * _phi)
KX = 111412.88 * math.cos(_phi) - 93.5 * math.cos(3 * _phi)


def proj(p):
    return ((p["lon"] - ORIGIN[1]) * KX, (p["lat"] - ORIGIN[0]) * KY)


X0, Y0 = proj({"lat": BOX[0], "lon": BOX[1]})
X1, Y1 = proj({"lat": BOX[2], "lon": BOX[3]})


def inside_box(pts):
    return any(X0 <= x <= X1 and Y0 <= y <= Y1 for x, y in pts)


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


def way_pts(e):
    return [proj(p) for p in e.get("geometry") or [] if p]


def rings(e):
    """[(externo, [buracos])] de um way fechado ou relation multipolygon."""
    if e["type"] == "way":
        g = way_pts(e)
        if len(g) < 4 or e["nodes"][0] != e["nodes"][-1]:
            return []
        return [(g[:-1], [])]
    parts = {"outer": [], "inner": []}
    for m in e.get("members", []):
        if m["type"] == "way" and m.get("geometry"):
            g = [proj(p) for p in m["geometry"] if p]
            if len(g) > 1:
                parts["inner" if m["role"] == "inner" else "outer"].append(g)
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


# ---------------------------------------------------------------- prédios

def read_buildings(els, stats):
    outlines, parts = [], []
    for e in els:
        t = e.get("tags", {})
        is_part = t.get("building:part", "no") != "no" and "building" not in t
        if not is_part and t.get("building", "no") == "no":
            continue
        if num(t.get("layer")) is None and str(t.get("layer", "")).startswith("-"):
            continue  # subterrâneo
        for outer, holes in rings(e):
            if not inside_box(outer) or abs(area(outer)) < 3:
                continue
            h, lv = num(t.get("height")), num(t.get("building:levels"))
            if not h and lv:
                h = lv * 3.0
            known = bool(h)
            kind = t.get("building:part") if is_part else t.get("building")
            open_ = kind in ("roof", "carport")
            outlines_or_parts = parts if is_part else outlines
            outlines_or_parts.append({
                "id": e["id"], "o": outer, "holes": holes, "h": h or 3.5, "known": known,
                "lv": max(1, round(lv or (h or 3.5) / 3.1)), "open": open_,
                "area": abs(area(outer)), "name": t.get("name"), "parts": [], "tags": t, "shop": False,
            })
    grid = Grid(40)
    for b in outlines:
        xs, ys = [p[0] for p in b["o"]], [p[1] for p in b["o"]]
        grid.add_box(min(xs), min(ys), max(xs), max(ys), b)
    orphans = []
    for p in parts:
        c = centroid(p["o"])
        host = [b for b in grid.query(*c, *c) if in_ring(c, b["o"])]
        (min(host, key=lambda b: b["area"])["parts"] if host else orphans).append(p)
    vols = list(orphans)
    for b in outlines + orphans:
        # Todas as partes de um prédio usam a mesma paleta (baixa/alta) e a mesma cor.
        top = max([b["h"]] + [p["h"] for p in b["parts"]])
        for p in [b] + b["parts"]:
            p["look"] = b["id"] % 4999 * 2 + (top < 9.5)
    for b in outlines:
        cover = sum(p["area"] for p in b["parts"]) / b["area"]
        if b["parts"]:
            stats["contornos com partes"] += 1
            vols += b["parts"]
            for p in b["parts"]:
                p["host"] = b["id"]
            big = max(b["parts"], key=lambda p: p["area"])
            lost = b["known"] and b["h"] > 12 and max(p["h"] for p in b["parts"]) < b["h"] * 0.6
            if lost:  # só o contorno sabe a altura da torre
                stats["torres recuperadas do contorno"] += 1
                if cover >= 0.9:
                    big["h"], big["lv"] = b["h"], b["lv"]
            if cover < 0.9:
                # Partes incompletas: o resto do contorno fica na altura da menor.
                stats["contornos com partes incompletas"] += 1
                low = min(b["parts"], key=lambda p: p["h"])
                c = centroid(b["o"])  # 15 cm para dentro: não coincide com as paredes das partes
                inner = [(x + (c[0] - x) * k, y + (c[1] - y) * k) for x, y in b["o"]
                         for k in [0.15 / max(1, math.dist(c, (x, y)))]]
                rest = b if lost else {"h": min(b["h"], low["h"]), "lv": min(b["lv"], low["lv"])}
                b["rest"] = {**b, "o": inner, "h": rest["h"], "lv": rest["lv"]}
                vols.append(b["rest"])
        else:
            stats["contornos sem partes"] += 1
            stats["sem altura (assumido 3,5 m)"] += not b["known"]
            vols.append(b)
    stats["partes sem contorno"] = len(orphans)
    return outlines, vols


# Estilos de fachada; a ordem é a mesma de STYLES em web/facades.js.
CASA, COMERCIO, PREDINHO, VARANDA, JANELA, VIDRO, GALPAO, IGREJA, SOBRADO, COLUNATA, COBERTURA, PAVILHAO = range(12)
# Os demais só entram pela tabela tools/fachadas.json, feita olhando fotos.
NOMES = ["casa", "comercio", "predinho", "varanda", "janela", "vidro", "galpao", "igreja", "sobrado", "colunata", "cobertura",
         "pavilhao", "classico", "grade", "faixa", "brise", "armazem", "pedra", "ferro", "deco", "pele", "liso"]
PONTAS = ["agulha", "domo", "duas_aguas", "cruz"]

# Marcos com modelo próprio em web/landmarks.js: o volume do OSM não é desenhado.
CATEDRAL = 1170435911
DRAGAO = proj({"lat": -3.7218, "lon": -38.5205})
DRAGAO_IDS = {1170435797, 1170436038}
PONTE = ((-1330, 858), (-1266, 1131))  # eixo da Ponte dos Ingleses


def set_styles(outlines, roads, hoods, stats):
    """Tipo de fachada: etiqueta do OSM quando existe; senão, porte e lugar."""
    major = Grid(40)
    for r in roads:
        if r["prio"] >= 3:
            for a, b in zip(r["p"], r["p"][1:]):
                major.add_seg(a, b, r)
    centro = [o for n, o in hoods if n == "Centro"]
    for b in outlines:
        t, kind, lv = b["tags"], b["tags"].get("building"), max([b["lv"]] + [p["lv"] for p in b["parts"]])
        c, seed = centroid(b["o"]), b["id"] * 2654435761 % 2 ** 32 / 2 ** 32
        use = " ".join(str(t.get(k, "")) for k in ("amenity", "office", "shop", "tourism", "building:use"))
        in_centro = any(in_ring(c, o) for o in centro)
        avenue = any(seg_dist(c, s[0], s[1]) < s[2]["w"] / 2 + 6 + math.sqrt(b["area"]) / 2
                     for s in major.query(c[0] - 40, c[1] - 40, c[0] + 40, c[1] + 40))
        near_dragao = math.dist(c, DRAGAO) < 170
        stats["estilo por etiqueta do OSM"] += 1
        if seg_dist(c, *PONTE) < 30 and len(b["o"]) in (7, 8) or b["id"] == 1458297110:
            s = PAVILHAO
        elif b["id"] == 24395456:  # Mercado Central: branco, com faixas de janela
            s = JANELA
            for p in [b] + b["parts"]:
                p["look"] = 0
        elif b["id"] in DRAGAO_IDS:
            s = COLUNATA
        elif kind in ("roof", "carport"):
            s = COBERTURA
        elif kind in ("church", "cathedral", "chapel") or "place_of_worship" in use:
            s = IGREJA
        elif kind in ("industrial", "warehouse", "supermarket", "hangar") or "supermarket" in use:
            s = GALPAO
        elif lv >= 5 and (kind in ("office", "commercial") or t.get("office")):
            s = VIDRO
        elif lv >= 5 and (kind == "hotel" or "hotel" in use):
            s = VARANDA if seed < 0.5 else JANELA
        elif lv <= 4 and (b["shop"] or kind in ("retail", "commercial", "kiosk")):
            s = SOBRADO if near_dragao else COMERCIO
        elif kind in ("house", "detached", "semidetached_house", "terrace") and lv <= 3:
            s = CASA
        else:
            stats["estilo por etiqueta do OSM"] -= 1
            if lv >= 8:
                s = VARANDA if seed < 0.62 else JANELA if seed < 0.9 else VIDRO
            elif lv >= 4:
                s = PREDINHO
            elif near_dragao:
                s = SOBRADO
            elif b["area"] > 900:
                s = GALPAO
            elif in_centro:
                s = SOBRADO if seed < 0.25 else COMERCIO
            else:
                s = COMERCIO if avenue else CASA
        if lv >= 5 and s in (CASA, COMERCIO, GALPAO, SOBRADO):
            s = JANELA  # loja ou mercado no térreo de uma torre
        for p in [b] + b["parts"] + ([b["rest"]] if "rest" in b else []):
            p["style"], p["look"] = s, b["look"]
            # Embasamento de torre: garagem e lojas, não varandas.
            if s in (VARANDA, JANELA, VIDRO) and p["lv"] <= 3:
                p["style"] = COMERCIO if avenue else PREDINHO


def apply_photos(vols, path, stats):
    """Cor, estilo e andares vistos em foto, por id do OSM (prédio inteiro ou só uma parte)."""
    with open(path) as f:
        table = json.load(f)["predios"]
    rgb = lambda c: int(c[1:], 16) if c else -1
    paint, caps, used = [], [], set()
    for i, b in enumerate(vols):
        host = b.get("host", b["id"])
        spec = {}
        for k in dict.fromkeys((str(host), str(b["id"]))):  # a parte vence o prédio
            if k in table:
                spec.update(table[k])
                used.add(k)
        if not spec:
            continue
        # Embasamento de torre continua com garagem e lojas, só muda a cor.
        if "estilo" in spec and not (b["lv"] <= 3 and b.get("style") in (COMERCIO, PREDINHO) and spec.get("torre")):
            b["style"] = NOMES.index(spec["estilo"])
        if "andares" in spec:
            b["lv"] = max(1, round(spec["andares"] * b["h"] / max(p["h"] for p in vols if p.get("host", p["id"]) == host)))
        paint.append([i, rgb(spec.get("cor")), rgb(spec.get("terreo")), rgb(spec.get("telhado"))])
        if "ponta" in spec and str(b["id"]) in table and "ponta" in table[str(b["id"])]:
            kind, h, col = spec["ponta"]
            caps.append([i, PONTAS.index(kind), round(h * 10), rgb(col)])
    stats["prédios com fachada vista em foto"] = len(used)
    if len(used) < len(table):
        print("fachadas.json: ids que não existem no mapa:", sorted(set(table) - used))
    return paint, caps


def seg_dist(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    d = dx * dx + dy * dy
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d)) if d else 0
    return math.dist(p, (a[0] + dx * t, a[1] + dy * t))


# ---------------------------------------------------------------- letreiros

BRANDS = {  # cores conhecidas das marcas: fundo, texto
    "pague menos": ("#1d3f94", "#ffffff"), "drogasil": ("#c8102e", "#ffffff"), "extrafarma": ("#0b4ea2", "#ffffff"),
    "shell": ("#fbce07", "#dd1d21"), "petrobras": ("#00853f", "#ffd200"), "posto br": ("#00853f", "#ffd200"),
    "ipiranga": ("#0a3a82", "#ffd500"), "caixa econ": ("#0070af", "#ffffff"), "banco do brasil": ("#fae100", "#1f3a93"),
    "bradesco": ("#cc092f", "#ffffff"), "itaú": ("#ec7000", "#ffffff"), "santander": ("#ea0000", "#ffffff"),
    "mcdonald": ("#c8102e", "#ffc72c"), "pão de açúcar": ("#00693c", "#ffffff"), "correios": ("#ffd400", "#00416b"),
    "domino": ("#006491", "#ffffff"), "subway": ("#008c15", "#ffc600"), "burger king": ("#502314", "#f5ebdc"),
    "smart fit": ("#1a1a1a", "#ffb612"), "banco do nordeste": ("#a6193c", "#ffffff"),
}
PLAIN = [("#8c2f27", "#fff6e6"), ("#23493c", "#fff6e6"), ("#f4efe3", "#2b2b2b"), ("#26364f", "#ffffff"), ("#e5a823", "#2a2117"),
         ("#4a3527", "#f7e7c8"), ("#ffffff", "#b3261e"), ("#2f2f33", "#ffffff"), ("#1f6f78", "#ffffff"), ("#fbf8f0", "#1d4e89")]
HEALTH = [("#ffffff", "#0b7a4b"), ("#0b7a4b", "#ffffff"), ("#ffffff", "#1d5fa8")]
PLAQUE = ("", "#3b3a37")  # nome do edifício: letras na parede, sem painel
SKIP = {"parking", "bicycle_rental", "bicycle_parking", "bench", "atm", "taxi", "bus_station", "fountain", "toilets",
        "parking_space", "charging_station", "artwork", "viewpoint", "attraction", "park", "pitch", "playground", "garden",
        "swimming_pool", "dog_park", "track", "fitness_station", "information", "recycling", "post_box", "nature_reserve"}


def short(n):
    n = re.split(r" [-–|(]|\(", n)[0].strip() or n
    while len(n) > 30 and " " in n:
        n = n.rsplit(" ", 1)[0]
    return re.sub(r"\s+(de|da|do|dos|das|e|a|o)$", "", n)


def nearest_road(p, grid, reach, ok):
    best, out = reach, None
    for a, b, r in grid.query(p[0] - reach, p[1] - reach, p[0] + reach, p[1] + reach):
        if ok(r):
            d = seg_dist(p, a, b) - r["w"] / 2
            if d < best:
                best, out = d, (a, b, r)
    return best, out


def foot(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
    return (a[0] + dx * t, a[1] + dy * t)


def read_pois(pois, outlines, stats):
    """Liga cada estabelecimento ao prédio que o contém (ou ao vizinho mais próximo)."""
    byid = {b["id"]: b for b in outlines}
    grid = Grid(40)
    for b in outlines:
        xs, ys = [q[0] for q in b["o"]], [q[1] for q in b["o"]]
        grid.add_box(min(xs), min(ys), max(xs), max(ys), b)
    out, seen = [], set()
    for e in pois:
        t = e["tags"]
        kinds = {t.get(k) for k in ("shop", "amenity", "tourism", "leisure", "office", "healthcare")} - {None}
        if not kinds - SKIP or t.get("disused") == "yes":
            continue
        p = proj(e if "lat" in e else e["center"])
        if not inside_box([p]):
            continue
        key = (short(t["name"]).lower(), round(p[0] / 25), round(p[1] / 25))
        if key in seen:
            continue
        seen.add(key)
        fuel = "fuel" in kinds
        name = {"BR": "Petrobras"}.get(t["brand"], t["brand"]) if fuel and t.get("brand") else short(t["name"])
        host = byid.get(e["id"]) if e["type"] != "node" else None
        if not host:
            near = list(grid.query(p[0] - 12, p[1] - 12, p[0] + 12, p[1] + 12))
            within = [b for b in near if in_ring(p, b["o"]) and b["tags"].get("building") != "roof"]
            if within:
                host = min(within, key=lambda b: b["area"])
            elif near:
                d, _, host = min((min(seg_dist(p, b["o"][i - 1], b["o"][i]) for i in range(len(b["o"]))), b["id"], b) for b in near)
                host = host if d < 12 else None
        if host and not kinds & {"place_of_worship", "school", "kindergarten", "university", "hospital", "hotel", "guest_house", "hostel", "fuel"}:
            host["shop"] = True
        level = num(t.get("level"))
        if level and not fuel:
            continue
        out.append({"name": name, "p": p, "host": host, "kinds": kinds, "fuel": fuel, "brand": name + " " + t.get("brand", "") + " " + t["name"]})
    named = {id(q["host"]) for q in out}
    for b in outlines:
        if b["name"] and id(b) not in named:
            out.append({"name": short(b["name"]), "p": centroid(b["o"]), "host": b, "kinds": set(), "fuel": False, "brand": ""})
    stats["nomes lidos"] = len(out)
    return out


def place_signs(items, roads, edges, pal, nid, stats):
    grid = Grid(40)
    for r in roads:
        for a, b in zip(r["p"], r["p"][1:]):
            grid.add_seg(a, b, r)
    used, signs, totems = collections.defaultdict(list), [], []

    def color(q):
        s = q["brand"].lower()
        for k, c in BRANDS.items():
            if k in s:
                return c
        h = sum(map(ord, q["name"]))
        if not q["kinds"]:
            return PLAQUE
        return (HEALTH if q["kinds"] & {"pharmacy", "clinic", "hospital", "dentist", "doctors", "laboratory"} else PLAIN)[
            h % (3 if q["kinds"] & {"pharmacy", "clinic", "hospital", "dentist", "doctors", "laboratory"} else len(PLAIN))]

    def cid(c):
        if c not in pal:
            pal.append(c)
        return pal.index(c)

    # Marcas conhecidas primeiro: são as que mais ajudam a reconhecer o lugar.
    for q in sorted(items, key=lambda q: (color(q) not in BRANDS.values(), not q["kinds"], q["name"])):
        col = color(q)
        if q["fuel"]:
            d, s = nearest_road(q["p"], grid, 60, lambda r: r["prio"] and r["name"])
            if s:
                f = foot(q["p"], s[0], s[1])
                k = math.dist(f, q["p"]) or 1
                o = s[2]["w"] / 2 + 1.8
                x, y = f[0] + (q["p"][0] - f[0]) / k * o, f[1] + (q["p"][1] - f[1]) / k * o
                totems.append([nid(q["name"]), round(x * 10), round(y * 10),
                               round(math.degrees(math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]))), cid(col)])
            continue
        b = q["host"]
        if not b or b["id"] == CATEDRAL or b["tags"].get("building") == "roof":
            continue
        ring = b["o"] if area(b["o"]) > 0 else b["o"][::-1]
        best = None
        for i in range(len(ring)):
            a, c = ring[i - 1], ring[i]
            ln = math.dist(a, c)
            if ln < 2:
                continue
            n = ((c[1] - a[1]) / ln, -(c[0] - a[0]) / ln)
            at = foot(q["p"], a, c)
            m = ((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)
            pt = m if ln < 6 or not q["kinds"] else at
            rd, s = nearest_road(pt, grid, 45, lambda r: r["prio"])
            if not s:
                continue
            f = foot(pt, s[0], s[1])
            k = math.dist(f, pt) or 1
            facing = ((f[0] - pt[0]) * n[0] + (f[1] - pt[1]) * n[1]) / k
            if facing < 0.45:
                continue
            p0, p1 = (pt[0] + n[0] * 0.3, pt[1] + n[1] * 0.3), (pt[0] + n[0] * 5, pt[1] + n[1] * 5)
            if any(True for _ in crossings_of(p0, p1, edges)):
                continue
            cost = math.dist(at, q["p"]) * (1 if q["kinds"] else 0.2) + max(0, rd) * 0.8 - facing * 4 - min(ln, 10) * 0.3
            if best is None or cost < best[0]:
                best = (cost, i, a, c, ln, n, at)
        if not best or (q["kinds"] and math.dist(best[6], q["p"]) > 30):
            stats["nomes sem parede para a rua"] += 1
            continue
        _, i, a, c, ln, n, at = best
        ux, uy = (c[0] - a[0]) / ln, (c[1] - a[1]) / ln
        t0 = (at[0] - a[0]) * ux + (at[1] - a[1]) * uy
        plaque = not q["kinds"]
        size = 0.55 if plaque else 0.85
        w = min(ln - 0.3, size * (0.5 * len(q["name"]) + 0.8))
        top = b["h"]
        base = 2.3 if plaque else 3.05 if top >= 3.6 else top + 0.35
        spot = None
        for row in range(3):
            z = base + row * 0.95
            if row and z + 0.4 > max(top, 4):
                break
            for off in (0, w * 0.6, -w * 0.6, w * 1.1, -w * 1.1, w * 1.7, -w * 1.7, w * 2.4, -w * 2.4):
                t = max(w / 2 + 0.1, min(ln - w / 2 - 0.1, t0 + off))
                if all(r2 != row or abs(t - t2) > (w + w2) / 2 + 0.15 for t2, w2, r2 in used[b["id"], i]):
                    spot = (t, z, row)
                    break
            if spot:
                break
        if not spot:
            stats["nomes sem espaço na parede"] += 1
            continue
        t, z, row = spot
        used[b["id"], i].append((t, w, row))
        deg = round(math.degrees(math.atan2(n[1], n[0])) * 10)
        x, y = a[0] + ux * t + n[0] * 0.18, a[1] + uy * t + n[1] * 0.18
        signs.append([nid(q["name"]), round(x * 10), round(y * 10), deg, round(z * 10), round(size * 100), round(w * 10), cid(col)])
        if "hotel" in q["kinds"]:  # hotéis altos: nome também no topo da torre
            tall = max(b["parts"] + ([b["rest"]] if "rest" in b else []) or [b], key=lambda p: p["h"])
            if tall["h"] > 20:
                r = tall["o"] if area(tall["o"]) > 0 else tall["o"][::-1]
                walls = [(r[j - 1], r[j]) for j in range(len(r)) if math.dist(r[j - 1], r[j]) > 5]
                score = lambda s: ((s[1][1] - s[0][1]) * n[0] - (s[1][0] - s[0][0]) * n[1]) / math.dist(*s) * 10 + min(12, math.dist(*s)) * 0.3
                if walls:
                    s = max(walls, key=score)
                    ln = math.dist(*s)
                    nx, ny = (s[1][1] - s[0][1]) / ln, -(s[1][0] - s[0][0]) / ln
                    signs.append([nid(q["name"]), round((s[0][0] + s[1][0]) * 5 + nx * 2.5), round((s[0][1] + s[1][1]) * 5 + ny * 2.5),
                                  round(math.degrees(math.atan2(ny, nx)) * 10), round(tall["h"] * 10 - 17), 220, round(ln * 9), cid(PLAIN[3] if col == PLAQUE else col)])
    return signs, totems


# ---------------------------------------------------------------- ruas

def read_roads(els):
    out = []
    for e in els:
        t = e.get("tags", {})
        if e["type"] != "way" or t.get("highway") not in DRIVE or t.get("area") == "yes":
            continue
        g = way_pts(e)
        if len(g) < 2 or len(g) != len(e["nodes"]) or not inside_box(g):
            continue
        prio, dl, walk = DRIVE[t["highway"]]
        if t.get("access") in ("private", "no") and prio > 0:
            prio, walk = 0, 0.0
        ow = t.get("oneway")
        nodes = e["nodes"]
        if ow == "-1":
            g, nodes, ow = g[::-1], nodes[::-1], "yes"
        one = ow == "yes" or t.get("junction") in ("roundabout", "circular")
        lanes = num(t.get("lanes"))
        out.append({
            "id": e["id"], "p": g, "n": nodes, "name": t.get("name"), "prio": prio, "walk": walk,
            "one": one, "lanes": int(lanes) if lanes else None, "dl": dl, "width": num(t.get("width")),
            "under": t.get("tunnel") not in (None, "no", "building_passage"),
            "passage": t.get("tunnel") == "building_passage" or t.get("covered") == "yes",
            "bridge": t.get("bridge", "no") != "no",
        })
    return out


def measure(road, edges):
    """Folga livre (metros a cada lado) entre o eixo da rua e os prédios."""
    free = []
    for a, b in zip(road["p"], road["p"][1:]):
        d = math.dist(a, b)
        if d < 0.5:
            continue
        nx, ny = -(b[1] - a[1]) / d, (b[0] - a[0]) / d
        for k in range(max(1, int(d / 5))):
            f = (k + 0.5) / max(1, int(d / 5))
            c = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
            side = []
            for s in (15, -15):
                q = (c[0] + nx * s, c[1] + ny * s)
                side.append(min((t for t, b in crossings_of(c, q, edges) if not b["open"]), default=1) * 15)
            free.append(min(side))
    free.sort()
    return free[len(free) // 10] if free else 15


def set_width(r, edges, stats):
    if r["width"] and 2 <= r["width"] <= 40:
        w = r["width"]
        stats["largura: medida no OSM"] += 1
    elif r["lanes"]:
        w = r["lanes"] * LANE + (0.6 if r["prio"] else 0)
        stats["largura: nº de faixas"] += 1
    else:
        w = {0: 3.6 if r["one"] else 4.6, 1: 4.5}.get(r["prio"], r["dl"] * LANE + 0.6)
        stats["largura: estimada pelo tipo"] += 1
    free = 15 if r["bridge"] or r["under"] else measure(r, edges)
    if w / 2 > free - 0.4 and (free >= 1.6 or r["prio"] <= 2):
        w = max(2.6, 2 * (free - 0.4))
        stats["largura: reduzida para caber entre prédios"] += 1
    r["w"] = w
    r["walk"] = max(0.0, min(r["walk"], free - w / 2))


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


def markings(roads):
    """Linhas (0 amarela contínua, 1 amarela tracejada, 2 branca tracejada) e setas."""
    at = collections.defaultdict(list)
    for r in roads:
        if r["prio"]:
            for i, n in enumerate(r["n"]):
                at[n].append((r, i))
    lines, arrows = [], []
    for r in roads:
        lanes = r["lanes"] or (0 if r["prio"] < 3 else r["dl"])
        if not r["prio"] or not r["name"] and lanes < 2:
            continue
        s, stops = 0, []
        for i, n in enumerate(r["n"]):
            if i:
                s += math.dist(r["p"][i - 1], r["p"][i])
            arms = sum((1 if j in (0, len(q["n"]) - 1) else 2) for q, j in at[n])
            if arms > 2:
                others = [q["w"] / 2 for q, _ in at[n] if q is not r and q["name"] != r["name"]]
                stops.append((s, max(others, default=2) + 4.5))
        spans, pos = [], 0
        for d, m in stops:
            spans.append((pos, d - m))
            pos = d + m
        spans.append((pos, s))
        for a, b in spans:
            if b - a < 6:
                continue
            seg = cut(r["p"], a, b)
            if lanes >= 2:
                lw = r["w"] / lanes
                for k in range(1, lanes):
                    if r["one"]:
                        kind = 2
                    elif 2 * k == lanes:
                        kind = 0 if r["prio"] >= 3 else 1
                    else:
                        kind = 2
                    lines.append([kind, pack(offset(seg, k * lw - r["w"] / 2))])
            if r["one"] and b - a > 25:
                n = max(1, lanes)
                for k in range(n):
                    tip = cut(r["p"], b - 9, b - 5)
                    if len(tip) > 1:
                        q = offset([tip[0], tip[-1]], (k + 0.5) * r["w"] / n - r["w"] / 2)
                        arrows.append([round(q[0][0] * 10), round(q[0][1] * 10),
                                       round(math.degrees(math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0])))])
    return lines, arrows


def zebras(els, roads):
    at = {}
    for r in roads:
        for i, n in enumerate(r["n"]):
            if n not in at or at[n][0]["prio"] < r["prio"]:
                at[n] = (r, i)
    out = []
    for e in els:
        t = e.get("tags", {})
        if t.get("highway") != "crossing" or e["id"] not in at:
            continue
        if t.get("crossing:markings") == "no" or not (
                t.get("crossing:markings") or t.get("crossing") in ("traffic_signals", "uncontrolled", "marked", "zebra")):
            continue
        r, i = at[e["id"]]
        a, b = r["p"][max(0, i - 1)], r["p"][min(len(r["p"]) - 1, i + 1)]
        x, y = r["p"][i]
        out.append([round(x * 10), round(y * 10),
                    round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))), round(r["w"] * 10)])
    return out


# ---------------------------------------------------------------- áreas

def area_kind(t):
    n, l, u = t.get("natural"), t.get("leisure"), t.get("landuse")
    if n in ("beach", "sand"):
        return "sand"
    if n == "water" and t.get("intermittent") != "yes":
        return "water"
    if l == "swimming_pool":
        return "pool"
    if l == "pitch":
        return "pitch"
    if l in ("park", "garden", "common", "dog_park", "playground", "golf_course") or \
            u in ("grass", "recreation_ground", "forest", "flowerbed", "greenfield", "cemetery") or n in ("wood", "scrub", "wetland"):
        return "green"
    if t.get("place") == "square" or (t.get("highway") in ("pedestrian", "footway", "cycleway") and t.get("area") == "yes"):
        return "paved"
    if t.get("man_made") in ("pier", "breakwater"):
        return "pier"
    if n == "bare_rock":
        return "rock"
    return None


ORDER = ["sand", "green", "paved", "pitch", "water", "pool", "rock", "pier"]


def read_areas(els):
    out, paths = [], []
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "node" or not t or "building" in t:
            continue
        k = area_kind(t)
        rs = rings(e) if k else []
        if t.get("highway") == "pedestrian" and t.get("area") != "yes":
            rs, k = [], None
        for o, hs in rs:
            if inside_box(o) and abs(area(o)) > 4:
                out.append([ORDER.index(k), [pack(o)] + [pack(h) for h in hs], abs(area(o))])
        if rs or e["type"] != "way":
            continue
        g = way_pts(e)
        w = {"footway": 1.8, "pedestrian": 4.0, "cycleway": 2.0, "steps": 1.8, "path": 1.5}.get(t.get("highway"))
        kind = 1 if t.get("highway") == "cycleway" else 0
        if t.get("man_made") in ("pier", "breakwater"):
            w, kind = num(t.get("width")) or 6.0, 2
        if w and len(g) > 1 and inside_box(g) and not str(t.get("layer", "0")).startswith("-") \
                and t.get("footway") != "crossing" and t.get("bridge", "no") == "no":
            out_w = num(t.get("width")) or w
            paths.append([kind, round(min(out_w, 12) * 10), pack(g)])
    out.sort(key=lambda a: (a[0], -a[2]))
    return [a[:2] for a in out], paths


def coastline(els):
    ways = {}
    for e in els:
        if e["type"] == "way" and e.get("tags", {}).get("natural") == "coastline":
            ways[e["nodes"][0]] = (e["nodes"][-1], way_pts(e))
    starts = set(ways) - {w[0] for w in ways.values()}
    chains = []
    for n in starts:
        c = []
        while n in ways:
            n, g = ways.pop(n)
            c += g if not c else g[1:]
        chains.append(c)
    best = max(chains, key=len)
    if len(chains) > 1 or ways:
        print("aviso: litoral em", len(chains), "cadeias; usando a maior",
              [(len(c), [round(v) for v in c[0] + c[-1]]) for c in chains])
    return best


def main(src, src_pois, dst, ids=None):
    els = json.load(open(src))["elements"]
    pois = json.load(open(src_pois))["elements"]
    stats = collections.Counter()

    outlines, vols = read_buildings(els, stats)
    edges = Grid(12)
    for b in outlines:
        if not b["open"]:
            for i in range(len(b["o"])):
                edges.add_seg(b["o"][i - 1], b["o"][i], b)

    roads = read_roads(els)
    cut_through = {}
    for r in roads:
        for p, q in zip(r["p"], r["p"][1:]):
            for _, b in crossings_of(p, q, edges):
                b["open"] = True  # passagem: não vira parede invisível na rua
                if r["prio"] and r["name"]:
                    cut_through[b["id"]] = r["name"]
    for b in outlines:
        for p in b["parts"]:
            p["open"] = p["open"] or b["open"]
    for r in roads:
        set_width(r, edges, stats)
    stats["volumes sem colisão (cobertura ou passagem)"] = sum(b["open"] for b in vols)
    stats["prédios atravessados por rua com nome"] = len(cut_through)

    hood_rings = [(e["tags"]["name"], o) for e in els
                  if e["type"] == "relation" and e.get("tags", {}).get("admin_level") == "10" for o, _ in rings(e)]
    items = read_pois(pois, outlines, stats)
    set_styles(outlines, roads, hood_rings, stats)

    lines, arrows = markings(roads)
    zeb = zebras(els, roads)
    areas, paths = read_areas(els)
    coast = coastline(els)

    trees = []
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "node" and t.get("natural") == "tree":
            p = proj(e)
            if not inside_box([p]):
                continue
            s = " ".join(str(t.get(k, "")) for k in ("species", "genus", "species:pt", "genus:pt", "name", "taxon"))
            if re.search(r"palm|coco|roystonea|wodyetia|adonidia|carna|macaú|copernicia", s, re.I):
                palm = 1
            elif s.strip():
                palm = 0
            else:  # sem espécie no OSM: perto da praia assume coqueiro
                palm = int(min(math.dist(p, c) for c in coast) < 170)
            trees.append([round(p[0] * 10), round(p[1] * 10), palm])

    names = []
    idx = {}

    def nid(n):
        if not n:
            return -1
        if n not in idx:
            idx[n] = len(names)
            names.append(n)
        return idx[n]

    pal = []
    signs, totems = place_signs(items, roads, edges, pal, nid, stats)
    vols = [b for b in vols if not (b["id"] == CATEDRAL or b.get("host") == CATEDRAL)]
    paint, caps = apply_photos(vols, os.path.join(os.path.dirname(os.path.abspath(__file__)), "fachadas.json"), stats)
    red = [[int(num(e["tags"].get("layer")) or 1), pack(way_pts(e))] for e in els
           if e["type"] == "way" and e.get("tags", {}).get("name") == "Passarela Vermelha"]

    city = {
        "origin": ORIGIN, "box": [round(v) for v in (X0, Y0, X1, Y1)],
        "names": names,
        "roads": [[nid(r["name"]), r["prio"], round(r["w"] * 10), round(r["walk"] * 10), int(r["one"]),
                   int(r["under"]), pack(r["p"])] for r in roads],
        "lines": lines, "arrows": arrows, "zebras": zeb, "areas": areas, "paths": paths,
        "coast": pack(coast), "trees": trees, "hoods": [[n, pack(o)] for n, o in hood_rings],
        "signs": signs, "totems": totems, "pal": pal, "red": red, "paint": paint, "caps": caps,
        "solids": [pack(b["o"]) for b in outlines if b["id"] == CATEDRAL],
        "bld": [[round(b["h"] * 10), b["lv"], int(b["open"]), b["look"], b.get("style", CASA), pack(b["o"])] +
                [pack(h) for h in b["holes"]] for b in vols],
    }
    if ids:  # índice só para conferência: de qual prédio do OSM veio cada volume
        with open(ids, "w") as f:
            json.dump([[b.get("host", b["id"]), b["id"], b["tags"].get("name")] for b in vols], f, ensure_ascii=False)
    raw = json.dumps(city, separators=(",", ":"), ensure_ascii=False).encode()
    with open(dst, "wb") as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    for k in ("roads", "lines", "arrows", "zebras", "areas", "paths", "trees", "hoods", "bld", "signs", "totems", "red"):
        stats["saída: " + k] = len(city[k])
    for k, v in stats.items():
        print(f"{v:7d}  {k}")
    print("ruas cortando prédios:", list(cut_through.items())[:12])
    print(f"{len(raw) / 1e6:.1f} MB -> {len(gzip.compress(raw, 9)) / 1e6:.2f} MB")


if __name__ == "__main__":
    main(*sys.argv[1:5])
