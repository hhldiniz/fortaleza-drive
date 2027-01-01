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

function textured(g, geo, map, more = {}) { // malha com textura repetida, vista dos dois lados
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const m = new THREE.Mesh(geo, lit(new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, ...more }))); m.castShadow = m.receiveShadow = true; g.add(m);
  return m;
}
function join(list) { // geometrias com a mesma textura numa só
  const geo = new THREE.BufferGeometry(), all = list.map((x) => x.index ? x.toNonIndexed() : x);
  for (const [k, n] of [["position", 3], ["normal", 3], ["uv", 2]]) geo.setAttribute(k, new THREE.Float32BufferAttribute(all.flatMap((x) => [...x.attributes[k].array]), n));
  return geo;
}
const noise = (x, y, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
function tubes() { // junta tubos de três lados numa geometria
  const pos = [], nor = [], turn = Math.PI * 2 / 3;
  const bar = (a, b, r) => {
    const d = b.clone().sub(a).normalize(), u = new THREE.Vector3(Math.abs(d.y) > .9 ? 1 : 0, Math.abs(d.y) > .9 ? 0 : 1, 0).cross(d).normalize(), v = d.clone().cross(u);
    const e = [0, 1, 2].map((k) => u.clone().multiplyScalar(Math.cos(k * turn) * r).addScaledVector(v, Math.sin(k * turn) * r));
    for (let k = 0; k < 3; k++) { const p = e[k], q = e[(k + 1) % 3], n = p.clone().add(q).normalize(); for (const [m, w] of [[a, p], [a, q], [b, q], [a, p], [b, q], [b, p]]) { pos.push(m.x + w.x, m.y + w.y, m.z + w.z); nor.push(n.x, n.y, n.z); } }
  };
  const geometry = () => { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); return geo; };
  return { bar, geometry };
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

// Arena Castelão. Contornos do estádio, da esplanada e do gramado vêm do mapa (city.arena); alturas, mastros,
// fachada e arquibancada foram tirados de fotos. Altura 0 = piso da esplanada, que fica no nível da rua a oeste
// e uns 8 m acima do chão a leste.
function castelao(city) {
  const [[bowl, mouth], square, [field]] = city.arena.map((rings) => rings.map(unpack));
  const c = field.reduce((s, p) => s.addScaledVector(p, 1 / field.length), new THREE.Vector2());
  for (const r of [bowl, mouth, ...square, field]) for (const p of r) p.sub(c);
  const ground = (p) => H(p.x + c.x, p.y + c.y), base = Math.max(...square[0].map(ground)) + .1;
  const g = new THREE.Group(), P = []; g.name = "castelao"; g.position.set(c.x, base, -c.y);
  const V = (p, y) => new THREE.Vector3(p.x, y, -p.y);

  // Curvas lisas em volta do centro: raio do contorno em cada ângulo, com média dos vizinhos.
  const TURN = Math.PI * 2, STEPS = 720;
  const radius = (ring, soft) => {
    const raw = Array.from({ length: STEPS }, (_, i) => {
      const a = i / STEPS * TURN, u = Math.cos(a), v = Math.sin(a); let best = 0;
      ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length], s = p.x * v - p.y * u, t = q.x * v - q.y * u; if (s * t <= 0 && s !== t) { const m = s / (s - t); best = Math.max(best, (p.x + (q.x - p.x) * m) * u + (p.y + (q.y - p.y) * m) * v); } });
      return best;
    });
    const even = raw.map((_, i) => { let s = 0; for (let k = -soft; k <= soft; k++) s += raw[(i + k + STEPS) % STEPS]; return s / (2 * soft + 1); });
    return (a) => { const f = (a / TURN % 1 + 1) % 1 * STEPS, i = Math.floor(f); return even[i % STEPS] + (even[(i + 1) % STEPS] - even[i % STEPS]) * (f - i); };
  };
  const polar = (a, r) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
  const rim = radius(bowl, 12), hole = radius(mouth, 8);
  const BAYS = 56, SUB = 4, N = BAYS * SUB; // um mastro por vão; pontos à mesma distância uns dos outros
  const path = [0]; for (let i = 1; i <= STEPS; i++) path.push(path[i - 1] + polar(i / STEPS * TURN, rim(i / STEPS * TURN)).distanceTo(polar((i - 1) / STEPS * TURN, rim((i - 1) / STEPS * TURN))));
  const angle = [], edge = [], out = [];
  for (let i = 0, k = 0; i < N; i++) { const d = i / N * path[STEPS]; while (path[k + 1] < d) k++; angle.push((k + (d - path[k]) / (path[k + 1] - path[k])) / STEPS * TURN); edge.push(polar(angle[i], rim(angle[i]))); }
  for (let i = 0; i < N; i++) { const a = edge[(i + N - 1) % N], b = edge[(i + 1) % N]; out.push(new THREE.Vector2(b.y - a.y, a.x - b.x).normalize()); }
  const off = (i, o) => edge[i % N].clone().addScaledVector(out[i % N], o); // o = metros para fora do contorno
  const inner = (i) => polar(angle[i % N], hole(angle[i % N]));

  // Gramado: eixo maior e medidas do mapa. A arquibancada começa 7 m depois da linha, com cantos redondos.
  const long = field[1].clone().sub(field[0]), L = long.length(), W = field[2].distanceTo(field[1]), tilt = Math.atan2(long.y, long.x);
  const foot = (i) => { const a = angle[i % N] - tilt; return polar(angle[i % N], (Math.abs(Math.cos(a) / (L / 2 + 7)) ** 5 + Math.abs(Math.sin(a) / (W / 2 + 7)) ** 5) ** -.2); };
  let turf = -1e9; for (let u = -1; u <= 1; u += .1) for (let v = -1; v <= 1; v += .1) turf = Math.max(turf, ground(new THREE.Vector2(u * (L / 2 + 8), v * (W / 2 + 8)).rotateAround(new THREE.Vector2(), tilt)));
  turf += .15 - base;

  // Faixa entre duas curvas, do vão i0 ao i1; a textura anda 1 por vão.
  const band = (a, b, i0 = 0, i1 = N, rows = 1) => {
    const pos = [], uv = [], idx = [];
    for (let i = i0; i <= i1; i++) { const p = a(i), q = b(i); pos.push(p.x, p.y, p.z, q.x, q.y, q.z); uv.push(i / SUB, 0, i / SUB, rows); }
    for (let k = 0; k < (i1 - i0) * 2; k += 2) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    return geo;
  };
  const at = (o, y) => (i) => V(off(i, o), y);
  const skin = (geo, map) => textured(g, geo, map);

  // Cobertura branca que sobe até a boca, com anel translúcido na ponta.
  const roof = (f) => (i) => V(off(i, -7).lerp(inner(i), f), 27.4 + 8 * (1 - (1 - f) ** 1.5));
  for (const [a, b] of [[0, .25], [.25, .5], [.5, .76]]) P.push([band(roof(a), roof(b)), 0xf0f2f1]);
  skin(band(roof(.76), roof(1), 0, N, 5), canvas(256, 64, (k, w, h) => { k.fillStyle = "#a9b2bd"; k.fillRect(0, 0, w, h); k.fillStyle = "#e4e8ea"; for (let i = 0; i < 6; i++) k.fillRect(i * w / 6, 0, i ? 3 : 8, h); k.fillRect(0, 0, w, 5); }));
  P.push([band(roof(1), (i) => V(inner(i), 33.4)), 0x5c6165], [band((i) => V(inner(i), 33.4), at(-9, 26)), 0x8d9296]);

  // Fachada: chapa perfurada em volta e pele de vidro a oeste, entre os dois recuos do contorno.
  const west = []; for (let b = 0; b < BAYS; b++) { const p = off(b * SUB + SUB / 2, 0); if (p.x < -60 && p.y > -58 && p.y < 79) west.push(b); }
  const w0 = west[0] * SUB, w1 = (west[west.length - 1] + 1) * SUB, wall = (o, i0, i1) => [band(at(o - 8, 7), at(o - 6.2, 17), i0, i1), band(at(o - 6.2, 17), at(o - 7.4, 27.4), i0, i1)];
  const metal = wall(0, w1, w0 + N), glass = wall(1.4, w0, w1);
  for (const geo of metal) { const a = geo.attributes.uv; for (let i = 0; i < a.count; i++) a.setX(i, a.getX(i) / 4); }
  metal.forEach((geo, k) => { const a = geo.attributes.uv; for (let i = 0; i < a.count; i++) a.setY(i, (a.getY(i) + k) / 2); });
  glass.forEach((geo, k) => { const a = geo.attributes.uv; for (let i = 0; i < a.count; i++) a.setY(i, (a.getY(i) + k) / 2); });
  skin(join(metal), canvas(512, 256, (k, w, h) => {
    for (let x = 0; x < 16; x++) for (let y = 0; y < 3; y++) { // o de cima é mais claro; cada chapa reflete de um jeito
      const t = Math.round([196, 182, 156][y] + noise(x, y, 1) * 26), y0 = [0, .3, .62][y] * h, y1 = [.3, .62, 1][y] * h;
      k.fillStyle = `rgb(${t},${t + 2},${t + 7})`; k.fillRect(x * w / 16, y0, w / 16, y1 - y0); k.fillStyle = "rgba(60,64,72,.55)"; k.fillRect(x * w / 16, y0, 1.5, y1 - y0); k.fillRect(x * w / 16, y0, w / 16, 1.5);
    }
  }));
  skin(join(glass), canvas(128, 256, (k, w, h) => {
    const q = k.createLinearGradient(0, 0, 0, h); q.addColorStop(0, "#2c4257"); q.addColorStop(.42, "#50708c"); q.addColorStop(.46, "#4f574b"); q.addColorStop(1, "#7f8166"); k.fillStyle = q; k.fillRect(0, 0, w, h);
    k.fillStyle = "rgba(20,26,34,.6)"; for (let i = 0; i < 4; i++) k.fillRect(i * w / 4, 0, 2, h); for (let i = 0; i < 7; i++) k.fillRect(0, i * h / 7, w, 2);
  }));
  for (const i of [w0, w1]) { const q = (o, y) => V(off(i, o), y); const geo = new THREE.BufferGeometry().setFromPoints([q(-8, 7), q(-6.6, 7), q(-4.8, 17), q(-8, 7), q(-4.8, 17), q(-6.2, 17), q(-6.2, 17), q(-4.8, 17), q(-6, 27.4), q(-6.2, 17), q(-6, 27.4), q(-7.4, 27.4)]); P.push([geo, 0xc9cdd0]); } // quinas do vidro
  P.push([band(at(-6.4, 7), at(-15, 7.4)), 0x6f7375]); // forro do térreo recuado
  skin(band(at(-15, 0), at(-15, 7.4)), canvas(256, 128, (k, w, h) => { k.fillStyle = "#54585a"; k.fillRect(0, 0, w, h); k.fillStyle = "#25282b"; k.fillRect(w * .2, h * .34, w * .6, h * .66); k.fillStyle = "#9da2a3"; k.fillRect(0, 0, w * .05, h); k.fillRect(w * .48, h * .34, w * .04, h * .66); }));

  // Mastros treliçados de três tubos: barriga para fora, ponta inclinada sobre a cobertura.
  const { bar, geometry } = tubes();
  const OUT = [[-3.4, 0], [-.6, 8], [0, 17], [-2.2, 27], [-7.4, 37], [-11.5, 45]], IN = [[-3.6, 0], [-4.6, 8], [-4.5, 17], [-6, 27], [-9.4, 37], [-11.7, 45]], HALF = [.15, 1.1, 1.3, 1.2, .8, .1];
  for (let b = 0; b < BAYS; b++) {
    const i = b * SUB, t = new THREE.Vector2(-out[i].y, out[i].x), cut = west.includes(b) && west.includes(b - 1) ? 3 : 0; // no vidro, só uma nervura até a cobertura
    const A = OUT.map(([o, y]) => V(off(i, o), y)), [B, C] = [-1, 1].map((s) => IN.map(([o, y], k) => V(off(i, o).addScaledVector(t, s * HALF[k]), y)));
    if (cut) for (const [p, q] of [[[-4.2, 0], [-4.2, 8]], [[-4.2, 8], [-3.6, 17]], [[-3.6, 17], [-5.2, 27.4]]]) bar(V(off(i, p[0]), p[1]), V(off(i, q[0]), q[1]), .42);
    for (let k = cut; k < 5; k++) {
      for (const X of [A, B, C]) bar(X[k], X[k + 1], .2);
      const m = [A, B, C].map((X) => X[k].clone().lerp(X[k + 1], .5)); // zigue-zague em meia altura
      bar(A[k], m[1], .1); bar(m[1], A[k + 1], .1); bar(A[k], m[2], .1); bar(m[2], A[k + 1], .1); bar(B[k], m[2], .1); bar(m[2], B[k + 1], .1);
    }
  }
  for (let i = 0; i < N; i++) bar(V(off(i, -6.3), 27.6), V(off(i + 1, -6.3), 27.6), .28);
  // Guarda-corpo em volta da esplanada e dos vãos, e um poste alto junto de cada vão. O trecho da bilheteria já tem parede.
  const side = [], office = (p) => p.x + c.x < -2087;
  square.forEach((ring, n) => ring.forEach((p, k) => {
    const q = ring[(k + 1) % ring.length], d = p.distanceTo(q); if (office(p) && office(q)) return;
    const low = Math.min(ground(p), ground(q)) - base - 1, u = d / 6.5, geo = new THREE.BufferGeometry().setFromPoints([V(p, low), V(q, low), V(q, 0), V(p, low), V(q, 0), V(p, 0)]);
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1 + low / 12, u, 1 + low / 12, u, 1, 0, 1 + low / 12, u, 1, 0, 1], 2)); geo.computeVertexNormals(); side.push(geo);
    bar(V(p, 1.1), V(q, 1.1), .05); bar(V(p, .55), V(q, .55), .03);
    for (let x = 0; x < d; x += 3) { const m = p.clone().lerp(q, x / d); bar(V(m, 0), V(m, 1.1), .05); }
    if (n && !k) { const m = p.clone().addScaledVector(p.clone().sub(ring[2 % ring.length]).normalize(), 2); bar(V(m, 0), V(m, 26), .28); P.push([box(-1.4, 1.4, 25.4, 26.6, -.3, .3).translate(m.x, 0, -m.y), 0x8b9093]); }
  }));
  P.push([geometry(), 0xdfe3e5]);

  // Esplanada de concreto: laje com vãos e, onde o terreno desce, o estacionamento embaixo.
  skin(join(side), canvas(256, 512, (k, w, h) => { k.fillStyle = "#474b4d"; k.fillRect(0, 0, w, h); k.fillStyle = "#2b2f31"; k.fillRect(0, h * .12, w, h * .2); k.fillStyle = "#b3aea3"; k.fillRect(0, 0, w, h * .11); k.fillStyle = "#98948a"; k.fillRect(0, h * .11, w * .09, h); }));
  const slab = new THREE.Shape(square[0]); slab.holes = [...square.slice(1), edge.map((_, i) => off(i, -15.5))].map((r) => new THREE.Path(r));
  const floor = new THREE.ShapeGeometry(slab), fuv = floor.attributes.uv; for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) / 24, fuv.getY(i) / 24);
  skin(floor.rotateX(-Math.PI / 2), canvas(512, 512, (k, w, h) => { // placas de 6 m com manchas
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { const t = Math.round(196 + noise(x, y, 2) * 14); k.fillStyle = `rgb(${t},${t - 4},${t - 14})`; k.fillRect(x * w / 4, y * h / 4, w / 4, h / 4); k.strokeStyle = "rgba(110,104,92,.5)"; k.lineWidth = 1.5; k.strokeRect(x * w / 4, y * h / 4, w / 4, h / 4); }
  })).castShadow = false;

  // Arquibancada em dois anéis, com camarotes entre eles.
  const step = (t, y) => (i) => V(foot(i).lerp(off(i, -16), t), y), low = turf + 1.2;
  skin(join([band(step(0, low), step(.4, 3), 0, N, 2), band(step(.43, 7), step(.97, 23), 0, N, 3)]), canvas(256, 256, (k, w, h) => {
    k.fillStyle = "#8f8c80"; k.fillRect(0, 0, w, h); for (let r = 0; r < 12; r++) for (let x = 0; x < 20; x++) { const t = Math.round(208 + noise(x, r, 3) * 16); k.fillStyle = `rgb(${t},${t - 2},${t - 24})`; k.fillRect((x + .1) * w / 20, (r + .15) * h / 12, w / 20 * .8, h / 12 * .62); }
    k.fillStyle = "#77756c"; k.fillRect(0, 0, w * .07, h);
  }));
  P.push([band(step(0, turf - .5), step(0, low)), 0x4b4e50], [band(step(.4, 3), step(.43, 3)), 0x8d8a80], [band(step(.43, 3), step(.43, 6)), 0x2b3238], [band(step(.415, 6), step(.415, 7.6)), 0xb9b5a6], [band(step(.97, 23), step(.97, 26.5)), 0x3c4043]);
  for (const s of [-1, 1]) P.push([box(-.4, .4, 23.5, 30.5, -7, 7).translate(s * (L / 2 + 22), 0, 0).rotateY(tilt), 0x17191b]); // telões
  const px = 9, lawn = new THREE.Mesh(new THREE.PlaneGeometry(L + 16, W + 16), lit(new THREE.MeshLambertMaterial({ map: canvas((L + 16) * px | 0, (W + 16) * px | 0, (k, w, h) => {
    k.fillStyle = "#4f8040"; k.fillRect(0, 0, w, h); k.translate(w / 2, h / 2); k.scale(px, px);
    for (let i = 0; i < 18; i++) for (let j = 0; j < 12; j++) { k.fillStyle = ["#4c7f3c", "#548a42", "#5c9449"][i % 2 + j % 2]; k.fillRect(-L / 2 + i * L / 18, -W / 2 + j * W / 12, L / 18 + .1, W / 12 + .1); }
    const A = 52.5, B = 34, ring = (x, r, a, b) => { k.beginPath(); k.arc(x, 0, r, a, b); k.stroke(); }; // campo de 105 x 68 m
    k.strokeStyle = "#eef2ea"; k.lineWidth = .22; k.strokeRect(-A, -B, 2 * A, 2 * B); k.beginPath(); k.moveTo(0, -B); k.lineTo(0, B); k.stroke(); ring(0, 9.15, 0, TURN);
    for (const s of [-1, 1]) { k.strokeRect(s > 0 ? A - 16.5 : -A, -20.16, 16.5, 40.32); k.strokeRect(s > 0 ? A - 5.5 : -A, -9.16, 5.5, 18.32); const m = s > 0 ? Math.PI : 0; ring(s * (A - 11), 9.15, m - .926, m + .926); }
  }) })));
  lawn.rotation.set(-Math.PI / 2, 0, tilt); lawn.position.y = turf; lawn.receiveShadow = true; g.add(lawn);
  for (const s of [-1, 1]) P.push([box(-.06, .06, 0, 2.44, -3.72, -3.6).translate(s * 52.5, turf, 0).rotateY(tilt), 0xffffff], [box(-.06, .06, 0, 2.44, 3.6, 3.72).translate(s * 52.5, turf, 0).rotateY(tilt), 0xffffff], [box(-.06, .06, 2.44, 2.56, -3.72, 3.72).translate(s * 52.5, turf, 0).rotateY(tilt), 0xffffff]); // traves

  const frame = solid(P); frame.material.side = THREE.DoubleSide; g.add(frame);
  return g;
}

