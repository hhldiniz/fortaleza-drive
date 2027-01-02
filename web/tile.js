// Monta um bloco da cidade: do JSON do mapa para vetores prontos para a GPU e para
// a física. Roda no worker; coordenadas em metros a partir do canto sudoeste do bloco.
import * as THREE from "./vendor/three.module.min.js";
import { Buf, eachSeg, inRing, indexSegs, lin, merge, onSeg, unpack } from "./util.js";
import { BLANK, CANOPY, PAVILION, RIBBON, layer, toLayer } from "./facades.js";
import { caps, pavilion } from "./landmarks.js";
import { H, drape, reliefBox } from "./relief.js";
import { CUT, Solid, buildDeck, onDeck, unpackDeck } from "./decks.js";
import { BUMP, SIGNAL, STOP, YIELD, buildStreet } from "./street.js";

export const WALL = 0, SOFT = 1, TREE = 2, SEA = 3, LIMIT = 4, LAKE = 5, RAIL = 6, PILLAR = 7; // tipos de obstáculo
export const LAYERS = 11; // camadas do chão, de baixo para cima

const ringArea = (r) => THREE.ShapeUtils.area(r);

function pack(b) { // Buf -> vetores do tamanho certo, com a esfera que envolve tudo
  if (!b.p.length) return null;
  const o = {};
  for (const k in b) o[k] = b[k].done();
  const m = [Infinity, Infinity, Infinity], M = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < o.p.length; i++) { const v = o.p[i], k = i % 3; if (v < m[k]) m[k] = v; if (v > M[k]) M[k] = v; }
  o.ball = [(m[0] + M[0]) / 2, (m[1] + M[1]) / 2, (m[2] + M[2]) / 2, Math.hypot(M[0] - m[0], M[1] - m[1], M[2] - m[2]) / 2];
  return o;
}

// ------------------------------------------------------------------ chão
// Tudo o que fica no chão é recortado pelos triângulos do terreno, então assenta exato
// nele. O terreno grava profundidade; as camadas de cima só testam, e a ordem entre elas é
// a ordem de desenho. Isso elimina o z-fighting. Cada camada é desenhada em todos os blocos antes
// da seguinte; o que uma rua deve cobrir na esquina, mesmo vindo do bloco vizinho, fica numa camada abaixo dela.

const STEP = 25, unit = (v) => Math.max(-127, Math.min(127, v * 127));

export function triangles(rings) {
  const tris = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1)), all = rings.flat(); // nesta ordem: ele pode tirar pontos
  return tris.map((t) => t.map((i) => all[i]));
}

export class Flat { // ox, oy: canto do bloco; coarse: usa um a cada tantos nós do relevo; box: limite
  constructor(ox = 0, oy = 0, coarse = 1, box = null) {
    this.p = new Buf(Float32Array); this.n = new Buf(Int8Array); this.c = new Buf(Uint8Array);
    this.ox = ox; this.oy = oy; this.m = coarse; this.box = box;
  }
  put(X, Y, col) {
    const s = STEP * this.m, gx = (H(X + s, Y) - H(X - s, Y)) / (2 * s), gy = (H(X, Y + s) - H(X, Y - s)) / (2 * s), l = Math.hypot(gx, gy, 1);
    this.p.push(X - this.ox, H(X, Y, this.m), this.oy - Y); this.n.push(unit(-gx / l), unit(1 / l), unit(gy / l)); this.c.push(col[0], col[1], col[2]);
  }
  tri(a, b, c, col) {
    // Triângulo sempre voltado para cima (anti-horário em leste/norte).
    const s = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(s) < 1e-5) return;
    if (s < 0) [b, c] = [c, b];
    const { ox, oy } = this;
    drape([a.x + ox, a.y + oy, b.x + ox, b.y + oy, c.x + ox, c.y + oy], (P) => {
      for (let i = 4; i < P.length; i += 2) {
        if (Math.abs((P[i - 2] - P[0]) * (P[i + 1] - P[1]) - (P[i] - P[0]) * (P[i - 1] - P[1])) < 1e-5) continue;
        this.put(P[0], P[1], col); this.put(P[i - 2], P[i - 1], col); this.put(P[i], P[i + 1], col);
      }
    }, this.m, this.box);
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  poly(rings, col) {
    for (const t of triangles(rings)) this.tri(...t, col);
  }
  disc(p, r, col) {
    const n = r > 3 ? 14 : 8;
    let last = { x: p.x + r, y: p.y };
    for (let i = 1; i <= n; i++) {
      const t = i / n * Math.PI * 2, q = { x: p.x + Math.cos(t) * r, y: p.y + Math.sin(t) * r };
      this.tri(p, last, q, col); last = q;
    }
  }
  ribbon(pts, w, col, caps) {
    const h = w / 2, L = [], R = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], p = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
      let ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y;
      const ul = Math.hypot(ux, uy), vl = Math.hypot(vx, vy);
      if (ul) { ux /= ul; uy /= ul; } else { ux = vx / vl; uy = vy / vl; }
      if (vl) { vx /= vl; vy /= vl; } else { vx = ux; vy = uy; }
      let nx = -(uy + vy), ny = ux + vx;
      const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const k = h / Math.max(0.5, nx * -uy + ny * ux);
      L.push({ x: p.x + nx * k, y: p.y + ny * k }); R.push({ x: p.x - nx * k, y: p.y - ny * k });
    }
    for (let i = 1; i < pts.length; i++) this.quad(L[i - 1], R[i - 1], R[i], L[i], col);
    if (caps & 1) this.disc(pts[0], h, col);
    if (caps & 2) this.disc(pts[pts.length - 1], h, col); // caps: pontas redondas, 1 no começo e 2 no fim
  }
  dashes(pts, w, col, on, off) {
    let left = on, draw = true;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = Math.hypot(b.x - a.x, b.y - a.y);
      const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      for (let s = 0; s < d;) {
        const e = Math.min(d, s + left);
        if (draw) this.ribbon([{ x: a.x + ux * s, y: a.y + uy * s }, { x: a.x + ux * e, y: a.y + uy * e }], w, col);
        left -= e - s; s = e;
        if (left < 1e-6) { draw = !draw; left = draw ? on : off; }
      }
    }
  }
}

