#!/usr/bin/env python3
"""Gera CREDITOS.md: que foto do Wikimedia Commons serviu de referência para cada prédio.

As fotos não fazem parte do jogo; só orientaram cor e tipo de fachada.
Uso: python3 -I tools/creditos.py   (lê tools/fachadas.json e tools/fotos.json)
"""
import collections
import html
import json
import pathlib
import re

root = pathlib.Path(__file__).resolve().parent.parent
photos = json.loads((root / "tools/fotos.json").read_text())
data = json.loads((root / "tools/fachadas.json").read_text())
table = data["predios"]
clean = lambda s: re.sub(r"[\[\]|`<>\s]+", " ", html.unescape(re.sub(r"<[^>]*>", "", s or ""))).strip()

by_photo, authors = collections.defaultdict(list), collections.Counter()
for spec in [*table.values(), *data["torres"]]:
    by_photo[spec["foto"]].append(spec["nome"])
for spec in data["marcos"]:
    for title in spec["fotos"]:
        by_photo[title].append(spec["nome"])
rows = []
for title, names in sorted(by_photo.items()):
    p = photos[title]
    author = clean(p.get("Artist")) or "autor não informado"
    authors[author] += 1
    rows.append(f"| {', '.join(dict.fromkeys(names))} | [{clean(title)}]({p['page'].replace('(', '%28').replace(')', '%29')}) | {author} | {clean(p.get('LicenseShortName'))} |")
(root / "CREDITOS.md").write_text(
    "# Fotos de referência\n\nAs cores e os tipos de fachada destes prédios foram conferidos, a olho, em fotos do "
    "Wikimedia Commons. As fotos não são distribuídas com o jogo.\n\nAutores: "
    + ", ".join(f"{a} ({n})" for a, n in authors.most_common())
    + ".\n\n| Prédio | Foto | Autor | Licença |\n|---|---|---|---|\n" + "\n".join(rows) + "\n")
print(len(table), "prédios,", len(rows), "fotos;", dict(authors.most_common()))
