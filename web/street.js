// Placas, semáforos, pontos de ônibus e mobiliário da calçada. O worker monta a malha de cada bloco
// (buildStreet); a página desenha os rostos das placas num atlas e dá os materiais (streetMaterials).
import * as THREE from "./vendor/three.module.min.js";
import { Buf, lin } from "./util.js";
import { lit, night } from "./lamps.js";

// A ordem é a mesma de tools/ruas.py.
const [PARE, PREFERENCIA, VELOCIDADE, PROIBIDO, PEDESTRE, LOMBADA, ONIBUS, ABRIGO, RADAR, SEMAFORO, HIDRANTE, BANCO, LIXEIRA] = [...Array(13).keys()];
export const SIGNAL = SEMAFORO, SHELTER = ABRIGO, STOP = PARE, YIELD = PREFERENCIA, BUMP = LOMBADA;
const ESCOLA = 22, SIGNS = 13; // de 13 em diante: as placas de tools/sinais.py, na mesma ordem dos desenhos 16 a 25
const GRID = 6, WHITE = 0, FACE = { [PARE]: 1, [PREFERENCIA]: 2, [PROIBIDO]: 3, [PEDESTRE]: 4, [LOMBADA]: 5, [ONIBUS]: 6, [ABRIGO]: 6, [RADAR]: 7 };
const speedFace = (v) => 7 + Math.max(1, Math.min(8, Math.round(v / 10))); // células 8 a 15: 10 a 80 km/h

const K = { post: 0x9da1a3, back: 0x8b8f91, dark: 0x1d1f21, metal: 0x5f666a, blue: 0x2a5c9c, glass: 0xa9c4cc, wood: 0x8a6646, concrete: 0xb5b0a4, red: 0xb3261e, orange: 0xd9772b, face: 0xffffff };
for (const k in K) K[k] = lin(K[k]);
K.face = [255, 255, 255]; // branco puro marca o rosto da placa, que reflete à noite

class Kit { // peças retas num referencial local: f = para a frente, l = para a esquerda, h = altura
  constructor() {
    this.b = { p: new Buf(Float32Array), n: new Buf(Int8Array), c: new Buf(Uint8Array), t: new Buf(Float32Array) };
    this.s = { p: new Buf(Float32Array), g: new Buf(Float32Array), q: new Buf(Float32Array) }; // lentes dos semáforos
  }
  at(x, y, z, deg) { const a = deg * Math.PI / 180; Object.assign(this, { x, y, z, c: Math.cos(a), d: Math.sin(a) }); return this; }
  pt(f, l, h) { return [this.x + f * this.c - l * this.d, this.z + h, -(this.y + f * this.d + l * this.c)]; }
  quad(P, [nf, nl, nh], col, cell = WHITE) { // P: quatro cantos [f, l, h], anti-horário visto de fora, a partir do canto inferior esquerdo
    const { p, n, c, t } = this.b, N = [(nf * this.c - nl * this.d) * 127, nh * 127, -(nf * this.d + nl * this.c) * 127];
    const u = (cell % GRID) / GRID, v = 1 - (Math.floor(cell / GRID) + 1) / GRID, e = cell === WHITE ? .1 : .002, s = 1 / GRID;
    const T = [[u + e, v + e], [u + s - e, v + e], [u + s - e, v + s - e], [u + e, v + s - e]];
    for (const i of [0, 1, 2, 0, 2, 3]) { p.push(...this.pt(...P[i])); n.push(...N); c.push(...col); t.push(...T[i]); }
  }
  box(f0, f1, l0, l1, h0, h1, col, caps = true) {
    this.quad([[f1, l0, h0], [f1, l1, h0], [f1, l1, h1], [f1, l0, h1]], [1, 0, 0], col);
    this.quad([[f0, l1, h0], [f0, l0, h0], [f0, l0, h1], [f0, l1, h1]], [-1, 0, 0], col);
    this.quad([[f1, l1, h0], [f0, l1, h0], [f0, l1, h1], [f1, l1, h1]], [0, 1, 0], col);
    this.quad([[f0, l0, h0], [f1, l0, h0], [f1, l0, h1], [f0, l0, h1]], [0, -1, 0], col);
    if (!caps) return;
    this.quad([[f0, l0, h1], [f1, l0, h1], [f1, l1, h1], [f0, l1, h1]], [0, 0, 1], col);
    this.quad([[f0, l1, h0], [f1, l1, h0], [f1, l0, h0], [f0, l0, h0]], [0, 0, -1], col);
  }
  pole(h, r = .035, col = K.post) { this.box(-r, r, -r, r, -.3, h, col, false); }
  plate(cell, w, h, mid, f = -.05) { // virada para quem vem: a frente olha para trás do sentido do trânsito
    this.quad([[f, w / 2, mid - h / 2], [f, -w / 2, mid - h / 2], [f, -w / 2, mid + h / 2], [f, w / 2, mid + h / 2]], [-1, 0, 0], K.face, cell);
    this.quad([[f + .01, -w / 2, mid - h / 2], [f + .01, w / 2, mid - h / 2], [f + .01, w / 2, mid + h / 2], [f + .01, -w / 2, mid + h / 2]], [1, 0, 0], K.back, cell);
  }
  head(l, mid, phase, when) { // foco de três lentes: vermelha, amarela e verde
    this.box(-.14, .12, l - .17, l + .17, mid - .5, mid + .5, K.dark);
    for (let k = 0; k < 3; k++) {
      const h = mid + .32 - k * .32, r = .4, { p, g, q } = this.s; // o quadrado é maior que a lente: a sobra é o brilho
      const P = [[1, -1], [-1, -1], [-1, 1], [1, 1]];
      for (const i of [0, 1, 2, 0, 2, 3]) { p.push(...this.pt(-.17 - k * .002, l + P[i][0] * r, h + P[i][1] * r)); g.push(k, phase, when); q.push(...P[i]); }
    }
  }
}

