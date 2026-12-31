#!/bin/sh
# Baixa o Nordeste do OpenStreetMap (Geofabrik, cerca de 450 MB), recorta Fortaleza e
# grava em texto, uma linha por elemento, com as coordenadas dentro das vias.
# Baixa também o recorte do modelo de terreno GEDTM30 (OpenGeoHub, CC BY 4.0).
# Requer curl, osmium (pacote osmium-tool) e gdal_translate (pacote gdal). Ocupa cerca de 1,5 GB em data/cidade.
set -eu
cd "$(dirname "$0")/.."
mkdir -p data/cidade
cd data/cidade
curl -fsSL -A "osm-city-converter/0.1" -o nordeste.osm.pbf https://download.geofabrik.de/south-america/brazil/nordeste-latest.osm.pbf
osmium extract -O -s smart -S types=multipolygon,boundary -b -38.652,-3.908,-38.385,-3.678 -o rec.osm.pbf nordeste.osm.pbf
osmium add-locations-to-ways -O -n -o loc.osm.pbf rec.osm.pbf
osmium cat -O -f opl,add_metadata=false,locations_on_ways=true -o loc.opl loc.osm.pbf
rm nordeste.osm.pbf
GDAL_HTTP_USERAGENT="osm-city-converter/0.1" GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR \
  gdal_translate -q -of AAIGrid -projwin -38.67 -3.66 -38.37 -3.92 \
  /vsicurl/https://s3.opengeohub.org/global/dtm/v1.2/gedtm_rf_m_30m_s_20060101_20151231_go_epsg.4326.3855_v1.2.tif terreno.asc
