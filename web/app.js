// Dirigir em Fortaleza — protótipo.
// Eixos: x = leste, y = altura, z = sul (norte = -z). Unidade: metro.
import * as THREE from "three";
import { Buf, attr, lin, merge, unpack } from "./util.js";
import { BLANK, CANOPY, PAVILION, RIBBON, facadeMaterial, layer, toLayer } from "./facades.js";
import { buildSigns } from "./signs.js";
import { buildLandmarks } from "./landmarks.js";

const $ = (id) => document.getElementById(id);
const PLAY_INSET = 380; // distância entre o fim da área dirigível e o fim da área desenhada
const FOG = 0xbfdce6;

const PLACES = [ // [nome, detalhe, latitude, longitude, rua]
  ["Avenida Beira-Mar", "Meireles, em frente ao mar", -3.72505, -38.4925, "Avenida Beira Mar"],
  ["Ponte dos Ingleses", "Praia de Iracema", -3.7190, -38.5160, "Rua dos Tabajaras"],
  ["Catedral e Mercado Central", "Centro", -3.7227, -38.5241, "Avenida Alberto Nepomuceno"],
  ["Praça Portugal", "Aldeota", -3.7343, -38.4976, "Avenida Desembargador Moreira"],
  ["Mercado dos Peixes", "Mucuripe, fim da Beira-Mar", -3.7225, -38.4812, "Avenida Beira Mar"],
];

// ------------------------------------------------------------------ dados

async function loadCity() {
  const url = window.CITY_DATA || "city.json.gz";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`city.json.gz: HTTP ${res.status}`);
  return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

class Grid {
  constructor(size) { this.s = size; this.m = new Map(); this.stamp = 0; }
  key(i, j) { return (i + 4096) * 8192 + (j + 4096); }
  add(ax, ay, bx, by, item) {
    const s = this.s;
    for (let i = Math.floor(Math.min(ax, bx) / s); i <= Math.floor(Math.max(ax, bx) / s); i++)
      for (let j = Math.floor(Math.min(ay, by) / s); j <= Math.floor(Math.max(ay, by) / s); j++) {
        const k = this.key(i, j), c = this.m.get(k);
        if (c) c.push(item); else this.m.set(k, [item]);
      }
  }
  each(x, y, r, fn) {
    const s = this.s, st = ++this.stamp;
    for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
      for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++) {
        const c = this.m.get(this.key(i, j));
        if (c) for (const it of c) if (it.st !== st) { it.st = st; fn(it); }
      }
  }
}

function onSeg(px, py, s) { // ponto mais próximo no segmento
  const dx = s.bx - s.ax, dy = s.by - s.ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - s.ax) * dx + (py - s.ay) * dy) / l)) : 0;
  const x = s.ax + dx * t, y = s.ay + dy * t;
  return { x, y, d: Math.hypot(px - x, py - y) };
}

function inRing(x, y, r) {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i].y > y) !== (r[j].y > y) && x < (r[j].x - r[i].x) * (y - r[i].y) / (r[j].y - r[i].y) + r[i].x) hit = !hit;
  return hit;
}

const ringArea = (r) => THREE.ShapeUtils.area(r);

// ------------------------------------------------------------------ chão
// Todo o chão é uma malha só, desenhada em ordem de camada e sem teste de
// profundidade. O terreno é plano, então isso elimina o z-fighting.

