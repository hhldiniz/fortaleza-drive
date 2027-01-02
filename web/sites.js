// Prédios conhecidos modelados à mão, do maior para o menor, a partir de fotos com licença livre do Wikimedia Commons.
// Posições e contornos vêm do OpenStreetMap (city.sites, ver MODELOS em tools/convert.py); alturas e detalhes são
// aproximados pelas fotos. Cada modelo tem eixos próprios: x ao longo da fachada, z para a frente ou para trás.
import * as THREE from "./vendor/three.module.min.js";
import { unpack } from "./util.js";
import { H } from "./relief.js";
import { box, solid, canvas, plate, textured, join, noise, tubes, pitch } from "./pieces.js";

export const V = (x, y, z) => new THREE.Vector3(x, y, z), mix = (a, b, t) => a + (b - a) * t;
export const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// Superfície entre fileiras de pontos, de baixo para cima. Textura em metros: wide na horizontal, tall na vertical.
export function grid(rows, wide = 1, tall = 1) {
  const n = rows[0].length, last = rows[rows.length - 1], pos = [], uv = [], idx = [], across = new Array(n).fill(0);
  rows.forEach((row, r) => {
    let run = 0;
    row.forEach((p, i) => {
      if (i) run += Math.max(rows[0][i].distanceTo(rows[0][i - 1]), last[i].distanceTo(last[i - 1]));
      if (r) across[i] += p.distanceTo(rows[r - 1][i]);
      pos.push(p.x, p.y, p.z); uv.push(run / wide, across[i] / (tall || 1));
      if (r && i) { const k = r * n + i; idx.push(k - n - 1, k - n, k, k - n - 1, k, k - 1); }
    });
  });
  if (!tall) for (let k = 0; k < uv.length / 2; k++) uv[k * 2 + 1] = Math.floor(k / n) / (rows.length - 1);
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}
// Paredes de um contorno {x, y} entre duas alturas; lid fecha por cima (ou por baixo).
export const walls = (ring, y0, y1, wide = 1, tall = y1 - y0) => join(ring.map((p, i) => { const q = ring[(i + 1) % ring.length]; return grid([[V(p.x, y0, -p.y), V(q.x, y0, -q.y)], [V(p.x, y1, -p.y), V(q.x, y1, -q.y)]], wide, tall); }));
export const lid = (ring, y, holes = []) => { const s = new THREE.Shape(ring.map((p) => new THREE.Vector2(p.x, p.y))); s.holes = holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y)))); return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2).translate(0, y, 0); };
export const post = (x, z, r, y0, y1, n = 12, r1 = r) => new THREE.CylinderGeometry(r1, r, y1 - y0, n).translate(x, (y0 + y1) / 2, z);
export const face = (pts) => { const geo = new THREE.BufferGeometry().setFromPoints(pts.slice(2).flatMap((p, i) => [pts[0], pts[i + 1], p])); geo.computeVertexNormals(); return geo; }; // polígono convexo

// Grupo no ponto c (metros do mapa), girado para que x siga a direção turn. P junta os sólidos lisos; skin, os texturados.
export function site(name, c, turn = 0, base = 0) {
  const g = new THREE.Group(), P = [], maps = new Map(), rods = new Map(), cos = Math.cos(turn), sin = Math.sin(turn);
  g.name = name; g.position.set(c[0], base, -c[1]); g.rotation.y = turn;
  const local = (p) => ({ x: (p.x - c[0]) * cos + (p.y - c[1]) * sin, y: (p.y - c[1]) * cos - (p.x - c[0]) * sin });
  return {
    g, P, local,
    ground: (x, z) => H(c[0] + x * cos + z * sin, c[1] + x * sin - z * cos) - base,
    skin: (map, ...geo) => { maps.has(map) || maps.set(map, []); maps.get(map).push(...geo); },
    bar: (a, b, r, col = 0xe8eaea) => { rods.has(col) || rods.set(col, tubes()); rods.get(col).bar(a, b, r); },
    done() {
      for (const [map, list] of maps) textured(g, join(list), map);
      for (const [col, t] of rods) P.push([t.geometry(), col]);
      const body = solid(P); body.material.side = THREE.DoubleSide; g.add(body);
      return g;
    },
  };
}

// Texturas repetidas.
export const fill = (k, col, x, y, w, h) => { k.fillStyle = col; k.fillRect(x, y, w, h); };
const panes = (nx, ny, top, low, frame, line = 2) => canvas(256, 256, (k, w, h) => { // vidro com caixilhos; cada placa reflete de um jeito
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) { fill(k, y < ny / 2 ? top : low, x * w / nx, y * h / ny, w / nx + 1, h / ny + 1); fill(k, `rgba(255,255,255,${noise(x, y, 11) * .13})`, x * w / nx, y * h / ny, w / nx, h / ny); }
  for (let x = 0; x < nx; x++) fill(k, frame, x * w / nx, 0, line, h);
  for (let y = 0; y < ny; y++) fill(k, frame, 0, y * h / ny, w, line);
});
const ribs = (col, dark, n = 16) => canvas(128, 128, (k, w, h) => { fill(k, col, 0, 0, w, h); for (let i = 0; i < n; i++) fill(k, dark, i * w / n, 0, 2, h); }); // telha metálica
const text = (k, s, x, y, px, col, weight = 700) => { k.font = `${weight} ${px}px Overpass, system-ui, sans-serif`; k.fillStyle = col; k.textAlign = "center"; k.textBaseline = "middle"; k.fillText(s, x, y); };

// Peças de prédio antigo.
export const clay = () => canvas(128, 128, (k, w, h) => { fill(k, "#bd6a48", 0, 0, w, h); for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) fill(k, `rgba(${noise(x, y, 41) > .5 ? "226,148,110" : "88,36,22"},${noise(x, y, 42) * .22})`, x * w / 8, y * h / 8, w / 8, h / 8); for (let x = 0; x < 8; x++) fill(k, "rgba(74,28,16,.5)", x * w / 8, 0, 4, h); for (let y = 0; y < 8; y++) fill(k, "rgba(74,28,16,.25)", 0, y * h / 8, w, 2); });
// Um vão de fachada por repetição: parede, rodapé, pilastra e uma abertura (em frações da largura e da altura, de baixo para cima).
const bay = ({ wall, trim, low = 0, high = .7, wide = .4, arch = true, pane = "#3c4a50", bars = trim, pillar = 0, base = .1, top = .06, more }) => canvas(256, 512, (k, w, h) => {
  const Y = (v) => h * (1 - v), x = w * (.5 - wide / 2), d = w * wide, r = arch ? d / 2 : 0, hole = (o) => { k.beginPath(); k.moveTo(x - o, Y(low) + (low ? o : 0)); k.lineTo(x - o, Y(high) + r); if (arch) k.arc(w / 2, Y(high) + r, r + o, Math.PI, 0); else { k.lineTo(x - o, Y(high) - o); k.lineTo(x + d + o, Y(high) - o); } k.lineTo(x + d + o, Y(low) + (low ? o : 0)); k.fill(); };
  fill(k, wall, 0, 0, w, h); fill(k, "rgba(70,64,52,.1)", 0, Y(base), w, h * base); fill(k, trim, 0, Y(base) - 4, w, 6); fill(k, trim, 0, 0, w, h * top); fill(k, "rgba(40,36,28,.28)", 0, h * top, w, 4);
  if (pillar) for (const a of [0, w - w * pillar / 2]) { fill(k, trim, a, 0, w * pillar / 2, h); fill(k, "rgba(40,36,28,.2)", a ? a : w * pillar / 2 - 2, h * top, 2, h); }
  if (wide) {
    k.fillStyle = "rgba(40,36,28,.3)"; hole(15); k.fillStyle = trim; hole(12); k.fillStyle = pane; hole(0);
    k.save(); k.beginPath(); k.rect(x, Y(high), d, Y(low) - Y(high)); k.clip(); const n = Math.round(d / 30) || 1, m = Math.round((high - low) * h / 46); for (let i = 1; i < n; i++) fill(k, bars, x + i * d / n - 2, Y(high) + r * .6, 4, h); for (let i = 1; i < m; i++) fill(k, bars, x, Y(low) - i * (high - low) * h / m, d, 3); k.restore();
  }
  more?.(k, w, h);
});
export const grow = (ring, d) => { // contorno afastado d metros para fora
  const n = ring.length, turn = ring.reduce((s, p, i) => { const q = ring[(i + 1) % n]; return s + p.x * q.y - q.x * p.y; }, 0) < 0 ? -1 : 1, norm = (a, b) => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.y - a.y) / l * turn, y: (a.x - b.x) / l * turn }; };
  return ring.map((p, i) => { const a = norm(ring[(i + n - 1) % n], p), b = norm(p, ring[(i + 1) % n]), k = d / Math.max(.35, 1 + a.x * b.x + a.y * b.y); return { x: p.x + (a.x + b.x) * k, y: p.y + (a.y + b.y) * k }; });
};
export const rect = (x0, x1, z0, z1) => [{ x: x0, y: -z1 }, { x: x1, y: -z1 }, { x: x1, y: -z0 }, { x: x0, y: -z0 }];
export const slab = (ring, y0, y1, d, col) => { const r = d ? grow(ring, d) : ring; return [[walls(r, y0, y1), col], [lid(r, y1), col], [lid(r, y0), col]]; }; // laje, cornija ou degrau
const front = (pts, y0, y1, size) => join(pts.slice(1).map((q, i) => { const p = pts[i], d = Math.hypot(q.x - p.x, q.y - p.y); return grid([[V(p.x, y0, -p.y), V(q.x, y0, -q.y)], [V(p.x, y1, -p.y), V(q.x, y1, -q.y)]], d / Math.max(1, Math.round(d / size)), 0); })); // parede com vãos inteiros
const around = (ring) => [...ring, ring[0]];
export function gable(x0, x1, z0, z1, y0, y1, along = true, hip = 0) { // telhado de duas águas (ou quatro, com hip metros de recuo nas pontas)
  const m = along ? (z0 + z1) / 2 : (x0 + x1) / 2, a = along ? V(x0 + hip, y1, m) : V(m, y1, z0 + hip), b = along ? V(x1 - hip, y1, m) : V(m, y1, z1 - hip), q = [V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1)];
  const [s, t, e, f] = along ? [[q[0], q[1]], [q[3], q[2]], [q[0], q[3]], [q[1], q[2]]] : [[q[0], q[3]], [q[1], q[2]], [q[0], q[1]], [q[3], q[2]]];
  return { roof: [grid([s, [a, b]], 2.4, 2.4), grid([t, [a, b]], 2.4, 2.4), ...hip ? [grid([e, [a, a]], 2.4, 2.4), grid([f, [b, b]], 2.4, 2.4)] : []], ends: hip ? [] : [face([...e, a]), face([...f, b])] };
}
export const urn = (x, z, y, s = 1) => [post(x, z, .16 * s, y, y + .5 * s, 8), new THREE.SphereGeometry(.3 * s, 8, 6).translate(x, y + .75 * s, z), new THREE.ConeGeometry(.12 * s, .45 * s, 6).translate(x, y + 1.2 * s, z)];
const column = (x, z, r, y0, y1) => [post(x, z, r, y0, y1, 14, r * .86), box(x - r * 1.35, x + r * 1.35, y0 - .05, y0 + r * .8, z - r * 1.35, z + r * 1.35), box(x - r * 1.3, x + r * 1.3, y1 - r * .7, y1, z - r * 1.3, z + r * 1.3)];
export const paint = (list, col) => list.map((geo) => [geo, col]);