export const C = {
  sea: lin(0x2f9d94), foam: lin(0xd9efe6), land: lin(0xcfc7b4), walk: lin(0xb9b4a8), path: lin(0xd3cab8),
  rail: lin(0x8b8178), cycle: lin(0xb5523c), service: lin(0x77757a), road: lin(0x4b4c52), white: lin(0xf1f0ea), yellow: lin(0xf0b32a),
  kerb: lin(0xd8d4c8), bed: lin(0x7d9e55), patch: lin(0x404147), iron: lin(0x34353a), brick: lin(0x9c5a44),
};
const SURFACE = [C.road, lin(0x85796d), lin(0xa98c66), lin(0x8b8a86)]; // asfalto, calçamento, terra e concreto
// Mesma ordem de ORDER, em tools/convert.py: areia, campo, verde, mata, mangue, piso, quadra, água, piscina, pedra, píer e canteiro.
export const AREA = [0xe9d6a6, 0xa3a865, 0x86a660, 0x64854a, 0x6b7350, 0xd5ccb9, 0x5f9a76, 0x3b8f94, 0x4cc3da, 0x8d8474, 0xa89a86, 0x7d9e55].map(lin);
const PIER = 10, LAWN = 11;

let sheet = null; // costa e grandes áreas da cidade, já em triângulos

export function setBase(base) {
  const coast = unpack(base.coast), BIG = 40000, V = (x, y) => new THREE.Vector2(x, y);
  const e = coast[0], w = coast[coast.length - 1]; // a costa segue para sudeste de um lado e para noroeste do outro
  const land = [...coast, V(-BIG, w.y + 9000), V(-BIG, -BIG), V(BIG, -BIG), V(BIG, e.y - 20000)];
  const big = base.areas.map(([k, rings]) => triangles(rings.map(unpack)).map((t) => ({
    t, k, x0: Math.min(t[0].x, t[1].x, t[2].x), x1: Math.max(t[0].x, t[1].x, t[2].x), y0: Math.min(t[0].y, t[1].y, t[2].y), y1: Math.max(t[0].y, t[1].y, t[2].y),
  }))).flat();
  sheet = { coast, land, tris: triangles([land]), big, roads: base.roads };
}

// Terra, espuma e áreas grandes dentro de um retângulo.
function landIn(f, [x0, y0, x1, y1]) {
  const near = [];
  let run = null;
  for (let i = 1; i < sheet.coast.length; i++) {
    const a = sheet.coast[i - 1], b = sheet.coast[i];
    if (Math.max(a.x, b.x) > x0 - 20 && Math.min(a.x, b.x) < x1 + 20 && Math.max(a.y, b.y) > y0 - 20 && Math.min(a.y, b.y) < y1 + 20) {
      if (run) run.push(b); else near.push(run = [a, b]);
    } else run = null;
  }
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => new THREE.Vector2(x, y));
  if (near.length) for (const t of sheet.tris) f.tri(...t, C.land);
  else if (inRing((x0 + x1) / 2, (y0 + y1) / 2, sheet.land)) f.quad(...corners, C.land);
  return near;
}

