// Monta um bloco da cidade: do JSON do mapa para vetores prontos para a GPU e para
// a física. Roda no worker; coordenadas em metros a partir do canto sudoeste do bloco.
import * as THREE from "./vendor/three.module.min.js";
import { Buf, eachSeg, indexSegs, lin, merge, onSeg, unpack } from "./util.js";
import { BLANK, CANOPY, PAVILION, RIBBON, layer, toLayer } from "./facades.js";
import { caps, pavilion } from "./landmarks.js";

export const WALL = 0, SOFT = 1, TREE = 2, SEA = 3, LIMIT = 4, LAKE = 5; // tipos de obstáculo
export const LAYERS = 8; // camadas do chão, de baixo para cima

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
// Desenhado em ordem de camada e sem teste de profundidade. O terreno é plano,
// então isso elimina o z-fighting.

export class Flat {
  constructor() { this.p = new Buf(Float32Array); this.c = new Buf(Uint8Array); }
  tri(a, b, c, col) {
    // Triângulo sempre voltado para cima (anti-horário em leste/norte).
    if ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) < 0) [b, c] = [c, b];
    this.p.push(a.x, 0, -a.y, b.x, 0, -b.y, c.x, 0, -c.y);
    for (let i = 0; i < 3; i++) this.c.push(col[0], col[1], col[2]);
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  poly(rings, col) {
    const tris = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1)), all = rings.flat(); // nesta ordem: ele pode tirar pontos
    for (const [a, b, c] of tris) this.tri(all[a], all[b], all[c], col);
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
    if (caps) { this.disc(pts[0], h, col); this.disc(pts[pts.length - 1], h, col); }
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
  cycle: lin(0xb5523c), service: lin(0x77757a), road: lin(0x4b4c52), white: lin(0xf1f0ea), yellow: lin(0xf0b32a),
};
export const AREA = [0xe9d6a6, 0x86a660, 0xd5ccb9, 0x5f9a76, 0x3b8f94, 0x4cc3da, 0x8d8474, 0xa89a86].map(lin);

function ground(city, roads) {
  const f = new Flat(), areas = city.areas || [], paths = (city.paths || []).map(([k, w, p]) => [k, w / 10, unpack(p)]), groups = [];
  const strip = (kind, col) => { for (const [k, w, p] of paths) if (k === kind) f.ribbon(p, w, col); };
  const DRAW = [
    () => { for (const [k, rings] of areas) if (k < 7) f.poly(rings.map(unpack), AREA[k]); },
    () => { for (const r of roads) if (r.walk > 0.3) f.ribbon(r.p, r.w + 2 * r.walk, C.walk, true); },
    () => strip(0, C.path),
    () => strip(1, C.cycle),
    () => { for (const [k, rings] of areas) if (k === 7) f.poly(rings.map(unpack), AREA[7]); strip(2, AREA[7]); },
    () => { strip(3, C.service); for (const r of roads) if (!r.prio) f.ribbon(r.p, r.w, C.service, true); },
    () => { for (const r of roads) if (r.prio) f.ribbon(r.p, r.w, C.road, true); },
    () => marks(f, city),
  ];
  DRAW.forEach((draw, k) => { const at = f.p.length / 3; draw(); if (f.p.length / 3 > at) groups.push([at, f.p.length / 3 - at, k]); });
  const m = pack({ p: f.p, c: f.c });
  return m && { ...m, groups };
}

