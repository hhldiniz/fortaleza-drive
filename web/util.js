// Funções puras: rodam na página e no worker.
import * as THREE from "./vendor/three.module.min.js";

export const lin = (hex) => { const c = new THREE.Color(hex); return [c.r * 255, c.g * 255, c.b * 255]; };

export function unpack(a) {
  const out = new Array(a.length / 2);
  let x = 0, y = 0;
  for (let i = 0; i < a.length; i += 2) {
    x += a[i]; y += a[i + 1];
    out[i / 2] = new THREE.Vector2(x / 10, y / 10); // triangulateShape exige Vector2
  }
  return out;
}

export function merge(parts) { // [[geometria, cor], ...] -> uma geometria com cor por vértice
  const p = [], n = [], c = [];
  for (const [geo, hex] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo, col = lin(hex);
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const v of g.attributes.position.array) p.push(v);
    for (const v of g.attributes.normal.array) n.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) c.push(col[0], col[1], col[2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(c), 3, true));
  return g;
}

export class Buf { // vetor tipado que cresce; gasta bem menos memória que um Array comum
  constructor(Type) { this.a = new Type(1024); this.length = 0; }
  push(...v) {
    if (this.length + v.length > this.a.length) { const b = new this.a.constructor(this.a.length * 2); b.set(this.a); this.a = b; }
    for (let i = 0; i < v.length; i++) this.a[this.length++] = v[i];
  }
  done() { const r = this.a.slice(0, this.length); this.a = null; return r; }
}

// Depois de enviar à GPU, solta a cópia em memória.
export const attr = (array, size, normalized) => new THREE.BufferAttribute(array, size, normalized).onUpload(function () { this.array = null; });

export function onSeg(px, py, s) { // ponto mais próximo no segmento
  const dx = s.bx - s.ax, dy = s.by - s.ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - s.ax) * dx + (py - s.ay) * dy) / l)) : 0;
  const x = s.ax + dx * t, y = s.ay + dy * t;
  return { x, y, d: Math.hypot(px - x, py - y) };
}

export function inRing(x, y, r) {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i].y > y) !== (r[j].y > y) && x < (r[j].x - r[i].x) * (y - r[i].y) / (r[j].y - r[i].y) + r[i].x) hit = !hit;
  return hit;
}

// Índice espacial de segmentos em vetores tipados: monta no worker, viaja sem
// cópia e é consultado a cada passo da física sem criar lixo.
export function indexSegs(segs, cell) { // segs: [ax, ay, bx, by, ...]
  const n = segs.length / 4, seg = new Float32Array(segs), b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < seg.length; i += 2) {
    b[0] = Math.min(b[0], seg[i]); b[1] = Math.min(b[1], seg[i + 1]); b[2] = Math.max(b[2], seg[i]); b[3] = Math.max(b[3], seg[i + 1]);
  }
  if (!n) return { n, box: null };
  const nx = Math.floor((b[2] - b[0]) / cell) + 1, ny = Math.floor((b[3] - b[1]) / cell) + 1, start = new Uint32Array(nx * ny + 1);
  const cells = (k, fn) => {
    const o = k * 4, X = (v) => Math.min(nx - 1, Math.floor((v - b[0]) / cell)), Y = (v) => Math.min(ny - 1, Math.floor((v - b[1]) / cell));
    const i0 = X(Math.min(seg[o], seg[o + 2])), i1 = X(Math.max(seg[o], seg[o + 2])), j0 = Y(Math.min(seg[o + 1], seg[o + 3])), j1 = Y(Math.max(seg[o + 1], seg[o + 3]));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i);
  };
  for (let k = 0; k < n; k++) cells(k, (c) => start[c + 1]++);
  for (let c = 0; c < nx * ny; c++) start[c + 1] += start[c];
  const item = new Uint32Array(start[nx * ny]), at = start.slice();
  for (let k = 0; k < n; k++) cells(k, (c) => { item[at[c]++] = k; });
  return { n, box: b, cell, nx, ny, seg, start, item, seen: new Uint32Array(n) };
}

let stamp = 0;
const S = { ax: 0, ay: 0, bx: 0, by: 0, k: 0, t: null };
// Chama fn(s) para cada segmento perto do ponto (s.k = índice, s.t = bloco). s é reaproveitado: não guarde.
export function eachSeg(g, x, y, r, fn, ox = 0, oy = 0, tile = null) {
  if (!g.n) return;
  const lx = x - ox, ly = y - oy, b = g.box;
  if (lx + r < b[0] || ly + r < b[1] || lx - r > b[2] || ly - r > b[3]) return;
  const st = ++stamp, C = (v, m) => Math.max(0, Math.min(m - 1, Math.floor(v / g.cell)));
  const i0 = C(lx - r - b[0], g.nx), i1 = C(lx + r - b[0], g.nx), j0 = C(ly - r - b[1], g.ny), j1 = C(ly + r - b[1], g.ny);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = j * g.nx + i;
    for (let q = g.start[c]; q < g.start[c + 1]; q++) {
      const k = g.item[q];
      if (g.seen[k] === st) continue;
      g.seen[k] = st;
      S.ax = g.seg[k * 4] + ox; S.ay = g.seg[k * 4 + 1] + oy; S.bx = g.seg[k * 4 + 2] + ox; S.by = g.seg[k * 4 + 3] + oy; S.k = k; S.t = tile;
      fn(S);
    }
  }
}