// Aeroporto Pinto Martins: o terminal de 1998 (abóbada central, alas abobadadas, hall suspenso e torre) e a ampliação
// envidraçada a leste. Alturas absolutas: a rua fica uns 5 m acima do pátio.
function aeroporto(city) {
  const C = [-3900, -5782], S = site("aeroporto", C), { g, P, skin, bar } = S;
  const [street, air] = city.sites.terminal.map((r) => unpack(r).map(S.local)), N = street.length, [[hall], [drum]] = city.sites.aeroporto.map((rs) => rs.map((r) => unpack(r).map(S.local)));
  const at = (i, t, y) => V(mix(street[i].x, air[i].x, t), y, -mix(street[i].y, air[i].y, t)), OLD = 9; // as estações 0..9 são do terminal antigo
  const span = (i0, i1, t, y) => range(i1 - i0 + 1, (k) => at(i0 + k, t, typeof y === "function" ? y(i0 + k) : y));
  const low = (i, t) => { const p = at(i, t, 0); return S.ground(p.x, p.z) - 1.5; };
  const metal = ribs("#e3e6e7", "#c3c8ca"), glass = panes(6, 4, "#35506c", "#4a6a86", "#aab2b8"), blue = panes(5, 3, "#2f4f7d", "#4a6e9c", "#1f3350"), stone = canvas(256, 128, (k, w, h) => { fill(k, "#4b4d50", 0, 0, w, h); for (let i = 0; i < 4; i++) { fill(k, "#22282d", (i + .22) * w / 4, h * .25, w / 4 * .6, h * .75); fill(k, "#6a6d70", i * w / 4, 0, 5, h); } });
  const panel = canvas(256, 256, (k, w, h) => { fill(k, "#eceeee", 0, 0, w, h); for (let y = 0; y < 8; y++) fill(k, "#cfd3d4", 0, y * h / 8, w, 2); fill(k, "#dadddd", 0, 0, 2, h); });

  // Alas antigas: térreo escuro, faixa de concreto na rua, abóbada de telha metálica e, no pátio, vidro sob testeira branca.
  const Y = 36.5;
  skin(stone, grid([span(0, OLD, .012, (i) => low(i, 0)), span(0, OLD, .012, Y - 2.5)], 16, 9), grid([span(0, OLD, .8, (i) => low(i, 1)), span(0, OLD, .8, 30)], 16, 6));
  P.push([grid([span(0, OLD, -.03, Y - 2.8), span(0, OLD, -.03, Y)]), 0xb5b2aa], [grid([span(0, OLD, -.03, Y - 2.8), span(0, OLD, .012, Y - 2.8)]), 0x8d8a84], [grid([span(0, OLD, -.03, Y), span(0, OLD, .03, Y)]), 0xa9a69e]);
  skin(metal, grid(range(11, (k) => { const a = Math.PI * (.97 - k / 10 * .8); return span(0, OLD, .41 + Math.cos(a) * .39, Y + Math.sin(a) * 7.6 - .6); }), 8, 8));
  P.push([grid([span(0, OLD, .74, 37.6), span(0, OLD, 1, 36.4)]), 0xe2e5e5], [grid([span(0, OLD, 1.02, 34.6), span(0, OLD, 1.02, 36.4)]), 0xf1f3f3], [grid([span(0, OLD, .8, 30), span(0, OLD, 1, 30)]), 0x8d9397]);
  skin(glass, grid([span(0, OLD, .99, 30), span(0, OLD, .99, 34.8)], 14, 5));
  for (const i of [0, OLD]) { const arc = range(9, (k) => { const a = Math.PI * (1 - k / 8 * .85); return at(i, .41 + Math.cos(a) * .4, Y + Math.sin(a) * 7.5 - .6); }); P.push([face([at(i, .012, low(i, 0)), ...arc, at(i, .99, 36.4), at(i, .99, low(i, 1))]), i ? 0xc9cdce : 0x46535d]); }

  // Ampliação: vidro azul sob cobertura inclinada que passa da fachada; no pátio, vidro inclinado sobre base cinza.
  const n0 = OLD, n1 = N - 1, top = (i) => Math.max(low(i, 0) + 1.5, 23.5) + 15.5;
  P.push([grid([span(n0, n1, 0, (i) => low(i, 0)), span(n0, n1, 0, (i) => top(i) - 8.5)]), 0x7f8487], [grid([span(n0, n1, .85, (i) => low(i, 1)), span(n0, n1, .85, 28.5)]), 0x777c80], [grid([span(n0, n1, .85, 28.5), span(n0, n1, .97, 28.5)]), 0x8d9397]);
  skin(blue, grid([span(n0, n1, 0, (i) => top(i) - 8.5), span(n0, n1, -.01, (i) => top(i) - .8)], 12, 7.7)); skin(glass, grid([span(n0, n1, .97, 28.5), span(n0, n1, 1.01, (i) => top(i) - 5.2)], 14, 5.5));
  skin(metal, grid([span(n0, n1, -.06, (i) => top(i) + .2), span(n0, n1, 1.06, (i) => top(i) - 4.6)], 8, 8)); P.push([grid([span(n0, n1, -.06, (i) => top(i) - .6), span(n0, n1, 1.06, (i) => top(i) - 5.1)]), 0x6d7276], [grid([span(n0, n1, -.06, (i) => top(i) - .6), span(n0, n1, -.06, (i) => top(i) + .2)]), 0x3c4146], [grid([span(n0, n1, 1.06, (i) => top(i) - 5.1), span(n0, n1, 1.06, (i) => top(i) - 4.6)]), 0xe8eaea]);
  for (const i of [n0, n1]) P.push([face([at(i, 0, low(i, 0)), at(i, 0, top(i) - .6), at(i, 1, top(i) - 5), at(i, .97, 28.5), at(i, .97, low(i, 1))]), 0x8b9094]);
  for (let i = n0; i < n1; i++) for (let u = 0; u < 1; u += .25) { const e = (t, y) => at(i, t, y(i)).lerp(at(i + 1, t, y(i + 1)), u); bar(e(0, (j) => top(j) - 3.4), e(-.055, (j) => top(j) - .5), .14, 0x3c4146); } // mãos-francesas

  // Abóbada central, de frente para a rua, com tímpano de vidro para o pátio.
  const A = S.local({ x: -3974, y: -5784 }), B = S.local({ x: -3951.5, y: -5709 }), long = Math.hypot(B.x - A.x, B.y - A.y), f = { x: (B.x - A.x) / long, y: (B.y - A.y) / long }, W = 40, RISE = 12, Y0 = 38.4;
  const vault = (d, u, y) => V(A.x + f.x * d + f.y * u, y, -(A.y + f.y * d - f.x * u)), crown = (u, r = RISE) => Y0 + r * (1 - (u / W) ** 2);
  const across = range(21, (k) => -W + k * W / 10);
  skin(metal, grid([-3, long / 2, long + 7].map((d) => across.map((u) => vault(d, u, crown(u)))), 8, 8));
  for (const [d, map] of [[long + 1, glass], [1, panel]]) skin(map, grid([across.map((u) => vault(d, u, Y0 - 4)), across.map((u) => vault(d, u, crown(u) - .2))], 16, map === glass ? 12 : 14));
  for (const d of [long + 2, long + 7]) for (let k = 0; k < 20; k++) { const [u, v] = [across[k], across[k + 1]], m = (u + v) / 2; bar(vault(d, u, crown(u)), vault(d, v, crown(v)), .32); bar(vault(d, u, crown(u) - 1.7), vault(d, v, crown(v) - 1.7), .2); bar(vault(d, u, crown(u) - 1.7), vault(d, m, crown(m)), .12); bar(vault(d, m, crown(m)), vault(d, v, crown(v) - 1.7), .12); }

  // Hall suspenso sobre a rua, com a torre à frente.
  const under = 35.8, roof = 44.4, mid = drum.reduce((s, p) => ({ x: s.x + p.x / drum.length, y: s.y + p.y / drum.length }), { x: 0, y: 0 }), R = 6, foot = S.ground(mid.x, -mid.y) - 1;
  skin(panel, walls(hall, under, roof, 9)); P.push([lid(hall, under), 0x2b2e31], [lid(hall, roof - .5), 0xdfe2e2]);
  for (const k of [3, 6, 12, 15, 19, 24, 28, 48]) { const p = hall[k], x = mix(p.x, hall[0].x * .5 + hall[18].x * .5, .12), y = mix(p.y, (hall[0].y + hall[18].y) / 2, .12); P.push([post(x, -y, .6, S.ground(x, -y) - 1, under, 10), 0x35383b]); }
  P.push([post(mid.x, -mid.y, R, foot, foot + 35, 32), 0xf1f2f0], [post(mid.x, -mid.y, R + .15, foot + 34.4, foot + 35.1, 32), 0xdadcda]);
  const south = Math.atan2(-f.x, f.y); // a torre olha para o estacionamento
  const sign = new THREE.Mesh(new THREE.CylinderGeometry(R + .06, R + .06, 11, 24, 1, true, -.95, 1.9), plate(canvas(512, 496, (k, w) => { // letreiro
    k.strokeStyle = "#1c2f86"; k.lineCap = "round"; k.lineWidth = 11; for (const [x, y, r, a] of [[120, 90, 60, .6], [205, 40, 70, 2.2], [235, 150, 60, 3.6], [150, 185, 55, 5.1], [85, 155, 45, 5.9]]) { k.beginPath(); k.arc(x, y, r, a, a + 1.15); k.stroke(); }
    text(k, "Fortaleza", w * .56, 275, 100, "#1c2f86"); text(k, "Airport", w * .56, 378, 100, "#1c2f86");
  }), 1, 1, 0, 0, 0, 0).material);
  sign.position.set(mid.x, foot + 27, -mid.y); sign.rotation.y = south; g.add(sign);
  for (const [x, z, h] of [[0, 0, 11], [-4, 2, 4], [4, 1.5, 4], [2, -4, 3.5]]) bar(V(mid.x + x, foot + 35, -mid.y + z), V(mid.x + x, foot + 35 + h, -mid.y + z), .12, 0xa9adb0);

  // Nome no vidro da ampliação.
  const a = at(10, -.012, top(10) - 5.4), b = at(9, -.012, top(9) - 5.4), name = plate(canvas(1024, 96, (k, w, h) => text(k, "Aeroporto Internacional Pinto Martins", w / 2, h / 2, 52, "#f4f6f8")), 34, 3.2, (a.x + b.x) / 2, (a.y + b.y) / 2 - 1.6, (a.z + b.z) / 2, 0);
  name.rotation.y = Math.atan2(b.z - a.z, a.x - b.x); g.add(name);

  // Pontes de embarque: [pé, ponta], e a cabeça em T das novas.
  for (const [x0, y0, x1, y1, tee] of [[-4061, -5694, -4060.9, -5676], [-4005.6, -5699, -4003, -5681], [-3959, -5712, -3953.5, -5694], [-3899, -5727, -3893, -5712], [-3849.8, -5750, -3840, -5731], [-3797.6, -5774.5, -3785.3, -5756.5, 1], [-3765.6, -5797.2, -3752, -5782, 1], [-3732.8, -5823.8, -3719.5, -5808, 1], [-3695, -5850, -3685.5, -5833.3, 1], [-3650.5, -5870.7, -3644.7, -5852.5, 1], [-3599, -5885, -3593.5, -5867, 1], [-3563.5, -5893, -3558.5, -5876.5, 1]]) {
    const p = S.local({ x: x0, y: y0 }), q = S.local({ x: x1, y: y1 }), d = Math.hypot(q.x - p.x, q.y - p.y), turn = Math.atan2(q.y - p.y, q.x - p.x), y = 29, put = (geo) => geo.rotateY(turn).translate(p.x, 0, -p.y), far = tee ? 17 : 14, z = tee ? 8 : 0;
    P.push([put(box(-3, d, y, y + 3.4, -1.9, 1.9)), 0xe6e9ea], [put(box(-3, d + .05, y + 1.1, y + 2.5, -1.95, 1.95)), 0x3b5266]);
    if (tee) P.push([put(box(d - 2.2, d + 2.2, y, y + 3.5, -8.5, 8.5)), 0xe6e9ea], [put(box(d - 2.25, d + 2.25, y + 1.1, y + 2.5, -8.55, 8.55)), 0x3b5266]);
    P.push([put(box(d, d + far, y + .3, y + 3, z - 1.5, z + 1.5)), 0xd7dbdd], [put(box(d + far - 1, d + far + 3, y, y + 3.3, z - 2, z + 2)), 0xc3c8cb]); // túnel telescópico e cabine
    for (const u of [d, d + far - 3]) { const x = p.x + Math.cos(turn) * u + Math.sin(turn) * (u > d ? z : 0), v = p.y + Math.sin(turn) * u - Math.cos(turn) * (u > d ? z : 0); P.push([post(x, -v, .5, S.ground(x, -v) - .5, y, 8), 0x9aa0a3]); }
  }
  return S.done();
}

