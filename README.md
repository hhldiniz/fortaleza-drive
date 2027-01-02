# Dirigir em Fortaleza

Direção pelas ruas reais de Fortaleza, no navegador: a cidade inteira, com 5.300 km de
ruas, 121 bairros e cerca de 990 mil volumes de prédios. O mapa chega em blocos de 500 m
conforme o carro anda. O terreno tem relevo, e viadutos, túneis, trincheiras e passarelas ficam
em seus níveis. As ruas têm placas, semáforos, canteiros e árvores. O mini mapa abre um GPS que guia até qualquer rua, bairro ou lugar. Há seis modelos de carro, em qualquer cor.

![Carro na Avenida Beira Mar](docs/captura.png)

## Abrir

- No navegador: https://hhldiniz.github.io/fortaleza-drive/ (publicado pelo GitHub Actions
  a cada mudança na `main`).
- Nesta máquina: `python3 tools/serve.py web 4540` e http://127.0.0.1:4540. É um site
  estático, sem etapa de montagem.

## Regerar

    sh tools/fetch.sh                                        # baixa e recorta o mapa e o terreno
    python3 tools/convert.py data/cidade web                 # converte, cerca de 4 minutos

Precisa de Python 3, curl, osmium e GDAL. Outra cidade: mude o recorte em `fetch.sh`, `CITY` e
`ORIGIN` em `convert.py` e os pontos de partida em `web/places.js`.

## Como funciona

- `web/base.json.gz`: costa, bairros, grandes áreas verdes, avenidas e prédios altos,
  vistos de longe. Carrega uma vez.
- `web/relief.bin.gz`: altitude do terreno, em grade de 25 m. Carrega uma vez.
- `web/tiles/I_J.json.gz`: um bloco de 500 m, com tudo o que aparece de perto.
- `web/world.js` escolhe os blocos em volta do carro (1.500 m; 900 m no celular),
  `web/worker.js` baixa e `web/tile.js` monta fora da página, e os que ficam para trás
  são soltos. Assim a memória não cresce com a cidade.
- O chão, as ruas e as calçadas são recortados pela mesma malha do terreno
  (`web/relief.js`), por isso ficam rentes a ele. O que sai do chão está em `web/decks.js`.
- `tools/relevo.py` calcula a altura das vias em pontes e túneis: garante o vão nos
  cruzamentos em desnível e desce em rampa até a próxima esquina.
  Onde um trecho elevado continua em outro, `convert.py` grava em cada um para onde vai o vizinho, e as duas pontas são cortadas na mesma linha.
- `tools/ruas.py` cuida dos detalhes das ruas: placas, semáforos, pintura no asfalto, canteiros e vegetação. As plantas das
  áreas verdes vão numa malha de 6,25 m com uma letra por célula; o sorteio da posição (`scatter`) é repetido em `web/tile.js`.
  As contas de geometria comuns aos conversores estão em `tools/geo.py`.
- `web/street.js` monta placas, semáforos, abrigos e mobiliário, e desenha os rostos das placas. Os semáforos seguem um ciclo de
  44 s, igual em toda a cidade, com atraso pela posição. O trânsito simulado para neles; o jogo não multa quem avança.
- `web/trees.js` traz os quatro tipos de planta (folhosa, palmeira, arbusto e mangue), cada um com menos detalhe conforme a distância.
- `web/rede.bin.gz`: a rede de ruas da cidade inteira (1 MB), com mãos, velocidades, conversões proibidas e cerca de 9.900 lugares com nome.
  Quem faz é `tools/rede.py`. Carrega uma vez, depois que o jogo abre.
- `web/guia.js` lê essa rede (`web/rede.js`) fora da página e calcula as rotas, com A* sobre os trechos: o carro respeita mãos e conversões proibidas; a pé, não.
- `web/mapa.js` pinta o mini mapa e o mapa grande. `web/gps.js` cuida da busca, da escolha do destino e do guia: escreve as manobras,
  acompanha a posição e recalcula quando se sai da rota, troca de lugar ou troca de transporte.
