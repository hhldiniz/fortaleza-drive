#!/usr/bin/env python3
"""Converte o recorte do OpenStreetMap (texto OPL) nos blocos lidos pela página.

Uso: python3 tools/convert.py data/cidade web [data/ids.json]

Lê loc.opl (mapa) e terreno.asc (altitude) da primeira pasta. Grava web/base.json.gz (o que
vale para a cidade toda), web/relief.bin.gz (grade de altitude), web/rede.bin.gz (rede de ruas do
GPS) e web/tiles/I_J.json.gz (blocos de TILE metros). Só usa a biblioteca padrão. Coordenadas de saída: decímetros inteiros,
x = leste, y = norte; na base a partir de ORIGIN, nos blocos a partir do canto sudoeste.
"""
import collections
import gzip
import hashlib
import json
import math
import multiprocessing
import pathlib
import pickle
import re
import shutil
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import recorte
import rede
import relevo
import ruas
import sinais
from geo import ORIGIN, TILE, Grid, area, centroid, crossings_of, cut, foot, hit, in_ring, num, offset, pack, proj, rings, seg_dist, tile_of, unproj
from relevo import BRIDGE, CUT, EMBANK, TUNNEL

CITY = 302588        # relation do município de Fortaleza
SHARD = 2500         # lado da região convertida por processo; múltiplo de TILE
MARGIN = 470         # vizinhança que cada região enxerga
PIECE = 350          # ruas mais longas que isto são divididas
PLAY, VIEW = 150, 600  # quanto se dirige e quanto se desenha além do limite do município
VAO = 1500           # m²: daqui para cima, sem altura no OSM, o prédio é alto como um galpão
VAOS = ("yes", "industrial", "warehouse", "hangar", "retail", "commercial", "supermarket", "transportation")
TOWER = 25           # a partir desta altura o prédio aparece de longe
BIG_AREA = 40000     # áreas maiores que isto (m²) ficam na base

DRIVE = {  # classe OSM -> (prioridade, faixas padrão, calçada em metros)
    "motorway": (6, 2, 0.0), "motorway_link": (4, 1, 0.0), "trunk": (6, 2, 2.0), "primary": (5, 2, 2.5), "secondary": (4, 2, 2.5),
    "tertiary": (3, 2, 2.2), "unclassified": (2, 2, 2.0), "residential": (2, 2, 2.0),
    "living_street": (1, 1, 1.5), "service": (0, 1, 0.0),
    "trunk_link": (4, 1, 1.5), "primary_link": (4, 1, 1.5),
    "secondary_link": (3, 1, 1.5), "tertiary_link": (3, 1, 1.5),
}
LANE = 3.2

# ---------------------------------------------------------------- prédios

def miolo():
    """Paredes do térreo do aeroporto: 4 m para dentro na rua e 16 m no pátio."""
    sides = []
    for path, other, d in ((AEROPORTO[0], AEROPORTO[1], 4), (AEROPORTO[1], AEROPORTO[0], 16)):
        sides.append([(a[0] + (b[0] - a[0]) * d / math.dist(a, b), a[1] + (b[1] - a[1]) * d / math.dist(a, b)) for a, b in zip(path, other)])
    return sides[0] + sides[1][::-1]


def read_buildings(els, stats):
    outlines, parts = [], []
    for e in els:
        t = e.get("tags", {})
        is_part = t.get("building:part", "no") != "no" and "building" not in t
        if not is_part and t.get("building", "no") == "no":
            continue
        if is_part and (t.get("place") == "square" or t.get("leisure") == "pitch"):
            continue  # praça ou quadra marcada por engano como parte de prédio
        if num(t.get("layer")) is None and str(t.get("layer", "")).startswith("-"):
            continue  # subterrâneo
        for outer, holes in rings(e):
            if abs(area(outer)) < 3:
                continue
            if e["id"] == MEDELIM:
                outer = [q for p in outer for q in [MEDELIM_CANTOS.get((round(p[0]), round(p[1])), p)] if q]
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
        b["tile"] = tile_of(centroid(b["o"]))
        for p in b["parts"]:
            p["tile"] = b["tile"]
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
PONTAS = ["agulha", "domo", "duas_aguas", "cruz", "quatro_aguas"]

# Marcos com modelo próprio em web/landmarks.js, web/sites.js ou web/churches.js: o volume do OSM não é desenhado.
CATEDRAL = 1170435911
# Arena Castelão: o estádio, a esplanada em volta (prédio e parte) e o gramado. No mapa, a parte da esplanada
# cai dentro do estádio e herdaria a altura dele; os contornos vão para a base e o modelo sai deles.
ARENA, ESPLANADA, ESPLANADA_PISO, GRAMADO = 7211708, 15339550, 15339549, 491374499
# Centro de Eventos do Ceará: pavilhões oeste e leste, bloco do meio e ligação ao norte.
EVENTOS, EVENTOS_PARTES = 15800219, (1168115616, 1168115880, 1168115951, 1168115788)
# Prédios de web/sites.js e web/churches.js: nome -> contornos que seguem para a base, na ordem em que o modelo os lê.
MODELOS = {
    "aeroporto": [1093286804, 1093286805],  # hall suspenso e torre; o terminal sai de AEROPORTO
    "pv": [8722925, 621505274],
    "rodoviaria": [1093711036, 1161528773, 1161528782, 1161528775],
    "estacao": [1144194658, 1170436280, 1170435693],
    "mercado": [24395456, 15829021, 1170435382, 1170435595],
    "abolicao": [1218912081, 16606582, 1218912790, 1218913666],
    "nautico": [15870504],
    "teatro": [15829061],
    "mis": [1235309783, 15470154],
    "farol": [709260459],
    "pequeno": [1170435781],
    "cristorei": [246471856, 1170436277],
    "carmo": [243212225],
    "bomjesus": [383496875],
    "messejana": [245549417],
    "navegantes": [243227509],
    "coracao": [1170435739],
    "saovicente": [488349082],
}
# Igrejas que no mapa são partes de um conjunto maior: só elas saem, e o contorno delas segura o carro.
PARTES = {1170435781, 246471856, 1170436277, 488349082}
# Terminal do aeroporto, de oeste para leste: o lado da rua e o do pátio, sem as pontes de embarque. Tirado do contorno
# 19955515. Ruas de serviço passam sob a beira do pátio: só o miolo, recuado, segura o carro.
AEROPORTO = [
    [(-4072.7, -5765.6), (-4037, -5770.7), (-4023, -5772.6), (-3997.5, -5781.2), (-3976.5, -5787.4), (-3948.7, -5795), (-3919.1, -5797), (-3879.1, -5816.5), (-3853.2, -5832.5),
     (-3823.3, -5852.9), (-3778.7, -5889.4), (-3730.3, -5912.7), (-3712.2, -5879.5), (-3683.7, -5893.8), (-3638.2, -5909.8), (-3570.1, -5927.7)],
    [(-4072, -5694.6), (-4034.8, -5696), (-4020, -5698), (-4003, -5699.9), (-3984.9, -5705.3), (-3954.8, -5713.3), (-3920.3, -5722.6), (-3876.8, -5736.6), (-3846.5, -5752),
     (-3820.1, -5760.9), (-3767.9, -5795.3), (-3730.7, -5825.5), (-3715, -5837.4), (-3673.4, -5861.7), (-3647.5, -5871.6), (-3565.6, -5893.6)],
]
TROCADOS = {19955515, 1093286804, 1093286805, 8722925, 621505274, 1093711036, 1144194658, 24395456, 1218913605, 1218913666, 15870504, 15829061, 1235309783, 15470154, 709260459,
            243212225, 383496875, 245549417, 243227509, 1170435739} | PARTES
INTEIROS = {CATEDRAL, EVENTOS} | TROCADOS  # somem com todas as partes
SEM_VOLUME = INTEIROS | {ARENA, ESPLANADA, ESPLANADA_PISO}
# Sem volume, mas o contorno segura o carro. Ruas passam por baixo do hall do aeroporto e da cobertura da rodoviária.
# No lugar deles seguram o miolo do terminal (ver miolo) e o saguão da rodoviária, que é uma parte do prédio.
SOLIDOS = INTEIROS - {19955515, 1093286804, 1093711036} | {ESPLANADA}
SAGUAO = 1161528773
DRAGAO = proj(-3.7218, -38.5205)
DRAGAO_IDS = {1170435797, 1170436038}
PONTE = ((-1330, 858), (-1266, 1131))  # eixo da Ponte dos Ingleses
# Rua Medelim, 3185, vista em foto: muro reto na calçada, sem o recuo do contorno do mapa, e calçamento na rua.
# A posição do número é deduzida dos vizinhos (3087 e 3205). A fachada está em web/landmarks.js.
MEDELIM, MEDELIM_RUA, MEDELIM_PORTA = 1169880160, 234559827, (-13626.5, -7207.4)
MEDELIM_CANTOS = {(-13628, -7211): None, (-13635, -7210): (-13634.14, -7206.47)}  # contorno em metros -> canto novo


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
            if p.get("gate"):  # pórtico: laje sobre pilares, com altura para o carro passar
                p["style"], p["h"] = COBERTURA, max(p["h"], 4.2)