// Estádio Presidente Vargas: arquibancada azul em volta do campo, tribuna coberta a oeste e quatro torres de luz.
function pv(city) {
  const [[bowl, field], [stand]] = city.sites.pv.map((rs) => rs.map(unpack)), mid = field.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
  let high = -1e9; for (let u = 0; u <= 1; u += .1) for (let v = 0; v <= 1; v += .1) { const [a, b, c, d] = field, at = (k) => mix(mix(a[k], d[k], u), mix(b[k], c[k], u), v); high = Math.max(high, H(at("x"), at("y"))); }
  const S = site("pv", [mid.x, mid.y], Math.atan2(field[3].y - field[0].y, field[3].x - field[0].x), high), { g, P, skin, bar, ground } = S, [ring, pit, seat] = [bowl, field, stand].map((r) => r.map(S.local));
  const X = Math.max(...pit.map((p) => p.x)) - .5, Z = Math.max(...pit.map((p) => p.y)) - .5, TOP = 9.4, turf = .15; // meias medidas do campo
  const rim = []; ring.slice(0, 18).forEach((p, i, r) => { const q = r[(i + 1) % r.length], n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 3); for (let k = 0; k < n; k++) rim.push({ x: mix(p.x, q.x, k / n), y: mix(p.y, q.y, k / n) }); }); rim.push(rim[0]);
  const lap = (t, y) => rim.map((p) => { const x = Math.max(-X, Math.min(X, p.x)), z = Math.max(-Z, Math.min(Z, p.y)); return V(mix(x, p.x, t), y, -mix(z, p.y, t)); }); // t = 0 no campo, 1 no muro
  const seats = canvas(256, 512, (k, w, h) => { // 12 m: cadeiras azuis, escadas creme e, no corredor do meio, as saídas amarelas
    fill(k, "#a7a391", 0, 0, w, h);
    for (let r = 0; r < 26; r++) for (let x = 0; x < 24; x++) { const t = Math.round(noise(x, r, 21) * 22); fill(k, `rgb(${20 + t},${104 + t},${180 + t})`, (x + .08) * w / 24, (r + .12) * h / 26, w / 24 * .84, h / 26 * .74); }
    fill(k, "#d8c98f", 0, 0, w * .09, h); fill(k, "#cfc6a2", 0, h * .52, w, h * .045); fill(k, "#e3bd2e", w * .3, h * .46, w * .4, h * .1); fill(k, "#33383b", w * .4, h * .56, w * .2, h * .1); fill(k, "#e3bd2e", w * .3, h * .56, w * .1, h * .1); fill(k, "#e3bd2e", w * .6, h * .56, w * .1, h * .1);
  });
  skin(seats, grid([lap(.02, turf + 1.3), lap(.94, TOP - 1)], 12, 0));
  P.push([grid([lap(.02, turf - .5), lap(.02, turf + 1.3)]), 0xb9b6aa], [grid([lap(.94, TOP - 1), lap(1, TOP - 1)]), 0xc9c19f]);
  skin(canvas(256, 256, (k, w, h) => { // muro de fora: pilares, vão escuro e a faixa verde e laranja
    fill(k, "#6f726b", 0, 0, w, h); fill(k, "#2e3230", 0, h * .5, w, h * .5); for (let i = 0; i < 4; i++) fill(k, "#a5a498", i * w / 4, h * .44, w * .045, h * .56);
    fill(k, "#5d7466", 0, 0, w, h * .34); fill(k, "#d98a2b", 0, h * .34, w, h * .07); fill(k, "#c9c7ba", 0, 0, w, h * .025);
  }), grid([lap(1, -2), lap(1, TOP + .2)], 24, 0));
  lap(.99, TOP).forEach((p, i, r) => { if (i) bar(r[i - 1].clone().setY(TOP + 1.1), p.clone().setY(TOP + 1.1), .05); bar(p, p.clone().setY(TOP + 1.1), .04); });
  g.add(pitch(P, 2 * X - 16, 2 * Z - 16, turf));

  // Tribuna: cadeiras e cabines sob a cobertura branca, pendurada de um arco de tubos.
  const xs = seat.slice(0, 3).concat(seat.slice(8, 10)).map((p) => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = -Math.max(...seat.map((p) => p.y)), z1 = -Math.min(...seat.map((p) => p.y)), m = (x0 + x1) / 2, R = 17.4;
  skin(panes(8, 4, "#5a6468", "#3d464a", "#c8c8c0", 5), grid([[V(x0, -2, z1), V(x1, -2, z1)], [V(x0, 13, z1), V(x1, 13, z1)]], 17, 15)); skin(panes(8, 1, "#31424c", "#31424c", "#dcdcd4", 6), grid([[V(x0, 10, z1 - 9), V(x1, 10, z1 - 9)], [V(x0, 13, z1 - 9), V(x1, 13, z1 - 9)]], 17, 3));
  P.push([box(x0, x1, -2, 10, z1 - 9, z1 - .1), 0xb7b4a8], [box(x0, x1, 13, 13.5, z1 - 9.4, z1 + .3), 0xe9eae6]); for (const x of [x0, x1]) P.push([face([V(x, turf, z0 + 2), V(x, turf + 1.3, z0 + 2), V(x, 10.5, z1 - 9), V(x, 13, z1 - 9), V(x, 13, z1), V(x, -2, z1)]), 0xb7b4a8]);
  skin(seats, grid([[V(x0, turf + 1.4, z0 + 2), V(x1, turf + 1.4, z0 + 2)], [V(x0, 10.4, z1 - 9), V(x1, 10.4, z1 - 9)]], 12, 0));
  P.push([box(x0 - 2, x1 + 2, R, R + .5, z0 + 1, z1 + 1), 0xf3f5f5], [box(x0 - 2, x1 + 2, R - 1.1, R - .9, z0 + 1, z1 + 1), 0x777d80]); for (let x = x0 - 2; x <= x1 + 2.1; x += (x1 - x0 + 4) / 8) for (let z = z0 + 1; z < z1; z += 4) { bar(V(x, R, z), V(x, R - 1, z + 2), .07); bar(V(x, R - 1, z + 2), V(x, R, z + 4), .07); }
  skin(canvas(1024, 48, (k, w, h) => { fill(k, "#f3f5f5", 0, 0, w, h); text(k, "PV TAMBÉM É MEU   ·   PREFEITURA DE FORTALEZA", w / 2, h / 2, 30, "#2a4f93"); }), grid([[V(x0 - 2, R - 1.1, z0 + .95), V(x1 + 2, R - 1.1, z0 + .95)], [V(x0 - 2, R + .5, z0 + .95), V(x1 + 2, R + .5, z0 + .95)]].map((r) => r.reverse()), x1 - x0 + 4, 0));
  for (const x of [x0 + 3, x1 - 3]) for (const z of [z1 - 1.5, z1 - 11]) P.push([post(x, z, .9, 0, R - 1, 12), 0xb0ada2]);
  const arch = (s, z, up) => range(13, (k) => { const u = k / 6 - 1; return V(m + u * (x1 - x0) / 2, R + .4 + up * (1 - u * u), mix(z, z1 - 10, 1 - u * u) + s); });
  const [front, back] = [arch(-1.2, z1 - 13, 9), arch(1.2, z1 - 7, 9)];
  for (let k = 1; k < 13; k++) { for (const a of [front, back]) bar(a[k - 1], a[k], .26); bar(front[k], back[k], .12); bar(front[k - 1], back[k], .1); if (k < 12) { bar(front[k], V(front[k].x, R + .4, z0 + 4), .1); bar(back[k], V(back[k].x, R + .4, z1 - 1), .1); } }
  for (let k = 0; k < 3; k++) { const oval = range(24, (i) => ({ x: x1 + 11 + Math.cos(i / 12 * Math.PI) * 9, y: -(z1 - 6 + Math.sin(i / 12 * Math.PI) * 4.5) })); P.push([walls(oval, 1 + k * 3, 2.1 + k * 3), 0xc9c6bb], [lid(oval, 1.1 + k * 3), 0x8e8b82]); } // rampa de acesso

  // Torres de luz: dois pilares inclinados com fileiras de refletores entre eles.
  for (const [x, s] of [[m - 27, 1], [m + 27, 1], [-34, -1], [34, -1]]) {
    const z = s * (Math.max(...rim.map((p) => Math.abs(p.y))) + 1.6) - (s > 0 ? 1 : 0), y = ground(x, z) - 1, leg = (u, h) => V(x + u, mix(y, 31, h), z - s * h * 3.4);
    for (const u of [-2.3, 2.3]) { const [a, b] = [leg(u, 0), leg(u * .8, 1)], w = .5; P.push([grid([a, b].map((p) => [V(p.x - w, p.y, p.z - w), V(p.x + w, p.y, p.z - w), V(p.x + w, p.y, p.z + w), V(p.x - w, p.y, p.z + w), V(p.x - w, p.y, p.z - w)])), 0xa9a598]); }
    for (let k = 0; k < 8; k++) { const h = .62 + k * .05, a = leg(-2, h), b = leg(2, h); bar(a, b, .12, 0x8d9091); for (let i = 0; i < 6; i++) { const p = a.clone().lerp(b, (i + .5) / 6); P.push([box(-.26, .26, -.3, .3, -.15, .15).translate(p.x, p.y, p.z - s * .5), 0xdfe4e6]); } }
  }
  return S.done();
}

// Rodoviária Engenheiro João Thomé: guarda-chuvas de concreto (paraboloides hiperbólicos sobre um pilar no meio), com
// frestas de luz entre eles, sobre o saguão fechado e sobre as plataformas abertas.
function rodoviaria(city) {
  const [[all], [hall], [bays], [porch]] = city.sites.rodoviaria.map((rs) => rs.map(unpack)), a = hall[11], b = hall[10];
  const S = site("rodoviaria", [(a.x + b.x) / 2, (a.y + b.y) / 2], Math.atan2(b.y - a.y, b.x - a.x), 15.7), { P, skin, bar, ground } = S; // x ao longo da plataforma, z < 0 para a rua
  const [HALL, BAYS, PORCH] = [hall, bays, porch].map((r) => { const q = r.map(S.local), x = q.map((p) => p.x), z = q.map((p) => -p.y); return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)]; });
  const concrete = canvas(256, 256, (k, w, h) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 8; y++) { const t = Math.round(150 + noise(x, y, 31) * 26); fill(k, `rgb(${t},${t - 2},${t - 8})`, x * w / 16, y * h / 8, w / 16 + 1, h / 8 + 1); } });
  const umbrella = (x0, x1, z0, z1, low, high) => {
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2, hx = (x1 - x0) / 2 - .35, hz = (z1 - z0) / 2 - .35, N = 10, y = (u, v) => high - (high - low) * (1 - Math.abs(u)) * (1 - Math.abs(v));
    const sheet = (up) => grid(range(N + 1, (j) => range(N + 1, (i) => { const u = i / N * 2 - 1, v = j / N * 2 - 1; return V(x + u * hx, y(u, v) + up, z + v * hz); })), 6, 6);
    skin(concrete, sheet(0), sheet(.25), grid([0, .35].map((up) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u, v]) => V(x + u * hx, high - .05 + up, z + v * hz))), 6, 6));
    P.push([post(x, z, .95, Math.min(ground(x, z), 0) - 1, low + .5, 8, .8), 0xa6a298], [post(x, z, .8, low - .7, low + .7, 8, 1.7), 0xa6a298]);
  };
  const cover = ([x0, x1, z0, z1], nx, nz, low, high) => { for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) umbrella(mix(x0, x1, i / nx), mix(x0, x1, (i + 1) / nx), mix(z0, z1, j / nz), mix(z0, z1, (j + 1) / nz), low, high);
    for (let i = 0; i <= nx; i++) P.push([box(mix(x0, x1, i / nx) - .5, mix(x0, x1, i / nx) + .5, high + .1, high + .2, z0, z1), 0xe8eef0]); // claraboias nas frestas
    for (let j = 0; j <= nz; j++) P.push([box(x0, x1, high + .1, high + .2, mix(z0, z1, j / nz) - .5, mix(z0, z1, j / nz) + .5), 0xe8eef0]);
  };
  cover(HALL, 5, 3, 5.2, 9.6); cover(BAYS, 6, 3, 4.6, 8.5);

  // Saguão: paredes brancas com janelinhas em grade, faixa de vidro azul no alto; para as plataformas, vidro.
  const [x0, x1, z0, z1] = HALL, rect = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]], side = (k, map, tall = 9.3) => skin(map, grid([0, 9.3].map((y) => [rect[k], rect[k + 1]].map(([x, z]) => V(mix(x, 0, .012), y, mix(z, (z0 + z1) / 2, .012)))), 17.8, tall), grid([-2, 0].map((y) => [rect[k], rect[k + 1]].map(([x, z]) => V(mix(x, 0, .012), y, mix(z, (z0 + z1) / 2, .012)))), 17.8, 400));
  const white = canvas(512, 256, (k, w, h) => {
    fill(k, "#e6e5df", 0, 0, w, h); for (let x = 0; x < 12; x++) fill(k, `rgba(90,86,76,${noise(x, 1, 32) * .12})`, x * w / 12, 0, w / 12, h); fill(k, "#4a4d4e", 0, 0, w, h * .04);
    for (let x = 0; x < 8; x++) { fill(k, "#1e4472", (x + .1) * w / 8, h * .07, w / 8 * .8, h * .12); } // faixa do alto
    for (let x = 0; x < 4; x++) for (let y = 0; y < 5; y++) { fill(k, "#8f8f88", w * .56 + x * w * .1, h * (.24 + y * .125), w * .09, h * .11); fill(k, "#27394a", w * .575 + x * w * .1, h * (.255 + y * .125), w * .07, h * .085); }
    fill(k, "#b9b6ac", 0, h * .9, w, h * .1);
  });
  for (const k of [0, 1, 3]) side(k, white); side(2, panes(8, 3, "#1f4a7c", "#4d5f6c", "#d6d7d3", 3));
  P.push([box(x0 - .3, x1 + .3, 9.2, 9.95, z0 - .35, z0), 0x55585a]);
  const [p0, p1, q0] = PORCH, blue = canvas(64, 128, (k, w, h) => { fill(k, "#c9c8c0", 0, 0, w, h); fill(k, "#1f4f9c", 0, h * .42, w, h * .58); for (let i = 0; i < 8; i++) { fill(k, "#16407f", 0, h * (.42 + i * .0725), w, 1); fill(k, "#16407f", i * w / 8, h * .42, 1, h); } }); // marquise
  P.push([box(p0 - 1, p1 + 1, 3.9, 5.1, q0, z0), 0xdcdcd6]); for (const x of [p0 + 2, mix(p0, p1, .36), mix(p0, p1, .68), p1 - 2]) for (const z of [q0 + 1.6, (q0 + z0) / 2 + 2]) skin(blue, walls([[-.4, -.5], [.4, -.5], [.4, .5], [-.4, .5]].map(([a, b]) => ({ x: x + a, y: b - z })), -1.5, 3.95, .9, 5.45));
  S.g.add(plate(canvas(1400, 72, (k, w, h) => { text(k, "TERMINAL RODOVIÁRIO ENG. JOÃO THOMÉ", w * .52, h * .54, 60, "#2f77b5", 800); for (const x of [18, 50]) for (const y of [10, 40]) fill(k, "#2f77b5", x, y, 26, 24); }), p1 - p0 + 1, 1.18, (p0 + p1) / 2, 3.92, q0 - .06, Math.PI));
  for (const [i, j] of [[14, 19], [39, 42]]) { const r = all.slice(i, j + 1).map(S.local); skin(white, walls(r, -1, 4.2, 17.8, 9)); P.push([lid(r, 4.2), 0xc8c6bd]); } // guichês nas duas pontas
  return S.done();
}

