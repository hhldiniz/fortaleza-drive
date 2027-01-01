// Marcos modelados à mão, a partir de fotos com licença livre do Wikimedia Commons.
// Posições e contornos vêm do OpenStreetMap; proporções são aproximadas.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";
import { merge, unpack } from "./util.js";
import { H } from "./relief.js";

const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const tri = (half, y0, y1, depth) => new THREE.ExtrudeGeometry(new THREE.Shape([[-half, y0], [half, y0], [0, y1]].map(([a, b]) => new THREE.Vector2(a, b))), { depth, bevelEnabled: false });
const ridgeX = (x0, x1, half, y0, y1, z = 0) => tri(half, y0, y1, x1 - x0).rotateY(Math.PI / 2).translate(x0, 0, z); // cumeeira ao longo de x
const ridgeZ = (z0, z1, half, y0, y1, x = 0) => tri(half, y0, y1, z1 - z0).translate(x, 0, z0);
const spire = (x, z, r, y0, y1, n = 8) => new THREE.ConeGeometry(r, y1 - y0, n).rotateY(Math.PI / n).translate(x, (y0 + y1) / 2, z);
const solid = (parts) => { const m = new THREE.Mesh(merge(parts), lit(new THREE.MeshLambertMaterial({ vertexColors: true }))); m.castShadow = m.receiveShadow = true; return m; };

function canvas(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function plate(tex, w, h, x, y, z, ry) { // y = base
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lit(new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: .4 })));
  m.position.set(x, y + h / 2, z); m.rotation.y = ry; m.receiveShadow = true;
  return m;
}

const STONE = "#c4beb0", LIGHT = "#ddd6c5", DARK = "#6b665c", HOLE = "#2d2c2b";

function arch(g, x, y, w, h, col) {
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.fill();
}
function rose(g, cx, cy, r) {
  const disc = (x, y, q, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, q, 0, 7); g.fill(); };
  disc(cx, cy, r * 1.22, LIGHT); disc(cx, cy, r * 1.1, DARK); disc(cx, cy, r, HOLE);
  g.strokeStyle = "#e6e0d1"; g.lineWidth = r * .07;
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    g.beginPath(); g.ellipse(cx + Math.cos(a) * r * .57, cy + Math.sin(a) * r * .57, r * .38, r * .2, a, 0, 7); g.stroke();
  }
  g.beginPath(); g.arc(cx, cy, r * .17, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, r * .97, 0, 7); g.stroke();
}
function louver(g, x, y, w, h) { // par de vãos com venezianas de concreto
  arch(g, x - w * .14, y - w * .14, w * 1.28, h + w * .14, LIGHT); arch(g, x, y, w, h, DARK);
  for (const k of [.06, .54]) { arch(g, x + w * k, y + w * .14, w * .4, h - w * .14, HOLE); g.fillStyle = LIGHT; for (let v = y + w * .5; v < y + h; v += w * .2) g.fillRect(x + w * k, v, w * .4, w * .07); }
}