// Centro de Eventos do Ceará: dois pavilhões de concreto com uma pele plissada de chapa perfurada do lado de fora e um
// bloco mais baixo no meio. O contorno é igual a ele mesmo virado meia-volta; as fotos só mostram o lado oeste, e o
// leste repete as dobras dele. Altura 0 = chão em frente à fachada oeste.
function eventos(city) {
  const C = new THREE.Vector2(2730.35, -4205.8), rings = city.eventos.map((r) => unpack(r).map((p) => p.sub(C))), [west, east, middle, north] = rings;
  const ground = (p) => H(p.x + C.x, p.y + C.y), base = ground(new THREE.Vector2(-140, 0)), V = (p, y) => new THREE.Vector3(p.x, y, -p.y);
  const g = new THREE.Group(), P = [], { bar, geometry } = tubes(); g.name = "eventos"; g.position.set(C.x, base, -C.y);

  // Parede entre p e q, de low a high (alturas em cada ponta); u em metros / wide, v = 1 no alto.
  const sheet = (p, q, lowP, lowQ, highP, highQ, wide, tall, u0 = 0) => {
    const geo = new THREE.BufferGeometry().setFromPoints([V(p, lowP), V(q, lowQ), V(q, highQ), V(p, lowP), V(q, highQ), V(p, highP)]), a = u0 / wide, b = (u0 + p.distanceTo(q)) / wide, v = (low, high) => 1 - (high - low) / tall;
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([a, v(lowP, highP), b, v(lowQ, highQ), b, 1, a, v(lowP, highP), b, 1, a, 1], 2)); geo.computeVertexNormals();
    return geo;
  };
  const walls = [], eb = 13.8 - base; // eb = chão do lado leste
  const block = (ring, top, roof, col) => {
    ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length], low = Math.min(ground(p), ground(q)) - base - 1; walls.push(sheet(p, q, low, low, top, top, 12, 24)); bar(V(p, top), V(q, top), .22); });
    P.push([new THREE.ShapeGeometry(new THREE.Shape(ring)).rotateX(-Math.PI / 2).translate(0, roof, 0), col]);
  };
  const TOP = [19, eb + 22.3]; // platibandas: oeste e leste
  block(west, TOP[0], TOP[0] - 1.3, 0xe9ebeb); block(east, TOP[1], TOP[1] - 1.3, 0xe9ebeb); block(middle, 13, 12, 0xdfe1e1); block(north, .2, 0, 0xcfcbc4);
  textured(g, join(walls), canvas(512, 512, (k, w, h) => { // placas de concreto rosado, mais escuras embaixo
    const q = k.createLinearGradient(0, 0, 0, h); q.addColorStop(0, "#a98f83"); q.addColorStop(.55, "#a0867a"); q.addColorStop(.56, "#8c7368"); q.addColorStop(1, "#8a7267"); k.fillStyle = q; k.fillRect(0, 0, w, h);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 3; y++) { k.fillStyle = `rgba(${noise(x, y, 4) > .5 ? "255,240,230" : "60,40,34"},${noise(x, y, 5) * .09})`; k.fillRect(x * w / 5, y * h / 3, w / 5, h / 3); }
    k.fillStyle = "rgba(70,52,46,.55)"; for (let x = 0; x < 5; x++) k.fillRect(x * w / 5, 0, 2, h); for (let y = 1; y < 3; y++) k.fillRect(0, y * h / 3, w, 2);
  }));

  // Pele: dobras da fachada oeste, de norte a sul [x, y, altura do alto]. As que saltam são as mais altas.
  const FOLDS = [[2595.8, -4099.5, 20], [2590.5, -4126, 23], [2592.3, -4152, 21], [2588.8, -4178, 23.2], [2602.5, -4201, 20], [2595.5, -4223, 23.2], [2600.8, -4243, 21], [2600.2, -4266, 23.4], [2607.8, -4288, 21], [2610.3, -4309, 23], [2626.5, -4333, 20]];
  const skin = [], dark = [], glass = [], FOOT = 5.2;
  for (const s of [1, -1]) {
    const lift = s > 0 ? 0 : eb, more = TOP[s > 0 ? 0 : 1] - lift - TOP[0], spot = (x, y) => new THREE.Vector2(x, y).sub(C).multiplyScalar(s); // leste = oeste virado
    const at = FOLDS.map(([x, y, h]) => [spot(x, y), lift + more + h]); let run = 0;
    for (let i = 1; i < at.length; i++) {
      const [p, a] = at[i - 1], [q, b] = at[i], foot = lift + FOOT; skin.push(sheet(p, q, foot, foot, a, b, 12, 18, run)); run += p.distanceTo(q);
      for (const [y0, y1, r] of [[foot, foot, .2], [a, b, .14]]) bar(V(p, y0), V(q, y1), r); bar(V(q, foot), V(q, b), .16);
    }
    bar(V(at[0][0], lift + FOOT), V(at[0][0], at[0][1]), .16);
    // Na parede, atrás da pele: nichos altos e escuros, janelas no térreo e, nos recuos, as entradas.
    const ring = s > 0 ? west : east;
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length], d = p.distanceTo(q), mid = p.clone().add(q).multiplyScalar(.5), out = new THREE.Vector2(p.y - q.y, q.x - p.x).normalize();
      if (mid.x * s > -98 || mid.y * s > 105 || Math.abs(q.y - p.y) < 9) return; // só a frente, onde há pele
      if (out.x * s > 0) out.negate();
      const a = p.clone().addScaledVector(out, .12), b = q.clone().addScaledVector(out, .12), cut = (u, v, lo, hi, list) => { const m = a.clone().lerp(b, u), n = a.clone().lerp(b, v); list.push(sheet(m, n, lift + lo, lift + lo, lift + hi, lift + hi, m.distanceTo(n), hi - lo)); };
      const w = Math.min(.36, 4.2 / d); cut(.5 - w, .5 + w, 7, 16.5, dark); cut(.5 - w * .8, .5 + w * .8, .6, 4.6, glass);
    });
    for (const [x, y, name] of [[2590.8, -4172, "A"], [2597.5, -4229, "B"], [2606.6, -4295, "C"]]) { // totens dos portões
      const o = spot(x, y).addScaledVector(new THREE.Vector2(-s, 0), 5), y0 = ground(o) - base, T = new THREE.Group();
      const card = plate(canvas(128, 320, (k, w, h) => {
        k.fillStyle = "#8d9194"; k.beginPath(); k.moveTo(0, h * .08); k.lineTo(w, 0); k.lineTo(w, h); k.lineTo(w * .1, h); k.fill(); k.fillStyle = "#f1f3f3"; k.textAlign = "center"; k.textBaseline = "middle";
        k.font = "700 118px Overpass, system-ui, sans-serif"; k.fillText(name, w * .6, h * .3); k.save(); k.translate(w * .2, h * .34); k.rotate(-Math.PI / 2); k.font = "700 26px Overpass, system-ui, sans-serif"; k.fillText("PORTÃO", 0, 0); k.restore();
      }), 1.7, 4.2, 0, 0, .02, 0);
      const back = new THREE.Mesh(card.geometry, lit(new THREE.MeshLambertMaterial({ color: 0x83878a, map: card.material.map, alphaTest: .4, side: THREE.BackSide }))); back.position.set(0, 2.1, 0); card.castShadow = true;
      T.add(card, back); T.position.copy(V(o, y0 - .1)); T.rotation.y = -s * Math.PI / 2; g.add(T);
    }
    for (const [x, y] of [[2604.8, -4201], [2593.6, -4152], [2611.2, -4291]]) { const o = spot(x, y), y0 = lift; P.push([box(-3.4, 3.4, y0 + 3.9, y0 + 4.5, -5, 5).translate(o.x, 0, -o.y), 0xd9d3c6], [box(-3.2, 3.2, y0 - 3, y0 + .35, -6, 6).translate(o.x - s * 1.5, 0, -o.y), 0xbfb8ad]); } // marquise e patamar
    for (let i = 0; i < 10; i++) { // casas de máquinas em arco sobre a frente
      const y = -4112 - i * 21.5, x = 2611 + .00128 * (y + 4165) ** 2, o = spot(x, y), top = lift + more + TOP[0] - 1.3; P.push([box(-2.6, 2.6, 0, 3, -4, 4).rotateY(Math.atan(.00256 * (y + 4165)) * -1).translate(o.x, top, -o.y), 0xa9968c], [box(-2.9, 2.9, 3, 3.25, -4.3, 4.3).rotateY(Math.atan(.00256 * (y + 4165)) * -1).translate(o.x, top, -o.y), 0xe3e4e3]);
    }
  }
  const plain = canvas(64, 128, (k, w, h) => { k.fillStyle = "#5d473c"; k.fillRect(0, 0, w, h); k.fillStyle = "#4b382f"; for (let i = 0; i < 8; i++) k.fillRect(0, i * h / 8, w, 3); });
  textured(g, join(dark), plain);
  textured(g, join(glass), canvas(256, 128, (k, w, h) => { const q = k.createLinearGradient(0, 0, 0, h); q.addColorStop(0, "#2b4650"); q.addColorStop(1, "#4f7a80"); k.fillStyle = q; k.fillRect(0, 0, w, h); k.fillStyle = "#d5d6d2"; k.fillRect(0, 0, w, 4); k.fillRect(0, h - 4, w, 4); k.fillRect(0, 0, 4, h); k.fillRect(w - 4, 0, 4, h); k.fillStyle = "#26363c"; for (let i = 1; i < 6; i++) k.fillRect(i * w / 6, 4, 2, h - 8); k.fillRect(0, h * .5, w, 2); }));
  textured(g, join(skin), canvas(512, 768, (k, w, h) => { // 12 x 18 m: chapa que deixa ver um pouco do que está atrás, com a armação
    k.fillStyle = "rgba(142,103,72,.8)"; k.fillRect(0, 0, w, h);
    k.fillStyle = "rgba(96,58,32,.35)"; for (let y = 0; y < h; y += 6) k.fillRect(0, y, w, 2);
    for (let x = 0; x < 10; x++) { k.fillStyle = `rgba(${noise(x, 0, 6) > .5 ? "196,152,112" : "104,70,46"},.16)`; k.fillRect(x * w / 10, 0, w / 10, h); k.fillStyle = "rgba(92,56,32,.75)"; k.fillRect(x * w / 10, 0, x % 5 ? 2 : 6, h); }
    k.fillStyle = "rgba(178,136,98,.9)"; for (let y = 1; y < 6; y++) k.fillRect(0, y * h / 6, w, 4);
    k.strokeStyle = "rgba(84,50,28,.55)"; k.lineWidth = 4; for (const [a, b] of [[0, .5], [.5, 1]]) { k.beginPath(); k.moveTo(0, a * h); k.lineTo(w / 2, b * h); k.lineTo(w, a * h); k.stroke(); }
  }), { transparent: true });
  P.push([geometry(), 0x856246]);

  // Bloco do meio: resfriadores em fila no telhado. Ao norte, a caixa-d'água.
  for (let i = 0; i < 12; i++) for (const x of [-7, 2]) { const y = 34 - i * 5.2; P.push([box(-3.6, 3.6, 12, 15, -2, 2).translate(x, 0, -y), 0x9ba1a4], [box(-3.2, 3.2, 15, 15.3, -1.7, 1.7).translate(x, 0, -y), 0x5f6669]); }
  P.push([new THREE.CylinderGeometry(4.2, 4.2, 25, 20).translate(-14, 9, -100), 0xb9bcbc], [new THREE.CylinderGeometry(4.4, 4.4, .5, 20).translate(-14, 21.6, -100), 0xd5d7d6]);
  const frame = solid(P); frame.material.side = THREE.DoubleSide; g.add(frame);
  return g;
}

export function buildLandmarks(city) {
  const g = new THREE.Group(); g.add(cathedral(), dragao(city), pier(), medelim(), castelao(city), eventos(city));
  return g;
}