// Estação João Felipe: pórtico dórico com relógio, alas de janelas em arco e pavilhões com urnas; atrás, a nave comprida.
function estacao() {
  const S = site("estacao", [-2764, 545], -17.6 * Math.PI / 180, 19.4), { g, P, skin } = S, WHITE = 0xf1f0ea, tile = clay(); // z > 0 para a praça
  const paper = { wall: "#eeede6", trim: "#fbfaf6", pane: "#4a5356", bars: "#f4f3ee" };
  const ring = (k, w, h) => { k.strokeStyle = "#fbfaf6"; k.lineWidth = 7; k.beginPath(); k.arc(w * .5, h * .15, w * .11, 0, 7); k.stroke(); fill(k, "rgba(40,36,28,.14)", 0, h * .655, w, 4); };
  const big = bay({ ...paper, low: .3, high: .74, wide: .34, pillar: .22, base: .16, more: ring }), small = bay({ ...paper, low: .27, high: .72, wide: .5, base: .14, pillar: .1 }), shed = bay({ ...paper, low: .16, high: .68, wide: .42, base: .1, pillar: .08 });
  const TOP = 7.1, steps = (r, n = 4) => { for (let i = 0; i < n; i++) P.push(...slab(r, -1.5, .7 * (1 - i / n) - .02, i * .36, 0x7e2b2a)); };

  // Nave comprida e galpão a oeste.
  skin(shed, front(around(rect(-67, 48.6, -8.2, 5.1)), -1, 6.3, 3.6), front(around(rect(-66.8, -18.1, 5.1, 14.8)), -1, 5.6, 3.6)); skin(shed, front(around(rect(48.6, 64.2, -8.5, 10.2)), -1, 5.8, 3.6));
  P.push(...slab(rect(-67, 48.6, -8.2, 5.1), 6.1, 6.4, .35, WHITE), ...slab(rect(-66.8, -18.1, 5.3, 14.8), 5.4, 5.7, .3, WHITE), ...slab(rect(48.6, 64.2, -8.5, 10.2), 5.7, 6, .3, WHITE));
  for (const [a, ends] of [[gable(-67.5, 49, -8.7, 5.6, 6.35, 9.1), 1], [gable(-67.2, -17.8, 5.4, 15.2, 5.65, 7.9), 1], [gable(48.4, 64.6, -8.9, 10.6, 5.95, 8.2, false), 1]]) { skin(tile, ...a.roof); if (ends) P.push(...paint(a.ends, WHITE)); }

  // Frente: alas com platibanda, pavilhões nas pontas e o pórtico no meio.
  const wing = rect(5, 32.7, 5, 14), C = 19;
  skin(small, front([{ x: 5, y: -14 }, { x: 13.6, y: -14 }], .1, 5.9, 2.15), front([{ x: 24.5, y: -14 }, { x: 32.7, y: -14 }], .1, 5.9, 2.05)); P.push(...slab(wing, 5.9, 6.35, .25, WHITE), ...slab(wing, -1.5, .6, .9, 0x7e2b2a));
  for (let x = 5.6; x < 32.6; x += .8) if (x < 13 || x > 25) P.push([new THREE.SphereGeometry(.17, 6, 4).translate(x, 6.5, 14.1), WHITE]);
  for (const [x0, x1] of [[-4, 5], [32.7, 42]]) {
    const r = rect(x0, x1, 5, 17.1); skin(big, front(around(r), -1.2, TOP, 3.05)); P.push(...slab(r, TOP - .15, TOP + .15, .5, WHITE), ...slab(r, TOP + .15, TOP + .65, .2, WHITE));
    const roof = gable(x0 + .5, x1 - .5, 5, 16.6, TOP + .5, TOP + 2.1, false, 4); skin(tile, ...roof.roof);
    for (let i = 0; i < 4; i++) for (const z of [17, 5.4]) P.push(...paint(urn(mix(x0 + .2, x1 - .2, i / 3), z, TOP + .6, i % 3 ? .8 : 1.1), WHITE)); for (const x of [x0 + .2, x1 - .2]) for (const z of [9, 13]) P.push(...paint(urn(x, z, TOP + .6, .8), WHITE));
  }
  const gate = canvas(256, 512, (k, w, h) => { // arco da entrada com portão de ferro
    fill(k, "#eeede6", 0, 0, w, h); k.fillStyle = "#fbfaf6"; k.beginPath(); k.arc(w / 2, h * .42, w * .4, Math.PI, 0); k.lineTo(w * .9, h); k.lineTo(w * .1, h); k.fill(); k.fillStyle = "#2b2c2c"; k.beginPath(); k.arc(w / 2, h * .42, w * .33, Math.PI, 0); k.lineTo(w * .83, h); k.lineTo(w * .17, h); k.fill();
    for (let i = 0; i < 12; i++) fill(k, "#b9bab6", w * (.18 + i * .057), h * .45, 3, h); for (const y of [.45, .66, .72]) fill(k, "#b9bab6", w * .17, h * y, w * .66, 4);
  });
  skin(gate, front([{ x: 13.6, y: -15 }, { x: 24.4, y: -15 }], .7, 6.3, 3.6)); for (const x of [13.6, 24.4]) P.push([box(x - .15, x + .15, .7, 6.3, 5, 15), WHITE]);
  steps(rect(13.2, 24.8, 5, 19.5)); for (const x of [13.9, 17.3, 20.7, 24.1]) P.push(...paint(column(x, 18.6, .5, 1.9, 6.3), WHITE), [box(x - .68, x + .68, .6, 1.95, 17.9, 19.3), WHITE]);
  P.push(...slab(rect(13.2, 24.8, 5, 19.3), 6.3, 7.2, 0, WHITE), ...slab(rect(13.2, 24.8, 5, 19.3), 7.2, 7.5, .45, WHITE)); for (let x = 13.3; x < 24.8; x += .44) P.push([box(x, x + .22, 6.95, 7.2, 19.3, 19.55), WHITE]);
  const tip = gable(12.7, 25.3, 4.5, 19.5, 7.5, 9.95, false); skin(tile, ...tip.roof); P.push(...paint(tip.ends, WHITE)); const [a, b, c] = [V(12.6, 7.55, 19.7), V(25.4, 7.55, 19.7), V(C, 10.1, 19.7)]; for (const [p, q] of [[a, c], [b, c]]) S.bar(p, q, .24, WHITE);
  g.add(plate(canvas(128, 128, (k, w) => { k.fillStyle = "#2c3032"; k.beginPath(); k.arc(64, 64, 62, 0, 7); k.fill(); k.fillStyle = "#f7f6f0"; k.beginPath(); k.arc(64, 64, 54, 0, 7); k.fill(); k.strokeStyle = "#1e2224"; for (let i = 0; i < 12; i++) { k.lineWidth = 5; k.beginPath(); k.moveTo(64 + Math.cos(i * Math.PI / 6) * 42, 64 + Math.sin(i * Math.PI / 6) * 42); k.lineTo(64 + Math.cos(i * Math.PI / 6) * 50, 64 + Math.sin(i * Math.PI / 6) * 50); k.stroke(); } k.lineWidth = 6; for (const [u, l] of [[2.2, 28], [1.35, 40]]) { k.beginPath(); k.moveTo(64, 64); k.lineTo(64 + Math.cos(u) * l, 64 + Math.sin(u) * l); k.stroke(); } }), 1.05, 1.05, C, 7.95, 19.56, 0));
  return S.done();
}