function marks(f, city) {
  for (const [k, p] of city.lines || []) {
    const pts = unpack(p);
    if (pts.length < 2) continue;
    if (k === 0) f.ribbon(pts, 0.14, C.yellow);
    else f.dashes(pts, 0.13, k === 1 ? C.yellow : C.white, k === 1 ? 2 : 3, k === 1 ? 4 : 6);
  }
  for (const [x, y, deg, w] of city.zebras || []) {
    const t = deg * Math.PI / 180, ux = Math.cos(t), uy = Math.sin(t), h = w / 20 - 0.3;
    for (let o = -h + 0.2; o < h - 0.1; o += 0.9) {
      const cx = x / 10 - uy * o, cy = y / 10 + ux * o;
      f.ribbon([{ x: cx - ux * 1.6, y: cy - uy * 1.6 }, { x: cx + ux * 1.6, y: cy + uy * 1.6 }], 0.42, C.white);
    }
  }
  for (const [x, y, deg] of city.arrows || []) {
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

function buildings(city, roadGrid) {
  const t = { p: new Buf(Float32Array), n: new Buf(Int8Array), c: new Buf(Uint8Array), f: new Buf(Float32Array), s: new Buf(Uint8Array), i: new Buf(Uint32Array) };
  const pavilions = [], paint = new Map((city.paint || []).map(([i, ...c]) => [i, c.map((v) => v < 0 ? null : lin(v))]));
  let index = -1;
  for (const [h10, lv, , look, style, ...packed] of city.bld || []) {
    const [seen, base, tiled] = paint.get(++index) || []; // cores vistas em foto: parede, térreo e telhado
    const h = h10 / 10, rings = packed.map(unpack);
    if (rings[0].length < 3) continue;
    if (ringArea(rings[0]) < 0) rings[0].reverse();
    if (style === PAVILION) { pavilions.push(rings[0]); continue; }
    for (let i = 1; i < rings.length; i++) if (ringArea(rings[i]) > 0) rings[i].reverse();
    const low = look & 1, seed = look >> 1, canopy = style === CANOPY, pal = WALLS[style] || TOWER;
    const wall = seen || (canopy ? lin(0xf2f0ea) : pal[seed % pal.length]), roof = tiled || (low && style !== GALPAO && !canopy ? ROOF_LOW[seed % 5] : ROOF_HIGH[seed % 3]);
    const bottom = canopy ? Math.max(0, h - .7) : 0, st = toLayer(style);
    const quad = (a, b, y0, y1, u, v0, v1, up, down, col = wall) => {
      const d = Math.hypot(b.x - a.x, b.y - a.y), nx = (b.y - a.y) / d * 127, nz = (b.x - a.x) / d * 127, v = t.p.length / 3;
      t.p.push(a.x, y0, -a.y, b.x, y0, -b.y, b.x, y1, -b.y, a.x, y1, -a.y);
      for (let k = 0; k < 4; k++) { t.n.push(nx, 0, nz); t.c.push(col[0], col[1], col[2]); t.s.push(up, down, seed % 4); }
      t.f.push(0, v0, u, v0, u, v1, 0, v1);
      t.i.push(v, v + 1, v + 2, v, v + 2, v + 3);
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
        const top = layer(up), foot = down < 0 || up === BLANK && d < 2 ? layer(up === SOBRADO ? BLANK : up) : layer(down, true);
        if (base) { quad(a, b, 0, h / lv, cells, 0, 1, top, foot, base); if (lv > 1) quad(a, b, h / lv, h, cells, 1, lv, top, foot); }
        else quad(a, b, 0, h, cells, 0, lv, top, foot);
      }
    }
    const cap = (y, flip) => {
      const base = t.p.length / 3, tris = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1)), col = flip ? wall : roof;
      for (const p of rings.flat()) { t.p.push(p.x, y, -p.y); t.n.push(0, flip ? -127 : 127, 0); t.c.push(col[0], col[1], col[2]); t.f.push(0, -1); t.s.push(0, 0, 0); }
      for (const [a, b, c] of tris) flip ? t.i.push(base + a, base + c, base + b) : t.i.push(base + a, base + b, base + c);
    };
    cap(h, false);
    if (canopy) { // posto e coberturas: laje sobre pilares
      cap(bottom, true);
      const n = rings[0].length, c = rings[0].reduce((s, p) => s.add(p), new THREE.Vector2()).divideScalar(n);
      for (let k = 0; k < Math.min(4, n); k++) {
        const p = rings[0][Math.floor(k * n / Math.min(4, n))].clone().lerp(c, .18), q = .16;
        const sq = [[-q, -q], [q, -q], [q, q], [-q, q]].map(([x, y]) => new THREE.Vector2(p.x + x, p.y + y));
        for (let i = 0; i < 4; i++) quad(sq[i], sq[(i + 1) % 4], 0, bottom, 0, -1, -1, 0, 0);
      }
    }
  }
  return { mesh: pack(t), pavilions };
}

export const towers = (far) => buildings(far, { n: 0 }).mesh; // prédios altos vistos de longe

// ------------------------------------------------------------------ bloco

export function buildTile(city) {
  const names = city.names || [], walls = [], kinds = [];
  const wall = (ax, ay, bx, by, kind) => { walls.push(ax, ay, bx, by); kinds.push(kind); };
  const roads = (city.roads || []).map(([n, prio, w, walk, one, , p]) => ({ name: names[n] || "", prio, w: w / 10, walk: walk / 10, one: !!one, p: unpack(p) }))
    .filter((r) => r.p.length > 1);
  const segs = [], ref = [], width = []; // ruas do bloco, para placa e volta à rua
  roads.forEach((r, i) => { for (let k = 1; k < r.p.length; k++) { segs.push(r.p[k - 1].x, r.p[k - 1].y, r.p[k].x, r.p[k].y); ref.push(i); width.push(r.prio ? r.w : 0); } });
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

  const trees = [[], []];
  for (const [x10, y10, kind] of city.trees || []) {
    let x = x10 / 10, y = y10 / 10;
    for (let pass = 0; pass < 2; pass++) eachSeg(around, x, y, 14, (s) => { // tira a árvore de cima do asfalto
      const q = onSeg(x, y, s), min = (around.w[s.k] || 3.6) / 2 + .5;
      if (q.d < min) { const k = q.d || 1; x = q.x + ((x - q.x) / k || 1) * min; y = q.y + (y - q.y) / k * min; }
    });
    wall(x, y, x, y, TREE);
    const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1, s = .8 + h * .5, c = Math.cos(h * 6.28) * s, n = Math.sin(h * 6.28) * s;
    trees[kind].push(c, 0, -n, 0, 0, s, 0, 0, n, 0, c, 0, x, 0, -y, 1);
  }

  const { mesh, pavilions } = buildings(city, around), extra = [];
  if (city.caps) caps(city, extra);
  for (const r of pavilions) pavilion(r, extra);
  const solid = indexSegs(walls, 12); solid.kind = new Uint8Array(kinds);
  road.ref = new Uint16Array(ref);
  return {
    ground: ground(city, roads), mesh, solid, road, roads: roads.map(({ name, prio, w, one }) => ({ name, prio, w, one })),
    trees: trees.map((t) => new Float32Array(t)), extra: extra.length ? plain(merge(extra)) : null,
    signs: city.signs || city.totems ? { names, signs: city.signs || [], totems: city.totems || [] } : null,
  };
}

function plain(g) {
  g.computeBoundingSphere();
  const s = g.boundingSphere, a = g.attributes;
  return { p: a.position.array, n: a.normal.array, c: a.color.array, ball: [s.center.x, s.center.y, s.center.z, s.radius] };
}