function cathedral() {
  const st = 0xc4beb0, dk = 0x8a8477, rf = 0x59554d, lt = 0xd6cfbf, P = [], g = new THREE.Group();
  P.push([box(-7, 62, -4, 0, -15, 15), 0xb3ada0]); // embasamento, para o terreno inclinado
  P.push([box(-7, 1, 0, .5, -17, 17), 0xb3ada0], [box(-5, 1, .5, 1, -16, 16), 0xbdb7a9]);
  P.push([box(3, 62, 0, 25, -7, 7), st], [ridgeX(2, 62, 7.4, 25, 28.5), rf]); // nave
  P.push([box(2, 3, 0, 26, -6.5, 6.5), st], [ridgeX(1.6, 3.2, 7, 26, 32), lt]); // empena da fachada
  for (const s of [-1, 1]) {
    const z = s * 10.4;
    P.push([box(10, 48, 0, 12.5, Math.min(s * 7, s * 14), Math.max(s * 7, s * 14)), st], [box(9.5, 48, 12.5, 13.3, Math.min(s * 7, s * 14.4), Math.max(s * 7, s * 14.4)), rf]); // naves laterais
    for (let x = 14; x <= 36; x += 5.5) { // contrafortes
      P.push([box(x - .5, x + .5, 0, 16, Math.min(s * 13.6, s * 15), Math.max(s * 13.6, s * 15)), st], [spire(x, s * 14.3, 1, 16, 19.5, 4), dk]);
      P.push([box(x - .35, x + .35, 24.5, 27.5, s * 7.2 - .4, s * 7.2 + .4), dk], [spire(x, s * 7.2, .7, 27.5, 30, 4), dk]);
    }
    // Torres
    P.push([box(1.4, 10.6, 0, 36, z - 4.6, z + 4.6), st], [box(1, 11, 35.4, 36.4, z - 5, z + 5), dk]);
    P.push([box(1.9, 10.1, 36, 47, z - 4.1, z + 4.1), st], [box(1.5, 10.5, 46.6, 47.6, z - 4.5, z + 4.5), dk]);
    P.push([box(2.3, 9.7, 47, 52, z - 3.7, z + 3.7), dk], [box(1.9, 10.1, 51.8, 52.7, z - 4.1, z + 4.1), rf]);
    P.push([spire(6, z, 3.9, 52.7, 75), lt], [spire(6, z, 4.25, 52.7, 56, 8), dk]);
    for (const a of [-1, 1]) for (const b of [-1, 1]) {
      P.push([box(6 + a * 4.6 - .7, 6 + a * 4.6 + .7, 0, 38, z + b * 4.6 - .7, z + b * 4.6 + .7), lt], [spire(6 + a * 4.6, z + b * 4.6, 1.1, 38, 41, 4), dk]);
      P.push([spire(6 + a * 3.4, z + b * 3.4, .85, 52.7, 59, 4), dk]);
    }
    // Pórtico lateral, transepto e absidíola
    P.push([box(23.5, 34, 0, 10, Math.min(s * 14, s * 26), Math.max(s * 14, s * 26)), st], [ridgeZ(Math.min(s * 14, s * 26.4), Math.max(s * 14, s * 26.4), 5.7, 10, 13.5, 28.75), rf]);
    P.push([box(37.5, 48, 0, 25, Math.min(s * 7, s * 22), Math.max(s * 7, s * 22)), st], [ridgeZ(Math.min(0, s * 21.6), Math.max(0, s * 21.6), 5.6, 25, 30.4, 42.75), rf], [ridgeZ(s * 22 - .35, s * 22 + .35, 5.6, 25, 31, 42.75), lt]);
    P.push([new THREE.CylinderGeometry(4.2, 4.2, 9, 10).translate(42.75, 4.5, s * 22.5), st], [spire(42.75, s * 22.5, 4.6, 9, 12, 10), rf]);
    for (const a of [37.5, 48]) P.push([box(a - .8, a + .8, 0, 27.5, s * 22 - .8, s * 22 + .8), lt], [spire(a, s * 22, 1.2, 27.5, 31.5, 4), dk]);
  }
  P.push([new THREE.CylinderGeometry(7.6, 7.6, 11, 8).rotateY(Math.PI / 8).translate(42.9, 31.5, 0), st], [new THREE.CylinderGeometry(8, 8, .8, 8).rotateY(Math.PI / 8).translate(42.9, 37, 0), dk], [spire(42.9, 0, 8, 37.4, 42), rf]);
  P.push([box(42.6, 43.2, 41.5, 47.3, -.3, .3), lt], [box(42.6, 43.2, 45, 45.6, -1.4, 1.4), lt]);
  P.push([new THREE.CylinderGeometry(7, 7, 24, 14).translate(62, 12, 0), st], [spire(62, 0, 7.4, 24, 28.5, 14), rf]); // abside
  P.push([new THREE.CylinderGeometry(16, 16, 12, 18).translate(65.5, 6, 0), st], [spire(65.5, 0, 16.4, 12, 14.7, 18), rf]);
  g.add(solid(P));

  const front = canvas(440, 960, (c, w, h) => {
    c.fillStyle = STONE; c.fillRect(0, 0, w, h);
    arch(c, w * .1, h * .05, w * .8, h * .5, LIGHT); arch(c, w * .14, h * .07, w * .72, h * .48, STONE);
    rose(c, w / 2, h * .25, w * .29);
    c.fillStyle = HOLE; for (let i = 0; i < 9; i++) arch(c, w * (.13 + i * .084), h * .47, w * .055, h * .07, HOLE);
    c.fillStyle = LIGHT; c.fillRect(0, h * .55, w, h * .012); for (let i = 0; i < 22; i++) { c.fillStyle = i % 2 ? LIGHT : DARK; c.fillRect(i * w / 22, h * .562, w / 22, h * .03); } c.fillStyle = LIGHT; c.fillRect(0, h * .592, w, h * .012);
    c.fillStyle = LIGHT; c.beginPath(); c.moveTo(w * .04, h * .74); c.lineTo(w / 2, h * .61); c.lineTo(w * .96, h * .74); c.lineTo(w * .96, h); c.lineTo(w * .04, h); c.fill();
    for (let i = 0; i < 6; i++) arch(c, w * (.12 + i * .04), h * (.70 + i * .017), w * (.76 - i * .08), h, i % 2 ? STONE : DARK);
    c.fillStyle = HOLE; c.fillRect(w * .37, h * .85, w * .26, h * .15); rose(c, w / 2, h * .81, w * .05);
  });
  g.add(plate(front, 11.6, 25.4, 1.93, .6, 0, -Math.PI / 2));
  const tower = canvas(300, 1700, (c, w, h) => { // 47 m de altura
    const y = (m) => h * (1 - m / 47); // metros -> pixels
    const k = c.createLinearGradient(0, 0, 0, h); k.addColorStop(0, "#8f897c"); k.addColorStop(.25, STONE); k.addColorStop(1, "#cbc5b5"); c.fillStyle = k; c.fillRect(0, 0, w, h);
    louver(c, w * .29, y(45), w * .42, y(37.5) - y(45)); louver(c, w * .29, y(27), w * .42, y(17) - y(27));
    c.fillStyle = DARK; for (const m of [36, 29.8, 15.4]) c.fillRect(0, y(m), w, h * .008);
    c.fillStyle = HOLE; for (const m of [33, 12.6]) { c.beginPath(); c.arc(w / 2, y(m), w * .08, 0, 7); c.fill(); }
    for (let i = 0; i < 12; i++) { c.fillStyle = i % 2 ? LIGHT : DARK; c.fillRect(i * w / 12, y(16.6), w / 12, h * .02); }
    arch(c, w * .2, y(10.4), w * .6, y(0) - y(10.4), LIGHT); arch(c, w * .27, y(9.8), w * .46, y(0) - y(9.8), STONE); arch(c, w * .33, y(9), w * .34, y(0) - y(9), HOLE);
  });
  const lower = tower.clone(), upper = tower.clone();
  lower.repeat.set(1, 35 / 47); upper.repeat.set(1, 10.4 / 47); upper.offset.set(0, 36.4 / 47);
  for (const s of [-1, 1]) {
    const z = s * 10.4;
    g.add(plate(lower, 7.6, 35, 1.33, .4, z, -Math.PI / 2), plate(upper, 7.6, 10.2, 1.83, 36.4, z, -Math.PI / 2));
    const out = s > 0 ? 0 : Math.PI;
    g.add(plate(lower, 7.6, 35, 6, .4, z + s * 4.67, out), plate(upper, 7.6, 10.2, 6, 36.4, z + s * 4.17, out));
    g.add(plate(upper, 7.6, 10.2, 10.17, 36.4, z, Math.PI / 2), plate(upper, 7.6, 10.2, 6, 36.4, z - s * 4.17, out + Math.PI));
  }
  const bay = canvas(220, 480, (c, w, h) => { c.fillStyle = STONE; c.fillRect(0, 0, w, h); arch(c, w * .14, h * .1, w * .72, h * .82, LIGHT); arch(c, w * .22, h * .15, w * .56, h * .77, DARK); arch(c, w * .28, h * .26, w * .19, h * .66, HOLE); arch(c, w * .53, h * .26, w * .19, h * .66, HOLE); c.fillStyle = DARK; c.fillRect(0, h * .97, w, h * .03); });
  const row = (n) => { const t = bay.clone(); t.wrapS = THREE.RepeatWrapping; t.repeat.set(n, 1); return t; };
  const end = canvas(420, 1000, (c, w, h) => { c.fillStyle = STONE; c.fillRect(0, 0, w, h); arch(c, w * .1, h * .06, w * .8, h * .5, LIGHT); arch(c, w * .14, h * .08, w * .72, h * .48, STONE); rose(c, w / 2, h * .26, w * .3); for (let i = 0; i < 7; i++) arch(c, w * (.16 + i * .1), h * .47, w * .07, h * .08, HOLE); });
  const drum = row(2);
  for (const s of [-1, 1]) {
    const out = s > 0 ? 0 : Math.PI;
    g.add(plate(row(5), 27, 11, 24, 13.4, s * 7.06, out), plate(row(5), 27, 11, 24, .8, s * 14.06, out));
    g.add(plate(end, 8.8, 24.6, 42.75, .4, s * 22.07, out));
    for (const [x, r] of [[37.44, -Math.PI / 2], [48.06, Math.PI / 2]]) g.add(plate(row(2), 11, 11, x, 13.4, s * 14.6, r));
  }
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; g.add(plate(drum, 5, 6, 42.9 + Math.sin(a) * 7.08, 29.8, Math.cos(a) * 7.08, a)); }
  g.position.set(-2191.2, H(-2165, 212), -204); g.rotation.y = Math.atan2(-.28, .96);
  return g;
}