// Mercado Central: planta em arco, com a frente curva branca de frisos pretos sobre colunas, cobertura azul, uma torre
// redonda e outra quadrada em cada ponta e o arco amarelo da entrada.
function mercado(city) {
  const [, [body], [inner], [back]] = city.sites.mercado.map((rs) => rs.map(unpack)), S = site("mercado", [-2100, 344], Math.PI / 3, 11.6), { g, P, skin, bar, ground } = S; // z < 0 para a avenida
  const curve = body.slice(2, 28).map(S.local), roof = inner.slice(1, 21).map(S.local), WHITE = 0xecebe6;
  const along = (pts, step) => { const out = []; let rest = 0; pts.slice(1).forEach((q, i) => { const p = pts[i], d = Math.hypot(q.x - p.x, q.y - p.y); let s = rest; for (; s < d; s += step) out.push({ x: mix(p.x, q.x, s / d), y: mix(p.y, q.y, s / d) }); rest = s - d; }); return out; };
  const len = curve.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - curve[i].x, q.y - curve[i].y), 0), N = 18, rim = [...along(curve, len / N / 4 - 1e-4)].slice(0, N * 4 + 1), off = (d) => rim.map((p, i) => { const a = rim[Math.max(0, i - 1)], b = rim[Math.min(rim.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y); return { x: p.x + (b.y - a.y) / l * d, y: p.y + (a.x - b.x) / l * d }; });
  const line = (d, y) => off(d).map((p) => V(p.x, y, -p.y)), W = len / N, tiled = (k, w, h, n = 24) => { k.fillStyle = "rgba(120,120,116,.16)"; for (let i = 0; i < n; i++) { k.fillRect(i * w / n, 0, 1, h); k.fillRect(0, i * h / n, w, 1); } };
  skin(canvas(256, 256, (k, w, h) => { // dois andares de cima: pastilha branca, frisos pretos e uma fenda por vão
    fill(k, "#edece8", 0, 0, w, h); tiled(k, w, h); for (let i = 0; i < 4; i++) fill(k, "#1d2023", 0, h * (.44 + i * .1), w, h * .028); fill(k, "#1d2023", w * .43, h * .44, w * .14, h * .33); fill(k, "#b9b7b0", 0, h * .985, w, h * .015);
  }), grid([line(0, 9.6), line(0, 19.4)], W, 0));
  skin(canvas(256, 256, (k, w, h) => { // recuo escuro atrás das colunas, com a laje do meio
    fill(k, "#22272c", 0, 0, w, h); fill(k, "#39414a", w * .1, h * .06, w * .5, h * .34); fill(k, "#39414a", w * .1, h * .54, w * .5, h * .3); for (let i = 0; i < 9; i++) { fill(k, "#14171a", w * .66, h * (.06 + i * .038), w * .24, 4); fill(k, "#14171a", w * .66, h * (.54 + i * .034), w * .24, 4); } fill(k, "#d9d8d2", 0, h * .43, w, h * .08); fill(k, "#8a887f", 0, h * .9, w, h * .1);
  }), grid([line(-2.2, -2), line(-2.2, 9.6)], W, 0));
  P.push([grid([line(-2.3, 9.6), line(0, 9.6)]), 0xcfcdc6], [grid([line(0, 19.4), line(-1.6, 19.4)]), WHITE]);
  off(-.7).forEach((p, i) => { if (i % 4 === 2) { const y = ground(p.x, -p.y) - 1; P.push([post(p.x, -p.y, .55, y, 9.6, 14), WHITE], [post(p.x, -p.y, .58, y, 3.2, 14), 0xe3b83a]); } });

  // Cobertura de telha azul: sobe da borda curva até a parede reta dos fundos.
  const blue = ribs("#2c62b4", "#1d4b93", 10), at = (t, y) => roof.map((p) => V(mix(p.x, p.x * .94, t), y, -mix(p.y, -11.5, t)));
  const edge = along(curve, len / (roof.length - 1) - 1e-4).slice(0, roof.length);
  skin(blue, grid([edge.map((p) => V(p.x * .985, 19, -(p.y - .9))), edge.map((p) => V(p.x * .975, 21.8, -(p.y - 1.8)))], 3, 3), grid([edge.map((p) => V(p.x * .975, 21.8, -(p.y - 1.8))), at(.22, 23.4), at(.6, 24.4), at(1, 24.8)], 3, 3));
  const strip = canvas(256, 256, (k, w, h) => { fill(k, "#e9e8e3", 0, 0, w, h); tiled(k, w, h); for (let i = 0; i < 5; i++) fill(k, "#23282c", w * .04, h * (.3 + i * .15), w * .92, h * .035); });
  skin(strip, grid([[V(-62, -1, 15.2), V(62, -1, 15.2)], [V(-62, 24.8, 15.2), V(62, 24.8, 15.2)]], 15.5, 0)); P.push([grid([at(1, 24.8), at(1, 24.8).map((p) => V(p.x, 24.8, 15.2))]), 0x2c62b4]);
  const low = back.map(S.local); skin(strip, walls(low, -1, 7.6, 15.5, 12)); P.push(...slab(low, 7.3, 7.7, .3, WHITE));

  // Pontas: torre quadrada com o nome e torre redonda; a do norte tem um painel pintado.
  const ribbon = canvas(256, 512, (k, w, h) => { fill(k, "#e9e8e3", 0, 0, w, h); tiled(k, w, h, 40); for (let i = 0; i < 4; i++) fill(k, "#23282c", w * .06, h * (.36 + i * .17), w * .88, h * .022); });
  const painted = canvas(512, 768, (k, w, h) => { // só as massas de cor do painel
    const q = k.createLinearGradient(0, 0, 0, h); q.addColorStop(0, "#ecebe6"); q.addColorStop(.07, "#ecebe6"); q.addColorStop(.071, "#7cc4dc"); q.addColorStop(.5, "#a9d3dc"); q.addColorStop(.55, "#d9a7c9"); q.addColorStop(1, "#c98fc0"); k.fillStyle = q; k.fillRect(0, 0, w, h);
    const blob = (col, ...p) => { k.fillStyle = col; k.beginPath(); k.moveTo(p[0] * w, p[1] * h); for (let i = 2; i < p.length; i += 4) k.quadraticCurveTo(p[i] * w, p[i + 1] * h, p[i + 2] * w, p[i + 3] * h); k.fill(); };
    blob("#4b5157", .2, .62, .12, .3, .3, .24, .42, .26, .44, .6); blob("#3f4347", .56, .3, .5, .12, .62, .13, .78, .16, .7, .3); blob("#e2a72c", .4, .9, .36, .36, .6, .28, .86, .32, .82, .9); for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) fill(k, "#274a63", w * (.45 + x * .05), h * (.38 + y * .045), w * .02, h * .016); blob("#2c3e63", .42, .98, .46, .66, .62, .66, .8, .66, .8, .98); blob("#2f5f45", .12, .74, .2, .55, .5, .6, .46, .78, .12, .74); blob("#7fae3a", .62, .8, .58, .55, .68, .46, .8, .62, .7, .84); for (let i = 0; i < 18; i++) fill(k, ["#c0503c", "#e6d9b4", "#35728c", "#8c4f8a"][i % 4], w * (.1 + i % 6 * .05), h * (.86 + (i / 6 | 0) * .03), w * .05, h * .028);
  });
  for (const s of [1, -1]) {
    const r = rect(s > 0 ? 62.3 : -74, s > 0 ? 73.6 : -63.2, 7, 15.3), x = s > 0 ? 70.1 : -71, H1 = 26.2, y0 = Math.min(ground(x, 4), ground(s * 73, 15)) - 1.5; skin(ribbon, front(around(r), y0, H1, 11.3)); P.push(...slab(r, H1, H1 + .3, .1, WHITE));
    const drum = new THREE.CylinderGeometry(3.4, 3.4, 27.6 - y0, 28, 1, true).rotateY(s > 0 ? -Math.PI / 4 : 0).translate(x, (27.6 + y0) / 2, 3.8); if (s > 0) skin(painted, drum); else P.push([drum, WHITE]); P.push([post(x, 3.8, 3.5, 27.5, 27.9, 28), 0xd8d7d0]); bar(V(x, 27.8, 3.8), V(x, 31, 3.8), .06, 0x777b7d);
    g.add(plate(canvas(512, 256, (k, w, h) => { const col = s > 0 ? "#a8716c" : "#2b2e31"; text(k, "MERCADO", w / 2, h * .28, 104, col, 800); text(k, "CENTRAL", w / 2, h * .74, 104, col, 800); }), 7.4, 3.7, s > 0 ? 73.68 : -74.08, 21, 11.2, s * Math.PI / 2));
  }
  const mid = rim[N * 2], z = -mid.y; g.add(plate(canvas(1024, 128, (k, w, h) => text(k, "MERCADO CENTRAL", w / 2, h / 2, 104, "#7c8083", 800)), 17, 2.1, mid.x, 16.1, z - .55, Math.PI));
  const arch = (d) => range(25, (i) => { const t = i / 12 - 1; return V(mid.x + t * 15, mix(-1.5, 7.6, 1 - t * t), z - 2.6 - d); }); P.push([grid([arch(0), arch(.9)]), 0xe3b022], [grid([arch(0), arch(0).map((p) => p.clone().setY(p.y + .7))]), 0xe3b022], [grid([arch(.9), arch(.9).map((p) => p.clone().setY(p.y + .7))]), 0xe3b022], [grid([arch(0).map((p) => p.clone().setY(p.y + .7)), arch(.9).map((p) => p.clone().setY(p.y + .7))]), 0xe3b022]);
  return S.done();
}

// Palácio da Abolição: dois blocos de varandas em dois pavimentos, com pilares e vigas de concreto à vista, sob laje de
// telha ondulada; e o Mausoléu Castelo Branco, caixa de concreto em balanço sobre o espelho d'água (que vem do mapa).
function abolicao() {
  const S = site("abolicao", [110, -185], -17.9 * Math.PI / 180, 29.7), { g, P, skin } = S, GREY = 0x6d6f6a, WHITE = 0xe9e8e2;
  const wall = canvas(256, 256, (k, w, h) => { // um vão: painel branco, bandeira de vidro e caixilho escuro, nos dois pavimentos
    fill(k, "#dcdbd4", 0, 0, w, h); for (const y of [0, .5]) { fill(k, "#3f5058", 0, h * y, w, h * .15); fill(k, "#5b5d58", 0, h * (y + .15), w, 5); fill(k, "#b9b8b0", 0, h * (y + .45), w, h * .05); for (const x of [0, .5]) fill(k, "#55574f", w * x, h * y, x ? 5 : 12, h * .5); }
  }), ends = canvas(512, 256, (k, w, h) => { fill(k, "#3e4a4f", 0, 0, w, h); for (const x of [.03, .58]) for (const y of [.06, .55]) fill(k, "#e9e8e2", w * x, h * y, w * .39, h * .4); for (let i = 0; i < 5; i++) fill(k, "#6d6f6a", w * (.44 + i * .03), 0, 5, h); fill(k, "#6d6f6a", 0, h * .48, w, h * .05); }), ripple = ribs("#d5d4cd", "#a9a8a0", 12);
  const block = (cx, cz, L, D, turn, bays, plain) => { // L ao longo das varandas
    const put = (geo) => geo.rotateY(turn).translate(cx, 0, cz), l = L / 2, d = D / 2, V0 = 2.7, top = 9.8;
    for (const s of [-1, 1]) {
      skin(wall, put(grid([[V(-l, .1, s * (d - V0)), V(l, .1, s * (d - V0))], [V(-l, top, s * (d - V0)), V(l, top, s * (d - V0))]], L / bays, 0)));
      P.push([put(box(-l, l, 4.75, 5.05, s > 0 ? d - V0 : -d, s > 0 ? d : V0 - d)), 0xd9d8d0]);
      for (let i = 0; i <= bays; i++) { const x = mix(-l + .2, l - .2, i / bays); P.push([put(box(x - .17, x + .17, -1.6, top, s * (d - .5) - .2, s * (d - .5) + .2)), GREY], [put(box(x - .14, x + .14, 4.3, 4.8, s > 0 ? d - V0 : -d - .9, s > 0 ? d + .9 : V0 - d)), GREY], [put(box(x - .12, x + .12, top - .45, top, s > 0 ? d - V0 : -d - 1.7, s > 0 ? d + 1.7 : V0 - d)), 0x8a806a]); }
      for (const y of [5.4, 5.75, 6.05]) P.push([put(box(-l, l, y, y + .09, s * (d + .55) - .05, s * (d + .55) + .05)), 0x8a6f4d]); // guarda-corpo de madeira
      if (plain) P.push([put(box(s * l - .2, s * l + .2, -1.6, top, -d + 2.2, d - 2.2)), WHITE]); else skin(ends, put(grid([[V(s * l, -.1, 2 - d), V(s * l, -.1, d - 2)], [V(s * l, top, 2 - d), V(s * l, top, d - 2)]], D - 4, 0)));
    }
    P.push([put(box(-l, l, -1.6, .1, -d, d)), 0xb5b3aa], [put(box(-l - 1.5, l + 1.5, top, top + .12, -d - 1.9, d + 1.9)), 0x9d968a]); skin(ripple, put(grid([[V(-l - 1.5, top + .3, d + 1.9), V(l + 1.5, top + .3, d + 1.9)], [V(-l - 1.5, top + .3, -d - 1.9), V(l + 1.5, top + .3, -d - 1.9)]], 2.4, 2.4)), put(walls(rect(-l - 1.5, l + 1.5, -d - 1.9, d + 1.9), top + .1, top + .32, 2.4, 1)));
  };
  block(5.2, -31.1, 87.8, 21.3, 0, 21, true); block(19.8, 27.3, 46, 25.8, Math.PI / 2, 11);
  P.push([box(17.8, 21.8, 4.6, 4.9, -20.6, 4), 0xd9d8d0], [box(17.4, 22.2, 7.3, 7.5, -20.6, 4), 0xc9c8c0]); for (const x of [18, 21.6]) for (let z = -18; z < 4; z += 4.4) P.push([box(x - .15, x + .15, -1.5, 7.3, z - .15, z + .15), GREY]); // passarela
  g.add(plate(canvas(768, 512, (k, w, h) => { // brasão simplificado e nome na parede oeste
    const shield = (o, col) => { k.fillStyle = col; k.beginPath(); k.moveTo(w / 2 - 70 - o, 90 - o); k.lineTo(w / 2 + 70 + o, 90 - o); k.quadraticCurveTo(w / 2 + 84 + o, 210, w / 2, 290 + o * 1.3); k.quadraticCurveTo(w / 2 - 84 - o, 210, w / 2 - 70 - o, 90 - o); k.fill(); };
    shield(10, "#c9a94a"); shield(0, "#2a86a0"); k.fillStyle = "#e9efe9"; k.beginPath(); k.arc(w / 2, 170, 40, 0, 7); k.fill(); k.fillStyle = "#3f8a4f"; k.beginPath(); k.arc(w / 2, 184, 30, 0, Math.PI); k.fill(); for (let i = 0; i < 5; i++) fill(k, "#8d8a80", w / 2 - 60 + i * 26, 52, 16, 28);
    text(k, "PALÁCIO DA ABOLIÇÃO", w / 2, 390, 66, "#5d5f60");
  }), 11, 7.3, -38.95, .9, -31.1, -Math.PI / 2));
  skin(canvas(128, 128, (k, w, h) => { fill(k, "#1d2f8c", 0, 0, w, h); for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) fill(k, `rgba(120,150,255,${noise(x, y, 51) * .22})`, x * 8 + 1, y * 8 + 1, 7, 7); }), walls(rect(-41.9, -41.5, -42, -20.5), -2, S.ground(-41.7, -31) + .8, 2, 2));

  // Mausoléu: apoiado só na ponta norte; aberto a leste, com a câmara fechada na ponta que avança.
  const y0 = .2, y1 = 5.9, [a, b] = [-28.1, -20.3], [n, s] = [59.7, 97.5], C = 0xa3a292;
  P.push([box(a, b, y0, y0 + .55, n, s), C], [box(a, b, y1 - .5, y1, n, s), C], [box(a, a + .5, y0, y1, n, s), C], [box(a, b, y0, y1, s - 8, s), C], [box(a, b, y0, y1, n, n + .6), C], [box(a + .8, b - .8, -4, y0, n + 1, n + 11), 0x55564f], [box(-24.5, -23.9, 1.4, 4.9, s, s + .03), 0x22262a]);
  for (let z = n + 5; z < s - 8; z += 5.2) P.push([box(b - .35, b - .25, y0, y1, z - .05, z + .05), 0x2f3133]);
  g.add(plate(canvas(1024, 720, (k, w, h) => { const L = ["...NOSSA VOCAÇÃO NACIONAL É DE NOS", "TRANSFORMARMOS EM UM PAÍS GRANDE", "E FORTE, CAPAZ DE ELIMINAR A MISÉRIA", "DE SEU POVO, SER UM ELEMENTO DE PAZ", "NUM MUNDO CONTURBADO, RESPEITAR", "OS SEUS VIZINHOS, EXERCER O PODER", "SEM VIOLÊNCIA, CONQUISTAR A RIQUEZA", "SEM INJUSTIÇA.   CASTELLO BRANCO"]; L.forEach((s, i) => text(k, s, w / 2, h * (i + .6) / 8.2, 50, "#c9c8b6", 800)); }), 7.2, 5.1, (a + b) / 2, .6, n - .04, Math.PI));
  return S.done();
}