def lift_large(vols, stats):
    """Galpão, atacadista ou shopping sem altura no OSM: 3,5 m é pé-direito de casa, não de um vão de 50 m."""
    for b in vols:
        t = b.get("tags", {})
        if b.get("known", True) or b.get("parts") or "host" in b or b["area"] < VAO or b.get("style") not in (GALPAO, COMERCIO):
            continue
        if t.get("building") not in VAOS or t.get("amenity") in ("school", "college", "university", "kindergarten"):
            continue  # escola térrea, ruína e obra ficam como estão
        b["h"], b["lv"] = (10, 3) if b["area"] >= 5000 else (7.5, 2)
        b["style"] = GALPAO  # atacadista e shopping também: sem telha de barro em cima
        stats["vãos grandes sem altura (7,5 ou 10 m)"] += 1


def apply_photos(vols, table, stats):
    """Cor, estilo e andares vistos em foto, por id do OSM (prédio inteiro ou só uma parte)."""
    rgb = lambda c: int(c[1:], 16) if c else -1
    used, tops = set(), collections.Counter()
    for b in vols:
        host = b.get("host", b["id"])
        tops[host] = max(tops[host], b["h"])
    for b in vols:
        host = b.get("host", b["id"])
        share, spec = b["h"] / tops[host], {}
        own = table.get(str(b["id"]), {}) if b["id"] != host else {}  # a parte diz a própria altura; o prédio, a da mais alta
        for k in dict.fromkeys((str(host), str(b["id"]))):  # a parte vence o prédio
            if k in table:
                spec.update(table[k])
                used.add(k)
        if not spec:
            continue
        # Embasamento de torre continua com garagem e lojas, só muda a cor.
        if "estilo" in spec and not (b["lv"] <= 3 and b.get("style") in (COMERCIO, PREDINHO) and spec.get("torre")):
            b["style"] = NOMES.index(spec["estilo"])
        if "altura" in spec:
            b["h"] = spec["altura"] * (share if "altura" not in own else 1)
            b["lv"] = max(1, round(b["h"] / 3.1))
        if "andares" in spec:
            b["lv"] = max(1, round(spec["andares"] * (share if "andares" not in own else 1)))
        b["paint"] = [rgb(spec.get("cor")), rgb(spec.get("terreo")), rgb(spec.get("telhado"))]
        if "ponta" in table.get(str(b["id"]), {}):
            kind, h, col = spec["ponta"]
            b["cap"] = [PONTAS.index(kind), round(h * 10), rgb(col)]
    return used


def photo_towers(specs):
    """Torres que o OSM não tem (sineiras, sobretudo), medidas a olho em foto: retângulo girado em volta de um ponto,
    ou polígono regular de tantos `lados` (torre redonda)."""
    rgb = lambda c: int(c[1:], 16) if c else -1
    out = []
    for n, s in enumerate(specs):
        (x, y), (a, b), g = proj(*s["em"]), s["lado"], math.radians(s["giro"])
        o = [(x + u * a / 2 * math.cos(g) - v * b / 2 * math.sin(g), y + u * a / 2 * math.sin(g) + v * b / 2 * math.cos(g))
             for u, v in ([(math.cos(math.tau * k / s["lados"]), math.sin(math.tau * k / s["lados"])) for k in range(s["lados"])]
                          if "lados" in s else ((-1, -1), (1, -1), (1, 1), (-1, 1)))]
        t = {"id": -1 - n, "o": o, "holes": [], "h": s["altura"], "known": True, "lv": s["andares"], "open": False, "area": a * b,
             "name": s["nome"], "parts": [], "tags": {}, "shop": False, "tile": tile_of((x, y)), "look": 0, "style": NOMES.index(s["estilo"]),
             "paint": [rgb(s["cor"]), -1, rgb(s.get("telhado"))]}
        if "ponta" in s:
            kind, h, col = s["ponta"]
            t["cap"] = [PONTAS.index(kind), round(h * 10), rgb(col)]
        out.append(t)
    return out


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
ESQUINA = ("#17479e", "#ffffff")  # placa com nome de rua; web/signs.js conta com ela no fim da lista
PAL = list(dict.fromkeys([*BRANDS.values(), *PLAIN, *HEALTH, PLAQUE, ESQUINA]))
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
        p = e["c"]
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
                d, _, host = min(((min(seg_dist(p, b["o"][i - 1], b["o"][i]) for i in range(len(b["o"]))), b["id"], b) for b in near), key=lambda v: v[:2])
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


def place_signs(items, roads, edges, stats):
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
                totems.append((tile_of((x, y)), [q["name"], round(x * 10), round(y * 10),
                               round(math.degrees(math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]))), PAL.index(col)]))
            continue
        b = q["host"]
        if not b or b["id"] in TROCADOS | {CATEDRAL} or b["tags"].get("building") == "roof" or b.get("gate"):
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
        signs.append((b["tile"], [q["name"], round(x * 10), round(y * 10), deg, round(z * 10), round(size * 100), round(w * 10), PAL.index(col)]))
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
                    signs.append((b["tile"], [q["name"], round((s[0][0] + s[1][0]) * 5 + nx * 2.5), round((s[0][1] + s[1][1]) * 5 + ny * 2.5),
                                  round(math.degrees(math.atan2(ny, nx)) * 10), round(tall["h"] * 10 - 17), 220, round(ln * 9), PAL.index(PLAIN[3] if col == PLAQUE else col)]))
    return signs, totems


# ---------------------------------------------------------------- ruas

def read_road(t, nodes, g, wid):
    """Um way do OSM -> trechos de até PIECE metros, cortados de preferência num nó."""
    if t.get("highway") not in DRIVE or t.get("area") == "yes" or len(g) < 2 or len(g) != len(nodes):
        return
    prio, dl, walk = DRIVE[t["highway"]]
    if t.get("access") in ("private", "no") and prio > 0:
        prio, walk = 0, 0.0
    ow = t.get("oneway")
    if ow == "-1":
        g, nodes, ow = g[::-1], nodes[::-1], "yes"
    lanes = num(t.get("lanes"))
    road = {
        "id": wid, "name": t.get("name"), "prio": prio, "walk": walk,
        "one": ow == "yes" or t.get("junction") in ("roundabout", "circular") or t["highway"] == "motorway",
        "lit": t.get("lit"), "lanes": int(lanes) if lanes else None, "dl": dl, "width": num(t.get("width")),
        "under": t.get("tunnel") not in (None, "no", "building_passage", "covered"),
        "passage": t.get("tunnel") in ("building_passage", "covered") or t.get("covered") == "yes",
        "round": t.get("junction") in ("roundabout", "circular"), "max": int(num(t.get("maxspeed")) or 0), "surf": ruas.surface(t),
        "bridge": t.get("bridge", "no") != "no", "kind": "road", "L": relevo.level_of(t, "road"),
    }
    road["tunnel"] = road["under"]
    pts, ns = [g[0]], [nodes[0]]  # trechos retos longos ganham pontos no meio
    for a, b, n in zip(g, g[1:], nodes[1:]):
        k = math.ceil(math.dist(a, b) / PIECE)
        for i in range(1, k):
            pts.append((a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k))
            ns.append(-wid * 1000 - len(pts))
        pts.append(b)
        ns.append(n)
    i, s = 0, 0
    for j in range(1, len(pts)):
        s += math.dist(pts[j - 1], pts[j])
        last = j == len(pts) - 1
        if last or s + math.dist(pts[j], pts[j + 1]) > PIECE:
            p = pts[i:j + 1]
            m = cut(p, s / 2 - 0.1, s / 2 + 0.1)
            if wid == MEDELIM_RUA:
                road["surf"] = int(any(seg_dist(MEDELIM_PORTA, a, b) < 20 for a, b in zip(p, p[1:])))
            yield {**road, "p": p, "n": ns[i:j + 1], "tile": tile_of(m[0] if m else p[0])}
            i, s = j, 0