export function backdrop() { // a cidade vista de longe: relevo grosso, grandes áreas e avenidas
  const box = reliefBox(), f = new Flat(0, 0, 8, box), groups = [];
  const layer = (k, draw) => { const at = f.p.length / 3; draw(); groups.push([at, f.p.length / 3 - at, k]); };
  layer(0, () => { for (const t of sheet.tris) f.tri(...t, C.land); });
  layer(1, () => {
    f.ribbon(sheet.coast, 9, C.foam);
    for (const { t, k } of sheet.big) f.tri(...t, AREA[k]);
    for (const [w10, p] of sheet.roads) f.ribbon(unpack(p), w10 / 10, C.road);
  });
  return { ...pack({ p: f.p, n: f.n, c: f.c }), groups };
}

function ground(city, roads, ox, oy, size) {
  const box = [ox, oy, ox + size, oy + size], own = new Flat(0, 0, 1, box); // só dentro do bloco
  const f = new Flat(ox, oy), areas = city.areas || [], paths = (city.paths || []).map(([k, w, p]) => [k, w / 10, unpack(p)]), groups = [];
  const strip = (kind, col, k = 1) => { for (const [q, w, p] of paths) if (q === kind && p.length > 1) f.ribbon(p, w * k, col); };
  const flat = roads.filter((r) => !r.deck);
  const wide = (draw) => { own.p = f.p; own.n = f.n; own.c = f.c; const n = f.p.length; draw(own); for (let i = n; i < f.p.length; i += 3) { f.p.a[i] -= ox; f.p.a[i + 2] += oy; } };
  let coast;
  const DRAW = [
    () => wide((g) => { coast = landIn(g, box); }),
    () => {
      wide((g) => {
        for (const c of coast) g.ribbon(c, 9, C.foam);
        for (const a of sheet.big) if (a.x1 > box[0] && a.x0 < box[2] && a.y1 > box[1] && a.y0 < box[3]) g.tri(...a.t, AREA[a.k]);
      });
      for (const [k, rings] of areas) if (k < PIER) f.poly(rings.map(unpack), AREA[k]);
    },
    () => { for (const r of flat) if (r.walk > 0.3) f.ribbon(r.p, r.w + 2 * r.walk, C.walk, r.caps); },
    () => { // canteiros: gramados pequenos do mapa e o vão entre as pistas, com meio-fio
      for (const [k, rings] of areas) if (k === LAWN) f.poly(rings.map(unpack), AREA[k]);
      for (const [green, ring] of city.beds || []) {
        const p = unpack(ring);
        if (p.length < 3) continue;
        f.poly([p], green ? C.bed : C.walk); f.ribbon([...p, p[0]], .28, C.kerb);
      }
    },
    () => strip(0, C.path),
    () => strip(1, C.cycle),
    () => { for (const [k, rings] of areas) if (k === PIER) f.poly(rings.map(unpack), AREA[k]); strip(2, AREA[PIER]); strip(4, C.rail); },
    () => { for (const r of flat) if (r.prio && r.walk > .3 && r.surf !== DIRT) f.ribbon(r.p, r.w + .34, C.kerb, r.caps); }, // meio-fio: as pistas o cobrem nas esquinas
    () => { strip(3, C.service); for (const r of flat) if (!r.prio) f.ribbon(r.p, r.w, C.service, r.caps); },
    () => {
      for (const r of flat) if (r.prio) f.ribbon(r.p, r.w, SURFACE[r.surf], r.caps);
      wear(f, flat);
    },
    () => marks(f, city, false),
  ];
  DRAW.forEach((draw, k) => { const at = f.p.length / 3; draw(); if (f.p.length / 3 > at) groups.push([at, f.p.length / 3 - at, k]); });
  const m = pack({ p: f.p, n: f.n, c: f.c });
  return m && { ...m, groups };
}

const DIRT = 2;

// Remendos e tampas de bueiro: o lugar sai da posição da rua, então é sempre o mesmo.
function wear(f, roads) {
  for (const r of roads) {
    if (!r.prio || r.surf) continue;
    let s = 0, next = 9 + (Math.abs(r.p[0].x * 7 + r.p[0].y * 13) % 30);
    for (let i = 1; i < r.p.length; i++) {
      const a = r.p[i - 1], b = r.p[i], d = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      for (; next < s + d - 3; next += 17 + (next * 37.7) % 31) {
        if (next < s + 3) continue;
        const o = ((next * 5.3) % 1 - .5) * (r.w - 1.6), x = a.x + ux * (next - s) - uy * o, y = a.y + uy * (next - s) + ux * o, kind = Math.floor(next * 3.1) % 3;
        if (kind) f.disc({ x, y }, .34, C.iron);
        else { const l = 1 + (next * 1.7) % 1.6; f.ribbon([{ x: x - ux * l, y: y - uy * l }, { x: x + ux * l, y: y + uy * l }], .9, C.patch); }
      }
      s += d;
    }
  }
}

