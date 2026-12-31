# Dirigir em Fortaleza

Protótipo de direção pelas ruas reais de Fortaleza, no navegador. Cobre do Centro
ao Mucuripe: Praia de Iracema, Meireles, Varjota e o norte da Aldeota.

![Carro na Avenida Beira Mar](docs/captura.png)

## Abrir

- No navegador: https://hhldiniz.github.io/fortaleza-drive/ (publicado pelo GitHub Actions
  a cada mudança na `main`).
- `python3 tools/bundle.py` gera `dist/fortaleza.html`, arquivo único que abre no
  navegador sem servidor.
- Para desenvolver: `python3 tools/serve.py web 4540`.

## Regerar

    sh tools/fetch.sh                                                # baixa do OpenStreetMap
    python3 -I tools/convert.py data/raw/osm.json data/raw/pois.json web/city.json.gz   # converte
    python3 tools/bundle.py                                          # gera dist/

Só precisa de Python 3 e curl. Outro bairro: mude `BBOX` em `fetch.sh`, `BOX` e
`ORIGIN` em `convert.py` e `PLACES` em `app.js`. A área dirigível termina 380 m
antes da área desenhada (`PLAY_INSET`).

## O que é dado e o que é estimativa

| Do mapa | Estimado |
|---|---|
| Traçado, nome e sentido das ruas | Largura: nº de faixas × 3,2 m, ou pelo tipo da via, limitada pela distância entre os prédios |
| Contorno, altura e nº de andares dos prédios | Cores, telhados e desenho das fachadas |
| Nome dos estabelecimentos e edifícios nos letreiros | Parede exata, tamanho e cor do letreiro (marcas conhecidas usam a cor da marca) |
| Faixas de pedestre, ciclovias, praças, praia, píeres | Largura das calçadas e posição das setas e linhas |
| Posição das árvores | Espécie: sem informação e a menos de 170 m do mar, vira coqueiro |

## Limitações

- Terreno plano: viadutos e túneis são desenhados no nível da rua.
- 162 prédios (orla, Rua dos Tabajaras, Dragão do Mar, Centro, igrejas) têm cor e tipo
  de fachada conferidos em foto; as cores são aproximadas, a olho. Os demais são genéricos,
  escolhidos pelo tipo do prédio (`set_styles` em `convert.py`): etiqueta do OSM quando
  existe (cerca de 2 mil prédios), senão porte, bairro e avenida próxima.
- Catedral, Dragão do Mar e Ponte dos Ingleses são modelos aproximados
  (`web/landmarks.js`), feitos a partir de fotos do Wikimedia Commons.
- Em vielas, paredes a menos de 1,1 m do eixo da rua não colidem.
- Sem trânsito, semáforos ou relevo.

## Fachadas conferidas em foto

`tools/fachadas.json` liga o id do OSM (prédio ou parte; a parte vence o prédio) a:

- `cor`, `terreo`, `telhado`: cores em hexadecimal; só `cor` é necessária.
- `estilo`: um nome de `NOMES` em `convert.py`. Os feitos para foto são `classico`, `grade`,
  `faixa`, `brise`, `armazem`, `pedra`, `ferro`, `deco`, `pele` (vidro na cor dada) e `liso`.
- `andares`: contados na foto. `torre: true`: mantém garagem e lojas no embasamento.
- `ponta`: `[tipo, altura em m, cor]`, com tipo `agulha`, `domo`, `duas_aguas` ou `cruz`.
- `foto`: arquivo do Wikimedia Commons usado como referência; página, autor e licença
  dele ficam em `tools/fotos.json`.

Depois de editar: `convert.py`, `python3 -I tools/creditos.py` (refaz `CREDITOS.md`) e
`bundle.py`. Um quarto argumento em `convert.py` (`data/ids.json`) grava o id de cada
volume, para achar prédios. As fotos não vão para o jogo.

Outras fontes medidas em dez/2026: Panoramax cobre 2,3% das ruas da área e nada da orla;
KartaView não respondeu. Mapillary exige conta (`tools/mapillary.py` está pronto, sem uso).

## Teste

`python3 tests/drive.py URL`, com um Chrome em `--remote-debugging-port=9333`.

## Licenças

Código: MIT (`LICENSE`). Ela não cobre os dados do mapa nem os arquivos de terceiros abaixo.

Dados © colaboradores do OpenStreetMap (ODbL), incluindo edificações da Prefeitura
de Fortaleza; `web/city.json.gz` é uma base derivada, também sob a
ODbL. Fotos de referência das fachadas: `CREDITOS.md`. Three.js (MIT) e fonte Overpass
(OFL) em `web/vendor/`.