export function buildStreet(city, ox, oy, H, wall) {
  const kit = new Kit(), solid = (f0, l0, f1, l1) => { const a = kit.pt(f0, l0, 0), b = kit.pt(f1, l1, 0); wall(a[0], -a[2], b[0], -b[2]); };
  for (const [kind, x10, y10, deg, extra] of city.posts || []) {
    const x = x10 / 10, y = y10 / 10;
    kit.at(x, y, H(x + ox, y + oy), deg);
    if (kind === PARE || kind === PREFERENCIA || kind === PROIBIDO) { kit.pole(2.75); kit.plate(FACE[kind], .8, .8, 2.45); }
    else if (kind === VELOCIDADE) { kit.pole(2.75); kit.plate(speedFace(extra), .8, .8, 2.45); }
    else if (kind === PEDESTRE || kind === LOMBADA) { kit.pole(2.8); kit.plate(FACE[kind], .95, .95, 2.4); }
    else if (kind >= SIGNS) { const s = kind === ESCOLA ? .95 : .7; kit.pole(2.75); kit.plate(kind + 3, s, s, 2.42); }
    else if (kind === ONIBUS) { kit.pole(2.8); kit.plate(FACE[kind], .55, .75, 2.4); }
    else if (kind === ABRIGO) {
      const s = extra ? -1 : 1, L = (a, b) => s > 0 ? [-b, -a] : [a, b]; // o fundo fica do lado oposto à rua
      for (const f of [-1.7, 1.7]) kit.box(f - .05, f + .05, ...L(.42, .52), -.3, 2.45, K.metal, false);
      kit.box(-2, 2, ...L(-.65, .7), 2.45, 2.56, K.blue);
      kit.box(-1.65, 1.65, ...L(.46, .49), .5, 2.1, K.glass);
      kit.box(-1.3, 1.3, ...L(.02, .4), .42, .48, K.wood);
      for (const f of [-1, 1]) kit.box(f - .04, f + .04, ...L(.16, .26), -.3, .42, K.metal, false);
      kit.at(x + kit.c * 2.3, y + kit.d * 2.3, kit.z, deg); kit.pole(2.8); kit.plate(FACE[kind], .55, .75, 2.4);
      kit.at(x, y, kit.z, deg);
      solid(-1.9, s * -.47, 1.9, s * -.47);
    } else if (kind === RADAR) {
      kit.pole(4.2, .07, K.metal); kit.box(-.25, .2, -.2, .2, 3.7, 4.1, K.concrete); kit.box(-.27, -.25, -.1, .1, 3.8, 4, K.dark); kit.plate(FACE[kind], .9, .9, 2.6, -.09);
    } else if (kind === SEMAFORO) {
      const arm = (extra >> 1) / 10, phase = extra & 1, when = (x + ox + y + oy) / 14; // onda verde: os cruzamentos abrem em sequência
      kit.pole(arm ? 5.9 : 3.6, .08, K.metal);
      if (arm) { kit.box(-.05, .05, 0, arm, 5.72, 5.84, K.metal); kit.head(arm - .1, 5.2, phase, when); }
      kit.head(0, arm ? 2.9 : 3.1, phase, when);
      solid(0, 0, 0, 0);
    } else if (kind === HIDRANTE) { kit.box(-.1, .1, -.1, .1, -.2, .6, K.red); kit.box(-.06, .06, -.2, .2, .36, .48, K.red); kit.box(-.07, .07, -.07, .07, .6, .7, K.red); }
    else if (kind === BANCO) {
      kit.box(-.85, .85, -.22, .22, .42, .48, K.wood);
      for (const f of [-.6, .6]) kit.box(f - .06, f + .06, -.2, .2, -.2, .42, K.concrete, false);
    } else if (kind === LIXEIRA) { kit.pole(1.05, .03, K.metal); kit.box(-.18, .18, -.2, -.02, .45, .95, K.orange); }
  }
  for (const [, , x10, y10] of city.corners || []) { const x = x10 / 10, y = y10 / 10; kit.at(x, y, H(x + ox, y + oy), 0).pole(3.3); }
  return kit;
}