const P5 = [[0, 0, .22, 1], [.22, .86, 1, 1], [.22, .42, 1, .56], [.78, .56, 1, .86]], A5 = [[0, 0, .22, 1], [.78, 0, 1, 1], [.22, .86, .78, 1], [.22, .38, .78, .52]];
const WORD = [P5, A5, [...P5, [.62, 0, .86, .42]], [[0, 0, .22, 1], [.22, .86, 1, 1], [.22, .43, .85, .57], [.22, 0, 1, .14]]]; // PARE: barras [x0, y0, x1, y1]

function paints(f, list) { // linha de retenção, PARE, ondulação e travessia elevada
  for (const [kind, x, y, deg, w10] of list) {
    const t = deg * Math.PI / 180, c = Math.cos(t), n = Math.sin(t), w = w10 / 10;
    const P = (a, b) => ({ x: x / 10 + a * c - b * n, y: y / 10 + a * n + b * c }); // a: para a frente; b: para a esquerda
    const bar = (a0, a1, b0, b1, col) => f.quad(P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1), col);
    if (kind === 0) bar(-.2, .2, -w / 2 + .15, w / 2 - .15, C.white);
    else if (kind === 1) {
      const W = Math.min(2.7, w - .7), L = W / 4;
      WORD.forEach((letter, k) => { for (const [x0, y0, x1, y1] of letter) bar(y0 * 1.7 - 1.7, y1 * 1.7 - 1.7, W / 2 - (k + x0 * .76) * L, W / 2 - (k + x1 * .76) * L, C.white); });
    } else {
      const h = kind === 2 ? .8 : 2.4, m = w / 2 - .1;
      if (kind === 3) bar(-h, h, -m, m, C.brick);
      for (const a of kind === 2 ? [0] : [-h - .45, h + .45]) {
        bar(a - (kind === 2 ? h : .45), a + (kind === 2 ? h : .45), -m, m, C.iron);
        const u = kind === 2 ? h : .45;
        for (let b = -m; b < m - .9; b += 1.1) f.quad(P(a - u, b), P(a + u, b + .45), P(a + u, b + .95), P(a - u, b + .5), C.yellow);
      }
    }
  }
}

function marks(f, city, deck) { // deck: só as marcas de vias fora do chão
  if (!deck) paints(f, city.paints || []);
  for (const [k, p, on] of city.lines || []) {
    const pts = unpack(p);
    if (pts.length < 2 || (on !== undefined) !== deck) continue;
    f.on = on;
    if (k === 0) f.ribbon(pts, 0.14, C.yellow);
    else if (k === 3) f.ribbon(pts, 0.12, C.white);
    else f.dashes(pts, 0.13, k === 1 ? C.yellow : C.white, k === 1 ? 2 : 3, k === 1 ? 4 : 6);
  }
  if (!deck) for (const [x, y, deg, w] of city.zebras || []) {
    const t = deg * Math.PI / 180, ux = Math.cos(t), uy = Math.sin(t), h = w / 20 - 0.3;
    for (let o = -h + 0.2; o < h - 0.1; o += 0.9) {
      const cx = x / 10 - uy * o, cy = y / 10 + ux * o;
      f.ribbon([{ x: cx - ux * 1.6, y: cy - uy * 1.6 }, { x: cx + ux * 1.6, y: cy + uy * 1.6 }], 0.42, C.white);
    }
  }
  for (const [x, y, deg, on] of city.arrows || []) {
    if ((on !== undefined) !== deck) continue;
    f.on = on;
    const t = deg * Math.PI / 180, c = Math.cos(t), n = Math.sin(t);
    const P = (a, b) => ({ x: x / 10 + a * c - b * n, y: y / 10 + a * n + b * c });
    f.quad(P(0, -.09), P(2.6, -.09), P(2.6, .09), P(0, .09), C.white);
    f.tri(P(2.4, -.42), P(4, 0), P(2.4, .42), C.white);
  }
}

// ------------------------------------------------------------------ prédios