function truss(P, a, b, y, red) { // ponte treliçada entre dois pontos {x, y}
  const L = Math.hypot(b.x - a.x, b.y - a.y), ang = Math.atan2(b.y - a.y, b.x - a.x), n = Math.max(1, Math.round(L / 3)), s = L / n;
  const put = (g, c) => P.push([g.rotateY(ang).translate(a.x, 0, -a.y), c]);
  put(box(0, L, y, y + .3, -1.6, 1.6), 0x8b8680);
  for (const z of [-1.6, 1.6]) {
    for (const h of [y + .1, y + 3.1]) put(box(0, L, h, h + .28, z - .14, z + .14), red);
    for (let i = 0; i <= n; i++) put(box(i * s - .12, i * s + .12, y, y + 3.2, z - .12, z + .12), red);
    for (let i = 0; i < n; i++) put(box(-Math.hypot(s, 3) / 2, Math.hypot(s, 3) / 2, -.1, .1, -.1, .1).rotateZ((i % 2 ? -1 : 1) * Math.atan2(3, s)).translate((i + .5) * s, y + 1.7, z), red);
  }
  for (let i = 0; i <= n; i++) put(box(i * s - .1, i * s + .1, y + 3.1, y + 3.35, -1.6, 1.6), red);
}

function dragao(city) {
  const P = [], red = 0xa3202b, white = 0xf1efe9, tile = 0xc9773f;
  const ends = [];
  for (const [layer, p] of city.red) {
    if (layer < 2) continue;
    const q = unpack(p);
    for (let i = 1; i < q.length; i++) truss(P, q[i - 1], q[i], 5.6, red);
    ends.push(q[0], q[q.length - 1]);
  }
  ends.sort((a, b) => a.y - b.y); // liga os trechos e fecha com as torres brancas
  if (ends.length >= 4) truss(P, ends[1], ends[2], 5.6, red);
  const lo = ends[0], hi = ends[ends.length - 1], d = Math.hypot(hi.x - lo.x, hi.y - lo.y), ux = (hi.x - lo.x) / d, uy = (hi.y - lo.y) / d;
  const a = Math.atan2(uy, ux);
  for (const [e, s] of [[lo, -1], [hi, 1]]) {
    const cx = e.x + ux * s * 2.4, cy = e.y + uy * s * 2.4, put = (g, c) => P.push([g.rotateY(a).translate(cx, 0, -cy), c]);
    for (const x of [-1, 1]) for (const z of [-1, 1]) put(box(x * 2 - .45, x * 2 + .45, -4, 9, z * 2 - .45, z * 2 + .45), white);
    put(box(-2.45, 2.45, 8.6, 14, -2.45, 2.45), white); put(spire(0, 0, 3, 14, 16.6, 4), tile);
    put(box(-2.5, 2.5, 5.3, 5.6, -2.5, 2.5), white);
  }
  const dome = [-1692, 549.5]; // Planetário Rubens de Azevedo
  P.push([new THREE.CylinderGeometry(7.6, 7.6, 13, 24).translate(dome[0], 2.5, -dome[1]), white], [new THREE.SphereGeometry(7, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).translate(dome[0], 9, -dome[1]), 0xdfe3e4]);
  const m = solid(P); m.position.y = H((lo.x + hi.x) / 2, (lo.y + hi.y) / 2);
  return m;
}