- O carro tem altitude: só bate no que está no nível dele, e anda por cima ou por baixo.
- `web/models.js` desenha os seis carros (hatch, sedã, SUV, picape, besouro e bugue) e traz as cores prontas.
  Para criar outro, escreva uma função que devolva as medidas dele e a acrescente a `MODELS`.
  Ele também precisa de um motor em `VOICES`, em `web/sound.js`, e de laços em `web/sons/`. Entre-eixos, rodas e comprimento valem na direção e nas batidas; motor e freios são iguais em todos.
  A escolha fica guardada no navegador.
- `web/person.js` desenha quem anda a pé, homem ou mulher, com pernas e braços articulados. O passo segue a distância andada,
  então os pés não deslizam. A pessoa usa o mesmo estado do carro (`car`, em `web/app.js`); `body` diz qual dos dois está em uso.
- As configurações (botão na tela, V ou Esc) reúnem transporte, carro, personagem, cores, câmera, som e trânsito.
- `web/car.js` monta o modelo escolhido. Os vidros refletem a cidade em volta, redesenhada em baixa resolução
  uma face por quadro. Os faróis ficam acesos e ganham força nos túneis; as lanternas mostram freio e ré.
- `web/sound.js` faz o som do carro com gravações livres de carros de verdade: um hatch, um sedã, um V6 no SUV, um
  diesel turbo na picape e motores a ar no besouro e no bugue. Cada uma vira de quatro a cinco laços de giro constante, que
  se misturam conforme o giro. `VOICES` traz marcha lenta, marchas e abafador de cada carro; as marchas existem só para o som.
  Os passos de quem anda a pé também são gravados. Vento e asfalto são ruído filtrado. O navegador libera o áudio no primeiro toque ou tecla; N desliga.
- `tools/sons.py` corta esses laços (`web/sons/`) a partir das gravações listadas em `FONTES`, que não ficam no repositório,
  e escreve os créditos em `web/sons/creditos.html`. As licenças são CC BY 3.0 e CC0.
- `web/sky.js` calcula a posição do sol pela hora de Fortaleza e ajusta céu, sombras e luzes.
  Para ver outra hora, abra com `?hora=19:30`.
- `web/lamps.js` acende os postes quando o sol se põe. São uns 124 mil, então a luz no chão vem
  de uma textura com as manchas dos postes em volta do carro, não de luzes de verdade.
- Dirige-se até 150 m além do limite do município.

## O que é dado e o que é estimativa

| Do mapa | Estimado |
|---|---|
| Traçado, nome e sentido das ruas | Largura: nº de faixas × 3,2 m, ou pelo tipo da via, limitada pela distância entre os prédios |
| Contorno, altura e nº de andares dos prédios | Cores, telhados e desenho das fachadas |
| Nome dos estabelecimentos e edifícios nos letreiros | Parede exata, tamanho e cor do letreiro (marcas conhecidas usam a cor da marca) |
| Faixas de pedestre, ciclovias, praças, praia, píeres | Largura das calçadas e posição das setas e linhas |
| Altitude do terreno, a cada 30 m | Nivelamento das avenidas: o perfil lateral das ruas é alisado |
| Quais vias são ponte ou túnel, e qual passa por cima | Altura dos viadutos e fundura dos túneis (vão de 6 m), rampas, pilares e muretas |
| Postes de luz e de rede que o mapa tem | Os demais postes (a grande maioria), a cada 30 a 35 m, e a cor da luz |
| Hora e posição do sol | Cores do céu, janelas acesas e lua (posição e fase não são as reais) |
| Semáforos, limites de velocidade, radares, lombadas, pontos de ônibus, bancos e hidrantes | De que lado da rua fica cada poste, o tempo dos semáforos, abrigo nos pontos das avenidas sem essa informação |
| Parte das placas PARE e todas as "Dê a preferência" | PARE onde uma rua local chega a uma coletora ou avenida; "sentido proibido" no fim das ruas de mão única; placas de travessia e de lombada |
| Nome das ruas nas placas de esquina | Em qual das esquinas a placa fica |
| Mãos, conversões proibidas, rotatórias e nomes que o GPS usa | Tempo de viagem: velocidade pelo limite da via ou, sem ele, pelo tipo; rotatórias sem etiqueta, reconhecidas pela forma |
| Piso das ruas: asfalto, calçamento, terra ou concreto | Remendos e tampas de bueiro |
| Limites de parques, matas, mangues, campos e gramados | As árvores e arbustos dentro deles, pela densidade de cada tipo; onde o mapa traz as árvores, só elas aparecem |
| As duas pistas de cada avenida | O canteiro entre elas, deduzido do vão, com uma árvore a cada 10 m e arbustos |
| Posição das demais árvores | Espécie: sem informação e a menos de 170 m do mar, vira coqueiro |