const TOWER = [0xf6f4ee, 0xf1ede2, 0xe9e2d3, 0xf4f3f0, 0xe3dccb, 0xd9cdb6, 0xf0ece4, 0xc9bca6, 0xe6e8e8, 0xb39b80, 0xf5f2ea].map(lin);
const HOUSE = [0xf1e8d6, 0xe8cfa6, 0xe3b98f, 0xcfdcd2, 0xf0dcc0, 0xf3f0e8, 0xbcd0d6, 0xe5c4b1, 0xf4f1ea, 0xd9d3c6, 0xe9d98f].map(lin);
const SHOP = [0xf2efe7, 0xe9dcc2, 0xf3f1ec, 0xd8c39a, 0xc9d3d6, 0xe7b98d, 0xf0e3b2, 0xb9cbbb, 0xf4f2ee, 0xd5a08a, 0xe4e1da].map(lin);
const VIVID = [0xe58a63, 0xd9b84a, 0xb9527f, 0x5fa08f, 0x6d93bd, 0xd9694f, 0x8fae5d, 0xe8c983, 0xc77b9b, 0x4f86a0, 0xe9a24d].map(lin); // casario
const WALLS = [HOUSE, SHOP, TOWER, TOWER, TOWER, TOWER, SHOP, HOUSE, VIVID, [lin(0xf3f1ec)], TOWER];
const ROOF_LOW = [0xb8694a, 0xa95c40, 0xc27b58, 0x9f958a, 0xb1a99d].map(lin);
const ROOF_HIGH = [0xc7c3ba, 0xb7b4ad, 0xd2cec4].map(lin);
const [CASA, COMERCIO, VARANDA, VIDRO, GALPAO, SOBRADO] = [0, 1, 3, 5, 6, 8], FACES_STREET = new Set([CASA, COMERCIO, GALPAO, SOBRADO]);

function facesStreet(roads, a, b, nx, ny) { // a parede olha para uma rua próxima?
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  let hit = false;
  eachSeg(roads, x + nx * 8, y + ny * 8, 12, (s) => {
    if (hit || !roads.w[s.k]) return;
    const q = onSeg(x, y, s);
    hit = q.d < roads.w[s.k] / 2 + 12 && (q.x - x) * nx + (q.y - y) * ny > q.d * .7;
  });
  return hit;
}