function pier() { // Ponte dos Ingleses
  const a = { x: -1298, y: 994 }, b = { x: -1266, y: 1131 }, P = [], w = 0xf4f3ee, L = Math.hypot(b.x - a.x, b.y - a.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
  const put = (g, c) => P.push([g.rotateY(ang).translate(a.x, 0, -a.y), c]);
  put(box(0, L, .7, 1.1, -5, 5), 0xd2cfc7); put(box(0, L, .3, 1.2, -5.2, -4.9), w); put(box(0, L, .3, 1.2, 4.9, 5.2), w);
  put(box(-100, .5, 0, .12, -17, 5), 0xd8d5cd); // esplanada dos quiosques
  for (const z of [-5, 5]) {
    put(box(0, L, 2.1, 2.25, z - .1, z + .1), w);
    for (let x = 0; x < L; x += 2.4) {
      put(box(x - .12, x + .12, 1.1, 2.4, z - .14, z + .14), w);
      for (const k of [-1, 1]) put(box(-1.25, 1.25, -.05, .05, -.05, .05).rotateZ(k * .38).translate(x + 1.2, 1.65, z), w);
    }
  }
  for (let x = 4; x < L; x += 14) for (const z of [-4.6, 4.6]) { put(box(x - .08, x + .08, 1.1, 6, z - .08, z + .08), 0xe6e6e2); put(new THREE.CylinderGeometry(.5, .3, .2, 8).translate(x, 6, z), 0x44484a); }
  for (const x of [L * .5, L * .5 + 16]) { // quiosques
    put(new THREE.CylinderGeometry(2.8, 2.8, 3, 8).translate(x, 2.6, 0), 0xcfe0d2); put(spire(x, 0, 4.6, 4, 6, 8), w); put(box(x - .6, x + .6, 5.6, 7.4, -.6, .6), 0xcfe0d2); put(spire(x, 0, 1.4, 7.4, 8.1, 8), w);
  }
  for (let x = 2; x < L; x += 9) for (const z of [-3.6, 3.6]) put(new THREE.CylinderGeometry(.35, .35, 12, 8).translate(x, -5.3, z), 0xb9b5aa); // estacas
  put(box(L - 18, L - 15, 1.1, 9.5, -1.5, 1.5), w); put(box(L - 19, L - 14, 9.5, 9.8, -2.5, 2.5), w); put(spire(L - 16.5, 0, 3.4, 9.8, 11, 4), w); // torre
  const m = solid(P); m.position.y = Math.max(1, H(a.x, a.y));
  return m;
}

// Pavilhão branco com beiral, para os quiosques da Ponte dos Ingleses.
export function pavilion(ring, P) {
  const c = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, y: s.y + p.y / ring.length }), { x: 0, y: 0 });
  const wide = ring.map((p) => { const d = Math.hypot(p.x - c.x, p.y - c.y) || 1; return { x: p.x + (p.x - c.x) / d * 1.8, y: p.y + (p.y - c.y) / d * 1.8 }; });
  const tris = (list, col) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(list.flat(), 3)); g.computeVertexNormals(); P.push([g, col]); };
  const V = (p, h) => [p.x, h, -p.y], wall = [], roof = [], eave = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], a = wide[i], b = wide[(i + 1) % ring.length];
    wall.push(V(p, 0), V(q, 0), V(q, 3), V(p, 0), V(q, 3), V(p, 3));
    eave.push(V(a, 3), V(b, 3), V(b, 3.4), V(a, 3), V(b, 3.4), V(a, 3.4));
    roof.push(V(a, 3.4), V(b, 3.4), [c.x, 6, -c.y]);
  });
  tris(wall, 0xd5e2d4); tris(eave, 0xf6f5f0); tris(roof, 0xf6f5f0);
  P.push([new THREE.CylinderGeometry(.8, .8, 1.8, 8).translate(c.x, 6.3, -c.y), 0xcfe0d2], [new THREE.ConeGeometry(1.7, .8, 8).translate(c.x, 7.6, -c.y), 0xf6f5f0]);
}