// Clube Náutico Atlético Cearense: torres redondas nas duas pontas, a do sul com o pórtico de três arcos e a do norte com
// varandas curvas e mirante; entre elas, alas de telha com beirais largos e galerias de colunas.
function nautico() {
  const S = site("nautico", [1114, -24], -17.6 * Math.PI / 180, 9.3), { P, skin, bar, ground } = S, MINT = "#b5d7a4", CREAM = 0xf1ecd8, WHITE = 0xf7f6ef, tile = clay();
  const arc = (x, z, r, a0, a1, n, y) => range(n + 1, (i) => { const a = mix(a0, a1, i / n); return V(x + Math.cos(a) * r, y, z - Math.sin(a) * r); }), TURN = Math.PI * 2; // ângulo no mapa: 0 = x, subindo para o norte
  const paper = { wall: MINT, trim: "#f4efdd", pane: "#4d5c58", bars: "#f4efdd", top: .03 };
  const upper = bay({ ...paper, wide: .5, low: .74, high: .86, arch: false, base: .09, more: (k, w, h) => { k.fillStyle = "#f4efdd"; k.beginPath(); k.arc(w * .5, h * .52, w * .13, 0, 7); k.fill(); k.fillStyle = "#4d5c58"; k.beginPath(); k.arc(w * .5, h * .52, w * .09, 0, 7); k.fill(); } });
  const arcade = bay({ ...paper, wide: .7, low: .1, high: .84, base: .1, pane: "#5f7a63", bars: "#5f7a63" }), blind = bay({ ...paper, wide: .62, low: .05, high: .92, base: 0, top: 0, pane: "#8fb982", bars: "#8fb982" }), open = bay({ ...paper, wide: .7, low: .12, high: .84, base: 0, pane: "#3c463f", bars: "#3c463f" });
  const eaves = (x, z, r0, r1, y, tip) => { // disco largo da torre, com cachorros e telha
    const full = (r, h) => arc(x, z, r, 0, TURN, 32, h); P.push([grid([full(r0, y - .5), full(r1, y)]), CREAM], [grid([full(r1, y), full(r1, y + .22)]), 0x8d4b34]); skin(tile, grid([full(r1, y + .22), full(.05, tip)], 2.4, 2.4));
    for (let i = 0; i < 28; i++) { const a = i / 28 * TURN; bar(V(x + Math.cos(a) * r0, y - .55, z - Math.sin(a) * r0), V(x + Math.cos(a) * (r1 - .3), y - .1, z - Math.sin(a) * (r1 - .3)), .09, 0x4a3a2c); }
  };
  const ring = (x, z, r, y0, y1, map, n) => skin(map, grid([arc(x, z, r, 0, TURN, 48, y0), arc(x, z, r, 0, TURN, 48, y1)], TURN * r / n, 0)), band = (x, z, r, y, h, col) => P.push([new THREE.CylinderGeometry(r, r, h, 40).translate(x, y, z), col]);
  const mast = (x, z, y, h, col) => { bar(V(x, y, z), V(x, y + h, z), .06, 0xdfe2e0); P.push([box(x, x + 1.5, y + h - 1, y + h, z - .02, z + .02), col]); };

  // Alas: corpo comprido entre as torres, braço a leste e as galerias baixas em volta do pátio.
  const body = (x0, x1, z0, z1, top, tip, alongX) => { const r = rect(x0, x1, z0, z1); skin(upper, front(around(r), -2.5, top, 3.4)); const t = gable(x0 - 1.3, x1 + 1.3, z0 - 1.3, z1 + 1.3, top - .15, tip, alongX, 5); skin(tile, ...t.roof); P.push(...slab(r, top - .35, top - .12, 1.25, CREAM)); for (let x = x0; x <= x1; x += 1.3) for (const z of [z0 - .7, z1 + .7]) P.push([box(x - .07, x + .07, top - .55, top - .35, z - .55, z + .55), 0x4a3a2c]); for (let z = z0; z <= z1; z += 1.3) for (const x of [x0 - .7, x1 + .7]) P.push([box(x - .55, x + .55, top - .55, top - .35, z - .07, z + .07), 0x4a3a2c]); };
  body(-14.9, -1.9, -42, 25, 9.3, 11.6, false); body(-5.7, 24.8, 22.2, 35.1, 8.5, 10.6, true);
  const wing = (x0, x1, z0, z1, h, map = arcade) => { const r = rect(x0, x1, z0, z1); skin(map, front(around(r), -2.5, h, 3.3)); const t = gable(x0 - .6, x1 + .6, z0 - .6, z1 + .6, h, h + 1.3, x1 - x0 > z1 - z0, 2); skin(tile, ...t.roof); P.push(...slab(r, h - .2, h - .02, .55, CREAM)); };
  wing(18.1, 24.8, -7.6, 22.2, 5.4); wing(1.8, 18.2, -7.6, -.8, 5.4); wing(-1.9, 2.1, -40, 15, 5.4); wing(-1.2, 24.8, 35.1, 38.7, 4.6);
  skin(arcade, front([{ x: -18.6, y: 42.3 }, { x: -18.6, y: -21.6 }, { x: -14.9, y: -21.6 }], -2.5, 2.9, 3.5)); P.push([box(-18.9, -14.9, 2.8, 3.1, -42.3, 21.6), CREAM]); // galeria de dois andares a oeste
  for (let z = -41.9; z < 21.7; z += 3.52) P.push(...paint(column(-18.3, z, .24, 3.1, 6.2), WHITE)); for (const y of [3.6, 4]) bar(V(-18.4, y, -42), V(-18.4, y, 21.5), .05, 0xf7f6ef);
  skin(tile, grid([[V(-19.4, 6.2, -42.8), V(-19.4, 6.2, 22.1)], [V(-14.9, 7.7, -42.8), V(-14.9, 7.7, 22.1)]], 2.4, 2.4)); P.push([grid([[V(-19.4, 6.15, -42.8), V(-19.4, 6.15, 22.1)], [V(-14.9, 7.6, -42.8), V(-14.9, 7.6, 22.1)]]), CREAM]);
  wing(-21.4, -18.6, -10.7, 13.7, 2.9);

  // Torre sul, na Avenida da Abolição: cinta de arcos cegos e pórtico.
  const [x1, z1] = [-3.4, 23.8]; band(x1, z1, 5.65, 5, 15, 0xb5d7a4); ring(x1, z1, 5.72, 11.6, 14.1, blind, 22); band(x1, z1, 5.95, 11.5, .35, WHITE); band(x1, z1, 5.95, 14.2, .3, WHITE); eaves(x1, z1, 5.9, 8.6, 15, 16.6); mast(x1, z1, 16.5, 5, 0x1f7a3a);
  const A0 = -Math.PI * .96, A1 = -Math.PI * .55, porch = (r, y, n = 18) => arc(x1, z1, r, A0, A1, n, y), low = Math.min(...porch(10.5, 0, 6).map((p) => ground(p.x, p.z))) - .6;
  skin(bay({ ...paper, wall: "#c4deb2", wide: .78, low: .02, high: .86, base: 0, top: .05, pane: "#a9cf9a", bars: "#a9cf9a", more: (k, w, h) => { fill(k, "#f2efe6", w * .36, h * .42, w * .28, h * .56); fill(k, "#3b443f", w * .4, h * .47, w * .2, h * .51); } }), grid([porch(7.4, .9), porch(7.4, 5.3)], 9.1 * (A1 - A0) / 3 * 1.0, 0));
  for (let i = 0; i < 4; i++) { const p = porch(9, 0, 3)[i]; P.push(...paint(column(p.x, p.z, .24, .9, 3.9), WHITE)); } const lunette = canvas(256, 128, (k, w, h) => { fill(k, "#c4deb2", 0, 0, w, h); k.globalCompositeOperation = "destination-out"; k.beginPath(); k.ellipse(w / 2, h, w * .44, h * .86, 0, Math.PI, 0); k.fill(); k.globalCompositeOperation = "source-over"; k.strokeStyle = "#f4efdd"; k.lineWidth = 9; k.beginPath(); k.ellipse(w / 2, h, w * .45, h * .88, 0, Math.PI, 0); k.stroke(); });
  const hole = (geo) => { lunette.wrapS = THREE.RepeatWrapping; const m = textured(S.g, geo, lunette, { alphaTest: .5 }); return m; }; hole(grid([porch(9, 3.6), porch(9, 5.5)], 9 * (A1 - A0) / 3, 0));
  P.push([grid([porch(5.6, 5.5), porch(10.2, 5.5)]), CREAM], [grid([porch(10.2, 5.5), porch(10.2, 5.7)]), 0x8d4b34]); skin(tile, grid([porch(10.2, 5.7), porch(5.6, 7.1)], 2.4, 2.4));
  for (let i = 0; i < 6; i++) { const r = 9.6 + i * .38, y = .9 - i * .3; P.push([grid([porch(r, y), porch(r - .5, y)]), 0xb7ac9a], [grid([porch(r, y - .32), porch(r, y)]), 0x9a8f7e]); } P.push([grid([porch(5.6, .9), porch(9.7, .9)]), 0xcfc6b4], [grid([porch(9.55, low), porch(9.55, .9)]), 0x8b8172]);

  // Torre norte, de frente para o mar: pilares, arcos altos, varanda e mirante aberto.
  const [x2, z2] = [-3.6, -45.3], B0 = Math.PI * .5, B1 = Math.PI * .98, deck = (r, y, n = 18) => arc(x2, z2, r, B0, B1, n, y), foot = Math.min(...deck(9, 0, 6).map((p) => ground(p.x, p.z))) - .6;
  band(x2, z2, 5.1, 6, 18, 0xa9d8ae); ring(x2, z2, 5.16, 8.3, 10.6, blind, 16); ring(x2, z2, 5.18, 12, 15, open, 11); band(x2, z2, 5.3, 11.8, .3, WHITE); band(x2, z2, 5.3, 15, .2, WHITE); eaves(x2, z2, 5.3, 7, 15.7, 16.5); mast(x2, z2, 16.4, 4.5, 0x1b5b36);
  skin(open, grid([deck(6.6, 1.4), deck(6.6, 6.6)], 3.4, 0)); P.push([grid([deck(5, 1.3), deck(9.2, 1.3)]), CREAM], [grid([deck(9.2, .9), deck(9.2, 1.4)]), 0xa9d8ae], [grid([deck(5, 7.2), deck(10.2, 7.2)]), CREAM], [grid([deck(10.2, 7.2), deck(10.2, 7.6)]), CREAM], [grid([deck(5, 7.6), deck(10.2, 7.6)]), 0xd9d3bf]);
  for (let i = 0; i < 6; i++) { const p = deck(8.9, 0, 5)[i]; P.push(...paint(column(p.x, p.z, .3, foot, 1), WHITE), ...paint(column(p.x, p.z, .26, 1.4, 5.1), WHITE)); } hole(grid([deck(8.95, 4.9), deck(8.95, 7.2)], 8.95 * (B1 - B0) / 5, 0));
  for (const [r, y] of [[10.1, 7.6], [9.1, 1.4]]) { const a = deck(r, y + .95), b = deck(r, y); a.forEach((p, i) => { if (i) bar(a[i - 1], p, .05, 0xf7f6ef); bar(b[i], p, .03, 0xf7f6ef); }); }
  return S.done();
}