function buildings(city, roadGrid, ox, oy) {
  const t = { p: new Buf(Float32Array), n: new Buf(Int8Array), c: new Buf(Uint8Array), f: new Buf(Float32Array), s: new Buf(Uint8Array), i: new Buf(Uint32Array) };
  const pavilions = [], paint = new Map((city.paint || []).map(([i, ...c]) => [i, c.map((v) => v < 0 ? null : lin(v))]));
  const floor = []; // altitude do piso de cada prédio
  let index = -1;
  for (const [h10, lv, , look, style, ...packed] of city.bld || []) {
    const [seen, base, tiled] = paint.get(++index) || []; // cores vistas em foto: parede, térreo e telhado
    const h = h10 / 10, rings = packed.map(unpack);
    if (rings[0].length < 3) { floor.push(0); continue; }
    if (ringArea(rings[0]) < 0) rings[0].reverse();
    let y = 0, foot = Infinity; // piso na altitude média do contorno; a parede desce até o ponto mais baixo
    for (const p of rings[0]) { const z = H(p.x + ox, p.y + oy); y += z / rings[0].length; foot = Math.min(foot, z); }
    floor.push(y);
    if (style === PAVILION) { pavilions.push([rings[0], y]); continue; }
    for (let i = 1; i < rings.length; i++) if (ringArea(rings[i]) > 0) rings[i].reverse();
    const low = look & 1, seed = look >> 1, canopy = style === CANOPY, pal = WALLS[style] || TOWER;
    const wall = seen || (canopy ? lin(0xf2f0ea) : pal[seed % pal.length]), roof = tiled || (low && style !== GALPAO && !canopy ? ROOF_LOW[seed % 5] : ROOF_HIGH[seed % 3]);
    const bottom = canopy ? Math.max(0, h - .7) : 0, st = toLayer(style);
    const quad = (a, b, y0, y1, u, v0, v1, up, down, col = wall) => {
      const d = Math.hypot(b.x - a.x, b.y - a.y), nx = (b.y - a.y) / d * 127, nz = (b.x - a.x) / d * 127, v = t.p.length / 3;
      t.p.push(a.x, y + y0, -a.y, b.x, y + y0, -b.y, b.x, y + y1, -b.y, a.x, y + y1, -a.y);
      for (let k = 0; k < 4; k++) { t.n.push(nx, 0, nz); t.c.push(col[0], col[1], col[2]); t.s.push(up, down, seed % 4); }
      t.f.push(0, v0, u, v0, u, v1, 0, v1);
      t.i.push(v + 1, v + 2, v, v + 2, v + 3, v); // os dois terminam em v: dele sai o sorteio das janelas acesas
    };
    for (const r of rings) {
      let longest = 0;
      for (let i = 0; i < r.length; i++) longest = Math.max(longest, r[i].distanceTo(r[(i + 1) % r.length]));
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length], d = a.distanceTo(b);
        if (d < 0.05) continue;
        if (canopy) { quad(a, b, bottom, h, 0, -1, -1, 0, 0); continue; }
        let up = st, down = st, cells = Math.max(1, Math.round(d / 3.4));
        const ribbon = seen && RIBBON.includes(st);
        if (ribbon && d < 2) cells = d / 3.4;
        else if (d < 2 || st >= VARANDA && st < VIDRO && d < Math.min(6, longest * .45)) { up = BLANK; cells = d < 2 ? .2 : cells; }
        if (!seen && FACES_STREET.has(st) && d >= 2 && !facesStreet(roadGrid, a, b, (b.y - a.y) / d, -(b.x - a.x) / d)) { down = -1; if (st !== CASA) up = BLANK; }
        // Começo do desenho varia de prédio para prédio; vidro e varanda ficam alinhados.
        const top = layer(up), door = down < 0 || up === BLANK && d < 2 ? layer(up === SOBRADO ? BLANK : up) : layer(down, true);
        const under = foot - y - .5, v = under / (h / lv); // abaixo do piso a fachada vira parede lisa
        if (base) { quad(a, b, under, h / lv, cells, v, 1, top, door, base); if (lv > 1) quad(a, b, h / lv, h, cells, 1, lv, top, door); }
        else quad(a, b, under, h, cells, v, lv, top, door);
      }
    }
    const cap = (z, flip) => {
      const base = t.p.length / 3, tris = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1)), col = flip ? wall : roof;
      for (const p of rings.flat()) { t.p.push(p.x, y + z, -p.y); t.n.push(0, flip ? -127 : 127, 0); t.c.push(col[0], col[1], col[2]); t.f.push(0, -1); t.s.push(0, 0, 0); }
      for (const [a, b, c] of tris) flip ? t.i.push(base + a, base + c, base + b) : t.i.push(base + a, base + b, base + c);
    };
    cap(h, false);
    if (canopy) { // posto e coberturas: laje sobre pilares
      cap(bottom, true);
      const n = rings[0].length, c = rings[0].reduce((s, p) => s.add(p), new THREE.Vector2()).divideScalar(n);
      for (let k = 0; k < Math.min(4, n); k++) {
        const p = rings[0][Math.floor(k * n / Math.min(4, n))].clone().lerp(c, .18), q = .16;
        const sq = [[-q, -q], [q, -q], [q, q], [-q, q]].map(([x, y]) => new THREE.Vector2(p.x + x, p.y + y));
        for (let i = 0; i < 4; i++) quad(sq[i], sq[(i + 1) % 4], foot - y - .5, bottom, 0, -1, -1, 0, 0);
      }
    }
  }
  return { mesh: pack(t), pavilions, floor };
}

export const towers = (far) => buildings(far, { n: 0 }, far.ox, far.oy).mesh; // prédios altos vistos de longe

// ------------------------------------------------------------------ plantas

const CELL = 6.25, SIDE = 80, CHUNK = 250; // malha das áreas verdes, a mesma de tools/ruas.py
export const SHRUB = 2;

function scatter(i, j) { // três sorteios por célula; a mesma conta de tools/ruas.py
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663);
  h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d); h = Math.imul(h ^ h >>> 12, 0x297a2d39); h ^= h >>> 15;
  return [(h & 1023) / 1024, (h >>> 10 & 1023) / 1024, (h >>> 20) / 4096];
}