// Pontas de torre e telhados de duas águas, sobre volumes do mapa conferidos em foto.
export function caps(city, P) {
  for (const [i, kind, h10, col] of city.caps) {
    const b = city.bld[i], ring = unpack(b[5]), y = b[0] / 10, h = h10 / 10;
    let a = 0, best = 0;
    ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length], d = p.distanceTo(q); if (d > best) { best = d; a = Math.atan2(q.y - p.y, q.x - p.x); } });
    const u = ring.map((p) => p.x * Math.cos(a) + p.y * Math.sin(a)), v = ring.map((p) => p.y * Math.cos(a) - p.x * Math.sin(a));
    const u0 = Math.min(...u), u1 = Math.max(...u), v0 = Math.min(...v), v1 = Math.max(...v), L = (u1 - u0) / 2, W = (v1 - v0) / 2;
    const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, x = cu * Math.cos(a) - cv * Math.sin(a), n = cu * Math.sin(a) + cv * Math.cos(a), r = Math.min(L, W);
    const put = (g, c = col) => P.push([g.rotateY(a).translate(x, y, -n), c]);
    if (kind === 0) { // agulha com quatro pináculos
      put(box(-r - .25, r + .25, -.25, .25, -r - .25, r + .25)); put(spire(0, 0, r * .98, .2, h, 8));
      for (const s of [-1, 1]) for (const t of [-1, 1]) put(spire(s * r * .8, t * r * .8, r * .2, .2, Math.min(2.4, h * .3), 4));
      put(box(-.08, .08, h - .2, h + 1.4, -.08, .08), 0x6b665c); put(box(-.45, .45, h + .7, h + .86, -.08, .08), 0x6b665c);
    } else if (kind === 1) {
      put(new THREE.CylinderGeometry(r * .92, r * .92, h * .35, 16).translate(0, h * .175, 0)); put(new THREE.SphereGeometry(r * .92, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, h * .5 / (r * .92), 1).translate(0, h * .35, 0));
      put(spire(0, 0, r * .16, h * .82, h, 6));
    } else if (kind === 2) put(ridgeX(-L - .3, L + .3, W + .3, 0, h));
    else { put(box(-.18, .18, 0, h, -.18, .18)); put(box(-h * .28, h * .28, h * .62, h * .62 + .36, -.18, .18)); }
  }
}