class Flat {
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

function buildGround(city) {
  const f = new Flat();
  const C = {
    sea: lin(0x2f9d94), foam: lin(0xd9efe6), land: lin(0xcfc7b4), walk: lin(0xb9b4a8), path: lin(0xd3cab8),
    cycle: lin(0xb5523c), service: lin(0x77757a), road: lin(0x4b4c52), white: lin(0xf1f0ea), yellow: lin(0xf0b32a),
  };
  const AREA = [0xe9d6a6, 0x86a660, 0xd5ccb9, 0x5f9a76, 0x3b8f94, 0x4cc3da, 0x8d8474, 0xa89a86].map(lin);
  const BIG = 9000, sq = (r) => [{ x: -r, y: -r }, { x: r, y: -r }, { x: r, y: r }, { x: -r, y: r }];
  const s = sq(BIG); f.quad(...s, C.sea);

  const coast = city.coastPts;
  const land = [...coast, ...[[-BIG, coast[coast.length - 1].y], [-BIG, -BIG], [BIG, -BIG], [BIG, coast[0].y - 6000]] // a leste a costa desce para sudeste
    .map(([x, y]) => new THREE.Vector2(x, y))];
  f.ribbon(coast, 9, C.foam);
  f.poly([land], C.land);

  for (const [k, rings] of city.areas) if (k < 7) f.poly(rings.map(unpack), AREA[k]);
  for (const r of city.roadsX) if (r.walk > 0.3) f.ribbon(r.p, r.w + 2 * r.walk, C.walk, true);
  for (const [k, w, p] of city.paths) if (k === 0) f.ribbon(unpack(p), w / 10, C.path);
  for (const [k, w, p] of city.paths) if (k === 1) f.ribbon(unpack(p), w / 10, C.cycle);
  for (const [k, rings] of city.areas) if (k === 7) f.poly(rings.map(unpack), AREA[7]);
  for (const [k, w, p] of city.paths) if (k === 2) f.ribbon(unpack(p), w / 10, AREA[7]);
  for (const r of city.roadsX) if (!r.prio) f.ribbon(r.p, r.w, C.service, true);
  for (const r of city.roadsX) if (r.prio) f.ribbon(r.p, r.w, C.road, true);

  for (const [k, p] of city.lines) {
    const pts = unpack(p);
    if (pts.length < 2) continue;
    if (k === 0) f.ribbon(pts, 0.14, C.yellow);
    else f.dashes(pts, 0.13, k === 1 ? C.yellow : C.white, k === 1 ? 2 : 3, k === 1 ? 4 : 6);
  }
  for (const [x, y, deg, w] of city.zebras) {
    const t = deg * Math.PI / 180, ux = Math.cos(t), uy = Math.sin(t), h = w / 20 - 0.3;
    for (let o = -h + 0.2; o < h - 0.1; o += 0.9) {
      const cx = x / 10 - uy * o, cy = y / 10 + ux * o;
      f.ribbon([{ x: cx - ux * 1.6, y: cy - uy * 1.6 }, { x: cx + ux * 1.6, y: cy + uy * 1.6 }], 0.42, C.white);
    }
  }
  for (const [x, y, deg] of city.arrows) {
    const t = deg * Math.PI / 180, c = Math.cos(t), n = Math.sin(t);
    const P = (a, b) => ({ x: x / 10 + a * c - b * n, y: y / 10 + a * n + b * c });
    f.quad(P(0, -.09), P(2.6, -.09), P(2.6, .09), P(0, .09), C.white);
    f.tri(P(2.4, -.42), P(4, 0), P(2.4, .42), C.white);
  }

  const g = new THREE.BufferGeometry(), n = new Int8Array(f.p.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 127;
  g.setAttribute("position", attr(f.p.done(), 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 13000); // o vetor some após o envio à GPU
  g.setAttribute("normal", attr(n, 3, true));
  g.setAttribute("color", attr(f.c.done(), 3, true));
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, depthTest: false, depthWrite: false });
  m.onBeforeCompile = (sh) => { // granulado leve, só para dar noção de velocidade
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPos = position.xz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 vPos;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float fine = 1. - smoothstep(.05, .25, max(fwidth(vPos.x), fwidth(vPos.y)));
      diffuseColor.rgb *= 1. + (hash(floor(vPos * 7.)) - .5) * .12 * fine;`);
  };
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = -5; mesh.receiveShadow = true; mesh.frustumCulled = false;
  return mesh;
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

function facesStreet(city, a, b, nx, ny) { // a parede olha para uma rua próxima?
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  let hit = false;
  city.roadGrid.each(x + nx * 8, y + ny * 8, 12, (s) => {
    if (hit || !s.r.prio) return;
    const q = onSeg(x, y, s);
    hit = q.d < s.r.w / 2 + 12 && (q.x - x) * nx + (q.y - y) * ny > q.d * .7;
  });
  return hit;
}

function buildBuildings(city, renderer) {
  const TILE = 320, tiles = new Map(), pavilions = [], paint = new Map(city.paint.map(([i, ...c]) => [i, c.map((v) => v < 0 ? null : lin(v))]));
  let index = -1;
  for (const [h10, lv, , look, style, ...packed] of city.bld) {
    const [seen, base, tiled] = paint.get(++index) || []; // cores vistas em foto: parede, térreo e telhado
    const h = h10 / 10, rings = packed.map(unpack);
    if (rings[0].length < 3) continue;
    if (ringArea(rings[0]) < 0) rings[0].reverse();
    if (style === PAVILION) { pavilions.push(rings[0]); continue; }
    for (let i = 1; i < rings.length; i++) if (ringArea(rings[i]) > 0) rings[i].reverse();
    const o = rings[0][0], key = Math.floor(o.x / TILE) + "," + Math.floor(o.y / TILE);
    let t = tiles.get(key);
    if (!t) tiles.set(key, t = { p: new Buf(Float32Array), n: new Buf(Int8Array), c: new Buf(Uint8Array), f: new Buf(Float32Array), s: new Buf(Uint8Array), i: new Buf(Uint32Array) });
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
        if (!seen && FACES_STREET.has(st) && d >= 2 && !facesStreet(city, a, b, (b.y - a.y) / d, -(b.x - a.x) / d)) { down = -1; if (st !== CASA) up = BLANK; }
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

  const mat = facadeMaterial(renderer), group = new THREE.Group();
  for (const [key, t] of tiles) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(t.p.done(), 3));
    g.computeBoundingSphere();
    g.setAttribute("position", attr(g.attributes.position.array, 3));
    g.setAttribute("normal", attr(t.n.done(), 3, true));
    g.setAttribute("color", attr(t.c.done(), 3, true));
    g.setAttribute("fac", attr(t.f.done(), 2));
    g.setAttribute("sty", attr(t.s.done(), 3));
    g.setIndex(attr(t.i.done(), 1));
    tiles.delete(key);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false;
    group.add(m);
  }
  return { group, pavilions };
}

// ------------------------------------------------------------------ árvores e carro

function treeGeometries() {
  const palm = [[new THREE.CylinderGeometry(.11, .2, 7, 5).translate(0, 3.5, 0), 0x8f7a60]];
  for (let i = 0; i < 9; i++) {
    const rise = i % 2 ? .75 : .2, P = [[0, 7, 0], [1.3, 7 + rise, 0], [2.7, 6.5 + rise, 0], [3.3, 5.5 + rise, 0]], W = [.1, .42, .34, .03];
    const v = [];
    for (let k = 0; k < 3; k++) {
      const a = P[k], b = P[k + 1], wa = W[k], wb = W[k + 1];
      v.push(a[0], a[1], wa, b[0], b[1], wb, b[0], b[1], -wb, a[0], a[1], wa, b[0], b[1], -wb, a[0], a[1], -wa);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals(); g.rotateY(i / 9 * Math.PI * 2);
    palm.push([g, i % 2 ? 0x6f9a3f : 0x5b8736]);
  }
  const leafy = [
    [new THREE.CylinderGeometry(.14, .22, 3, 5).translate(0, 1.5, 0), 0x73604b],
    [new THREE.IcosahedronGeometry(2.3, 1).scale(1, .78, 1).translate(0, 4.2, 0), 0x4f8240],
    [new THREE.IcosahedronGeometry(1.5, 1).scale(1, .8, 1).translate(1.1, 5.2, .5), 0x5c9048],
  ];
  return [merge(leafy), merge(palm)];
}

function buildTrees(city, solid) {
  const geos = treeGeometries(), mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const tiles = new Map(), group = new THREE.Group();
  for (const [x10, y10, kind] of city.trees) {
    let x = x10 / 10, y = y10 / 10;
    for (let pass = 0; pass < 2; pass++) city.roadGrid.each(x, y, 14, (s) => { // tira a árvore de cima do asfalto
      const q = onSeg(x, y, s), min = s.r.w / 2 + .5;
      if (q.d < min) { const k = q.d || 1; x = q.x + ((x - q.x) / k || 1) * min; y = q.y + (y - q.y) / k * min; }
    });
    solid.add(x, y, x, y, { ax: x, ay: y, bx: x, by: y, rad: .2 });
    const key = kind + "," + Math.floor(x / 500) + "," + Math.floor(y / 500);
    if (!tiles.has(key)) tiles.set(key, []);
    tiles.get(key).push([x, y, kind]);
  }
  const o = new THREE.Object3D();
  for (const list of tiles.values()) {
    const m = new THREE.InstancedMesh(geos[list[0][2]], mat, list.length);
    list.forEach(([x, y], i) => {
      const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      o.position.set(x, 0, -y); o.rotation.y = h * 6.28; o.scale.setScalar(.8 + h * .5); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    });
    m.castShadow = true; m.computeBoundingSphere(); group.add(m);
  }
  return group;
}

function buildCar() {
  const side = (pts, w) => {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelSize: .05, bevelThickness: .05, bevelSegments: 1 }).translate(0, 0, -w / 2);
  };
  const box = (x, y, z, w, h, d) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const body = merge([
    [side([[-1.9, .34], [1.85, .34], [1.92, .62], [1.78, .84], [.95, .95], [-1.86, .98], [-1.94, .66]], 1.6), 0xe4552d],
    [side([[.93, .95], [.3, 1.4], [-1.25, 1.42], [-1.78, .98]], 1.36), 0x1d2a33],
    [side([[.22, 1.42], [-1.2, 1.44], [-1.2, 1.47], [.2, 1.45]], 1.3), 0xe4552d],
    [box(1.92, .66, .58, .08, .15, .34), 0xfff6d8], [box(1.92, .66, -.58, .08, .15, .34), 0xfff6d8],
    [box(-1.95, .74, .64, .08, .2, .22), 0xa3131a], [box(-1.95, .74, -.64, .08, .2, .22), 0xa3131a],
    [box(-1.98, .55, 0, .04, .13, .42), 0xe8e8e4],
    [box(0, .3, 0, 3.5, .2, 1.45), 0x17191c],
  ]);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const root = new THREE.Group(), shell = new THREE.Mesh(body, mat);
  shell.castShadow = true; root.add(shell);
  const wg = merge([
    [new THREE.CylinderGeometry(.31, .31, .2, 14).rotateX(Math.PI / 2), 0x18191b],
    [new THREE.BoxGeometry(.4, .12, .22), 0xb9bcc0], [new THREE.BoxGeometry(.12, .4, .22), 0xb9bcc0],
  ]);
  const wheels = [[1.22, .74], [1.22, -.74], [-1.2, .74], [-1.2, -.74]].map(([x, z]) => {
    const pivot = new THREE.Group(), w = new THREE.Mesh(wg, mat);
    pivot.position.set(x, .31, z); w.castShadow = true; pivot.add(w); root.add(pivot);
    return { pivot, w, front: x > 0 };
  });
  return { root, shell, wheels };
}

// ------------------------------------------------------------------ mundo

const renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true, powerPreference: "high-performance" });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(FOG);
scene.fog = new THREE.Fog(FOG, 500, 3400);
const camera = new THREE.PerspectiveCamera(60, 1, .3, 9000);

scene.add(new THREE.HemisphereLight(0xdcefff, 0xb7a88c, 1.75));
const sun = new THREE.DirectionalLight(0xfff0d2, 2.5), SUN = new THREE.Vector3(-.55, .78, -.3).normalize();
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 10, far: 700 });
sun.shadow.normalBias = .25; sun.shadow.bias = -.0004;
scene.add(sun, sun.target);

const sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 24, 12), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  uniforms: { low: { value: new THREE.Color(FOG) }, high: { value: new THREE.Color(0x3f8fcb) } },
  vertexShader: "varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: "uniform vec3 low, high; varying float h; void main(){ gl_FragColor = vec4(mix(low, high, pow(clamp(h * 1.25, 0., 1.), .62)), 1.);\n#include <colorspace_fragment>\n}",
}));
sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia("(pointer: coarse)").matches ? 1.5 : 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.fov = w < h ? 74 : 58; camera.updateProjectionMatrix();
}
addEventListener("resize", resize); resize();

// ------------------------------------------------------------------ simulação

const car = { x: 0, y: 0, a: 0, v: 0, steer: 0, slide: 0, roll: 0, pitch: 0, spin: 0 };
const keys = new Set();
let city, solid, model, view = 0, running = false, here = null, wrong = 0, alertUntil = 0;
const cam = { a: 0, d: 7, ready: false };

function step(dt) {
  const up = keys.has("ArrowUp"), down = keys.has("ArrowDown"), hand = keys.has("Space");
  const turn = (keys.has("ArrowLeft") ? 1 : 0) - (keys.has("ArrowRight") ? 1 : 0);
  const v0 = car.v, sp = Math.abs(car.v);

  let acc = -Math.sign(car.v) * (.35 + .0022 * sp * sp);
  if (up) acc += car.v < -.2 ? 9 : 4.6 * Math.max(0, 1 - sp / 36);
  if (down) acc -= car.v > .2 ? 9 : 3 * Math.max(0, 1 - sp / 7);
  if (hand) acc -= Math.sign(car.v) * 7;
  car.v += acc * dt;
  if (!up && !down && Math.abs(car.v) < .12 || hand && v0 * car.v < 0) car.v = 0;

  const grip = hand ? 10 : 8, L = 2.42; // o volante perde curso com a velocidade
  const max = Math.min(.6, Math.atan(L * grip / Math.max(1, sp * sp)));
  const want = turn * max, rate = (turn ? 2.2 : 3.6) * dt;
  car.steer += Math.max(-rate, Math.min(rate, want - car.steer));
  car.a += car.v / L * Math.tan(car.steer) * dt;
  car.x += Math.cos(car.a) * car.v * dt;
  car.y += Math.sin(car.a) * car.v * dt;
  collide();

  const lat = car.v * car.v / L * Math.tan(car.steer), ease = 1 - Math.exp(-dt * 8);
  car.roll += (Math.max(-9, Math.min(9, lat)) * .008 - car.roll) * ease;
  car.pitch += (Math.max(-9, Math.min(6, (car.v - v0) / dt)) * .006 - car.pitch) * ease;
  car.spin -= car.v * dt / .31;
}

function collide() {
  const R = .92;
  for (const off of [1.08, 0, -1.08]) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    let px = car.x + c * off, py = car.y + n * off;
    solid.each(px, py, R + .3, (s) => {
      if (s.soft) return;
      const q = onSeg(px, py, s), min = R + (s.rad || 0);
      if (q.d >= min || q.d < 1e-6) return;
      const nx = (px - q.x) / q.d, ny = (py - q.y) / q.d, push = min - q.d;
      car.x += nx * push; car.y += ny * push; px += nx * push; py += ny * push;
      const into = -(c * nx + n * ny) * Math.sign(car.v); // 1 = batida de frente
      if (into > 0) car.v *= Math.max(0, 1 - into * 1.15);
      if (off && into > .05 && into < .9) { // raspando: alinha com a parede
        const side = Math.sign(c * ny - n * nx);
        car.a += side * Math.sign(off) * .02 * Math.min(1, Math.abs(car.v) / 4);
      }
      if (s.msg) alertMsg(s.msg);
    });
  }
}

function nearestRoad(x, y, a, reach, named) {
  let best = null, score = Infinity;
  const c = Math.cos(a), n = Math.sin(a);
  city.roadGrid.each(x, y, reach, (s) => {
    if (named && !(named === true ? s.r.prio && s.r.name : s.r.name === named)) return;
    const q = onSeg(x, y, s), l = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1;
    const dx = (s.bx - s.ax) / l, dy = (s.by - s.ay) / l;
    const k = Math.max(0, q.d - s.r.w / 2) + q.d * .15 + Math.abs(dx * n - dy * c) * 4 + (s.r.name ? 0 : 5) - (here && here.r.name === s.r.name ? 1.5 : 0);
    if (k < score) { score = k; best = { r: s.r, d: q.d, x: q.x, y: q.y, dx, dy }; }
  });
  return best;
}

function alertMsg(t) { $("alert").textContent = t; $("alert").classList.add("on"); alertUntil = performance.now() + 1600; }

function place(x, y, a, named) {
  here = null;
  let q = null;
  for (let r = 40; r <= 640 && !q; r *= 2) q = nearestRoad(x, y, a, r, named);
  if (!q) return false;
  const back = !q.r.one && Math.cos(a) * q.dx + Math.sin(a) * q.dy < 0 ? -1 : 1; // mão única manda no sentido
  const dx = q.dx * back, dy = q.dy * back, lane = q.r.one ? 0 : q.r.w / 4; // mão dupla: pista da direita
  Object.assign(car, { x: q.x + dy * lane, y: q.y - dx * lane, a: Math.atan2(dy, dx), v: 0, steer: 0, roll: 0, pitch: 0 });
  cam.ready = false; wrong = 0;
  updatePlate();
  return true;
}

function updatePlate(dt = 0) {
  const q = nearestRoad(car.x, car.y, car.a, 45);
  here = q && q.d < q.r.w / 2 + 22 ? q : null;
  const hood = city.hoods.find((h) => inRing(car.x, car.y, h.ring));
  const street = here ? here.r.name || "Via sem nome" : hood ? hood.name : "Fortaleza";
  if ($("street").textContent !== street) $("street").textContent = street;
  const sub = here && hood ? hood.name : "";
  if ($("hood").textContent !== sub) $("hood").textContent = sub;
  const against = here && here.r.one && here.r.prio && here.d < here.r.w / 2 &&
    (Math.cos(car.a) * here.dx + Math.sin(car.a) * here.dy) * Math.sign(car.v) < -.7 && car.v > 2;
  wrong = against ? wrong + dt : 0;
  if (wrong > .8) alertMsg("Contramão");
}

function blockedAt(fx, fy, tx, ty) { // fração livre entre o carro e a câmera
  let best = 1;
  const rx = tx - fx, ry = ty - fy;
  solid.each((fx + tx) / 2, (fy + ty) / 2, Math.hypot(rx, ry) / 2, (s) => {
    if (s.rad || s.msg) return;
    const sx = s.bx - s.ax, sy = s.by - s.ay, d = rx * sy - ry * sx;
    if (Math.abs(d) < 1e-9) return;
    const t = ((s.ax - fx) * sy - (s.ay - fy) * sx) / d, u = ((s.ax - fx) * ry - (s.ay - fy) * rx) / d;
    if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
  });
  return best;
}

function draw(dt) {
  const { root, shell, wheels } = model;
  root.position.set(car.x, 0, -car.y); root.rotation.y = car.a;
  shell.rotation.set(car.roll, 0, car.pitch);
  for (const w of wheels) { w.w.rotation.z = car.spin; w.pivot.rotation.y = w.front ? car.steer : 0; }

  let da = car.a - cam.a; da = Math.atan2(Math.sin(da), Math.cos(da));
  cam.a = cam.ready ? cam.a + da * (1 - Math.exp(-dt * 4.5)) : car.a;
  if (view === 0) {
    const c = Math.cos(cam.a), n = Math.sin(cam.a), far = 6.6 + Math.abs(car.v) * .05;
    const free = Math.max(2.4, blockedAt(car.x, car.y, car.x - c * (far + .6), car.y - n * (far + .6)) * (far + .6) - .6);
    cam.d = !cam.ready || free < cam.d ? free : cam.d + (free - cam.d) * (1 - Math.exp(-dt * 3));
    camera.position.set(car.x - c * cam.d, 2.75, -(car.y - n * cam.d));
    camera.lookAt(car.x + c * 7, 1.55, -(car.y + n * 7));
  } else if (view === 1) {
    const c = Math.cos(car.a), n = Math.sin(car.a);
    camera.position.set(car.x + c * .75, 1.35, -(car.y + n * .75));
    camera.lookAt(car.x + c * 20, 1.5, -(car.y + n * 20));
  } else {
    const c = Math.cos(cam.a), n = Math.sin(cam.a);
    camera.position.set(car.x - c * 95, 105, -(car.y - n * 95));
    camera.lookAt(car.x + c * 35, 0, -(car.y + n * 35));
  }
  shell.visible = view !== 1; cam.ready = true;
  sky.position.copy(camera.position);

  const texel = 260 / 2048, ahead = view === 2 ? 30 : 60; // passo fixo evita tremor da sombra
  const tx = Math.round((car.x + Math.cos(cam.a) * ahead) / texel) * texel, tz = Math.round(-(car.y + Math.sin(cam.a) * ahead) / texel) * texel;
  sun.target.position.set(tx, 0, tz); sun.position.copy(SUN).multiplyScalar(350).add(sun.target.position);
  renderer.render(scene, camera);
}

let last = 0, left = 0, plateT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - last) / 1000 || 0); last = now;
  if (running) {
    for (left += dt; left >= 1 / 120; left -= 1 / 120) step(1 / 120);
    plateT += dt;
    if (plateT > .15) { updatePlate(plateT); plateT = 0; }
    $("kmh").textContent = Math.round(Math.abs(car.v) * 3.6);
    if (now > alertUntil) $("alert").classList.remove("on");
  }
  draw(dt);
}

// ------------------------------------------------------------------ interface

function openMenu(open) {
  document.body.classList.toggle("menu", open); running = !open; keys.clear();
  if (open) $("places").querySelector("button")?.focus({ preventScroll: true });
  else $("view").focus({ preventScroll: true });
}
const ACT = {
  cam() { view = (view + 1) % 3; cam.ready = false; },
  reset() { place(car.x, car.y, car.a, true); },
  menu() { openMenu(running); },
};
const ALIAS = { KeyW: "ArrowUp", KeyS: "ArrowDown", KeyA: "ArrowLeft", KeyD: "ArrowRight" };
const ONCE = { KeyC: "cam", KeyR: "reset", KeyM: "menu", Escape: "menu" };
addEventListener("keydown", (e) => {
  if (!city || e.ctrlKey || e.metaKey || e.altKey) return;
  const act = ONCE[e.code];
  if (act) { if (!e.repeat && (running || act === "menu")) ACT[act](); return; }
  const k = ALIAS[e.code] || e.code;
  if (running && (k.startsWith("Arrow") || k === "Space")) { keys.add(k); e.preventDefault(); }
});
addEventListener("keyup", (e) => keys.delete(ALIAS[e.code] || e.code));
addEventListener("blur", () => keys.clear());
for (const b of document.querySelectorAll("[data-act]")) b.onclick = () => { ACT[b.dataset.act](); if (running) $("view").focus(); };
for (const b of document.querySelectorAll("[data-key]")) {
  const set = (on) => (e) => { e.preventDefault(); keys[on ? "add" : "delete"](b.dataset.key); b.classList.toggle("on", on); };
  b.addEventListener("pointerdown", set(true));
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, set(false));
  b.addEventListener("contextmenu", (e) => e.preventDefault());
}

async function start() {
  city = null;
  const data = await loadCity();
  data.coastPts = unpack(data.coast);
  data.roadsX = data.roads.map(([n, prio, w, walk, one, under, p]) => ({ name: data.names[n] || "", prio, w: w / 10, walk: walk / 10, one: !!one, p: unpack(p) }))
    .filter((r) => r.p.length > 1);
  data.hoods = data.hoods.map(([name, p]) => ({ name, ring: unpack(p) }));

  data.roadGrid = new Grid(40);
  for (const r of data.roadsX) for (let i = 1; i < r.p.length; i++) {
    const a = r.p[i - 1], b = r.p[i];
    data.roadGrid.add(a.x, a.y, b.x, b.y, { ax: a.x, ay: a.y, bx: b.x, by: b.y, r });
  }
  solid = new Grid(12);
  const wall = (a, b, msg) => solid.add(a.x, a.y, b.x, b.y, { ax: a.x, ay: a.y, bx: b.x, by: b.y, msg });
  for (const b of data.bld) if (!b[2]) for (const ring of b.slice(5)) {
    const r = unpack(ring);
    for (let i = 0; i < r.length; i++) wall(r[i], r[(i + 1) % r.length]);
  }
  for (const ring of data.solids) { const r = unpack(ring); for (let i = 0; i < r.length; i++) wall(r[i], r[(i + 1) % r.length]); }
  for (let i = 1; i < data.coastPts.length; i++) wall(data.coastPts[i - 1], data.coastPts[i], "Daqui em diante é mar");
  const [x0, y0, x1, y1] = data.box, I = PLAY_INSET;
  const lim = [[x0 + I, y0 + I], [x1 - I, y0 + I], [x1 - I, y1], [x0 + I, y1]].map(([x, y]) => ({ x, y }));
  for (let i = 0; i < 4; i++) { // em pedaços, para não encher a grade com caixas enormes
    const a = lim[i], b = lim[(i + 1) % 4], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 12);
    const at = (t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    for (let k = 0; k < n; k++) wall(at(k / n), at((k + 1) / n), "Fim da área do protótipo");
  }

  // Em vielas, o canto de uma casa às vezes invade o eixo da rua no mapa. Essas
  // paredes não colidem, para nenhuma via pública ficar bloqueada.
  for (const r of data.roadsX) if (r.prio) for (let i = 1; i < r.p.length; i++) {
    const a = r.p[i - 1], b = r.p[i], n = Math.ceil(a.distanceTo(b));
    for (let k = 0; k <= n; k++) {
      const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n;
      solid.each(x, y, 1.1, (s) => { if (!s.msg && onSeg(x, y, s).d < 1.1) s.soft = true; });
    }
  }

  const { group, pavilions } = buildBuildings(data, renderer);
  scene.add(buildGround(data), group, buildTrees(data, solid), buildLandmarks(data, pavilions), await buildSigns(data));
  model = buildCar(); scene.add(model.root);
  for (const k of ["roads", "lines", "arrows", "zebras", "areas", "paths", "coast", "trees", "signs", "totems"]) delete data[k];
  city = data;

  const [la, lo] = data.origin, f = la * Math.PI / 180;
  const ky = 111132.95 - 559.85 * Math.cos(2 * f) + 1.18 * Math.cos(4 * f), kx = 111412.88 * Math.cos(f) - 93.5 * Math.cos(3 * f);
  const go = (p) => place((p[3] - lo) * kx, (p[2] - la) * ky, 0, p[4] || true);
  for (const p of PLACES) {
    const b = document.createElement("button"), s = document.createElement("span");
    b.type = "button"; b.append(p[0], s); s.textContent = p[1];
    b.onclick = () => { go(p); openMenu(false); };
    $("places").append(b);
  }
  go(PLACES[0]);
  $("status").textContent = "Escolha onde começar. As ruas, os sentidos e a altura dos prédios vêm do mapa real.";
  window.game = { car, keys, city, place, solid, renderer, scene, camera, step, setView: (v) => { view = v; cam.ready = false; }, at: () => here, go: (i) => go(PLACES[i]) };
  requestAnimationFrame(frame);
}

start().catch((e) => {
  console.error(e);
  $("status").textContent = "Não foi possível carregar a cidade: " + e.message;
});