// Árvores do mapa e dos canteiros uma a uma; as das áreas verdes, numa malha com uma letra por célula.
// Tudo em grupos por tipo e por quarto de bloco: { kind, box, m: matrizes, c: tons }, em ordem sorteada,
// para a página poder desenhar só uma parte quando o grupo está longe.
function plants(city, around, ox, oy, wall) {
  const groups = new Map(), dense = (city.woods || "").replace(/\./g, "").length > 500;
  const add = (x, y, kind, wild) => {
    if (kind !== SHRUB) wall(x, y, x, y, TREE);
    const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1, g = h * 97 % 1, key = wild && dense ? `${kind}_${Math.floor(x / CHUNK)}_${Math.floor(y / CHUNK)}` : kind;
    if (!groups.has(key)) groups.set(key, { kind, wild, list: [] });
    groups.get(key).list.push([x, y, (kind === SHRUB ? .7 : wild && dense ? 1 : .8) + h * .5, h * 6.28, g, h * 13 % 1]);
  };
  for (const [x10, y10, kind] of city.trees || []) {
    let x = x10 / 10, y = y10 / 10;
    for (let pass = 0; pass < 2; pass++) eachSeg(around, x, y, 14, (s) => { // tira a árvore de cima do asfalto
      const q = onSeg(x, y, s), min = (around.w[s.k] || 3.6) / 2 + (kind === SHRUB ? .3 : .5);
      if (q.d < min) { const k = q.d || 1; x = q.x + ((x - q.x) / k || 1) * min; y = q.y + (y - q.y) / k * min; }
    });
    let stuck = false; // vão estreito entre duas pistas: não cabe, e a árvore fica de fora
    eachSeg(around, x, y, 14, (s) => { stuck ||= onSeg(x, y, s).d < around.w[s.k] / 2; });
    if (!stuck) add(x, y, kind, false);
  }
  const woods = city.woods || "", I = Math.round(ox / CELL), J = Math.round(oy / CELL);
  for (let n = 0; n < woods.length; n++) if (woods[n] !== ".") {
    const i = n % SIDE, j = Math.floor(n / SIDE), [a, b] = scatter(I + i, J + j);
    add((i + .1 + .8 * a) * CELL, (j + .1 + .8 * b) * CELL, +woods[n], true);
  }
  return [...groups.values()].map(({ kind, wild, list }) => {
    list.sort((a, b) => a[4] - b[4]);
    const m = new Float32Array(list.length * 16), c = new Uint8Array(list.length * 3), box = [Infinity, Infinity, -Infinity, -Infinity];
    list.forEach(([x, y, s, turn, , tone], k) => {
      const u = Math.cos(turn) * s, v = Math.sin(turn) * s, w = 185 + tone * 50, t = (tone * 7 % 1) * 40;
      m.set([u, 0, -v, 0, 0, s, 0, 0, v, 0, u, 0, x, H(x + ox, y + oy), -y, 1], k * 16); c.set([w - 20 + t, w, w - 40], k * 3);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    });
    return { kind, wild, m, c, box };
  });
}

// ------------------------------------------------------------------ bloco

