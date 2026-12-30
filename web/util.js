import * as THREE from "three";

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
