#!/bin/sh
# Baixa do OpenStreetMap (Overpass API) os dados do recorte do protótipo.
set -eu
cd "$(dirname "$0")/.."
mkdir -p data/raw
BBOX="${1:--3.7480,-38.5370,-3.6950,-38.4600}"
QUERY="[out:json][timeout:250][bbox:$BBOX];
(way[highway];way[building];relation[building];way[\"building:part\"];
way[natural];relation[natural];way[leisure];relation[leisure];way[landuse];
way[man_made];way[place=square];node[natural=tree];node[highway=crossing];
relation[boundary=administrative][admin_level=10];);out body geom;"
curl -fsS -m 300 -A "osm-city-converter/0.1" https://overpass-api.de/api/interpreter \
  --data-urlencode "data=$QUERY" -o data/raw/osm.json.part
mv data/raw/osm.json.part data/raw/osm.json

# Estabelecimentos com nome, para os letreiros.
QUERY="[out:json][timeout:250][bbox:$BBOX];
(nwr[name][shop];nwr[name][amenity];nwr[name][tourism];nwr[name][office];
nwr[name][leisure];nwr[name][healthcare];);out tags center;"
curl -fsS -m 300 -A "osm-city-converter/0.1" https://overpass-api.de/api/interpreter \
  --data-urlencode "data=$QUERY" -o data/raw/pois.json.part
mv data/raw/pois.json.part data/raw/pois.json