// ------------------------------------------------------------------ página

function atlas() {
  const S = 256, g = document.createElement("canvas").getContext("2d");
  g.canvas.width = g.canvas.height = S * GRID;
  const RED = "#c01a22", YEL = "#f6bd16", BLK = "#161616";
  const cell = (k, draw) => { g.save(); g.translate((k % GRID + .5) * S, (Math.floor(k / GRID) + .5) * S); g.beginPath(); g.rect(-S / 2, -S / 2, S, S); g.clip(); draw(); g.restore(); };
  const poly = (n, r, turn, col) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + turn; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.fill(); };
  const disc = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); };
  const text = (s, size, y, col, max) => { g.fillStyle = col; g.font = `800 ${size}px Overpass, system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, 0, y, max); };
  const line = (w, col, ...P) => { g.strokeStyle = col; g.lineWidth = w; g.lineCap = g.lineJoin = "round"; g.beginPath(); for (const [x, y] of P) g.lineTo(x, y); g.stroke(); };
  cell(WHITE, () => { g.fillStyle = "#fff"; g.fillRect(-S / 2, -S / 2, S, S); });
  cell(1, () => { poly(8, 132, Math.PI / 8, "#fff"); poly(8, 122, Math.PI / 8, RED); text("PARE", 88, 8, "#fff", 200); });
  cell(2, () => { g.translate(0, -22); poly(3, 138, Math.PI / 2, RED); poly(3, 88, Math.PI / 2, "#fff"); });
  cell(3, () => { disc(124, RED); disc(96, "#fff"); line(20, BLK, [0, 62], [0, -48]); line(20, BLK, [-34, -18], [0, -56], [34, -18]); line(20, RED, [-66, -66], [66, 66]); });
  const warn = (draw) => { poly(4, 126, 0, BLK); poly(4, 116, 0, YEL); draw(); };
  cell(4, () => warn(() => { // pedestre na faixa
    g.fillStyle = BLK; g.beginPath(); g.arc(4, -56, 12, 0, 7); g.fill();
    line(18, BLK, [2, -34], [0, 2]); line(11, BLK, [0, 2], [-20, 40]); line(11, BLK, [0, 2], [20, 40]); line(9, BLK, [2, -28], [-24, -6]); line(9, BLK, [2, -28], [26, -8]);
    for (const x of [-44, -16, 12, 40]) { g.fillRect(x - 8, 50, 16, 14); }
  }));
  cell(5, () => warn(() => { line(12, BLK, [-74, 22], [74, 22]); g.fillStyle = BLK; g.beginPath(); g.moveTo(-52, 20); g.bezierCurveTo(-26, -42, 26, -42, 52, 20); g.fill(); }));
  cell(6, () => { // ponto de ônibus
    g.fillStyle = "#fff"; g.fillRect(-122, -122, 244, 244); g.fillStyle = "#17479e"; g.fillRect(-112, -112, 224, 224);
    g.fillStyle = "#fff"; g.beginPath(); g.roundRect(-66, -84, 132, 124, 16); g.fill(); g.fillRect(-52, 36, 26, 22); g.fillRect(26, 36, 26, 22);
    g.fillStyle = "#17479e"; g.fillRect(-52, -58, 104, 46); g.beginPath(); g.arc(-42, 16, 10, 0, 7); g.arc(42, 16, 10, 0, 7); g.fill();
    text("ÔNIBUS", 42, 86, "#fff", 200);
  });
  cell(7, () => { g.fillStyle = "#fff"; g.fillRect(-122, -76, 244, 152); g.strokeStyle = BLK; g.lineWidth = 6; g.strokeRect(-114, -68, 228, 136); text("FISCALIZAÇÃO", 40, -24, BLK, 208); text("ELETRÔNICA", 40, 28, BLK, 208); });
  for (let k = 1; k <= 8; k++) cell(7 + k, () => { disc(124, RED); disc(98, "#fff"); text(k * 10, 108, -4, BLK, 160); text("km/h", 34, 58, BLK); });
  // Regulamentação: fundo branco e orla vermelha; a tarja corta só as proibições.
  const rule = (k, draw, no) => cell(k, () => { disc(124, RED); disc(98, "#fff"); g.save(); draw(); g.restore(); if (no) line(18, RED, [-70, -70], [70, 70]); });
  const mirror = (draw) => () => { g.scale(-1, 1); draw(); };
  const turn = () => { line(20, BLK, [30, 60], [30, -18], [-44, -18]); line(20, BLK, [-14, -50], [-48, -18], [-14, 14]); };
  const ahead = () => { line(20, BLK, [0, 62], [0, -48]); line(20, BLK, [-34, -18], [0, -56], [34, -18]); };
  const aside = () => { line(20, BLK, [62, 0], [-48, 0]); line(20, BLK, [-18, -34], [-56, 0], [-18, 34]); };
  rule(16, turn, true); rule(17, mirror(turn), true);
  rule(18, () => { g.strokeStyle = BLK; g.lineWidth = 20; g.lineCap = "round"; g.beginPath(); g.moveTo(36, 60); g.lineTo(36, -16); g.arc(0, -16, 36, 0, Math.PI, true); g.lineTo(-36, 30); g.stroke(); line(20, BLK, [-62, 8], [-36, 38], [-10, 8]); }, true);
  rule(19, turn); rule(20, mirror(turn)); rule(21, ahead);
  rule(22, () => { for (let i = 0; i < 3; i++) { g.save(); g.rotate(i * Math.PI * 2 / 3); g.strokeStyle = BLK; g.lineWidth = 17; g.lineCap = "round"; g.beginPath(); g.arc(0, 0, 52, .5, 2, false); g.stroke(); line(17, BLK, [57, 48], [45, 26], [22, 38]); g.restore(); } });
  rule(23, aside); rule(24, mirror(aside));
  cell(25, () => warn(() => { // área escolar: duas crianças
    for (const [x, s] of [[-24, 1], [26, .84]]) {
      g.save(); g.translate(x, 48); g.scale(s, s); g.fillStyle = BLK; g.beginPath(); g.arc(2, -100, 13, 0, 7); g.fill();
      line(20, BLK, [0, -76], [0, -40]); line(12, BLK, [0, -38], [-15, 0]); line(12, BLK, [0, -38], [15, 0]); line(10, BLK, [0, -72], [-22, -46]); line(10, BLK, [0, -72], [22, -50]); g.restore();
    }
  }));
  const t = new THREE.CanvasTexture(g.canvas);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

export function streetMaterials() {
  const body = lit(new THREE.MeshLambertMaterial({ vertexColors: true, map: atlas(), alphaTest: .5 }), { glow: "diffuseColor.rgb * lampOn * .45" }); // placa reflete os faróis
  const time = { value: 0 };
  const lens = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { time, on: night.on },
    vertexShader: `attribute vec3 sig; attribute vec2 quad; varying vec3 vS; varying vec2 vQ; varying float vD;
      void main() { vS = sig; vQ = quad; vec4 p = modelViewMatrix * vec4(position, 1.); vD = -p.z; gl_Position = projectionMatrix * p; }`,
    // Ciclo de 44 s: verde 18, amarelo 3, e a outra via abre 1 s depois do vermelho.
    fragmentShader: `uniform float time, on; varying vec3 vS; varying vec2 vQ; varying float vD;
      void main() {
        float s = mod(time + floor(vS.y + .5) * 22. - vS.z, 44.), lit = s < 18. ? 2. : s < 21. ? 1. : 0., k = floor(vS.x + .5), r = length(vQ);
        vec3 c = k < .5 ? vec3(1., .05, .03) : k < 1.5 ? vec3(1., .52, .02) : vec3(.05, .95, .45);
        bool now = abs(lit - k) < .5;
        float disc = 1. - smoothstep(.27, .31, r), halo = now ? pow(max(0., 1. - r), 2.) * (.25 + .6 * on) : 0.;
        vec3 col = now ? c * (1. + .6 * disc) + disc * .12 : c * .07 + .01;
        gl_FragColor = vec4(col, max(disc, halo) * exp(-vD / 900.));
        #include <colorspace_fragment>
      }`,
  });
  return { body, lens, time };
}
