# Dirigir em Fortaleza

Direção pelas ruas reais de Fortaleza, no navegador: a cidade inteira, com 5.300 km de
ruas, 121 bairros e cerca de 990 mil volumes de prédios. O mapa chega em blocos de 500 m
conforme o carro anda.

![Carro na Avenida Beira Mar](docs/captura.png)

## Abrir

- No navegador: https://hhldiniz.github.io/fortaleza-drive/ (publicado pelo GitHub Actions
  a cada mudança na `main`).
- Nesta máquina: `python3 tools/serve.py web 4540` e http://127.0.0.1:4540. É um site
  estático, sem etapa de montagem.

## Regerar

    sh tools/fetch.sh                                        # baixa e recorta o OpenStreetMap
    python3 -I tools/convert.py data/cidade/loc.opl web      # converte, cerca de 3 minutos

Precisa de Python 3, curl e osmium. Outra cidade: mude o recorte em `fetch.sh`, `CITY` e
`ORIGIN` em `convert.py` e os pontos de partida em `web/places.js`.

## Como funciona

- `web/base.json.gz`: costa, bairros, grandes áreas verdes, avenidas e prédios altos,
  vistos de longe. Carrega uma vez.
- `web/tiles/I_J.json.gz`: um bloco de 500 m, com tudo o que aparece de perto.
- `web/world.js` escolhe os blocos em volta do carro (1.500 m; 900 m no celular),
  `web/worker.js` baixa e `web/tile.js` monta fora da página, e os que ficam para trás
  são soltos. Assim a memória não cresce com a cidade.
- Dirige-se até 150 m além do limite do município.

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
  de fachada conferidos em foto; as cores são aproximadas, a olho. Os demais, o que inclui
  quase toda a cidade fora do Centro e da orla, são genéricos, escolhidos pelo tipo do prédio (`set_styles` em `convert.py`): etiqueta do OSM quando
  existe, senão porte, bairro e avenida próxima.
- Catedral, Dragão do Mar e Ponte dos Ingleses são modelos aproximados
  (`web/landmarks.js`), feitos a partir de fotos do Wikimedia Commons.
- Rios e lagoas seguram o carro; as pontes ficam livres.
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

Depois de editar: `convert.py` e `python3 -I tools/creditos.py` (refaz `CREDITOS.md`).
Um terceiro argumento em `convert.py` (`data/ids.json`) grava o id de cada
volume, para achar prédios. As fotos não vão para o jogo.

Outras fontes medidas em dez/2026: Panoramax cobre 2,3% das ruas entre o Centro e o
Mucuripe e nada da orla; KartaView não respondeu. Mapillary exige conta.

## Teste

`python3 tests/drive.py URL`, com um Chrome em `--remote-debugging-port=9333`.

## Licenças

Código: MIT (`LICENSE`). Ela não cobre os dados do mapa nem os arquivos de terceiros abaixo.

Dados © colaboradores do OpenStreetMap (ODbL), incluindo edificações da Prefeitura
de Fortaleza; `web/base.json.gz` e `web/tiles/` são uma base derivada,
também sob a ODbL. Fotos de referência das fachadas: `CREDITOS.md`. Three.js (MIT) e
fonte Overpass (OFL) em `web/vendor/`.