def read_line(t, nodes, g, wid):
    """Trilho ou caminho de pedestre, para o cálculo de níveis; ou None."""
    foot = t.get("highway") in ("footway", "steps", "path", "cycleway", "pedestrian")
    if not foot and t.get("railway") not in ("rail", "light_rail", "subway") or t.get("area") == "yes" or len(g) != len(nodes) or len(g) < 2:
        return None
    kind = "foot" if foot else "rail"
    if t.get("tunnel", "no") != "no" or t.get("indoor") == "yes":
        return None
    bridge = t.get("bridge", "no") != "no" and t.get("name") != "Passarela Vermelha" and math.dist(g[0], DRAGAO) > 200
    return {"id": wid, "kind": kind, "p": g, "n": nodes, "L": relevo.level_of(t, kind) if bridge else 0, "bridge": bridge, "tunnel": False,
            "w": (num(t.get("width")) or {"pedestrian": 3.0}.get(t.get("highway"), 2.2)) if foot else 3.4, "walk": 0.0}


def join_ends(ways):
    """Liga as pontas de vias fora do chão que continuam uma na outra: cada uma guarda em ends, em decímetros, para
    onde a vizinha segue e a meia largura dela, com calçada. Assim web/decks.js corta as duas na mesma linha, sem fresta, ainda que em blocos diferentes."""
    at = collections.defaultdict(list)
    for r in ways:
        if "z" not in r:
            continue
        r["ends"], p = [None, None], [(round(x * 10), round(y * 10)) for x, y in r["p"]]
        for k, q in ((0, p), (1, p[::-1])):
            far = next((v for v in q if v != q[0]), None)
            if far:
                d = (far[0] - q[0][0], far[1] - q[0][1])
                at[r["kind"], r["n"][-k]].append((r, k, d, math.hypot(*d)))
    for ends in at.values():
        # de cada ponta, a que mais segue em frente (cosseno do desvio entre as duas)
        ahead = [max(((-(a[2][0] * b[2][0] + a[2][1] * b[2][1]) / a[3] / b[3], -j) for j, b in enumerate(ends) if j != i), default=(-1, 0)) for i, a in enumerate(ends)]
        for i, (r, k, _, ln) in enumerate(ends):
            c, j = ahead[i][0], -ahead[i][1]
            if c < 0 or -ahead[j][1] != i:
                continue
            q, _, d, other = ends[j]
            mine, its = (v["w"] / 2 + v.get("walk", 0) for v in (r, q))
            if math.sqrt(max(0, 1 - c) / (1 + c)) * (max(mine, its) + .3) < .09 * min(ln, other):  # o corte cabe nos dois trechos (ln em decímetros)
                r["ends"][k] = [*d, round(its * 10)]


def packz(r, t):
    """[pontos, altitudes em cm, trechos] de uma via fora do chão, com deltas, e a vizinha em cada ponta, se houver."""
    pts, zs, segs, px, py = [], [], [], None, None
    for i, (x, y) in enumerate(r["p"]):
        ix, iy, z = round(x * 10), round(y * 10), round(r["z"][i] * 100)
        if px is not None and ix == px and iy == py:
            continue
        pts += [ix - (px or 0), iy - (py or 0)] if px is not None else [ix - t[0] * TILE * 10, iy - t[1] * TILE * 10]
        zs.append(z)
        if px is not None:
            segs.append(r["flags"][i - 1])
        px, py = ix, iy
    return [pts, zs[:1] + [b - a for a, b in zip(zs, zs[1:])], segs] + ([r["ends"]] if any(r["ends"]) else [])