export function buildTile(city, ox, oy, size) {
  const names = city.names || [], walls = [], kinds = [], lo = [], hi = [];
  const wall = (ax, ay, bx, by, kind, a = -1e4, b = 1e4) => { walls.push(ax, ay, bx, by); kinds.push(kind); lo.push(a); hi.push(b); };
  const roads = (city.roads || []).map(([n, prio, w, walk, one, ...p]) => {
    const deck = p.length > 1 ? unpackDeck(p) : null;
    return { name: names[n] || "", prio, w: w / 10, walk: walk / 10, one: !!(one & 1), surf: one >> 1 & 3, caps: 3 & ~(one >> 3), deck, p: deck ? deck.p : unpack(p[0]) };
  });
  const segs = [], ref = [], width = [], z0 = [], z1 = []; // ruas do bloco, para placa, altura e volta à rua
  roads.forEach((r, i) => { for (let k = 1; k < r.p.length; k++) {
    segs.push(r.p[k - 1].x, r.p[k - 1].y, r.p[k].x, r.p[k].y); ref.push(i);
    width.push(r.prio && !r.deck ? r.w : 0); z0.push(r.deck ? r.deck.z[k - 1] : NaN); z1.push(r.deck ? r.deck.z[k] : NaN);
  } });
  const road = indexSegs(segs, 40);
  for (const [w, ax, ay, bx, by] of city.near || []) { segs.push(ax / 10, ay / 10, bx / 10, by / 10); width.push(w / 10); }
  const around = indexSegs(segs, 40); around.w = width; // com as vizinhas de fora do bloco; largura 0 = via de serviço

  // Contornos no sentido anti-horário (buracos ao contrário): o lado de fora fica à direita da parede.
  const outline = (ring, hole) => {
    const r = unpack(ring); if (ringArea(r) < 0 !== hole) r.reverse();
    for (let i = 0; i < r.length; i++) { const b = r[(i + 1) % r.length]; wall(r[i].x, r[i].y, b.x, b.y, WALL); }
  };
  for (const b of city.bld || []) if (!b[2]) b.slice(5).forEach((ring, i) => outline(ring, i > 0));
  for (const ring of city.solids || []) outline(ring, false);
  // Em vielas, o canto de uma casa às vezes invade o eixo da rua no mapa. Essas
  // paredes não colidem, para nenhuma via pública ficar bloqueada.
  const grid = indexSegs(walls, 12);
  for (let q = 0; q < width.length && grid.n; q++) if (width[q]) {
    const ax = segs[q * 4], ay = segs[q * 4 + 1], bx = segs[q * 4 + 2], by = segs[q * 4 + 3], n = Math.ceil(Math.hypot(bx - ax, by - ay)) || 1;
    for (let k = 0; k <= n; k++) {
      const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
      eachSeg(grid, x, y, 1.1, (s) => { if (onSeg(x, y, s).d < 1.1) kinds[s.k] = SOFT; });
    }
  }
  for (const [list, kind] of [[city.sea, SEA], [city.limit, LIMIT], [city.lake, LAKE]])
    for (const [x, y, dx, dy] of list || []) wall(x / 10, y / 10, (x + dx) / 10, (y + dy) / 10, kind);

  const trees = plants(city, around, ox, oy, wall);

  const lamps = [];
  for (const [x10, y10, deg, z] of city.lamps || []) {
    const x = x10 / 10, y = y10 / 10;
    lamps.push(x, z === undefined ? H(x + ox, y + oy) : z / 100, -y, deg * Math.PI / 180);
    if (z === undefined) wall(x, y, x, y, TREE); // o poste segura o carro como um tronco
  }

  const { mesh, pavilions, floor } = buildings(city, around, ox, oy), extra = [];
  const raise = (y, build) => { const n = extra.length; build(); for (const part of extra.slice(n)) part[0].translate(0, y, 0); };
  for (const c of city.caps || []) raise(floor[c[0]], () => caps({ ...city, caps: [c] }, extra));
  for (const [r, y] of pavilions) raise(y, () => pavilion(r, extra));

  const street = city.posts || city.corners ? buildStreet(city, ox, oy, H, (a, b, c, d) => wall(a, b, c, d, TREE)) : null;
  const out = { deck: new Solid(), pit: new Solid(), hole: new Flat(ox, oy) }, rail = (ax, ay, bx, by, a, b) => wall(ax, ay, bx, by, RAIL, a, b);
  for (const r of roads) if (r.deck) buildDeck(r.deck, r.w, r.walk, r.prio ? C.road : C.service, C.walk, out, rail, ox, oy);
  for (const [foot, w, ...p] of city.decks || []) buildDeck(unpackDeck(p), w / 10, 0, foot ? C.path : C.rail, C.walk, out, rail, ox, oy);
  for (const [x10, y10, top] of city.pillars || []) {
    const x = x10 / 10, y = y10 / 10, z = H(x + ox, y + oy) - .5, t = top / 100 - 1;
    extra.push([new THREE.CylinderGeometry(.6, .6, t - z, 10).translate(x, (t + z) / 2, -y), 0xaaa69c]);
    wall(x, y, x, y, PILLAR, -1e4, t - 1.5);
  }
  const paintOn = new Flat(); // marcas de faixa sobre as vias fora do chão
  paintOn.tri = function (a, b, c, col) {
    const d = roads[this.on].deck, q = [a, b, c].map((v) => onDeck(d, v.x, v.y)), pit = q[0].type >= CUT;
    if ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) < 0) { [b, c] = [c, b]; [q[1], q[2]] = [q[2], q[1]]; }
    (pit ? out.pit : out.deck).tri(...[a, b, c].map((v, i) => [v.x, v.y, q[i].z + .03]), col);
  };
  marks(paintOn, city, true);

  const solid = indexSegs(walls, 12); solid.kind = new Uint8Array(kinds); solid.lo = new Float32Array(lo); solid.hi = new Float32Array(hi);
  road.ref = new Uint16Array(ref); road.z0 = new Float32Array(z0); road.z1 = new Float32Array(z1);
  return {
    ground: ground(city, roads, ox, oy, size), mesh, solid, road, roads: roads.map(({ name, prio, w, walk, one }) => ({ name, prio, w, walk, one })),
    deck: pack(out.deck), pit: pack(out.pit), hole: out.hole.p.length ? pack({ p: out.hole.p }) : null,
    trees, street: street && { body: pack(street.b), lens: pack(street.s) }, lamps: lamps.length ? new Float32Array(lamps) : null, extra: extra.length ? plain(merge(extra)) : null,
    rules: (city.posts || []).filter(([k]) => k === STOP || k === YIELD || k === SIGNAL || k === BUMP).map(([k, x, y, deg, extra]) => [k, x / 10 + ox, y / 10 + oy, deg * Math.PI / 180, extra]), // o que o trânsito obedece
    signs: city.signs || city.totems || city.corners ? { names, signs: city.signs || [], totems: city.totems || [], corners: city.corners || [] } : null,
  };
}

function plain(g) {
  g.computeBoundingSphere();
  const s = g.boundingSphere, a = g.attributes;
  return { p: a.position.array, n: a.normal.array, c: a.color.array, ball: [s.center.x, s.center.y, s.center.z, s.radius] };
}
