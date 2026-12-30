#!/usr/bin/env python3
"""Junta web/ num HTML único (dist/fortaleza.html) que abre sem servidor."""
import base64
import pathlib
import re

root = pathlib.Path(__file__).resolve().parent.parent
web = root / "web"


def data(path, mime, raw=None):
    raw = (web / path).read_bytes() if raw is None else raw
    return f"data:{mime};base64," + base64.b64encode(raw).decode()


html = (web / "index.html").read_text()
css = re.sub(r"url\((vendor/[^)]+\.woff2)\)", lambda m: f'url({data(m[1], "font/woff2")})', (web / "style.css").read_text())
three = (web / "vendor/three.module.min.js").read_text().replace('"./three.core.min.js"', '"three-core"')
JS = "text/javascript"
LOCAL = ["util", "facades", "signs", "landmarks"]


def module(name):
    """Troca imports relativos por nomes do import map, que valem em data: URLs."""
    s = (web / f"{name}.js").read_text()
    for n in LOCAL:
        s = s.replace(f'"./{n}.js"', f'"{n}"')
    return s


local = "".join(f',"{n}":"{data("", JS, module(n).encode())}"' for n in LOCAL)
swaps = {
    '<link rel="stylesheet" href="style.css">': f"<style>{css}</style>",
    '{"imports":{"three":"./vendor/three.module.min.js"}}':
        f'{{"imports":{{"three":"{data("", JS, three.encode())}","three-core":"{data("vendor/three.core.min.js", JS)}"{local}}}}}',
    '<script type="module" src="app.js"></script>':
        f'<script>window.CITY_DATA="{data("city.json.gz", "application/gzip")}"</script>\n'
        f'<script type="module">{module("app")}</script>',
}
for old, new in swaps.items():
    assert html.count(old) == 1, old
    html = html.replace(old, new)
out = root / "dist/fortaleza.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html)
print(out, f"{out.stat().st_size / 1e6:.1f} MB")