## Limitações

- O terreno vem de satélite, com malha de 30 m: barrancos, degraus e taludes estreitos somem.
  As alturas dos viadutos são calculadas, não medidas.
- 155 prédios (orla, Rua dos Tabajaras, Dragão do Mar, Centro, igrejas) têm cor e tipo
  de fachada conferidos em foto; as cores são aproximadas, a olho. Os demais, o que inclui
  quase toda a cidade fora do Centro e da orla, são genéricos, escolhidos pelo tipo do prédio (`set_styles` em `convert.py`): etiqueta do OSM quando
  existe, senão porte, bairro e avenida próxima.
- Catedral, Dragão do Mar e Ponte dos Ingleses são modelos aproximados
  (`web/landmarks.js`), feitos a partir de fotos do Wikimedia Commons.
- A Arena Castelão usa os contornos do mapa (estádio, esplanada e gramado, em `base.json.gz`), mas alturas, número de mastros,
  fachada e arquibancada foram estimados em fotos. A esplanada é só cenário: o carro não sobe nela.
- O Centro de Eventos do Ceará também parte dos contornos do mapa, com alturas, dobras da fachada e cores estimadas em fotos. Elas só
  mostram o lado oeste: o leste é cópia dele, porque o contorno é igual a si mesmo virado meia-volta.