// Casa da Rua Medelim, 3185: muro liso com a porta à esquerda, o número inclinado e o telhado atrás.
// Origem no canto leste da fachada; x = para a direita de quem olha da rua, z = para a rua.
function medelim() {
  const a = { x: -13624.61, y: -7207.65 }, b = { x: -13634.14, y: -7206.47 }, L = Math.hypot(b.x - a.x, b.y - a.y), P = [], g = new THREE.Group();
  const wall = 0xa3a29d, band = 0x77767a, dark = 0x37363a, door = 1.93;
  P.push([box(-.02, L, -.8, 3.36, -.2, .06), wall], [box(-.06, L + .04, 3.3, 3.46, -.22, .13), 0x8f8e8a]); // muro e pingadeira
  P.push([box(door - .82, door + .82, 0, 2.52, .05, .09), band]); // moldura pintada em volta da porta
  for (const x of [door - .5, door + .42]) P.push([box(x, x + .08, 0, 2.34, .05, .13), dark]);
  P.push([box(door - .5, door + .5, 2.26, 2.36, .05, .13), dark], [box(door - .6, door + .6, -.5, .06, 0, .4), 0x8a8880]); // verga e batente
  P.push([new THREE.CylinderGeometry(.055, .055, .5, 10).rotateX(Math.PI / 2 + .25).translate(.2, 3.02, .24), 0xd9d6cc]); // cano da calha
  P.push([ridgeZ(-11, -3.2, 2.6, 3.3, 4.5, 3.4), 0x7d4a36]); // telhado de duas águas, recuado
  g.add(solid(P));
  const room = canvas(168, 440, (c, w, h) => { // porta aberta: sala clara ao fundo e a folha encostada à direita
    c.fillStyle = "#b9b4aa"; c.fillRect(0, 0, w, h); c.fillStyle = "#8f8a80"; c.fillRect(0, h * .84, w, h * .16);
    c.fillStyle = "#4a3b33"; c.fillRect(w * .06, h * .25, w * .38, h * .22); c.fillStyle = "#8d7460"; c.fillRect(w * .1, h * .27, w * .3, h * .18);
    c.fillStyle = "#3b3a3e"; c.fillRect(w * .56, 0, w * .44, h); c.fillStyle = "#2c2b2f"; c.fillRect(w * .62, h * .06, w * .32, h * .88);
  });
  const open = plate(room, .88, 2.28, door, .02, .095, 0); open.material.emissive.set(0xffffff); open.material.emissiveMap = room; open.material.emissiveIntensity = .22;
  const digits = canvas(256, 128, (c, w, h) => { c.font = "800 112px Overpass, system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#4b4a48"; c.fillText("3185", w / 2 + 4, h * .56 + 4); c.fillStyle = "#f4ecca"; c.fillText("3185", w / 2, h * .56); });
  const number = plate(digits, .76, .38, 0, 0, .075, 0); number.position.set(door + 1.14, 2.42, .075); number.rotation.z = .95;
  g.add(open, number);
  g.position.set(a.x, H((a.x + b.x) / 2, (a.y + b.y) / 2), -a.y); g.rotation.y = Math.atan2(b.y - a.y, b.x - a.x);
  return g;
}

export function buildLandmarks(city) {
  const g = new THREE.Group(); g.add(cathedral(), dragao(city), pier(), medelim());
  return g;
}
