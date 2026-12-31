#!/bin/sh
# Baixa o Nordeste do OpenStreetMap (Geofabrik, cerca de 450 MB), recorta Fortaleza e
# grava em texto, uma linha por elemento, com as coordenadas dentro das vias.
# Requer curl e osmium (pacote osmium-tool). Ocupa cerca de 1,5 GB em data/cidade.
set -eu
cd "$(dirname "$0")/.."
mkdir -p data/cidade
cd data/cidade
curl -fsSL -A "osm-city-converter/0.1" -o nordeste.osm.pbf https://download.geofabrik.de/south-america/brazil/nordeste-latest.osm.pbf
osmium extract -O -s smart -S types=multipolygon,boundary -b -38.652,-3.908,-38.385,-3.678 -o rec.osm.pbf nordeste.osm.pbf
osmium add-locations-to-ways -O -n -o loc.osm.pbf rec.osm.pbf
osmium cat -O -f opl,add_metadata=false,locations_on_ways=true -o loc.opl loc.osm.pbf
rm nordeste.osm.pbf