- Outros dez prédios têm modelo próprio em `web/sites.js`, e oito igrejas em `web/churches.js`; o que é medido e o que é
  estimado está em [Hand-modelled buildings](#hand-modelled-buildings) (em inglês).
- A casa da Rua Medelim, 3185, também tem modelo próprio, feito de uma foto noturna: a cor é aproximada, e o que a foto não mostra
  ficou liso. O lugar foi deduzido dos números vizinhos. O calçamento vale para o trecho da rua em frente, que o mapa não informa.
- Rios e lagoas seguram o carro; as pontes ficam livres.
- Em vielas, paredes a menos de 1,1 m do eixo da rua não colidem.
- O GPS conhece as conversões proibidas que estão no mapa; outras podem faltar. Ele não fala: as instruções só aparecem escritas.
- O trânsito vem desligado e é estimado: ver [Simulated traffic and road signs](#simulated-traffic-and-road-signs) (em inglês). Nada obriga o jogador a parar no sinal.

## Buildings and streets that overlap

In OpenStreetMap, streets and footprints come from different sources and sometimes cross. `tools/recorte.py` cuts every
building that reaches the asphalt of a ground-level public street, leaving a 0.4 m gap. Overlaps under 5 cm are ignored,
because published coordinates are rounded to 10 cm. The asphalt is measured as the game draws it, with mitred bends and
round ends. A building that would lose more than half of its area is dropped. This makes the street drivable; the real
wall or the real street may be somewhere else. A dead end whose round tip would reach a building is not a reason to cut
it: that street ends in a straight line instead (bits 3 and 4 of the fifth field of a road in the tiles, set by
`blocked`). Three cases are treated differently:

- **Service roads** (car parks, private accesses) do not cut anything, because many of them really run through a building.
  Cars can pass through the walls of a building crossed by one.
- **Open roofs** (petrol stations, canopies) are only cut when they cover more than 50 m² of asphalt.
- **Gatehouses** mapped with `tunnel=building_passage` or `covered=yes` keep their shape and are drawn as a roof on pillars.

## Simulated traffic and road signs

Traffic is off by default. Turn it on in the settings or with T; the browser remembers the choice.

- `web/transito.js` is the simulation. Cars follow the street network (`web/rede.js`) lane by lane, within 270 m of the
  player. They know the traffic lights, signs and speed bumps because each tile lists them in `rules`.
- **Rules they follow:** red and yellow lights, a full stop at PARE, yielding, priority inside roundabouts, one-way streets,
  banned turns, speed limits, speed bumps and turn signals. Without signs, the larger road goes first, then whoever comes
  from the right. Right turns leave from the right lane and left turns from the left lane.
- **Junctions:** a car asks for its path through the junction before entering. It waits if the path crosses one in use, if
  someone with priority is about to arrive, or if there is no room on the other side. This avoids crashes and gridlock.
- **The player** is an obstacle like any other. Cars brake, wait, and after a few seconds drive around a parked player if
  the street is wide enough. Hitting a car stops both.
- `web/frota.js` draws the vehicles with instancing: the player's car models, plus a bus, a motorcycle and a truck. Cars far
  away use a simpler shape. At most 60 vehicles exist at a time, or 26 on phones.
- `tools/sinais.py` adds signs from data that is already published: banned and mandatory turns, roundabouts, one-way
  arrows and school areas. `convert.py` runs it, and it can also run alone (`python3 tools/sinais.py web`) without the map
  extract. Running it again replaces its own signs.

| From the map | Estimated |
|---|---|
| Traffic light locations, one-way streets, banned turns, roundabouts, schools | The exact spot of each pole, and which corners have a one-way arrow |
| Speed limits, where the map has them | Traffic volume by road type and hour, vehicle mix, and speed on streets without a limit |
| Part of the PARE signs and speed bumps | Light timing: 18 s green and 3 s yellow everywhere, so real cycles differ |

Two-way streets narrower than 5.2 m get no traffic, because two cars cannot pass each other there. Buses follow no real
route and do not stop at bus stops. There are no pedestrians, and vehicles other than the player's make no sound.

## Hand-modelled buildings

`web/sites.js` holds ten buildings modelled by hand, and `web/churches.js` eight churches. Footprints come from
OpenStreetMap; heights, proportions, colours and ornaments were judged by eye from Wikimedia Commons photos (listed in
`CREDITOS.md`, not shipped with the game). Parts that no photo shows are plain or repeat the visible side.

| Building | Group name | Photos from | Worth knowing |
|---|---|---|---|
| Pinto Martins Airport, terminal | `aeroporto` | 2006–2025 | The departures hall sits about 6 m higher than in the photos, because the game's terrain and ramp are higher there. Service roads run underneath, so only the core of the terminal blocks the car |
| Presidente Vargas Stadium | `pv` | 2007–2014 | Shown as in 2013–14; later changes are missing |
| João Thomé Bus Terminal | `rodoviaria` | 2023 and older | Cars can drive under the concrete shells; only the hall is solid |
| João Felipe Station | `estacao` | 2022–2023 | |
| Mercado Central | `mercado` | 2018–2025 | The mural is an abstraction of the 2018 one, not a copy |
| Abolição Palace and Castelo Branco Mausoleum | `abolicao` | 2020–2024 | The state coat of arms is simplified |
| Náutico Atlético Cearense | `nautico` | 2022–2025 | The courtyard side is guesswork |
| José de Alencar Theatre | `teatro` | 2015–2025 | Includes the iron-and-glass inner façade; the annex next door stays generic |
| Museum of Image and Sound (MIS) | `mis` | 2023 | New annex and the Fausto Cabral house |
| Old Mucuripe Lighthouse | `farol` | 2006, 2016 | Painted as in 2006, before it fell into disrepair |
| Pequeno Grande Church | `pequeno` | 2007–2025 | The chancel end is guesswork |
| Christ the King Church | `cristorei` | 2025 | Only the front is known from photos |
| Carmo Church | `carmo` | 2015–2025 | Transept and chancel follow the footprint; their look is guesswork |
| Bom Jesus dos Aflitos Church, Parangaba | `bomjesus` | 2007–2025 | Painted in yellow, as in the recent photos; it was once blue |
| Our Lady of the Conception, Messejana | `messejana` | 2025 | Includes the yellow jubilee banners; the long sides are guesswork |
| Our Lady of the Navigators | `navegantes` | 2012 | |
| Sacred Heart Sanctuary | `coracao` | 2015–2025 | The dome was sized from a single side view; transept and chancel are guesswork |
| São Vicente de Paulo Church | `saovicente` | 2015–2025 | Only the front is known from photos |

To add one: list its OSM ids in `MODELOS` (`tools/convert.py`), which drops the generic volume and sends the outline to
`base.json.gz` under `sites`; write a function in `web/sites.js` (or `web/churches.js`) that returns a named group; add
its photos to `marcos` in `tools/fachadas.json`; and give it a row in `SITES` in `tests/drive.py`. Shared shapes live in
`web/pieces.js`.

## Fachadas conferidas em foto

`tools/fachadas.json` liga o id do OSM (prédio ou parte; a parte vence o prédio) a:

- `cor`, `terreo`, `telhado`: cores em hexadecimal; só `cor` é necessária.
- `estilo`: um nome de `NOMES` em `convert.py`. Os feitos para foto são `classico`, `grade`,
  `faixa`, `brise`, `armazem`, `pedra`, `ferro`, `deco`, `pele` (vidro na cor dada) e `liso`.
- `altura`: height in metres of the tallest volume, judged from the photo; only where OSM has no height or an outdated one.
  On a building part, `altura` and `andares` describe that part alone.
- `andares`: contados na foto. `torre: true`: mantém garagem e lojas no embasamento.
- `ponta`: `[tipo, altura em m, cor]`, com tipo `agulha`, `domo`, `duas_aguas`, `cruz` ou `quatro_aguas`.
- `foto`: arquivo do Wikimedia Commons usado como referência; página, autor e licença
  dele ficam em `tools/fotos.json`.

`torres` in the same file lists volumes missing from OSM, mostly bell towers: `em` `[lat, lon]`, `lado` `[width, depth]`
in metres, `giro` in degrees, `altura`, `andares` and the fields above. `lados` makes a round one with that many sides.

Warehouses, wholesalers and malls of 1,500 m² or more without a height in OSM get 7.5 m, or 10 m from 5,000 m² up
(`lift_large` in `convert.py`), instead of the 3.5 m given to houses. Schools, ruins and building sites keep 3.5 m.

Depois de editar: `convert.py` e `python3 -I tools/creditos.py` (refaz `CREDITOS.md`).
Um terceiro argumento em `convert.py` (`data/ids.json`) grava o id de cada
volume, para achar prédios. As fotos não vão para o jogo.

Outras fontes medidas em dez/2026: Panoramax cobre 2,3% das ruas entre o Centro e o
Mucuripe e nada da orla; KartaView não respondeu. Mapillary exige conta.

## Teste

`python3 tests/drive.py URL`, com um Chrome em `--remote-debugging-port=9333`.

The game advances at most 0.1 s per frame, so below 10 frames per second it runs in slow motion. The suite therefore
waits in game time (`wait`), not in wall-clock time, and gives the same results on a slow machine; it only takes longer.
The four frame-rate checks need a graphics card. With a software renderer such as SwiftShader they are printed as `fora`
(left out) instead of passing or failing.

To compare building heights with a photo, add the terrain altitude under each building: it rises about 20 m within a few
blocks of the Meireles seafront.

## Licenças

Código: MIT (`LICENSE`). Ela não cobre os dados do mapa nem os arquivos de terceiros abaixo.

Dados © colaboradores do OpenStreetMap (ODbL), incluindo edificações da Prefeitura
de Fortaleza; `web/base.json.gz`, `web/rede.bin.gz` e `web/tiles/` são uma base derivada,
também sob a ODbL. Relevo (`web/relief.bin.gz` e alturas das vias): adaptado do
[GEDTM30 v1.2](https://zenodo.org/records/18887460), OpenGeoHub, CC BY 4.0. Fotos de referência das fachadas: `CREDITOS.md`. Three.js (MIT) e
fonte Overpass (OFL) em `web/vendor/`.