// Theatro José de Alencar: o bloco da frente com três arcos e quatro colunas, balaustradas, estátuas e o coroamento; atrás
// do pátio, a sala com o vitral de ferro e a caixa do palco.
function teatro() {
  const S = site("teatro", [-2963.5, -132], -17.5 * Math.PI / 180, 23.3), { g, P, skin } = S, CREAM = "#e6e4cf", WHITE = 0xf5f4ec, trim = "#f8f7f0", Z = -32.8, tile = clay(); // frente para z < 0
  const arched = (k, x, y, w, h, col) => { k.fillStyle = col; k.beginPath(); k.moveTo(x - w / 2, y); k.lineTo(x - w / 2, y - h + w / 2); k.arc(x, y - h + w / 2, w / 2, Math.PI, 0); k.lineTo(x + w / 2, y); k.fill(); };
  const M = 40, both = (w, f) => (k) => { for (const s of [0, 1]) { k.save(); if (s) { k.translate(w, 0); k.scale(-1, 1); } f(k); k.restore(); } }; // 40 px por metro; fachada espelhada
  const base = canvas(25.4 * M, 6.6 * M, (k, w, h) => { const m = (v) => v * M;
    fill(k, CREAM, 0, 0, w, h);
    both(w, (k) => {
      k.strokeStyle = "rgba(120,112,86,.55)"; k.lineWidth = 2; for (let y = 1; y < 9; y++) { k.beginPath(); k.moveTo(m(3.2), m(y * .7)); k.lineTo(m(8), m(y * .7)); k.stroke(); } for (let i = 0; i < 9; i++) { k.beginPath(); const a = Math.PI + (i + .5) * Math.PI / 9; k.moveTo(m(5.6) + Math.cos(a) * m(1.9), m(3.6) + Math.sin(a) * m(1)); k.lineTo(m(5.6) + Math.cos(a) * m(3), m(3.6) + Math.sin(a) * m(3)); k.stroke(); }
      for (const x of [0, 2.9]) { fill(k, trim, m(x), 0, m(.55), h); for (let y = 0; y < 12; y++) fill(k, "rgba(120,112,86,.3)", m(x), m(y * .55), m(.55), 2); }
      arched(k, m(1.75), m(5.4), m(1.9), m(3.9), trim); arched(k, m(1.75), m(5.4), m(1.35), m(3.4), "#d9d6bd"); // nicho
      for (const x of [4.5, 6.9]) { arched(k, m(x), h, m(1.75), m(4.3), trim); arched(k, m(x), h, m(1.25), m(3.95), "#2f3a30"); for (let i = 0; i < 6; i++) fill(k, "#a79a5c", m(x - .5 + i * .2), m(3.2), 2, m(3.4)); k.fillStyle = trim; k.beginPath(); k.arc(m(x), m(3.15), m(.5), Math.PI, 0); k.fill(); }
    })(k);
    for (const x of [9.6, 12.7, 15.8]) { arched(k, m(x), h, m(2.7), m(5), trim); arched(k, m(x), h, m(2.15), m(4.7), "#20241f"); for (let i = 0; i < 5; i++) fill(k, "#8d8455", m(x - .8 + i * .4), m(3.4), 2, m(3.2)); }
    fill(k, trim, 0, 0, w, m(.35)); fill(k, "rgba(90,84,64,.3)", 0, m(.35), w, 3); fill(k, "rgba(100,94,78,.22)", 0, m(5.9), w, m(.7));
  });
  const upper = canvas(19.4 * M, 5.4 * M, (k, w, h) => { const m = (v) => v * M;
    fill(k, CREAM, 0, 0, w, h);
    const sash = (x, y, a, b) => { fill(k, trim, m(x - a / 2 - .18), m(y - .18), m(a + .36), m(b + .18)); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { k.fillStyle = "#3d4a50"; k.beginPath(); k.roundRect(m(x + s * a / 4 - a / 4 + .05), m(y + b * i / 3 + .03), m(a / 2 - .1), m(b / 3 - .06), m(i ? .08 : .2)); k.fill(); } };
    both(w, (k) => {
      for (const x of [0, 4.85]) { fill(k, trim, m(x), 0, m(.5), h); for (let y = 0; y < 9; y++) fill(k, "rgba(120,112,86,.3)", m(x), m(y * .6), m(.5), 2); }
      k.fillStyle = trim; k.beginPath(); k.ellipse(m(2.65), m(1.75), m(2), m(1.15), 0, Math.PI, 0); k.fill(); k.fillStyle = "#dedbc4"; k.beginPath(); k.ellipse(m(2.65), m(1.72), m(1.6), m(.8), 0, Math.PI, 0); k.fill(); for (let i = 0; i < 9; i++) { k.fillStyle = trim; k.beginPath(); k.arc(m(1.75 + i * .225), m(1.45 - Math.sin(i / 8 * Math.PI) * .25), m(.14), 0, 7); k.fill(); }
      fill(k, trim, m(.75), m(1.7), m(3.8), m(.3)); for (const x of [.85, 2.5, 4.2]) fill(k, trim, m(x), m(2), m(.28), m(2.7)); sash(1.75, 2.15, 1.05, 2.5); sash(3.45, 2.15, 1.05, 2.5);
      fill(k, "#b9ad72", m(.7), m(4.75), m(3.9), m(.6)); for (let i = 0; i < 20; i++) fill(k, "#7d7448", m(.75 + i * .195), m(4.8), 3, m(.5)); // sacada de ferro
      sash(6.8, 2.2, .85, 2.5); k.fillStyle = trim; k.beginPath(); k.moveTo(m(6.1), m(1.9)); k.lineTo(m(6.8), m(1.3)); k.lineTo(m(7.5), m(1.9)); k.fill();
    })(k);
    k.fillStyle = trim; k.beginPath(); k.ellipse(w / 2, m(1.35), m(2), m(1.1), 0, Math.PI, 0); k.fill(); k.fillStyle = "#dedbc4"; k.beginPath(); k.ellipse(w / 2, m(1.35), m(1.55), m(.75), 0, Math.PI, 0); k.fill(); fill(k, trim, w / 2 - m(1.9), m(1.35), m(3.8), m(.5)); for (const s of [-.65, .65]) sash(9.7 + s, 2.1, 1.05, 2.6);
  });
  const side = bay({ wall: CREAM, trim, wide: .34, low: .42, high: .72, pillar: .16, base: .1, pane: "#46535a" }), plain = bay({ wall: CREAM, trim, wide: .3, low: .5, high: .74, pillar: .1, base: .08, pane: "#46535a" });
  const north = (map, x0, x1, z, y0, y1) => skin(map, grid([y0, y1].map((y) => [V(x1, y, z), V(x0, y, z)]), x1 - x0, 0));

  // Frente, em dois pavimentos; o de cima é mais estreito e deixa terraços nas pontas.
  const A = rect(-12.7, 12.7, Z, -24.2), B = rect(-9.7, 9.7, Z, -24.2); north(base, -12.7, 12.7, Z, .2, 6.8); skin(side, front([A[2], A[1], A[0], A[3]], -1, 6.8, 4)); P.push([box(-12.7, 12.7, -1.2, .2, Z, -24.2), 0xcfcab4]);
  P.push(...slab(A, 6.8, 7.25, .45, WHITE)); north(upper, -9.7, 9.7, Z, 7.25, 12.5); skin(side, front([B[2], B[1], B[0], B[3]], 7.25, 12.5, 4)); P.push(...slab(B, 12.5, 12.9, .55, WHITE), ...slab(B, 12.9, 13.7, .05, WHITE), [lid(B, 13.72), 0xa9a595]);
  const rail = (x0, x1, z0, z1, y) => { const n = Math.max(2, Math.round(Math.hypot(x1 - x0, z1 - z0) / .32)); for (let i = 0; i <= n; i++) P.push([post(mix(x0, x1, i / n), mix(z0, z1, i / n), .07, y, y + .8, 6), WHITE]); S.bar(V(x0, y + .85, z0), V(x1, y + .85, z1), .1, WHITE); };
  const ball = (x, z, y, r = .34) => P.push([box(x - .25, x + .25, y, y + 1.15, z - .25, z + .25), WHITE], [new THREE.SphereGeometry(r, 10, 8).translate(x, y + 1.15 + r, z), WHITE]);
  for (const s of [-1, 1]) { rail(s * 12.6, s * 10, Z + .1, Z + .1, 7.25); rail(s * 12.6, s * 12.6, Z + .1, -24.4, 7.25); ball(s * 12.6, Z + .1, 7.25); ball(s * 10.1, Z + .1, 7.25); ball(s * 12.6, -24.5, 7.25); }
  // Pórtico: degraus, quatro colunas e a sacada do meio.
  for (let i = 0; i < 4; i++) P.push([box(-5.6 - i * .4, 5.6 + i * .4, -1, .2 - i * .17, Z - 1.6 - i * .4, Z), 0xb9b4a6]);
  for (const x of [-4.65, -1.55, 1.55, 4.65]) P.push(...paint(column(x, Z - .95, .36, 1.3, 6.3), WHITE), [box(x - .52, x + .52, .1, 1.35, Z - 1.5, Z - .4), WHITE]); P.push(...slab(rect(-5.3, 5.3, Z - 1.5, Z + .1), 6.3, 7.25, .12, WHITE), [box(-2.3, 2.3, 7.25, 8.15, Z - 1.1, Z), WHITE]);
  // Coroamento: frontão aberto com voluta, brasão, pináculos e as estátuas dos cantos.
  P.push([box(-4.9, 4.9, 13.7, 14.1, Z - .1, Z + .6), WHITE], [box(-1.9, 1.9, 14.1, 15.5, Z - .15, Z + .5), WHITE], [box(-2.2, 2.2, 15.5, 15.75, Z - .3, Z + .6), WHITE], [new THREE.CylinderGeometry(1.25, 1.25, .5, 20, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(0, 15.75, Z + .15), WHITE], [new THREE.SphereGeometry(.45, 10, 8).translate(0, 17, Z + .1), WHITE]);
  for (const s of [-1, 1]) { P.push([face([V(s * 4.9, 14.1, Z), V(s * 1.9, 14.1, Z), V(s * 1.9, 15.1, Z), V(s * 2.6, 15.1, Z)]), WHITE], ...paint(urn(s * 2, Z + .1, 15.75, 1.1), WHITE), ...paint(urn(s * 4.9, Z + .2, 13.9, 1.3), WHITE)); const x = s * 9.5, z = Z + .2, T = 0xb9a271; P.push([box(x - .35, x + .35, 13.7, 14.2, z - .35, z + .35), WHITE], [post(x, z, .3, 14.2, 15.3, 8, .2), T], [post(x, z, .24, 15.2, 15.75, 8, .2), T], [new THREE.SphereGeometry(.17, 8, 6).translate(x, 15.95, z), T], [box(x - .05, x + s * .55, 15.35, 15.5, z - .07, z + .07), T]); }

  // Pátio, sala e caixa do palco.
  for (const s of [-1, 1]) { const r = s > 0 ? rect(9.1, 12.7, -24.2, -8.6) : rect(-12.7, -9.1, -24.2, -8.6); skin(side, front(around(r), -1, 6.2, 4)); P.push(...slab(r, 6.2, 6.5, .3, WHITE)); }
  const hall = rect(-12.8, 12.9, -8.6, 30), stage = rect(-6.7, 6.7, 16.2, 30), rear = rect(-6.5, 6.6, 30, 35.2); skin(plain, front(around(hall), -1.5, 9.6, 4.2)); P.push(...slab(hall, 9.6, 9.95, .4, WHITE)); skin(tile, ...gable(-13.3, 13.4, -9, 30.4, 9.95, 12.9, false, 0).roof); P.push(...paint(gable(-13.3, 13.4, -9, 30.4, 9.95, 12.9, false, 0).ends, 0xe6e4cf));
  skin(plain, front(around(stage), 9.5, 16.4, 4.5), front(around(rear), -1.5, 11.5, 4.4)); P.push(...slab(stage, 16.3, 16.6, .35, WHITE), ...slab(rear, 11.4, 11.7, .3, WHITE)); skin(tile, ...gable(-7.1, 7.1, 15.8, 30.4, 16.6, 18.1, true, 5).roof);
  const shine = plate(canvas(1024, 420, (k, w, h) => { // vitral da sala, de frente para o pátio
    k.beginPath(); k.ellipse(w / 2, h, w / 2, h * .98, 0, Math.PI, 0); k.clip(); fill(k, "#3b4a46", 0, 0, w, h); for (let x = 0; x < 20; x++) for (let y = 0; y < 7; y++) fill(k, ["#8c3f3a", "#c9a24a", "#3f6f78", "#6f8f5a", "#b9795a"][Math.floor(noise(x, y, 61) * 5)], x * w / 20 + 4, y * h / 7 + 4, w / 20 - 8, h / 7 - 8); fill(k, "#2b3330", 0, h * .56, w, h * .26); text(k, "TEATRO JOSÉ DE ALENCAR", w / 2, h * .69, 74, "#f2ead2", 800);
  }), 12.6, 5, 0, 7.6, -9.1, Math.PI); g.add(shine);
  for (let i = 0; i < 7; i++) S.bar(V(-6 + i * 2, 0, -9.05), V(-6 + i * 2, 7.6, -9.05), .1, 0x5d6b58); for (const y of [3.9, 7.6]) P.push([box(-6.3, 6.3, y, y + .2, -10.2, -8.6), 0x6c7a64]);
  return S.done();
}

// Museu da Imagem e do Som: o anexo, um bloco claro que flutua sobre o térreo de vidro com topo cinza-escuro, e o casarão
// de Fausto Cabral, térreo, de telha, com alpendre de colunas a leste e um pequeno pórtico ao sul.
function mis() {
  const S = site("mis", [35, -120], -17.5 * Math.PI / 180, 26.6), { g, P, skin } = S, GREY = 0x53575b, tile = clay(), WHITE = 0xeef0ee;
  const slate = canvas(512, 256, (k, w, h) => { fill(k, "#e2e1da", 0, 0, w, h); for (let x = 0; x < 16; x++) for (let y = 0; y < 8; y++) { fill(k, `rgba(${noise(x, y, 71) > .5 ? "255,255,250" : "150,146,134"},${noise(x, y, 72) * .2})`, x * w / 16, y * h / 8, w / 16, h / 8); } for (let y = 0; y < 8; y++) fill(k, "rgba(120,116,104,.3)", 0, y * h / 8, w, 1); });
  const block = [{ x: 6.4, y: -2.8 }, { x: 6.6, y: -35.7 }, { x: -3.9, y: -35.8 }, { x: -4, y: -29 }, { x: 4.6, y: -28.9 }, { x: 4.5, y: -23.8 }, { x: -3.9, y: -23.9 }, { x: -4, y: -2.9 }], LOW = 2.9, TOP = 12.3;
  P.push([walls(block, LOW, TOP), GREY], [lid(block, TOP - .4), 0xb9b8b0], [lid(block, LOW), 0xd5d4cd]); skin(panes(10, 2, "#2b363c", "#37464d", "#7d8386", 3), walls(grow(block, -1.2), -2, LOW, 12, 3));
  skin(slate, grid([LOW - .1, TOP + .5].map((y) => [V(6.85, y, 36.3), V(6.85, y, 2.4)]), 16, 8), grid([LOW - .1, TOP + .5].map((y) => [V(-4.25, y, 2.4), V(-4.25, y, 36.3)]), 16, 8)); P.push([box(6.5, 6.85, LOW - .1, TOP + .5, 2.4, 36.3), 0xe2e1da], [box(-4.25, -3.9, LOW - .1, TOP + .5, 2.4, 36.3), 0xe2e1da]);
  for (const [y, a, b] of [[10.2, -2.6, 2.4], [5.6, -2.8, 2.2]]) P.push([box(a, b, y, y + .35, 35.7, 35.84), 0x1f2326]); for (const [y, a] of [[9.6, -2], [6, 1]]) P.push([box(a, a + 4, y, y + .35, 2.7, 2.84), 0x1f2326]);
  P.push([box(6.6, 9.8, -2, 1.9, 35.6, 36), 0xeceae3], [box(9.4, 9.8, -2, 1.1, 2, 36), 0xd9d8d0]); g.add(plate(canvas(512, 96, (k, w, h) => { text(k, "M", 50, h / 2, 74, "#22262a", 800); for (let i = 0; i < 16; i++) fill(k, "#22262a", 92 + i * 17, h * .22, i % 3 ? 5 : 9, h * .54); text(k, "S.", 410, h / 2, 74, "#22262a", 800); }), 2.9, .55, 8.2, .9, 36.06, 0));

  const paper = { wall: "#aeb8bd", trim: "#eef0ee", pane: "#5b4636", bars: "#eef0ee" }, win = bay({ ...paper, wide: .36, low: .3, high: .72, base: .14 }), door = bay({ ...paper, wide: .4, low: .14, high: .74, arch: false, base: .14, pane: "#5a3d2c", bars: "#7a5a42" });
  const room = (x0, x1, y0, y1, h, map = win, alongX = true, tip = 2.3) => { const r = rect(x0, x1, -y1, -y0); skin(map, front(around(r), -2.4, h, 3)); P.push(...slab(r, h - .25, h, .45, WHITE)); skin(tile, ...gable(x0 - .6, x1 + .6, -y1 - .6, -y0 + .6, h, h + tip, alongX, 3.2).roof); };
  const E = 3.6; room(-11.7, 14.6, 9.7, 29.2, E, win, true, 3.4); room(-18.9, -14.9, 8.7, 20.4, E - .4, win, false, 1.5); room(5.3, 13, 24, 30, E, win, false, 2); room(-14.5, -11.6, 19.9, 25.3, E - .3, win, false, 1);
  skin(door, front([{ x: 14.65, y: 9.6 }, { x: 14.65, y: 19.2 }], -1.4, E - .1, 2.4)); P.push([box(14.6, 17.5, -2.4, -.6, -19.2, -9.5), 0x8f999e], [box(14.4, 17.8, 2.9, 3.2, -19.5, -9.2), WHITE]); skin(tile, grid([[V(18, 3.2, -19.7), V(18, 3.2, -9)], [V(14.2, 4.3, -19.7), V(14.2, 4.3, -9)]], 2.4, 2.4));
  for (let i = 0; i < 6; i++) P.push(...paint(column(17.15, -mix(9.8, 18.9, i / 5), .2, .3, 2.95), WHITE), [box(16.85, 17.45, -.6, .35, -mix(9.8, 18.9, i / 5) - .3, -mix(9.8, 18.9, i / 5) + .3), WHITE]);
  P.push([box(6.9, 11.4, -2.6, -.6, -9.8, -6.4), 0x8f999e], [box(6.7, 11.6, 2.9, 3.3, -9.8, -6.2), WHITE]); for (const x of [7.2, 8.5, 9.8, 11.1]) P.push(...paint(column(x, -6.7, .17, -.6, 2.95), WHITE)); const top = gable(6.5, 11.8, -12, -6, 3.3, 4.5, false); skin(tile, ...top.roof); P.push(...paint(top.ends, WHITE));
  return S.done();
}

// Farol do Mucuripe velho: torre de oito lados em dois pavimentos, com quinas brancas, ameias e a lanterna. Cores de antes
// do abandono (foto de 2006).
function farol() {
  const S = site("farol", [3843.1, 2065.9], 0, 6.5), { P, skin, ground } = S, WHITE = 0xe9ecee, IN = Math.PI / 8, FACE = Math.PI + .08; // porta a oeste, onde chega a escadaria do mapa
  const wide = (r) => r * 2 * Math.sin(IN), side = (r, i) => { const a = FACE + (i + .5) * Math.PI / 4 - Math.PI / 4; return V(Math.cos(a) * r, 0, -Math.sin(a) * r); }, ringAt = (r, y) => range(9, (i) => side(r, i).setY(y));
  const wall = (open) => canvas(256, 512, (k, w, h) => { const Y = (m) => h * (1 - m / 9.4), q = w * .1, red = "#7c2526", trim = "#e9ecee";
    fill(k, "#efe59a", 0, 0, w, h); fill(k, trim, 0, 0, q, h); fill(k, trim, w - q, 0, q, h); for (const [y, t] of [[4.75, .35], [8.5, .3], [.2, .2]]) fill(k, trim, 0, Y(y), w, h * t / 9.4); fill(k, "rgba(40,40,40,.25)", 0, Y(4.4), w, 3); fill(k, "rgba(40,40,40,.25)", 0, Y(8.2), w, 3);
    if (!open) return; const box2 = (x, y, a, b) => { fill(k, trim, w / 2 - a / 2 - 9, Y(y + b) - 9, a + 18, h * b / 9.4 + 18); fill(k, red, w / 2 - a / 2, Y(y + b), a, h * b / 9.4); fill(k, "#571718", w / 2 - 1, Y(y + b), 3, h * b / 9.4); }; box2(0, 5.9, 62, 1.5);
    const d = open > 1 ? 74 : 46, t = open > 1 ? 2.5 : 2.3, b = open > 1 ? 0 : .7; k.fillStyle = trim; k.beginPath(); k.arc(w / 2, Y(t), d / 2 + 11, Math.PI, 0); k.lineTo(w / 2 + d / 2 + 11, Y(b)); k.lineTo(w / 2 - d / 2 - 11, Y(b)); k.fill(); k.fillStyle = "#efe59a"; k.beginPath(); k.arc(w / 2, Y(t), d / 2, Math.PI, 0); k.fill(); fill(k, red, w / 2 - d / 2, Y(t), d, h * (t - b) / 9.4); fill(k, "#571718", w / 2 - 1, Y(t), 3, h * (t - b) / 9.4);
  });
  const kinds = [wall(0), wall(1), wall(2)], R0 = 5.45, R1 = 5.1, TOP = 9.4;
  for (let i = 0; i < 8; i++) skin(kinds[i === 0 ? 2 : i % 2 ? 0 : 1], grid([[side(R0, i), side(R0, i + 1)], [side(R1, i).setY(TOP), side(R1, i + 1).setY(TOP)]], wide(R0), 0));
  for (const [y, r, t] of [[4.4, 5.5, .32], [8.2, 5.36, .3]]) P.push([grid([ringAt(r, y), ringAt(r, y + t)]), WHITE], [grid([ringAt(r, y + t), ringAt(r - .4, y + t)]), WHITE], [grid([ringAt(r, y), ringAt(r - .4, y)]), 0xb9bcbe]);
  P.push([lid(range(8, (i) => { const p = side(R1, i); return { x: p.x, y: -p.z }; }), TOP - .8), 0xa9a79c]);
  for (let i = 0; i < 8; i++) { // ameias e as torrinhas dos cantos
    const a = side(R1 - .05, i), b = side(R1 - .05, i + 1); P.push([post(a.x, a.z, .5, TOP - 1, TOP + .7, 8), WHITE]); for (let k = 0; k < 4; k++) { const t = k / 4 * Math.PI * 2; P.push([box(-.14, .14, TOP + .7, TOP + 1.15, -.14, .14).translate(a.x + Math.cos(t) * .36, 0, a.z + Math.sin(t) * .36), WHITE]); }
    for (let k = 1; k < 8; k++) { const p = a.clone().lerp(b, k / 8); P.push([box(-.14, .14, TOP, TOP + .32, -.14, .14).rotateY(Math.atan2(a.z - b.z, b.x - a.x)).translate(p.x, 0, p.z), 0xefe59a]); }
  }
  P.push([post(0, 0, 1.25, TOP - .8, 12, 16), WHITE], [post(0, 0, 1.55, 10.2, 10.35, 16), WHITE], [post(0, 0, 1.26, 10.9, 11.7, 16), 0x3b4043], [post(0, 0, 1.5, 12, 12.12, 16), WHITE], [new THREE.SphereGeometry(1.35, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .55, 1).translate(0, 12.1, 0), WHITE], [new THREE.SphereGeometry(.22, 8, 6).translate(0, 13, 0), 0xc9783a]);
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, b = (i + 1) / 12 * Math.PI * 2, at = (t, y) => V(Math.cos(t) * 1.9, y, Math.sin(t) * 1.9); S.bar(at(a, 10.3), at(a, 11.1), .05, WHITE); S.bar(at(a, 11.1), at(b, 11.1), .07, WHITE); S.bar(V(0, 10.25, 0), at(a, 10.25), .06, WHITE); }
  const foot = range(8, (i) => { const p = side(6.6, i); return { x: p.x, y: -p.z }; }), low = Math.min(...foot.map((p) => ground(p.x, -p.y))) - 1; P.push([walls(foot, low, .02), 0x8a7f6d], [lid(foot, .02), 0xb9b09d]); // sapata de pedra
  for (let i = 0; i < 4; i++) P.push([box(6 + i * .4, 6.4 + i * .4, low, -.12 - i * .17, -1.7, 1.7).rotateY(FACE), 0xa39a88]);
  return S.done();
}

export function buildSites(city) {
  const g = new THREE.Group(); g.add(aeroporto(city), pv(city), rodoviaria(city), estacao(), mercado(city), abolicao(), nautico(), teatro(), mis(), farol());
  return g;
}
