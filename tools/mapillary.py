#!/usr/bin/env python3
"""Mede quanto o Mapillary cobre da área do jogo. Não baixa fotos, só os dados delas.

Uso: python3 -I tools/mapillary.py web/city.json.gz data/raw/mapillary.json
A chave fica em ~/.config/fortaleza-drive/mapillary-token (fora do projeto).
"""
import collections
import datetime
import gzip
import json
import math
import pathlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TOKEN = pathlib.Path.home() / ".config/fortaleza-drive/mapillary-token"
API = "https://graph.mapillary.com/images"
FIELDS = "id,captured_at,computed_geometry,geometry,computed_compass_angle,compass_angle,is_pano,camera_type,quality_score,sequence"
STEP, LIMIT, REACH = 0.005, 5000, 15  # graus por célula, máximo por consulta, metros até a rua


def token():
    try:
        t = TOKEN.read_text().strip()
    except FileNotFoundError:
        t = ""
    if not t:
        sys.exit(f"Falta a chave do Mapillary em {TOKEN}")
    return t


def fetch(box, key):
    q = urllib.parse.urlencode({"bbox": ",".join(f"{v:.6f}" for v in box), "fields": FIELDS, "limit": LIMIT})
    req = urllib.request.Request(f"{API}?{q}", headers={"Authorization": f"OAuth {key}"})
    for wait in (2, 8, 30, None):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)["data"]
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:300]
            try:
                code = json.loads(body)["error"].get("code")
            except (ValueError, KeyError, AttributeError):
                code = None
            if e.code in (401, 403) or code == 190:
                sys.exit(f"O Mapillary recusou a chave (HTTP {e.code}): {body}")
            if code == 100:
                return None  # fotos demais nesta célula: dividir
            if wait is None:
                sys.exit(f"Erro do Mapillary (HTTP {e.code}): {body}")
        except OSError as e:
            if wait is None:
                sys.exit(f"Sem resposta do Mapillary: {e}")
        time.sleep(wait)


def collect(box, key, out, depth=0):
    got = fetch(box, key)
    if (got is None or len(got) >= LIMIT) and depth < 5:
        w, s, e, n = box
        mx, my = (w + e) / 2, (s + n) / 2
        for b in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
            collect(b, key, out, depth + 1)
        return
    if got is None:
        print("aviso: célula densa demais, ignorada:", box)
    for im in got or []:
        out[im["id"]] = im


def unpack(a):
    x = y = 0
    out = []
    for i in range(0, len(a), 2):
        x += a[i]
        y += a[i + 1]
        out.append((x / 10, y / 10))
    return out


def main(src, dst):
    key = token()
    city = json.loads(gzip.open(src).read())
    la, lo = city["origin"]
    f = math.radians(la)
    ky = 111132.95 - 559.85 * math.cos(2 * f) + 1.18 * math.cos(4 * f)
    kx = 111412.88 * math.cos(f) - 93.5 * math.cos(3 * f)
    x0, y0, x1, y1 = city["box"]
    w, s, e, n = lo + x0 / kx, la + y0 / ky, lo + x1 / kx, la + y1 / ky

    found, nx, ny = {}, math.ceil((e - w) / STEP), math.ceil((n - s) / STEP)
    for i in range(nx):
        for j in range(ny):
            collect((w + i * STEP, s + j * STEP, min(e, w + (i + 1) * STEP), min(n, s + (j + 1) * STEP)), key, found)
    pathlib.Path(dst).write_text(json.dumps(list(found.values())))

    grid, years = collections.defaultdict(list), collections.Counter()
    for im in found.values():
        g = im.get("computed_geometry") or im.get("geometry")
        if not g:
            continue
        lon, lat = g["coordinates"][:2]
        p = ((lon - lo) * kx, (lat - la) * ky)
        year = datetime.datetime.fromtimestamp(im["captured_at"] / 1000, datetime.timezone.utc).year
        years[year] += 1
        grid[int(p[0] // REACH), int(p[1] // REACH)].append((p, year))

    total, seen, recent = collections.Counter(), collections.Counter(), collections.Counter()
    for r in city["roads"]:
        if not r[1]:
            continue
        kind, pts = "avenidas" if r[1] >= 3 else "ruas locais", unpack(r[6])
        for a, b in zip(pts, pts[1:]):
            d = math.dist(a, b)
            k = max(1, round(d / 10))
            for t in range(k):
                c = tuple(u + (v - u) * (t + .5) / k for u, v in zip(a, b))
                i, j = int(c[0] // REACH), int(c[1] // REACH)
                near = [q[1] for di in (-1, 0, 1) for dj in (-1, 0, 1) for q in grid.get((i + di, j + dj), ()) if math.dist(q[0], c) <= REACH]
                total[kind] += d / k
                seen[kind] += d / k if near else 0
                recent[kind] += d / k if near and max(near) >= 2018 else 0
    print(f"{len(found)} fotos, {sum(bool(i.get('is_pano')) for i in found.values())} panorâmicas")
    print("por ano:", dict(sorted(years.items())))
    for k in total:
        print(f"{k}: {total[k] / 1000:.0f} km, {seen[k] / total[k]:.0%} com foto a até {REACH} m, {recent[k] / total[k]:.0%} com foto de 2018 em diante")


if __name__ == "__main__":
    main(*sys.argv[1:3])