def z_on(r, i, a, b, q):
    """Altura da via r no ponto do trecho i (de a até b) mais perto de q."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0, min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
    return r["z"][i] + (r["z"][i + 1] - r["z"][i]) * t


def cuts_road(p, q, lo, hi, r, k, grid, H):
    """A mureta de p a q, que segura carros entre as alturas lo e hi, fecharia o eixo de alguma rua?"""
    for c, e, (r2, i) in grid.query(min(p[0], q[0]) - 2, min(p[1], q[1]) - 2, max(p[0], q[0]) + 2, max(p[1], q[1]) + 2):
        if r2["kind"] != "road" or r2 is r and abs(i - k) < 3:
            continue
        u = hit(p, q, c, e)
        if u is not None:
            m = (p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u)
        else:
            n, m = min([(seg_dist(v, c, e), v) for v in (p, q)] + [(seg_dist(v, p, q), v) for v in (c, e)])
            if n > 1.3:
                continue
        if lo < (z_on(r2, i, c, e, m) if "z" in r2 else H(*m)) < hi:
            return True
    return False


def edge_flags(r, grid, H):
    """Tipo de cada trecho + 4 se há mureta à esquerda + 8 à direita (sem mureta onde outra via se
    junta ou cruza) + 16 ou 32 se a boca de túnel no começo ou no fim do trecho fica sem mureta."""
    r["flags"] = []
    for k, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
        d, f = math.dist(a, b) or 1, r["seg"][k]
        for s, bit in ((1, 4), (-1, 8)):
            o = s * (r["w"] / 2 + r["walk"] + .3)
            edge = []  # pontos ao longo da mureta, com a altura da pista
            for u in (.5, 0, .25, .75, 1):
                edge.append(((a[0] + (b[0] - a[0]) * u - (b[1] - a[1]) / d * o, a[1] + (b[1] - a[1]) * u + (b[0] - a[0]) / d * o), r["z"][k] + (r["z"][k + 1] - r["z"][k]) * u))
            q, z = edge[0]
            if f & 3 != BRIDGE and abs(z - H(*q)) < .5:
                continue
            for c, e, (r2, i) in grid.query(q[0] - 25, q[1] - 25, q[0] + 25, q[1] + 25):
                if r2 is r or r2["kind"] != r["kind"]:
                    continue
                if any(seg_dist(q, c, e) < r2["w"] / 2 + (.5 if n == 0 else -.2) and abs(z - (z_on(r2, i, c, e, q) if "z" in r2 else H(*q))) < 1.6 for n, (q, z) in enumerate(edge)):
                    break
            else:  # as faixas de altura são as de buildDeck, em web/decks.js
                p, q = edge[1][0], edge[4][0]
                za, zb, top = r["z"][k], r["z"][k + 1], max(H(*p), H(*q))
                low = min(za, zb)
                if f & 3 == BRIDGE:
                    band = (low - 1.3 if low - top >= 3.8 else -1e4, max(za, zb) + 1.5)
                else:
                    band = {EMBANK: (-1e4, max(za, zb) + 1.5), CUT: (-1e4, top + 1.5), TUNNEL: (low - 1, max(za, zb) + 2)}[f & 3]
                if not cuts_road(p, q, *band, r, k, grid, H):
                    f |= bit
        if f & 3 == TUNNEL:
            o = r["w"] / 2 + r["walk"]
            for c, bit in ((a, 16), (b, 32)):
                p, q = ((c[0] - (b[1] - a[1]) / d * s, c[1] + (b[0] - a[0]) / d * s) for s in (o, -o))
                if cuts_road(p, q, min(H(*p), H(*q)) - 1.5, max(H(*p), H(*q)) + 1.5, r, k, grid, H):
                    f |= bit
        r["flags"].append(f)


def pillars(r, grid, H):
    """Pilares a cada 24 m, fora das vias de baixo: [x, y, topo em cm]."""
    s, nxt = 0, 12
    for k, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
        d = math.dist(a, b)
        while d and s + d > nxt:
            f = (nxt - s) / d
            nxt += 24
            z, c = r["z"][k] + (r["z"][k + 1] - r["z"][k]) * f, (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
            if r["seg"][k] != BRIDGE or z - H(*c) < 3.2:
                continue
            for o in ((0,) if r["w"] < 9 else (r["w"] / 4, -r["w"] / 4)):
                q = (c[0] - (b[1] - a[1]) / d * o, c[1] + (b[0] - a[0]) / d * o)
                if any(r2 is not r and seg_dist(q, u, v) < r2["w"] / 2 + 1.2 and not ("z" in r2 and r2["z"][i] > z - 3)
                       for u, v, (r2, i) in grid.query(q[0] - 15, q[1] - 15, q[0] + 15, q[1] + 15)):
                    continue
                yield [round(q[0] * 10), round(q[1] * 10), round(z * 100)]
        s += d


def lamps(els, roads, others, edges, ground_grid, H, stats):
    """Postes de luz: [ponto, sentido do braço em graus, altitude da pista em cm ou None].

    Primeiro os do mapa (postes de luz e postes de rede à beira da rua, que costumam levar a
    luminária); depois, onde faltam, um a cada 30 ou 35 m, do lado direito da via.
    """
    placed, streets, decks = Grid(30), Grid(40), Grid(40)
    for r in roads:
        for i, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
            if r["prio"] and TUNNEL not in r.get("seg", ()):
                streets.add_seg(a, b, r)
    for r in roads + others:
        if "z" in r:
            for i, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
                decks.add_seg(a, b, (r, i))
    box = lambda p, d: (p[0] - d, p[1] - d, p[0] + d, p[1] + d)
    crowded = lambda p, d: any(math.dist(p, a) < d for a, _, _ in placed.query(*box(p, d)))

    def free(p, z=None):
        if z is None:
            if any(seg_dist(p, a, b) < r["w"] / 2 + .25 for a, b, r in ground_grid.query(*box(p, 15))):
                return False
            h = H(*p)  # nem no buraco de uma trincheira, nem furando a pista de cima
            return not any(seg_dist(p, a, b) < r["w"] / 2 + r["walk"] + (.4 if r["seg"][i] == CUT else 2.2 if r["seg"][i] == BRIDGE else .2)
                           and r["seg"][i] != TUNNEL and z_on(r, i, a, b, p) < h + 9.5 for a, b, (r, i) in decks.query(*box(p, 15)))
        if z - H(*p) < 2.5 and any(seg_dist(p, a, b) < r["w"] / 2 + .25 for a, b, r in ground_grid.query(*box(p, 15)) if "z" not in r):
            return False  # rampa baixa: a mureta dá para a pista ao lado
        return not any(seg_dist(p, a, b) < r["w"] / 2 and -3 < z_on(r, i, a, b, p) - z < 9.5 for a, b, (r, i) in decks.query(*box(p, 15)))

    def put(p, q, z=None):
        placed.add_seg(p, p, None)
        return p, round(math.degrees(math.atan2(q[1] - p[1], q[0] - p[0]))), None if z is None else round(z * 100)

    def foot(p, a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy or 1)))
        return a[0] + dx * t, a[1] + dy * t

    for e in els:
        t = e["tags"]
        if e["type"] != "node" or t.get("highway") != "street_lamp" and t.get("power") != "pole":
            continue
        p = e["c"]
        d, q, r = min(((seg_dist(p, a, b) - r["w"] / 2, foot(p, a, b), r) for a, b, r in streets.query(*box(p, 25))), key=lambda v: v[0], default=(99, None, None))
        if d > (5 if t.get("highway") != "street_lamp" else 12):
            if t.get("highway") == "street_lamp" and free(p) and not crowded(p, 8):
                stats["postes: do mapa"] += 1
                yield put(p, (p[0] + 1, p[1]))
            continue
        if d < .3:  # no mapa ele caiu no asfalto: vai para a beira
            n = math.dist(p, q)
            if n < .5:
                continue
            k = (r["w"] / 2 + .4) / n
            p = (q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k)
        if free(p) and not crowded(p, 12):
            stats["postes: do mapa"] += 1
            yield put(p, q)

    for r in sorted((r for r in roads if r["prio"] and r["lit"] != "no"), key=lambda r: (-r["prio"], r["id"])):
        gap, length = (30 if r["prio"] >= 3 else 35), sum(map(math.dist, r["p"], r["p"][1:]))
        if length < 12:
            continue
        n = max(1, round(length / gap))
        s, k, sides = 0, 0, ((1, -1) if r["one"] or r["w"] < 12 else (1, -1, 0))
        for i, (a, b) in enumerate(zip(r["p"], r["p"][1:])):
            d = math.dist(a, b)
            while d and k < n and s + d >= (k + .5) * length / n:
                f = ((k + .5) * length / n - s) / d
                k += 1
                kind = r["seg"][i] if "z" in r else None
                if kind == TUNNEL:
                    continue
                c = (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
                z = r["z"][i] + (r["z"][i + 1] - r["z"][i]) * f if kind in (BRIDGE, EMBANK) else None
                o = r["w"] / 2 + (r["walk"] + .15 if z is not None else r["walk"] + .7 if kind == CUT else min(.6, max(.35, r["walk"] / 3)))
                done = 0
                for side in sides if 0 not in sides else (1, -1):
                    p = (c[0] + (b[1] - a[1]) / d * o * side, c[1] - (b[0] - a[0]) / d * o * side)
                    if done and 0 not in sides or crowded(p, 22 if 0 not in sides else 11) or not free(p, z):
                        continue
                    if z is None and any(not v["open"] for _, v in crossings_of(c, p, edges)):
                        continue
                    done += 1
                    stats["postes: estimados"] += 1
                    yield put(p, c, z)
            s += d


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
    free = 15 if r["bridge"] or r["under"] or {BRIDGE, TUNNEL} & set(r.get("seg", ())) else measure(r, edges)
    if w / 2 > free - 0.4 and (free >= 1.6 or r["prio"] <= 2):
        w = max(2.6, 2 * (free - 0.4))
        stats["largura: reduzida para caber entre prédios"] += 1
    r["w"] = w
    r["walk"] = max(0.0, min(r["walk"], free - w / 2, 1.4 if "z" in r else 9))


def markings(roads):
    """Linhas (0 amarela contínua, 1 amarela tracejada, 2 branca tracejada, 3 branca contínua na borda) e setas."""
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
                    lines.append((r["tile"], [kind, pack(offset(seg, k * lw - r["w"] / 2))], r.get("idx")))
            if r["prio"] >= 4 and r["w"] > 6:
                lines += [(r["tile"], [3, pack(offset(seg, o * (r["w"] / 2 - .25)))], r.get("idx")) for o in (1, -1)]
            if r["one"] and b - a > 25:
                n = max(1, lanes)
                for k in range(n):
                    tip = cut(r["p"], b - 9, b - 5)
                    if len(tip) > 1:
                        q = offset([tip[0], tip[-1]], (k + 0.5) * r["w"] / n - r["w"] / 2)
                        arrows.append((r["tile"], [round(q[0][0] * 10), round(q[0][1] * 10),
                                       round(math.degrees(math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0])))], r.get("idx")))
    return lines, arrows


def zebras(els, roads):
    """(nó, bloco, [x, y, rumo, largura]) de cada faixa de pedestres."""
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
        if "z" in r:
            continue
        a, b = r["p"][max(0, i - 1)], r["p"][min(len(r["p"]) - 1, i + 1)]
        x, y = r["p"][i]
        out.append((e["id"], tile_of((x, y)), [round(x * 10), round(y * 10),
                    round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))), round(r["w"] * 10)]))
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
    if n == "wood" or u == "forest":
        return "wood"
    if n == "wetland" and t.get("wetland") == "mangrove":
        return "mangrove"
    if l in ("park", "garden", "common", "dog_park", "playground", "golf_course") or \
            u in ("grass", "recreation_ground", "flowerbed", "greenfield", "cemetery", "village_green") or n == "wetland":
        return "green"
    if n in ("scrub", "grassland", "heath") or u in ("meadow", "farmland"):
        return "field"
    if t.get("place") == "square" or t.get("aeroway") == "apron" or (t.get("highway") in ("pedestrian", "footway", "cycleway") and t.get("area") == "yes"):
        return "paved"
    if t.get("man_made") in ("pier", "breakwater"):
        return "pier"
    if n == "bare_rock":
        return "rock"
    return None


ORDER = ["sand", "field", "green", "wood", "mangrove", "paved", "pitch", "water", "pool", "rock", "pier", "lawn"]  # a mesma de AREA, em web/tile.js
RANK = [0, 1, 1, 1, 1, 2, 3, 4, 5, 6, 7, 8]  # quem cobre quem; no mesmo nível, a área menor fica por cima
LAWN = 4000  # gramado menor que isto costuma ser canteiro: fica acima da calçada


def thin(pts, tol):
    """Douglas-Peucker: tira pontos que desviam menos de tol metros."""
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


def read_area(e):
    """[(tipo, externo, [buracos], área)] do chão."""
    t = e["tags"]
    if "building" in t or t.get("highway") == "pedestrian" and t.get("area") != "yes":
        return []
    k, bed = area_kind(t), t.get("landuse") in ("grass", "flowerbed")
    sized = [(o, hs, abs(area(o))) for o, hs in (rings(e) if k else [])]
    return [(ORDER.index("lawn" if bed and size < LAWN else k), o, hs, size) for o, hs, size in sized if size > 4]


def read_path(e):
    """[tipo, largura, pontos] de calçadão, ciclovia, píer ou pista de avião; ou None."""
    t, g = e["tags"], e["p"]
    if "building" in t or len(g) < 2:
        return None
    w = {"footway": 1.8, "pedestrian": 4.0, "cycleway": 2.0, "steps": 1.8, "path": 1.5}.get(t.get("highway"))
    kind = 1 if t.get("highway") == "cycleway" else 0
    if t.get("man_made") in ("pier", "breakwater"):
        w, kind = 6.0, 2
    if t.get("aeroway") in ("runway", "taxiway"):
        w, kind = 45.0 if t["aeroway"] == "runway" else 18.0, 3
    if not w or area_kind(t) and rings(e) or str(t.get("layer", "0")).startswith("-") or t.get("footway") == "crossing" \
            or t.get("bridge", "no") != "no":
        return None
    w = num(t.get("width")) or w
    return [kind, round(min(w, 60 if kind == 3 else 12) * 10), g]


# ---------------------------------------------------------------- leitura

ESC = re.compile(r"%([0-9a-fA-F]+)%")
unesc = lambda v: ESC.sub(lambda m: chr(int(m[1], 16)), v) if "%" in v else v
NODE = re.compile(r"n(\d+)x([-\d.]+)y([-\d.]+)")


def opl(line):
    """Linha OPL -> (tipo, id, etiquetas, campos restantes)."""
    f = line.rstrip("\n").split(" ")
    tags, rest = {}, {}
    for x in f[1:]:
        if x[:1] == "T":
            if len(x) > 1:
                tags = {unesc(k): unesc(v) for k, v in (kv.split("=", 1) for kv in x[1:].split(","))}
        elif x:
            rest[x[0]] = x[1:]
    return f[0][0], int(f[0][1:]), tags, rest


POI = ("shop", "amenity", "tourism", "office", "leisure", "healthcare")


def read_all(path):
    """Gera os elementos úteis, já em metros. Relations saem com os trechos dos membros."""
    rels, wanted = [], set()
    with open(path) as f:
        for line in f:
            if line[0] == "r":
                _, i, t, rest = opl(line)
                if not (t.get("type") == "multipolygon" or t.get("admin_level") in ("8", "10")):
                    continue
                mem = [(m[1:].split("@", 1)) for m in rest.get("M", "").split(",") if m[:1] == "w"]
                rels.append((i, t, mem))
                wanted.update(int(w) for w, _ in mem)
    geo = {}
    with open(path) as f:
        for line in f:
            if line[0] == "r":
                break
            typ, i, t, rest = opl(line)
            if typ == "n":
                if t:
                    yield {"type": "node", "id": i, "tags": t, "c": proj(float(rest["y"]), float(rest["x"]))}
                continue
            ns = NODE.findall(rest.get("N", ""))
            p = [proj(float(y), float(x)) for _, x, y in ns]
            if i in wanted:
                geo[i] = p
            if t and p:
                yield {"type": "way", "id": i, "tags": t, "nodes": [int(n) for n, _, _ in ns], "p": p}
    for i, t, mem in rels:
        m = [(role, geo[int(w)]) for w, role in mem if int(w) in geo]
        if m:
            yield {"type": "relation", "id": i, "tags": t, "members": m}


def bounds(e):
    if e["type"] == "node":
        return e["c"] * 2
    ps = e["p"] if e["type"] == "way" else [q for _, g in e["members"] for q in g]
    xs, ys = [q[0] for q in ps], [q[1] for q in ps]
    return min(xs), min(ys), max(xs), max(ys)


def coastline(ways):
    """Emenda os trechos de litoral; devolve a cadeia mais longa (terra à esquerda)."""
    ways = {e["nodes"][0]: (e["nodes"][-1], e["p"]) for e in ways}
    chains = []
    for n in set(ways) - {w[0] for w in ways.values()}:
        c = []
        while n in ways:
            n, g = ways.pop(n)
            c += g if not c else g[1:]
        chains.append(c)
    if len(chains) != 1 or ways:
        print("aviso: litoral em", len(chains), "cadeias; usando a maior")
    return max(chains, key=len)


class Mask:
    """Quadrados de lado S dentro do município, ou a até reach metros dele."""
    S = 50

    def __init__(self, ring):
        s, self.cells = self.S, set()
        ys = [p[1] for p in ring]
        for j in range(math.floor(min(ys) / s), math.floor(max(ys) / s) + 1):
            y = (j + 0.5) * s
            xs = sorted((x1 - x0) * (y - y0) / (y1 - y0) + x0 for (x0, y0), (x1, y1) in zip(ring[-1:] + ring, ring) if (y0 > y) != (y1 > y))
            for a, b in zip(xs[::2], xs[1::2]):
                self.cells |= {(i, j) for i in range(round(a / s), round(b / s))}

    def grow(self, reach):
        k = round(reach / self.S)
        rim = [c for c in self.cells if any((c[0] + a, c[1] + b) not in self.cells for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1)))]
        disc = [(a, b) for a in range(-k, k + 1) for b in range(-k, k + 1) if a * a + b * b <= k * k]
        return self.cells | {(i + a, j + b) for i, j in rim for a, b in disc}


# ---------------------------------------------------------------- blocos

def rel(packed, t):
    return [packed[0] - t[0] * TILE * 10, packed[1] - t[1] * TILE * 10] + packed[2:] if packed else packed


def write_gz(path, obj):
    raw = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode()
    path.write_bytes(gzip.compress(raw, 9, mtime=0))


def bld(b, t):
    return [round(b["h"] * 10), b["lv"], int(b["open"]), b["look"], b.get("style", CASA), rel(pack(b["o"]), t)] + \
           [rel(pack(h), t) for h in b["holes"]]


def clear_streets(outlines, vols, roads, H, stats):
    """Recorta prédios e partes pelo asfalto das vias públicas; o que perde mais da metade sai. Devolve os que ficam.
    Pórticos e guaritas (gate), sob os quais a rua passa de verdade, ficam inteiros."""
    public = [r for r in roads if r["prio"] and not r["passage"]]
    streets = recorte.Streets([(r["p"], r["w"], r.get("seg") if "z" in r else None) for r in public])
    gone, edges = set(), Grid(12)
    roof = lambda b: b["tags"].get("building", b["tags"].get("building:part")) in ("roof", "carport")
    every = list({id(b): b for b in vols + outlines}.values())  # o contorno de prédio com partes não é volume, mas recebe placas
    for b in every:
        if b.get("gate") or b.get("host", b["id"]) in INTEIROS or b["id"] in SEM_VOLUME:
            continue
        left = recorte.trim([b["o"]] + b["holes"], streets, roof(b))
        if left == []:
            stats["prédios que saem por tapar a rua"] += 1
            gone.add(id(b))
        elif left:
            stats["prédios recortados pela rua"] += 1
            left.sort(key=lambda s: -area(s[0]))
            b.update(o=left[0][0], holes=left[0][1:], more=left[1:])  # o maior pedaço fica com o nome; os outros viram volumes no fim
            for ring in (r for s in left for r in s):
                for p, q in zip(ring[-1:] + ring, ring):
                    edges.add_seg(p, q, b)
    # Recortado, o prédio volta a segurar o carro, se nenhuma via de serviço ainda o atravessa.
    still = {id(b) for r in roads for k, (p, q) in enumerate(zip(r["p"], r["p"][1:])) if not ("z" in r and abs(r["z"][k] - H(*p)) > 3) for _, b in crossings_of(p, q, edges)}
    for b in every:
        if "more" in b:
            b["open"] = roof(b) or id(b) in still
    vols = [b for b in vols if id(b) not in gone]
    for n, ends in recorte.blocked(streets, [s[0] for b in vols if not roof(b) and not b.get("gate") for s in [[b["o"]], *b.get("more", [])]]).items():
        public[n]["flat"] = ends
        stats["ruas sem saída que terminam rente a um prédio"] += 1
    return [b for b in outlines if id(b) not in gone], vols


def convert_shard(job):
    """Converte uma região e grava os blocos dela. Devolve o que vai para a base."""
    src, tiles, out, ctx = job
    tiles, stats, els, roads, others = set(tiles), collections.Counter(), [], [], []
    with open(ctx["relief"], "rb") as f:
        H = pickle.load(f).at
    with open(src, "rb") as f:
        while True:
            try:
                e = pickle.load(f)
            except EOFError:
                break
            (roads if e["type"] == "road" else others if e["type"] == "line" else els).append(e)
    outlines, vols = read_buildings([e for e in els if e["type"] != "node"], stats)
    edges = Grid(12)
    for b in outlines:
        if not b["open"]:
            for i in range(len(b["o"])):
                edges.add_seg(b["o"][i - 1], b["o"][i], b)
    for r in roads:
        for k, (p, q) in enumerate(zip(r["p"], r["p"][1:])):
            if "z" in r and abs(r["z"][k] - H(*p)) > 3:
                continue  # passa por cima ou por baixo
            for _, b in crossings_of(p, q, edges):
                b["open"] = True  # passagem: não vira parede invisível na rua
                if r["passage"] and r["prio"] and b["area"] < 300 and b["lv"] <= 2:
                    for v in [b] + b["parts"]:  # a cabine no meio do pórtico continua sendo cabine
                        v["gate"] = v.get("gate") or any(hit(p, q, c, d) is not None for c, d in zip(v["o"][-1:] + v["o"], v["o"]))
                if r["prio"] and r["name"] and b["tile"] in tiles:
                    stats["prédios atravessados por rua com nome"] += not b.get("cutby")
                    b["cutby"] = r["name"]
    for b in outlines:
        for p in b["parts"]:
            p["open"] = p["open"] or b["open"]
    for r in roads:
        set_width(r, edges, stats if r["tile"] in tiles else collections.Counter())

    outlines, vols = clear_streets(outlines, vols, roads, H, stats)
    edges = Grid(12)
    for b in outlines:
        for ring in [b["o"]] + [s[0] for s in b.get("more", ())]:
            for p, q in zip(ring[-1:] + ring, ring):
                edges.add_seg(p, q, b)

    levels, count = Grid(30), collections.Counter()
    for r in roads + others:
        if "z" in r and r["kind"] == "road" and r["tile"] in tiles:
            r["idx"] = count[r["tile"]]
        count[r["tile"]] += r["kind"] == "road"
        for k, (p, q) in enumerate(zip(r["p"], r["p"][1:])):
            levels.add_seg(p, q, (r, k))
    for r in roads + others:
        if "z" in r and r["tile"] in tiles:
            edge_flags(r, levels, H)
    join_ends(roads + others)

    pois = [e for e in els if "name" in e["tags"] and any(k in e["tags"] for k in POI)]
    items = read_pois(pois, outlines, stats)
    set_styles(outlines, roads, ctx["hoods"], stats)
    lines, arrows = markings(roads)
    signs, totems = place_signs(items, roads, edges, stats)
    held = [miolo()] + [b["o"] for b in vols if b["id"] == SAGUAO or b["id"] in PARTES]
    near = lambda s, r: min(seg_dist((s[1] / 10, s[2] / 10), a, b) for a, b in zip(r, r[1:] + r[:1])) < 0.6
    signs = [(t, s) for t, s in signs if not any(near(s, b["o"]) for b in vols if b["id"] in PARTES)]  # a parede mudou
    vols = [b for b in vols if b["id"] not in SEM_VOLUME and b.get("host") not in INTEIROS]
    lift_large(vols, stats)
    used = apply_photos(vols, ctx["photos"], stats)
    vols += photo_towers(ctx["torres"])
    vols += [{**{k: v for k, v in b.items() if k != "cap"}, "o": o, "holes": holes} for b in vols for o, *holes in b.get("more", ())]

    road_grid, ground_grid = Grid(40), Grid(40)  # todas as vias; só as que tocam o chão
    for r in roads:
        for a, b in zip(r["p"], r["p"][1:]):
            road_grid.add_seg(a, b, r)
            if not {BRIDGE, TUNNEL} & set(r.get("seg", ())):
                ground_grid.add_seg(a, b, r)
    beach = Grid(200)
    for a, b in zip(ctx["coast"], ctx["coast"][1:]):
        beach.add_seg(a, b, None)

    T = {t: collections.defaultdict(list) for t in tiles}
    put = lambda t, k, v: T[t][k].append(v) if t in T else None
    for r in roads:
        if r["tile"] in T:
            put(r["tile"], "roads", [r["name"], r["prio"], round(r["w"] * 10), round(r["walk"] * 10), int(r["one"]) + 2 * r["surf"] + 8 * r.get("flat", 0)] + (packz(r, r["tile"]) if "z" in r else [rel(pack(r["p"]), r["tile"])]))
    for r in others:
        t = r["tile"]
        if "z" in r and t in T:
            put(t, "decks", [int(r["kind"] == "foot"), round(r["w"] * 10)] + packz(r, t))
        elif r["kind"] == "rail":
            put(t, "paths", [4, round(r["w"] * 10), rel(pack(r["p"]), t)])
    for r in roads + others:
        if "z" in r and r["tile"] in T:
            for v in pillars(r, levels, H):
                put(r["tile"], "pillars", rel(v, r["tile"]))
    for t, (kind, p), i in lines:
        put(t, "lines", [kind, rel(p, t)] + ([i] if i is not None else []))
    zebra_nodes = set()
    for n, t, v in zebras(els, roads):
        zebra_nodes.add(n)
        put(t, "zebras", rel(v, t))
    for k, items in (("signs", signs), ("totems", totems)):
        for t, v in items:
            put(t, k, v[:1] + rel(v[1:], t))

    lights = list(lamps(els, roads, others, edges, ground_grid, H, stats))
    for p, deg, z in lights:
        put(tile_of(p), "lamps", rel([round(p[0] * 10), round(p[1] * 10)], tile_of(p)) + [deg] + ([] if z is None else [z]))

    at10 = lambda p, t: rel([round(p[0] * 10), round(p[1] * 10)], t)
    posts, paint, taken = ruas.furniture(els, roads, edges, lights, zebra_nodes)
    for kind, p, deg, extra in posts:
        put(tile_of(p), "posts", [kind] + at10(p, tile_of(p)) + [deg, extra])
        stats["saída: placa ou poste: " + ruas.NOMES[kind]] += tile_of(p) in T
    for kind, p, deg, w in paint:
        put(tile_of(p), "paints", [kind] + at10(p, tile_of(p)) + [deg, round(w * 10)])
    words = Grid(20)  # a seta não fica por cima do PARE
    for kind, p, *_ in paint:
        if kind == ruas.LETRAS:
            words.add_seg(p, p, None)
    for t, v, i in arrows:
        p = (v[0] / 10, v[1] / 10)
        if not any(math.dist(p, a) < 6 for a, _, _ in words.query(p[0] - 6, p[1] - 6, p[0] + 6, p[1] + 6)):
            put(t, "arrows", rel(v, t) + ([i] if i is not None else []))
    for a, b, p, da, db in ruas.corners(roads, edges, taken):
        put(tile_of(p), "corners", [a, b] + at10(p, tile_of(p)) + [da, db])

    raised = Grid(40)  # pistas fora do chão e eixos de rua: a árvore do mapa não nasce no asfalto
    for r in roads:
        for a, b, k in zip(r["p"], r["p"][1:], r.get("seg", ())):
            if k != TUNNEL:
                raised.add_seg(a, b, r["w"] / 2 + r["walk"] + .5)
        if r["prio"] and "seg" not in r:
            for a, b in zip(r["p"], r["p"][1:]):
                raised.add_seg(a, b, 1.5)
    water, plants, mapped, green, trails = [], [], Grid(40), [], []
    for e in els:
        if e["type"] == "node":
            if e["tags"].get("natural") == "shrub":
                plants.append((e["c"], ruas.ARBUSTO))
            elif e["tags"].get("natural") == "tree":
                mapped.add_seg(e["c"], e["c"], None)
            t = e["tags"]
            if t.get("natural") == "tree" and tile_of(e["c"]) in T:
                if any(seg_dist(e["c"], a, b) < w for a, b, w in raised.query(e["c"][0] - 12, e["c"][1] - 12, e["c"][0] + 12, e["c"][1] + 12)):
                    continue
                p = e["c"]
                s = " ".join(str(t.get(k, "")) for k in ("species", "genus", "species:pt", "genus:pt", "name", "taxon"))
                if re.search(r"palm|coco|roystonea|wodyetia|adonidia|carna|macaú|copernicia", s, re.I):
                    palm = 1
                elif s.strip():
                    palm = 0
                else:  # sem espécie no OSM: perto da praia assume coqueiro
                    palm = int(any(seg_dist(p, a, b) < 170 for a, b, _ in beach.query(p[0] - 170, p[1] - 170, p[0] + 170, p[1] + 170)))
                put(tile_of(p), "trees", rel([round(p[0] * 10), round(p[1] * 10)], tile_of(p)) + [palm])
            continue
        kind = ruas.flora(e["tags"])
        green += [(kind, o, hs, abs(area(o))) for o, hs in rings(e)] if kind else []
        plants += ruas.rows(e) if e["type"] == "way" else []
        areas = read_area(e)
        for k, o, hs, size in areas:
            if size <= BIG_AREA:
                t = tile_of(centroid(o))
                put(t, "areas", (RANK[k], -size, k, [rel(pack(o), t)] + [rel(pack(h), t) for h in hs]))
            if ORDER[k] == "water" and size > 1500:
                water += [o] + hs
        if e["type"] == "way":
            p = read_path(e)
            if p:
                t = tile_of(p[2][len(p[2]) // 2])
                put(t, "paths", p[:2] + [rel(pack(p[2]), t)])
                trails.append((p[1] / 10, p[2]))

    # Vegetação: fileiras e arbustos do mapa, canteiros centrais e áreas verdes.
    free = ruas.Free(roads, trails, outlines, edges, taken, mapped)
    for ring, mid, name in ruas.medians(roads, edges):
        t = tile_of(mid[len(mid) // 2])
        put(t, "beds", [int(max(m[2] for m in mid) >= 1.6), rel(pack(thin(ring, .15)), t)])
        stats["saída: canteiros"] += t in T
        plants += ruas.median_plants(mid, name, free)
    for p, kind in plants:
        if free(p, kind != ruas.ARBUSTO):
            mapped.add_seg(p, p, None)
            put(tile_of(p), "trees", at10(p, tile_of(p)) + [kind])
    for t, v in ruas.woods(green, mapped, tiles, free, stats).items():
        if v.strip("."):
            T[t]["woods"] = v

    # Margem de lagoa e rio segura o carro, menos onde passa rua (ponte).
    wall = lambda k, a, b: put(tile_of(a), k, rel([round(a[0] * 10), round(a[1] * 10)], tile_of(a)) + [round((b[0] - a[0]) * 10), round((b[1] - a[1]) * 10)])
    for ring in water:
        for a, b in zip(ring[-1:] + ring, ring):
            n = math.ceil(math.dist(a, b) / 8)
            q = [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n + 1)] if n else []
            for a1, b1 in zip(q, q[1:]):
                m = ((a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2)
                if tile_of(a1) in T and not any(seg_dist(m, c, d) < r["w"] / 2 + 6 for c, d, r in ground_grid.query(m[0] - 30, m[1] - 30, m[0] + 30, m[1] + 30)):
                    wall("lake", a1, b1)
    for k in ("coast", "limit"):
        for a, b in zip(ctx[k], ctx[k][1:]) if k == "coast" else ctx[k]:
            if tile_of(a) in T:
                wall("sea" if k == "coast" else k, a, b)

    index, towers, sizes, ids = {}, {}, {}, []
    for b in vols:
        t = b["tile"]
        if t not in T:
            continue
        n = len(T[t]["bld"])
        put(t, "bld", bld(b, t))
        ids.append([t, n, b.get("host", b["id"]), b["id"], b["tags"].get("name")])
        if "paint" in b:
            put(t, "paint", [n] + b["paint"])
        if "cap" in b:
            put(t, "caps", [n] + b["cap"])
        if b["h"] >= TOWER and b.get("style") != PAVILHAO:
            far = towers.setdefault(t, {"bld": [], "paint": []})
            if "paint" in b:
                far["paint"].append([len(far["bld"])] + b["paint"])
            far["bld"].append(bld({**b, "holes": []}, t))
    for b in outlines:
        if b["id"] in SOLIDOS:
            put(b["tile"], "solids", rel(pack(b["o"]), b["tile"]))
    for o in held:
        put(tile_of(centroid(o)), "solids", rel(pack(o), tile_of(centroid(o))))

    for t, d in T.items():
        if not d:
            continue
        d["areas"] = [a[2:] for a in sorted(d["areas"], key=lambda a: a[:2])]
        x0, y0 = t[0] * TILE, t[1] * TILE
        # Ruas dos blocos vizinhos encostadas neste: decidem que parede olha para a rua.
        near = [(a, b, r) for a, b, r in ground_grid.query(x0 - 45, y0 - 45, x0 + TILE + 45, y0 + TILE + 45) if r["tile"] != t and r["prio"]]
        d["near"] = [[round(r["w"] * 10)] + rel([round(v * 10) for v in a + b], t)[:2] + [round((b[0]) * 10) - t[0] * TILE * 10, round(b[1] * 10) - t[1] * TILE * 10] for a, b, r in near]
        names, idx = [], {}
        for k in ("roads", "signs", "totems", "corners"):
            for v in d[k]:
                for i in range(2 if k == "corners" else 1):
                    if v[i] is None:
                        v[i] = -1
                        continue
                    if v[i] not in idx:
                        idx[v[i]] = len(names)
                        names.append(v[i])
                    v[i] = idx[v[i]]
        d["names"] = names
        path = pathlib.Path(out) / f"{t[0]}_{t[1]}.json.gz"
        write_gz(path, {k: v for k, v in d.items() if v})
        sizes[t] = path.stat().st_size
        for k in ("roads", "decks", "pillars", "bld", "trees", "signs", "totems", "caps", "corners", "paints"):
            stats["saída: " + k] += len(d[k])
        stats["km de ruas"] += sum(math.dist(a, b) for r in roads if r["tile"] == t and r["prio"] for a, b in zip(r["p"], r["p"][1:])) / 1000
    return stats, towers, sizes, used, ids


def main(src, web, ids=None):
    web = pathlib.Path(web)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="fortaleza-"))
    keep, hoods, coast_ways, far_roads, areas, red, ways = [], [], [], [], [], [], []
    city, marks = None, {}
    for e in read_all(pathlib.Path(src) / "loc.opl"):
        t = e["tags"]
        if e["type"] == "relation" and t.get("admin_level") == "8":
            if e["id"] == CITY:
                city = max((o for o, _ in rings(e)), key=lambda o: abs(area(o)))
            continue
        if e["type"] == "relation" and t.get("admin_level") == "10":
            hoods += [(t["name"].replace("ă", "ã"), o) for o, _ in rings(e)]
            continue
        if e["type"] == "way" and t.get("natural") == "coastline":
            coast_ways.append(e)
        if e["type"] == "way" and t.get("name") == "Passarela Vermelha":
            red.append([int(num(t.get("layer")) or 1), pack(e["p"])])
        if (e["type"], e["id"]) in (("relation", ARENA), ("relation", ESPLANADA), ("way", GRAMADO)) or e["type"] == "way" and e["id"] in EVENTOS_PARTES:
            marks[e["id"]] = [[o] + hs for o, hs in rings(e)][0]
        if any(e["id"] in v for v in MODELOS.values()) and ("building" in t or "building:part" in t):
            marks[e["id"]] = [[o] + hs for o, hs in rings(e)][0]
        if e["type"] == "node" and not (t.get("natural") == "tree" or t.get("highway") in ("crossing", "street_lamp") or t.get("power") == "pole" or ruas.wanted(t) or "name" in t and any(k in t for k in POI)):
            continue
        keep.append(e)
        if e["type"] == "way":
            ways += read_road(t, e["nodes"], e["p"], e["id"])
            line = read_line(t, e["nodes"], e["p"], e["id"])
            ways += [line] if line else []
    coast = coastline(coast_ways)
    mask = Mask(city)
    play, view = mask.grow(PLAY), mask.grow(VIEW)
    s, k = Mask.S, TILE // Mask.S
    tiles = {(i // k, j // k) for i, j in view}
    limit = []
    for i, j in play:  # borda da área dirigível, em lados de quadrado
        for (a, b), p, q in (((1, 0), (1, 0), (1, 1)), ((-1, 0), (0, 0), (0, 1)), ((0, 1), (0, 1), (1, 1)), ((0, -1), (0, 0), (1, 0))):
            if (i + a, j + b) not in play:
                limit.append((((i + p[0]) * s, (j + p[1]) * s), ((i + q[0]) * s, (j + q[1]) * s)))
    print(len(keep), "elementos;", len(tiles), "blocos;", len(hoods), "bairros no recorte")

    stats = collections.Counter()
    i0, i1, j0, j1 = min(t[0] for t in tiles), max(t[0] for t in tiles), min(t[1] for t in tiles), max(t[1] for t in tiles)
    ground = relevo.Terrain.read(pathlib.Path(src) / "terreno.asc", unproj, (i0 - 2) * TILE, (j0 - 2) * TILE, (i1 + 3) * TILE, (j1 + 3) * TILE)
    for e in keep:
        if e["type"] != "node" and e["tags"].get("natural") == "water":
            for k, o, hs, size in read_area(e):
                stats["níveis: águas niveladas"] += size > 1500 and ground.flatten(o, hs)
    for least in (1, 3):  # as avenidas por último: valem mais
        ground.bench([r["p"] for r in ways if r["kind"] == "road" and r["prio"] >= least and not r["L"]])
    with open(tmp / "relevo.pickle", "wb") as f:
        pickle.dump(ground, f)
    ways = relevo.solve(ways, ground, crossings_of, Grid, stats)
    print("relevo pronto;", len(ways), "vias;", ground.nx, "x", ground.ny, "nós, até", max(ground.cm) / 100, "m")

    named = [(e["tags"], bounds(e)) for e in keep if "name" in e["tags"] and (any(k in e["tags"] for k in POI) or e["tags"].get("place") == "square")]
    network = gzip.compress(rede.build(ways, play, Mask.S, named, rede.read_restrictions(pathlib.Path(src) / "loc.opl", opl), stats), 9, mtime=0)

    # Cada região recebe os elementos que a tocam, com folga.
    n = SHARD // TILE
    shards = collections.defaultdict(set)
    for t in tiles:
        shards[t[0] // n, t[1] // n].add(t)
    files = {c: open(tmp / f"{c[0]}_{c[1]}.pickle", "wb") for c in shards}

    def send(e, box):
        x0, y0, x1, y1 = box
        for i in range(math.floor((x0 - MARGIN) / SHARD), math.floor((x1 + MARGIN) / SHARD) + 1):
            for j in range(math.floor((y0 - MARGIN) / SHARD), math.floor((y1 + MARGIN) / SHARD) + 1):
                if (i, j) in files:
                    pickle.dump(e, files[i, j], 5)
    for e in keep:
        box = bounds(e)
        if e["type"] != "node":
            e["c"] = ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
        if e["type"] != "node":
            areas += [(a, box) for a in read_area(e) if a[3] > BIG_AREA]
        send(e, box)
    for r in ways:
        if r["kind"] == "foot" and "z" not in r:
            continue
        r["type"] = "road" if r["kind"] == "road" else "line"
        m = r["p"][len(r["p"]) // 2]
        if "z" in r or r["type"] == "line":
            r["tile"] = tile_of(m)
        send(r, bounds({"type": "way", "p": r["p"]}))
        if r["type"] == "road" and r["prio"] >= 3 and r["tile"] in tiles and TUNNEL not in r.get("seg", ()):
            far_roads.append(r)
    for f in files.values():
        f.close()
    del keep, ways

    out = web / "tiles"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir()
    photos = json.loads((pathlib.Path(__file__).resolve().parent / "fachadas.json").read_text())
    photos, torres = photos["predios"], photos["torres"]
    photos[str(MEDELIM)] = {"cor": "#a3a29d", "estilo": "liso", "andares": 1}
    centro = [(m, o) for m, o in hoods if m == "Centro"]
    jobs = []
    for c, ts in sorted(shards.items(), key=lambda kv: -(tmp / f"{kv[0][0]}_{kv[0][1]}.pickle").stat().st_size):
        x0, y0 = c[0] * SHARD - 300, c[1] * SHARD - 300
        close = lambda p: x0 <= p[0] <= x0 + SHARD + 600 and y0 <= p[1] <= y0 + SHARD + 600
        idx = [i for i, p in enumerate(coast) if close(p)]
        near_coast = coast[max(0, idx[0] - 1):idx[-1] + 2] if idx else []
        ctx = {"hoods": centro, "photos": photos, "torres": torres, "coast": near_coast, "limit": [w for w in limit if close(w[0])], "relief": tmp / "relevo.pickle"}
        jobs.append((tmp / f"{c[0]}_{c[1]}.pickle", ts, out, ctx))
    towers, sizes, used, all_ids = {}, {}, set(), []
    with multiprocessing.Pool() as pool:
        for a, b, c, d, e in pool.imap_unordered(convert_shard, jobs, 1):
            stats += a
            towers.update(b)
            sizes.update(c)
            used |= d
            all_ids += e
    shutil.rmtree(tmp)

    names = []
    seen = lambda box: any((i, j) in tiles for i in range(math.floor(box[0] / TILE), math.floor(box[2] / TILE) + 1)
                           for j in range(math.floor(box[1] / TILE), math.floor(box[3] / TILE) + 1))
    big = sorted(((k, -size, o, hs) for (k, o, hs, size), box in areas if seen(box)), key=lambda a: (RANK[a[0]], a[1]))
    sizes.update(sinais.apply(out, gzip.decompress(network), stats))
    digest = hashlib.sha256()
    for t in sorted(sizes):
        digest.update((out / f"{t[0]}_{t[1]}.json.gz").read_bytes())
    relief = gzip.compress(ground.pack(), 9, mtime=0)
    (web / "relief.bin.gz").write_bytes(relief)
    (web / "rede.bin.gz").write_bytes(network)
    digest.update(relief)
    digest.update(network)
    xs, ys = [p[0] for p in city], [p[1] for p in city]
    hoods = [(m, o) for m, o in hoods if in_ring(centroid(o), city)]
    bowl, pitch = marks[ARENA], marks[GRAMADO]
    square = [r for i, r in enumerate(marks[ESPLANADA]) if not i or not in_ring(centroid(pitch[0]), r)]  # sem o vão do estádio
    base = {
        "origin": ORIGIN, "tile": TILE, "version": digest.hexdigest()[:10],
        "box": [round(v) for v in (min(xs), min(ys), max(xs), max(ys))],
        "relief": [ground.x0, ground.y0, ground.nx, ground.ny, relevo.G, relevo.UNIT / 100], "tiles": sorted(sizes), "pal": PAL, "coast": pack(coast), "red": red,
        "arena": [[pack(r) for r in rs] for rs in (bowl, square, pitch)],
        "eventos": [pack(marks[i][0]) for i in EVENTOS_PARTES],
        "sites": {**{k: [[pack(r) for r in marks[i]] for i in v] for k, v in MODELOS.items()}, "terminal": [pack(r) for r in [*AEROPORTO, miolo()]]},
        "hoods": [[m, pack(thin(o + o[:1], 2)[:-1])] for m, o in sorted(hoods)],
        "areas": [[k, [pack(thin(r + r[:1], 1.5)[:-1]) for r in [o] + hs]] for k, _, o, hs in big],
        "roads": [[round(r["w"] * 10 if "w" in r else r["dl"] * LANE * 10), pack(thin(r["p"], 1))] for r in far_roads],
        "towers": [[t, d["bld"], d["paint"]] for t, d in sorted(towers.items())],
    }
    write_gz(web / "base.json.gz", base)
    if ids:  # índice só para conferência: de qual prédio do OSM veio cada volume
        pathlib.Path(ids).write_text(json.dumps(sorted(all_ids, key=lambda a: a[:2]), ensure_ascii=False))
    for k, v in stats.items():  # os demais contam em dobro o que fica na folga entre regiões
        if k.startswith(("saída", "km", "largura", "prédios", "níveis", "m de", "rede", "sinais")):
            print(f"{round(v):8d}  {k}")
    if set(photos) - used:
        print("fachadas.json: ids que não existem no mapa:", sorted(set(photos) - used))
    print(f"{len(sizes)} blocos, {sum(sizes.values()) / 1e6:.1f} MB (maior {max(sizes.values()) / 1e3:.0f} kB); base "
          f"{(web / 'base.json.gz').stat().st_size / 1e6:.2f} MB; relevo {len(relief) / 1e6:.2f} MB; rede {len(network) / 1e6:.2f} MB; {sum(len(d['bld']) for d in towers.values())} torres; {len(hoods)} bairros")


if __name__ == "__main__":
    main(*sys.argv[1:4])
