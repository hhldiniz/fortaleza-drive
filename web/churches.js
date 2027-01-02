// Igrejas modeladas à mão a partir de fotos com licença livre do Wikimedia Commons. Contornos do OpenStreetMap; alturas e
// detalhes aproximados pelas fotos. Em cada modelo a origem é o pé do meio da fachada: x para a direita de quem olha, z para fora.
import * as THREE from "./vendor/three.module.min.js";
import { H } from "./relief.js";
import { box, spire, canvas } from "./pieces.js";
import { V, range, grid, walls, lid, post, site, clay, grow, rect, slab, gable, urn, paint, fill } from "./sites.js";

const GLASS = "#39464d", DARK = "#2b2623", CROSS = 0xe9e7df;
const drawn = new WeakMap(); // desenho -> texturas prontas
const at = (name, c, turn) => site(name, c, turn, H(c[0], c[1]));

// Placa de parede de a até b (x, z; esquerda e direita de quem olha de fora), desenhada em metros com y para cima. Com n, o
// desenho é de um vão só e se repete; top troca a borda reta de cima por uma linha de pontos [u, y].
function board(S, a, b, y0, y1, draw, { top, n = 1 } = {}) {
  const w = Math.hypot(b[0] - a[0], b[1] - a[1]), one = w / n, h = y1 - y0, scale = Math.min(48, 640 / Math.max(one, h));
  const key = [Math.round(one * 4), y0, y1, top ? top.join(" ") : ""].join(), seen = drawn.get(draw) || drawn.set(draw, new Map()).get(draw); // paredes iguais dividem a textura
  const map = seen.get(key) || seen.set(key, canvas(Math.ceil(one * scale), Math.ceil(h * scale), (k, W, T) => { k.setTransform(W / one, 0, 0, -T / h, 0, T + y0 * T / h); draw(k, one, y1); })).get(key);
  const geo = new THREE.ShapeGeometry(new THREE.Shape([[0, y0], [w, y0], ...[...top || [[0, y1], [w, y1]]].reverse()].map(([u, y]) => new THREE.Vector2(u, y)))), p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / one, (p.getY(i) - y0) / h);
  const d = V((b[0] - a[0]) / w, 0, (b[1] - a[1]) / w), up = V(0, 1, 0);
  S.skin(map, geo.applyMatrix4(new THREE.Matrix4().makeBasis(d, up, d.clone().cross(up)).setPosition(a[0], 0, a[1])));
}
// Contorno de um vão em pé: u = meio; kind "o" arco pleno, "v" ogiva, "" reto.
function shape(k, u, y0, y1, w, kind) {
  const r = w / 2, s = y1 - (kind === "o" ? r : kind === "v" ? w * .866 : 0);
  k.beginPath(); k.moveTo(u - r, y0); k.lineTo(u + r, y0); k.lineTo(u + r, s);
  if (kind === "o") k.arc(u, s, r, 0, Math.PI); else if (kind === "v") { k.arc(u - r, s, w, 0, Math.PI / 3); k.arc(u + r, s, w, Math.PI * 2 / 3, Math.PI); }
  k.lineTo(u - r, s); k.closePath();
}
function hole(k, u, y0, y1, w, kind, col, trim, t = .2, bars = 0, line = trim) { // abertura com moldura de t metros e caixilhos
  if (trim) { shape(k, u, y0 - (bars && y0 > .5 ? t : 0), y1 + t, w + 2 * t, kind); k.fillStyle = trim; k.fill(); }
  shape(k, u, y0, y1, w, kind); k.fillStyle = col; k.fill();
  if (bars) { k.save(); k.clip(); for (let i = 1; i < bars; i++) fill(k, line, u - w / 2 + i * w / bars - .035, y0, .07, y1 - y0); for (let y = y0 + .8; y < y1; y += .8) fill(k, line, u - w / 2, y, w, .06); k.restore(); }
}
const disc = (k, u, y, r, col) => { k.fillStyle = col; k.beginPath(); k.arc(u, y, r, 0, 7); k.fill(); };
const eye = (k, u, y, r, trim, t = .25, col = GLASS) => { disc(k, u, y, r + t, trim); disc(k, u, y, r, col); fill(k, trim, u - .04, y - r, .08, 2 * r); fill(k, trim, u - r, y - .04, 2 * r, .08); };
const clock = (k, u, y, r, rim) => { disc(k, u, y, r + .18, rim); disc(k, u, y, r, "#f5f4ee"); k.strokeStyle = "#333"; k.lineWidth = .09; for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; k.beginPath(); k.moveTo(u + Math.cos(a) * r * .8, y + Math.sin(a) * r * .8); k.lineTo(u + Math.cos(a) * r * .95, y + Math.sin(a) * r * .95); k.stroke(); } k.beginPath(); k.moveTo(u - r * .3, y + r * .55); k.lineTo(u, y); k.lineTo(u + r * .6, y + r * .2); k.stroke(); };
const door = (k, u, y0, y1, w, kind, col, trim, t = .25) => { hole(k, u, y0, y1, w, kind, col, trim, t); k.save(); shape(k, u, y0, y1, w, kind); k.clip(); fill(k, "rgba(0,0,0,.35)", u - .04, y0, .08, y1 - y0); for (let y = y0 + .3; y < y1; y += .95) for (const s of [-1, 1]) fill(k, "rgba(255,255,255,.1)", u + s * w / 4 - w * .15, y, w * .3, .65); k.restore(); };
const wall = (col, foot, h = .8) => (k, w, top) => { fill(k, col, 0, -4, w, top + 5); if (foot) fill(k, foot, 0, -4, w, 4 + h); };

const block = (S, x0, x1, z0, z1, y0, y1, draw, { sides = draw, n = 1, back = true } = {}) => { // corpo de quatro paredes; n vãos por lado comprido
  board(S, [x0, z1], [x1, z1], y0, y1, draw); board(S, [x0, z0], [x0, z1], y0, y1, sides, { n }); board(S, [x1, z1], [x1, z0], y0, y1, sides, { n }); if (back) board(S, [x1, z0], [x0, z0], y0, y1, draw);
};
const cornice = (S, x0, x1, z0, z1, y, h, d, col) => S.P.push([box(x0 - d, x1 + d, y, y + h, z0 - d, z1 + d), col]);
const pier = (S, x, z, w, y0, y1, col) => S.P.push([box(x - w / 2, x + w / 2, y0, y1, z - w / 2, z + w / 2), col]);
const needle = (S, x, z, w, y, h, col, n = 4) => S.P.push([box(x - w * .62, x + w * .62, y, y + h * .07, z - w * .62, z + w * .62), col], [spire(x, z, w * .707, y + h * .07, y + h, n), col]);
const cross = (S, x, z, y, h, col = CROSS) => S.P.push([box(x - h * .05, x + h * .05, y, y + h, z - h * .05, z + h * .05), col], [box(x - h * .3, x + h * .3, y + h * .6, y + h * .7, z - h * .05, z + h * .05), col]);
const rake = (S, s, x, y, len, a, h, z0, z1, col) => S.P.push([box(s > 0 ? 0 : -len, s > 0 ? len : 0, -h / 2, h / 2, z0, z1).rotateZ(-s * a).translate(x, y, 0), col]); // aba de empena que desce do ponto x, y para o lado s
const roof = (S, tile, trim, ...args) => { const t = gable(...args); S.skin(tile, ...t.roof); S.P.push(...paint(t.ends, trim)); };
const foot = (S, ring, col) => S.P.push([walls(grow(ring, .12), -4, .35), col], [lid(grow(ring, .12), .35), col]);
const octagon = (r) => range(8, (i) => { const a = (i + .5) * Math.PI / 4; return [Math.cos(a) * r, Math.sin(a) * r]; });

// Igreja do Pequeno Grande, 1903: neogótica, com torre no meio da fachada, naves laterais e uma fila de agulhas.
function pequeno(tile) {
  const S = at("pequeno", [-2012, -172.6], -.3157), WALL = "#a08a66", T = "#ece8dd", W = 0xe9e5da, FOOT = "#85714f", L = -34.4, skin = wall(WALL, FOOT, 1);
  foot(S, rect(-7.9, 8, L, 0), 0x85714f);
  const bay = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 1.6, 5.1, 1.15, "v", "#4f5a58", T, .22, 2, "#3a4242"); disc(k, w / 2, 7.1, 1, T); eye(k, w / 2, 7.1, .66, T, .1); fill(k, T, 0, 5.75, w, .16); for (let u = .2; u < w; u += .55) fill(k, T, u, 8.5, .28, .5); };
  for (const [a, b] of [[[-7.9, L], [-7.9, 0]], [[8, 0], [8, L]]]) board(S, a, b, 0, 9.2, bay, { n: 9 });
  // Fachada: duas naves laterais, com portal cego e óculo, e a torre.
  const aisle = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 0, 5.2, 2, "v", "#d9d5c9", T, .4); hole(k, w / 2, 0, 4.4, 1.3, "v", "#55504a", null); disc(k, w / 2, 7.2, 1.15, T); eye(k, w / 2, 7.2, .8, T, .1); };
  board(S, [-7.9, 0], [-2.7, 0], 0, 10.8, aisle, { top: [[0, 9.2], [5.2, 10.8]] }); board(S, [2.6, 0], [8, 0], 0, 10.8, aisle, { top: [[0, 10.8], [5.4, 9.2]] });
  board(S, [8, L], [-7.9, L], 0, 9.2, skin);
  const face1 = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 0, 5.6, 2.3, "v", T, T, .45); door(k, w / 2, 0, 4.9, 1.7, "v", "#77736c", "#a7a196", .15); hole(k, w / 2, 8.2, 11.6, 1.3, "v", "#77736a", T, .28); disc(k, w / 2, 9.6, .32, "#dcd8cc"); fill(k, "#dcd8cc", w / 2 - .3, 8.3, .6, 1.3); eye(k, w / 2, 13.2, .72, T, .3, "#2f6b4a"); hole(k, w / 2, 14.9, 19.9, 2.5, "v", WALL, T, .3); for (const s of [-.55, .55]) hole(k, w / 2 + s, 15, 18.4, .62, "v", "#4a4d4b", T, .16); eye(k, w / 2, 18.9, .34, T, .1); fill(k, T, 0, 7.4, w, .2); fill(k, T, 0, 20.3, w, .7); };
  const face2 = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 14.9, 19.9, 2.5, "v", WALL, T, .3); for (const s of [-.55, .55]) hole(k, w / 2 + s, 15, 18.4, .62, "v", "#4a4d4b", T, .16); eye(k, w / 2, 13.2, .6, T, .25); fill(k, T, 0, 7.4, w, .2); fill(k, T, 0, 20.3, w, .7); };
  block(S, -2.7, 2.6, -1.6, 3.6, 0, 21, face1, { sides: face2 }); cornice(S, -2.7, 2.6, -1.6, 3.6, 20.7, .3, .3, W); cornice(S, -2.7, 2.6, -1.6, 3.6, 21, .35, .6, W);
  for (const x of [-2.7, 2.6]) for (const z of [-1.6, 3.6]) { pier(S, x, z, .75, 0, 13.6, 0xa9936e); S.P.push([box(x - .5, x + .5, 7.3, 7.7, z - .5, z + .5), W], [box(x - .5, x + .5, 13.4, 13.9, z - .5, z + .5), W], [spire(x, z, .6, 13.9, 17.6, 4), W]); needle(S, x * 1.08, z > 0 ? z + .2 : z - .2, .6, 21.3, 2, W); }
  S.P.push([spire(-.05, 1, 2.45, 21.3, 30.6, 8), 0xdedbd0]); for (let i = 0; i < 8; i++) { const a = (i + .5) * Math.PI / 4; for (let j = 0; j < 9; j++) { const r = 2.35 * (1 - j / 9.6); S.P.push([box(-.11, .11, 0, .3, -.11, .11).translate(-.05 + Math.sin(a) * r, 21.5 + j * .95, 1 + Math.cos(a) * r), 0xf3f0e6]); } } cross(S, -.05, 1, 30.3, 1.7, 0x3a3a3a);
  for (const s of [-1, 1]) rake(S, s, -.05, 7.6, 3.1, 1.05, .28, 3.62, 3.9, W); // empena do portal
  // Nave alta com platibanda vazada, pilares e agulhas.
  const high = (k, w, top) => { wall(WALL)(k, w, top); fill(k, T, 0, 12.5, w, .2); fill(k, T, 0, top - .28, w, .3); for (const s of [.25, .75]) hole(k, w * s, 12.9, top - .45, w * .28, "v", "#5d5140", T, .12); };
  for (const [a, b] of [[[-4.3, L], [-4.3, -1]], [[4.3, -1], [4.3, L]]]) board(S, a, b, 9.2, 14, high, { n: 14 }); board(S, [-4.3, -1], [4.3, -1], 9.2, 14, wall(WALL)); board(S, [4.3, L], [-4.3, L], 0, 14, wall(WALL));
  for (let z = L; z < -1; z += 2.38) for (const s of [-1, 1]) S.P.push([box(s * 4.3 - .2, s * 4.3 + .2, 14, 14.55, z, z + 1.2), W]);
  roof(S, tile, 0xa08a66, -4.3, 4.3, L, -1, 12.8, 14.4, false); for (const s of [-1, 1]) S.P.push([grid([[V(s * 7.9, 9.1, L), V(s * 7.9, 9.1, 0)], [V(s * 4.3, 10.9, L), V(s * 4.3, 10.9, 0)]]), 0x8a847b]);
  for (let i = 0; i <= 9; i++) for (const x of [-7.9, 8]) { const z = L * i / 9, big = !i; pier(S, x, z, big ? 1.5 : .8, 0, big ? 10.4 : 9.5, 0xa9936e); S.P.push([box(x - (big ? 1 : .6), x + (big ? 1 : .6), big ? 10 : 9, big ? 10.5 : 9.5, z - (big ? 1 : .6), z + (big ? 1 : .6)), W]); needle(S, x, z, big ? 1.2 : .78, big ? 10.5 : 9.5, big ? 6 : 4.2, W); }
  // Capela-mor poligonal, baixa.
  const end = [[8, L], [4.2, -38.9], [-3.3, -39], [-7.5, -34.6]]; for (let i = 0; i < 3; i++) board(S, end[i], end[i + 1], 0, 8, (k, w, top) => { skin(k, w, top); hole(k, w / 2, 2, 5.6, 1.1, "v", "#4f5a58", T, .22, 2); fill(k, T, 0, 7.6, w, .4); });
  S.skin(tile, ...end.slice(1).map((q, i) => grid([[V(end[i][0], 8, end[i][1]), V(q[0], 8, q[1])], [V(.3, 11, L), V(.3, 11, L)]], 2.4, 2.4))); S.P.push([walls(end.map(([x, z]) => ({ x, y: -z })), -4, .3), 0x85714f]);
  return S.done();
}

// Igreja de Cristo Rei: torre larga de três andares, com contrafortes brancos, e empenas vazadas que descem até os cantos.
function cristo(tile) {
  const S = at("cristorei", [-1328.9, -485.7], -1.8771), WALL = "#e6d5ba", T = "#f4f1ea", W = 0xf2efe8, TAN = "#b3946a", L = -52, skin = wall(WALL, "#cfc2ae", .7);
  foot(S, rect(-12.1, 12.2, L, 0), 0xcfc2ae); foot(S, rect(-6, 5.9, -7, 4.2), 0xcfc2ae);
  const slim = (k, u, y0, y1, w) => hole(k, u, y0, y1, w, "v", "#6d7272", T, .14, 2, "#4c5252");
  const main = (k, w, top) => { skin(k, w, top); const m = w / 2;
    hole(k, m, 0, 8.3, 3.5, "v", TAN, T, .25); door(k, m, 0, 4.9, 2.5, "", "#4a2c22", null); for (const s of [-1, 1]) slim(k, m + s * 3.9, 3.2, 6.6, .85); fill(k, T, 0, 11.4, w, .55);
    hole(k, m, 12.3, 26.2, 2.9, "v", TAN, T, .18); eye(k, m, 22.9, 1.25, TAN, .1, "#7d8180"); slim(k, m, 12.8, 18.2, 1); for (const s of [-1, 1]) { slim(k, m + s, 13, 17, .42); hole(k, m + s * 3.9, 13.4, 17.8, .8, "", "#6d7272", T, .12, 2, "#4c5252"); hole(k, m + s * 3.9, 18.5, 20.6, .8, "", "#6d7272", T, .12, 2, "#4c5252"); slim(k, m + s * 3.9, 21.3, 24.4, .8); }
    fill(k, T, 0, 26.7, w, .45); for (const u of [-1.35, -.45, .45, 1.35]) slim(k, m + u, 27.5, Math.abs(u) > 1 ? 30.6 : 31.1, .62); for (const s of [-1, 1]) slim(k, m + s * 3.9, 27.5, 31, 1); };
  const side = (k, w, top) => { skin(k, w, top); const m = w / 2; fill(k, T, 0, 11.4, w, .55); for (const s of [-1, 1]) for (const [a, b] of [[13.4, 17.8], [19, 24.4]]) slim(k, m + s * 2.6, a, b, .8); fill(k, T, 0, 26.7, w, .45); for (const s of [-1, 1]) slim(k, m + s * 2.6, 27.5, 31, 1); };
  block(S, -6, 5.9, -7.3, 4.2, 0, 32.6, main, { sides: side });
  for (const [y, d] of [[11.5, .28], [26.7, .25], [32.3, .2]]) cornice(S, -6, 5.9, -7.3, 4.2, y, .4, d, W); S.P.push([box(-6, 5.9, 32, 32.5, -7.3, 4.2), 0xb9ad98]);
  const butt = (x, z) => { pier(S, x, z, 1.1, 0, 12.6, W); pier(S, x, z, .85, 12.6, 33.3, W); S.P.push([box(x - .62, x + .62, 33.3, 33.7, z - .62, z + .62), W], [spire(x, z, .6, 33.7, 34.6, 4), W]); };
  for (const x of [-6, -2.3, 2.2, 5.9]) { butt(x, 4.2); butt(x, -7.3); } for (const x of [-6, 5.9]) for (const z of [-4.2, 1.2]) butt(x, z);
  S.P.push([spire(-.05, 2.6, .9, 32.5, 34.4, 4), W]); cross(S, -.05, 2.6, 34, 4);
  // Frente das naves laterais: porta ogival, óculos de parede e o arremate inclinado e vazado.
  const wing = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 0, 6.5, 2, "v", TAN, T, .22); door(k, w / 2, 0, 4.3, 1.7, "", "#4a2c22", null); fill(k, T, 0, 10.6, w, .3); };
  const slope = (left) => { const at = (t) => left ? t : 1 - t, x0 = left ? -12.1 : 5.9, w = 6.1, top = [[0, left ? 12 : 17.4], [w, left ? 17.4 : 12]];
    board(S, [x0, 0], [x0 + w, 0], 0, 17.4, (k, v, y) => { wing(k, v, y); for (let i = 1; i < 6; i++) { const u = v * i / 6.4, h = 12 + 5.4 * at(u / v); hole(k, u, 11.5, h - .55, .42, "v", "#8d8577", T, .1); } k.strokeStyle = T; k.lineWidth = .7; k.beginPath(); k.moveTo(0, top[0][1]); k.lineTo(v, top[1][1]); k.stroke(); }, { top }); };
  slope(true); slope(false); for (const x of [-12.1, -8.9, 8.8, 12.2]) { pier(S, x, .1, .95, 0, Math.abs(x) > 10 ? 12.4 : 13.6, W); S.P.push([spire(x, .1, .68, Math.abs(x) > 10 ? 12.4 : 13.6, Math.abs(x) > 10 ? 13.4 : 14.6, 4), W]); }
  const bay = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 3, 8.6, 1.5, "v", "#6d7272", T, .2, 3, "#4c5252"); fill(k, T, 0, 10.9, w, .5); };
  board(S, [-12.1, L], [-12.1, 0], 0, 11.4, bay, { n: 11 }); board(S, [12.2, 0], [12.2, L], 0, 11.4, bay, { n: 11 }); board(S, [12.2, L], [-12.1, L], 0, 16.3, skin, { top: [[0, 11.4], [12.15, 16.3], [24.3, 11.4]] });
  for (let i = 1; i <= 11; i++) for (const x of [-12.1, 12.2]) pier(S, x, L * i / 11, .8, 0, 11.9, W); roof(S, tile, 0xe6d5ba, -12.4, 12.5, L, -.2, 11.3, 16.2, false);
  return S.done();
}

// Igreja do Carmo: fachada branca com nave central, volutas nas laterais e torre octogonal com cúpula.
function carmo(tile) {
  const S = at("carmo", [-2741.7, -629.1], 2.8116), WALL = "#f1f1ee", T = "#ffffff", W = 0xf4f4f1, SH = "#d6d6d1", L = -34.2, skin = wall(WALL, "#dddcd6", .6);
  foot(S, rect(-7.7, 7.8, L, 0), 0xd8d7d0);
  const panel = (k, u, y0, y1, w) => { shape(k, u, y0, y1, w, "o"); k.strokeStyle = SH; k.lineWidth = .12; k.stroke(); };
  board(S, [-4.4, .5], [4.5, .5], 0, 14.2, (k, w, top) => { skin(k, w, top); const m = w / 2; panel(k, m, 0, 11.3, 6); hole(k, m, 0, 5.5, 2.3, "o", SH, T, .5); door(k, m, 0, 5.2, 2, "o", "#5b6a70", T, .15); disc(k, m, 8.6, 1.5, SH); eye(k, m, 8.6, 1.02, T, .32); fill(k, SH, 0, 11.9, w, .12); fill(k, SH, 0, 12.55, w, .1); }, { top: [[0, 12.5], [4.45, 14.2], [8.9, 12.5]] });
  for (const s of [-1, 1]) { const x0 = s < 0 ? -7.7 : 4.5, w = 3.3, curve = range(9, (i) => { const u = i / 8; return [u * w, 9.3 + 2.1 * (1 - Math.sqrt(1 - (s < 0 ? u : 1 - u) ** 2))]; });
    board(S, [x0, 0], [x0 + w, 0], 0, 11.6, (k, v, top) => { skin(k, v, top); hole(k, v / 2, 0, 4.2, 1.5, "o", SH, T, .35); door(k, v / 2, 0, 4, 1.25, "o", "#4f5b60", T, .1); disc(k, v / 2, 7.3, 1.05, SH); eye(k, v / 2, 7.3, .68, T, .25); k.strokeStyle = T; k.lineWidth = .5; k.beginPath(); curve.forEach(([u, y], i) => i ? k.lineTo(u, y - .2) : k.moveTo(u, y - .2)); k.stroke(); }, { top: curve });
    pier(S, s * 7.65, 0, .7, 0, 9.5, W); S.P.push(...paint(urn(s * 7.65, 0, 9.5, 1.1), 0xa9a9a2)); pier(S, s * 4.15, .45, .8, 0, 12.4, W); S.P.push(...paint(urn(s * 4.1, .3, 13, 1.5), 0x9b9b94)); S.P.push([box(s * 4.45 - .1, s * 4.45 + .1, 0, 12.4, -4, .5), W]); }
  S.P.push([box(-4.7, 4.8, 12.1, 12.55, -.1, .95), W]); for (const s of [-1, 1]) rake(S, s, .05, 14.25, 4.95, .365, .32, -.1, .95, W);
  // Torre: base quadrada, dois andares de oito lados e a cúpula em gomos.
  const C = [.05, -2.6], sq = (k, w, top) => { wall(WALL)(k, w, top); k.strokeStyle = SH; k.lineWidth = .1; k.strokeRect(.5, 14.4, w - 1, 1.5); fill(k, SH, 0, 16.2, w, .1); };
  block(S, -2.6, 2.7, -5.2, 0, 11, 16.6, sq); cornice(S, -2.6, 2.7, -5.2, 0, 16.4, .3, .35, 0xe4e4df); for (const x of [-2.4, 2.5]) for (const z of [-5, -.2]) S.P.push(...paint(urn(x, z, 16.7, 1), 0x9b9b94));
  const drum = (r, y0, y1, draw) => octagon(r).map(([x, z]) => [x + C[0], z + C[1]]).forEach((p, i, o) => board(S, o[(i + 1) % 8], p, y0, y1, draw));
  drum(2.15, 16.6, 18.9, (k, w, top) => { wall(WALL)(k, w, top); eye(k, w / 2, 17.8, .36, SH, .14); }); S.P.push([post(C[0], C[1], 2.6, 18.9, 19.15, 8).translate(-C[0], 0, -C[1]).rotateY(Math.PI / 8).translate(C[0], 0, C[1]), 0xdfdfd9]);
  drum(1.95, 19.1, 22.2, (k, w, top) => { wall(WALL)(k, w, top); hole(k, w / 2, 19.6, 21.6, .8, "o", "#4b4f4f", T, .16); }); S.P.push([post(0, 0, 2.5, 22.2, 22.5, 8).rotateY(Math.PI / 8).translate(C[0], 0, C[1]), 0xcfcfc8]);
  S.P.push([new THREE.SphereGeometry(2, 8, 7, 0, Math.PI * 2, 0, Math.PI / 2).rotateY(Math.PI / 8).scale(1, 1.25, 1).translate(C[0], 22.5, C[1]), 0xc4c4bd], [post(C[0], C[1], .4, 24.9, 25.7, 8), W]); cross(S, C[0], C[1], 25.6, 1.8, 0x55585a);
  // Naves, transepto e cabeceira.
  const bay = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 3, 6.2, 1.2, "o", "#55636a", T, .22, 3); fill(k, SH, 0, top - .5, w, .12); };
  board(S, [-7.7, -25.4], [-7.7, 0], 0, 9.2, bay, { n: 6 }); board(S, [7.8, 0], [7.8, -25.4], 0, 9.2, bay, { n: 6 }); for (const s of [-1, 1]) { S.skin(tile, grid([[V(s * 8, 9.1, -25.4), V(s * 8, 9.1, -.3)], [V(s * 4.4, 10.8, -25.4), V(s * 4.4, 10.8, -.3)]], 2.4, 2.4)); board(S, s < 0 ? [-4.4, L] : [4.4, 0], s < 0 ? [-4.4, 0] : [4.4, L], 9, 12.4, (k, w, top) => { wall(WALL)(k, w, top); eye(k, w / 2, 11.5, .4, SH, .12); }, { n: 9 }); }
  roof(S, tile, W, -4.7, 4.8, L, -.3, 12.3, 14, false); block(S, -15.3, 15.3, -34, -25.4, 0, 9.2, bay, { sides: bay, n: 2 }); roof(S, tile, W, -15.5, 15.5, -34.2, -25.2, 9.1, 11.6, true);
  const apse = [[10.9, -34], [10.9, -35.6], [8.9, -37.7], [3.9, -37.7], [3.9, -40.2], [-4, -40.1], [-4, -37.6], [-9, -37.6], [-10.7, -35.5], [-10.7, -34]], low = apse.map(([x, z]) => ({ x, y: -z })); S.P.push([walls(low, -4, 7.5), W], ...slab(low, 7.4, 7.7, .3, 0xe4e4df), [walls(rect(-15.3, 15.3, -34, -25.4), -4, .1), 0xd8d7d0]);
  return S.done();
}

// Igreja do Senhor Bom Jesus dos Aflitos, Parangaba: duas torres baixas, sacadas e frontão curvo.
function parangaba(tile) {
  const S = at("bomjesus", [-6536, -5328.8], -2.577), WALL = "#f7e8c2", T = "#e2b562", Y = 0xdfb05c, FOOT = "#8f8c84", L = -32.9, skin = wall(WALL, FOOT, .9), WHITE = "#f7f5ee";
  foot(S, rect(-8.9, 8.7, L, 0), 0x8f8c84);
  const balcony = (k, u) => { hole(k, u, 5.6, 8.7, 1.35, "o", "#cfd3cf", T, .28, 4, "#8b9490"); fill(k, "#3f3a33", u - .9, 5.45, 1.8, .14); for (let i = -4; i <= 4; i++) fill(k, "#3f3a33", u + i * .2 - .03, 5.5, .06, .95); fill(k, "#3f3a33", u - .9, 6.4, 1.8, .08); };
  board(S, [-8.9, 0], [8.9, 0], 0, 10.8, (k, w, top) => { skin(k, w, top); const m = w / 2; for (const s of [-1, 0, 1]) { door(k, m + .1 + s * 2.75, 0, 4.1, 1.6, "o", WHITE, T, .28); balcony(k, m + .1 + s * 2.75); } for (const s of [-1, 1]) { shape(k, m + s * 6.5, .9, 4.2, 1.9, "o"); k.strokeStyle = T; k.lineWidth = .18; k.stroke(); balcony(k, m + s * 6.5); } });
  for (const s of [-1, 1]) for (const x of [4.1, 8.75]) S.P.push([box(s * x - .3, s * x + .3, 0, 10.4, -.05, .16), Y]);
  cornice(S, -8.9, 8.8, -4.8, 0, 10.35, .5, .22, Y);
  const top = range(17, (i) => { const u = i / 16, a = Math.abs(u * 2 - 1); return [u * 7.9, 10.8 + (a > .55 ? .35 + .5 * (1 - (a - .55) / .45) ** 2 : .85 + 1.15 * Math.cos(a / .55 * Math.PI / 2))]; });
  board(S, [-3.9, -.05], [4, -.05], 10.8, 13, (k, w, y) => { wall(WALL)(k, w, y); k.strokeStyle = T; k.lineWidth = .5; k.beginPath(); top.forEach(([u, v], i) => i ? k.lineTo(u, v) : k.moveTo(u, v)); k.stroke(); k.lineWidth = .1; for (const s of [-1, 1]) { k.beginPath(); k.arc(w / 2 + s * .9, 11.6, .35, 0, 5); k.stroke(); } disc(k, w / 2, 11.8, .4, T); }, { top }); cross(S, .05, -.1, 12.7, 1.6, 0x6b6250);
  const belfry = (x0, x1, dial) => { const bell = (k, w, y) => { wall(WALL)(k, w, y); hole(k, w / 2, 12, 14.3, 1.1, "o", DARK, T, .2); disc(k, w / 2, 13, .28, "#8a7238"); fill(k, T, 0, 15, w, .6); };
    block(S, x0, x1, -4.8, 0, 10.8, 15.6, dial ? (k, w, y) => { wall(WALL)(k, w, y); clock(k, w / 2, 13.2, .72, T); fill(k, T, 0, 15, w, .6); } : bell, { sides: bell }); cornice(S, x0, x1, -4.8, 0, 15.3, .35, .25, Y); S.P.push([box(x0, x1, 15.3, 15.6, -4.8, 0), 0xd8cfb4]);
    for (const x of [x0, x1]) for (const z of [-4.8, 0]) { S.P.push([box(x - .28, x + .28, 10.8, 15.4, z - .28, z + .28), Y]); needle(S, x, z, .62, 15.6, 1.9, Y); } };
  belfry(-8.9, -3.8, true); belfry(4, 8.8, false); board(S, [4, -4.8], [-3.8, -4.8], 7.6, 10.8, wall(WALL));
  const bay = (k, w, y) => { skin(k, w, y); hole(k, w / 2, 2, 5.4, 1.35, "v", "#dfe1dc", "#9a958a", .14, 4, "#6e7672"); fill(k, "#cfc5a8", 0, 7.5, w, .25); };
  board(S, [-8.9, L], [-8.9, -4.8], 0, 9, bay, { n: 7 }); board(S, [8.8, -4.8], [8.4, L], 0, 9, bay, { n: 7 }); for (const a of [[-8.9, -4.8], [8.8, -4.8]]) board(S, a[0] < 0 ? a : [8.8, 0], a[0] < 0 ? [-8.9, 0] : a, 0, 10.8, skin);
  board(S, [8.4, L], [-8.9, L], 0, 11.2, (k, w, y) => { skin(k, w, y); for (const s of [.2, .8]) hole(k, w * s, 2, 5, 1.2, "v", "#dfe1dc", "#9a958a", .14, 4, "#6e7672"); }, { top: [[0, 9], [8.65, 11.2], [17.3, 9]] }); for (const x of [-8.9, 8.4]) { pier(S, x, L, 1, 0, 9.6, 0xd9cda8); needle(S, x, L, .8, 9.6, 1.8, 0xd9cda8); }
  roof(S, tile, 0xefe6cc, -8.7, 8.4, L + .2, -4.9, 8.2, 10.8, false);
  return S.done();
}

// Matriz de Nossa Senhora da Conceição, Messejana: azul com cunhais brancos, corpo em degraus e torre do relógio.
function messejana(tile) {
  const S = at("messejana", [1285.2, -11621.9], -1.6194), WALL = "#7f9bc4", LOW = "#4f6b95", T = "#f4f5f6", W = 0xf1f2f4, skin = wall(WALL, LOW, 1.7), B = 0x4f6b95;
  foot(S, rect(-9.4, 9.1, -25.5, 0), B); foot(S, rect(-5.2, 4.9, -1, 4), B);
  const saint = (k, u, y0, y1, w) => { hole(k, u, y0, y1, w, "o", "#a9c4dd", T, .2); fill(k, "#f3f0ea", u - w * .2, y0 + .1, w * .4, (y1 - y0) * .62); disc(k, u, y0 + (y1 - y0) * .72, w * .14, "#e0c7ae"); };
  board(S, [-5.2, 4], [4.9, 4], 0, 11.4, (k, w, top) => { skin(k, w, top); const m = w / 2; hole(k, m, 0, 5, 2, "o", "#1f1c1c", T, .35); k.save(); shape(k, m, 3.9, 5, 2, "o"); k.clip(); for (const u of [-.5, 0, .5]) fill(k, "#c97b62", m + u - .18, 4, .36, .8); k.restore(); eye(k, m, 6.9, .6, T, .25); saint(k, m, 8.3, 10, 1); fill(k, T, 0, 7.8, w, .3);
    for (const s of [-1, 1]) { fill(k, "#f2cf1d", m + s * 3.35 - .75, 2.1, 1.5, 5.6); fill(k, "#f4f4f0", m + s * 3.35 - .75, 2.1, 1.5, .8); for (let y = 6.9; y > 3.6; y -= .36) fill(k, "#2f3f74", m + s * 3.35 - .1, y, .2, .22); } });
  for (const x of [-5.05, -1.9, 1.6, 4.75]) S.P.push([box(x - .38, x + .38, 1.7, 11.2, 3.9, 4.2), W]); cornice(S, -5.2, 4.9, -1, 4, 7.75, .22, .18, W); cornice(S, -5.2, 4.9, -1, 4, 11.1, .4, .32, W); S.P.push([box(-5.2, 4.9, 11, 11.4, -2, 4), 0xc9ced6]);
  S.P.push([new THREE.ExtrudeGeometry(new THREE.Shape([[-2.6, 0], [2.6, 0], [0, 1.1]].map(([a, b]) => new THREE.Vector2(a, b))), { depth: .5, bevelEnabled: false }).translate(-.15, 11.2, 3.75), W], [new THREE.ExtrudeGeometry(new THREE.Shape([[-1.8, 0], [1.8, 0], [0, .75]].map(([a, b]) => new THREE.Vector2(a, b))), { depth: .1, bevelEnabled: false }).translate(-.15, 11.32, 4.22), B]);
  const flank = (k, w, top) => { skin(k, w, top); fill(k, T, 0, 7.8, w, .3); fill(k, T, 0, 11, w, .4); }; for (const [a, b] of [[[-5.2, -2], [-5.2, 4]], [[4.9, 4], [4.9, -2]]]) board(S, a, b, 0, 11.4, flank);
  // Torre: santo no nicho, relógio, sino e o mirante com agulha.
  const shaft = (k, w, top) => { wall(WALL)(k, w, top); const m = w / 2; saint(k, m, 12.2, 14.5, 1.4); clock(k, m, 16.2, .8, T); hole(k, m, 17.3, 18.1, 1, "o", "#3a2f2c", T, .12); }, side = (k, w, top) => { wall(WALL)(k, w, top); hole(k, w / 2, 12.6, 15.6, 1.3, "o", "#3a3f48", T, .2, 2); };
  block(S, -2.95, 2.75, -1.4, 3.6, 11.2, 18.4, shaft, { sides: side }); for (const x of [-2.95, 2.75]) for (const z of [-1.4, 3.6]) S.P.push([box(x - .35, x + .35, 11.2, 18.4, z - .35, z + .35), W]); cornice(S, -2.95, 2.75, -1.4, 3.6, 18.3, .4, .4, W);
  const P8 = (r, y0, y1, r1 = r) => post(0, 0, r, y0, y1, 8, r1).rotateY(Math.PI / 8).translate(-.1, 0, 1.1); S.P.push([P8(2.1, 18.7, 19.4), 0x7f9bc4], [P8(2.35, 19.4, 19.6), W], [P8(2, 19.6, 21.2, .12), W]); cross(S, -.1, 1.1, 21.1, 1.8, 0x565b62);
  // Naves laterais, corpo comprido e sacristia.
  for (const [x0, x1] of [[-9.4, -5.2], [4.9, 9.1]]) { board(S, [x0, 0], [x1, 0], 0, 8, (k, w, top) => { skin(k, w, top); door(k, w / 2, 0, 4, 1.5, "o", "#dcdfe3", T, .25); eye(k, w / 2, 6.1, .5, T, .2); fill(k, T, 0, 7.4, w, .3); }); S.P.push([box(x0 - .15, x1 + .15, 7.8, 8.1, -.6, .25), W]); } for (const x of [-9.2, 8.9]) S.P.push([box(x - .3, x + .3, 1.7, 7.9, -.3, .14), W]);
  const bay = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 2.6, 5.4, 1.2, "o", "#55636e", T, .22, 3); fill(k, T, 0, top - .45, w, .45); };
  board(S, [-9.7, -25.2], [-9.4, 0], 0, 8, bay, { n: 6 }); board(S, [9.1, 0], [8.8, -25.9], 0, 8, bay, { n: 6 }); roof(S, tile, 0x7f9bc4, -9.9, 9.3, -25.6, -.4, 7.9, 11, false);
  block(S, -9.9, 8.7, -40.5, -25.4, 0, 5.1, (k, w, top) => { skin(k, w, top); fill(k, T, 0, top - .3, w, .3); }, { sides: (k, w, top) => { skin(k, w, top); hole(k, w / 2, 2, 3.9, 1, "", "#55636e", T, .18, 2); fill(k, T, 0, top - .3, w, .3); }, n: 4 }); roof(S, tile, 0x7f9bc4, -10.2, 9, -40.8, -25.3, 5, 7.4, false, 4); S.P.push([walls(rect(-9.9, 8.7, -40.5, -25.4), -4, .2), B]);
  return S.done();
}

// Igreja de Nossa Senhora dos Navegantes, Jacarecanga: branca e azul, com torre sobre a porta.
function navegantes(tile) {
  const S = at("navegantes", [-4058.2, 937.4], -1.6667), WALL = "#f6f5ee", T = "#3f8fd0", B = 0x3f8fd0, W = 0xf4f3ec, skin = wall(WALL, "#4a95d2", .55);
  const body = rect(-5.3, 5, -22.4, 0); foot(S, body, 0x3a86c4); foot(S, rect(-3, 2.1, -1, 3.8), 0x3a86c4);
  board(S, [-3, 3.8], [2.1, 3.8], 0, 9.2, (k, w, top) => { skin(k, w, top); const m = w / 2; hole(k, m, 0, 4.9, 2.4, "o", T, "#5fa5dc", .3); door(k, m, 0, 4.6, 1.9, "o", "#3a87c8", "#f6f5ee", .08); eye(k, m, 7.6, .62, T, .22, "#8fc0e4"); fill(k, T, 0, 5.9, w, .45); });
  const flank = (k, w, top) => { skin(k, w, top); fill(k, T, 0, 5.9, w, .45); }; board(S, [-3, 0], [-3, 3.8], 0, 9.2, flank); board(S, [2.1, 3.8], [2.1, 0], 0, 9.2, flank); board(S, [2.1, 0], [-3, 0], 6, 9.2, flank);
  for (const [x0, x1] of [[-5.3, -3], [2.1, 5.1]]) board(S, [x0, 0], [x1, 0], 0, 7, (k, w, top) => { skin(k, w, top); hole(k, w / 2, 1.5, 3.7, .8, "o", "#b9d3e6", T, .22, 2, "#6ba7d6"); fill(k, T, 0, 5.9, w, .45); });
  cornice(S, -3, 2.1, 0, 3.8, 5.95, .35, .2, B); cornice(S, -3, 2.1, 0, 3.8, 8.9, .35, .3, B); S.P.push([box(-3, 2.1, 9, 9.25, 0, 3.8), W], [box(-5.5, 5.3, 6, 6.35, -.2, .2), B]);
  const bell = (k, w, top) => { wall(WALL)(k, w, top); hole(k, w / 2, 9.9, 12.9, 1.5, "o", "#4b5a66", T, .2); fill(k, "#eef1f3", w / 2 - .25, 9.9, .5, 1.7); fill(k, T, 0, 13.3, w, .35); };
  block(S, -2.2, 1.3, .3, 3.6, 9.2, 13.8, bell); cornice(S, -2.2, 1.3, .3, 3.6, 13.6, .3, .35, B); S.P.push([spire(-.45, 1.95, 1.75, 13.9, 18.3, 4), 0xf1f0ea], [box(-1.9, 1, 13.9, 14.4, .55, 3.35), W]); cross(S, -.45, 1.95, 18.1, 1.4, 0x6a7278);
  for (const x of [-2.9, 2]) for (const z of [.2, 3.7]) { S.P.push([box(x - .28, x + .28, 9.2, 9.8, z - .28, z + .28), W]); needle(S, x, z, .46, 9.8, 1.3, W); } for (const x of [-5.1, 4.9]) { S.P.push([box(x - .3, x + .3, 6.3, 7.1, -.3, .3), W]); needle(S, x, 0, .5, 7.1, 1.3, W); }
  const bay = (k, w, top) => { skin(k, w, top); hole(k, w / 2, 1.6, 3.9, .9, "o", "#b9d3e6", T, .22, 2, "#6ba7d6"); };
  board(S, [-5.6, -22.4], [-5.3, 0], 0, 6, bay, { n: 6 }); board(S, [5.1, 0], [4.8, -22.4], 0, 6, bay, { n: 6 }); const end = [[4.8, -22.4], [1.8, -24.2], [-2.6, -24.2], [-5.6, -22.4]]; for (let i = 0; i < 3; i++) board(S, end[i], end[i + 1], 0, 6, skin); S.P.push([walls(end.map(([x, z]) => ({ x, y: -z })), -4, .2), 0x3a86c4]);
  roof(S, tile, W, -5.9, 5.3, -22.5, -.1, 5.9, 8.6, false); S.skin(tile, ...end.slice(1).map((q, i) => grid([[V(end[i][0] * 1.06, 5.95, end[i][1] - .3), V(q[0] * 1.06, 5.95, q[1] - .3)], [V(-.3, 8.6, -22.5), V(-.3, 8.6, -22.5)]], 2.4, 2.4)));
  return S.done();
}

// Santuário Sagrado Coração de Jesus: torre com painel de azulejos e campanário de ferro, alpendre e a grande cúpula do cruzeiro.
function coracao() {
  const S = at("coracao", [-2345.5, -623], 2.8189), WALL = "#dfe0dc", T = "#f2f2ee", W = 0xe6e6e2, Z = -4.4, skin = wall(WALL, "#a9aaa6", .8);
  foot(S, rect(-16, 16.3, -76.4, Z), 0xa9aaa6); foot(S, rect(-16.1, 16.3, -4.6, 0), 0x9b9c98);
  const tiles = (k, u, y, w, h, cross) => { fill(k, "#8d8f92", u - .12, y - .12, w + .24, h + .24); fill(k, "#c3cad2", u, y, w, h); const s = .62; for (let i = 0; i * s < w - .1; i++) for (let j = 0; j * s < h - .1; j++) { k.strokeStyle = "#5f7186"; k.lineWidth = .07; k.beginPath(); k.arc(u + i * s + s / 2, y + j * s + s / 2, s * .3, 0, 7); k.stroke(); fill(k, "#c9a25a", u + i * s, y + j * s, .12, .12); } if (cross) { const m = u + w / 2, t = w * .1; fill(k, "#7a4a2e", m - t, y + h * .03, 2 * t, h * .9); fill(k, "#7a4a2e", u + w * .17, y + h * .78, w * .66, 2 * t); } };
  // Frente: o meio sobe em degrau, as laterais descem inclinadas.
  board(S, [-16.2, Z], [16.3, Z], 0, 19.3, (k, w, top) => { skin(k, w, top); const m = 16.6; for (const s of [-1, 1]) { tiles(k, m + s * 6.3 - 1.4, 7, 2.8, 2.9); k.save(); k.beginPath(); k.rect(m + s * 6.3 - .45, 12, .9, 4.9); k.rect(m + s * 6.3 - 1.4, 14.2, 2.8, 1.1); k.clip(); tiles(k, m + s * 6.3 - 1.5, 12, 3, 5); k.restore(); disc(k, m + s * 12.6, 8.9, 1.4, "#8d8f92"); disc(k, m + s * 12.6, 8.9, 1.25, "#aeb9c6"); door(k, m + s * 11, .4, 3.4, 2, "", "#3c3029", null); } tiles(k, m - 2.7, 7, 5.4, 2.9); door(k, m, .4, 3.8, 3.6, "", "#2c241f", "#8f7a52", .2); fill(k, "#cbb37a", 0, 3.9, w, 1.2); }, { top: [[0, 12.6], [7.9, 16.6], [7.9, 19.3], [25.3, 19.3], [25.3, 16.6], [32.5, 12.6]] });
  const X0 = -3.6, X1 = 4.4, z0 = Z - 7.6, z1 = Z + .35, shaft = (k, w, top) => { skin(k, w, top); tiles(k, 1.5, 11.2, w - 3, 11.4, true); }, side = (k, w, top) => { skin(k, w, top); const m = w / 2; fill(k, "#7a4a2e", m - .35, 15.6, .7, 5.6); fill(k, "#7a4a2e", m - 1.5, 18.9, 3, .7); };
  block(S, X0, X1, z0, z1, 5, 24, shaft, { sides: side }); cornice(S, X0, X1, z0, z1, 23.8, .5, .45, W); S.P.push([box(X0, X1, 23.8, 24.2, z0, z1), 0xb5b6b2]);
  const mx = (X0 + X1) / 2, mz = (z0 + z1) / 2, r = 3.1, FE = 0xcdb88c; for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { S.P.push([box(mx + x * r - .25, mx + x * r + .25, 24.3, 30, mz + z * r - .25, mz + z * r + .25), FE]); S.bar(V(mx + x * r, 30, mz + z * r), V(mx, 36.5, mz), .14, FE); S.bar(V(mx + x * r * .5, 33.2, mz + z * r * .5), V(mx - z * r * .5, 33.2, mz + x * r * .5), .09, FE); }
  for (const y of [24.3, 27.2, 29.8]) S.P.push(...[-1, 1].flatMap((s) => [[box(mx - r, mx + r, y, y + .35, mz + s * r - .2, mz + s * r + .2), FE], [box(mx + s * r - .2, mx + s * r + .2, y, y + .35, mz - r, mz + r), FE]])); S.P.push([post(mx, mz, 1, 27.5, 28.9, 12, .5), 0x6e5c36]); cross(S, mx, mz, 36.3, 2, 0x55524a);
  for (const [a, b] of [[[mx - r, mz + r + .22], [mx + r, mz + r + .22]], [[mx - r - .22, mz - r], [mx - r - .22, mz + r]], [[mx + r + .22, mz + r], [mx + r + .22, mz - r]]]) board(S, a, b, 24.4, 27.2, (k, w, top) => { fill(k, "#d9d6c8", 0, 20, w, top); clock(k, w / 2, 25.8, 1.05, "#8f8a78"); });
  // Alpendre de telha vermelha em pilares amarelos.
  const red = clay(); S.skin(red, grid([[V(-16.5, 4.6, .4), V(16.6, 4.6, .4)], [V(-16.5, 6.1, Z), V(16.6, 6.1, Z)]], 2.4, 2.4)); S.P.push([box(-16.4, 16.5, 4.35, 4.65, -.1, .25), 0xa63c38], [box(-16.2, 16.3, .3, 1.1, -.15, .05), 0xb9bab6]); for (const x of [-15.8, -9.5, -3.3, 3.5, 9.7, 15.9]) S.P.push([box(x - .2, x + .2, .3, 4.5, -.3, .1), 0xd9ac4c]);
  // Nave, naves laterais, cruzeiro com a cúpula e cabeceira.
  const bay = (k, w, top) => { skin(k, w, top); for (const s of [.3, .7]) hole(k, w * s, 3.6, 9.6, 1, "", "#4f7fa0", T, .16, 2, "#dfe6ea"); fill(k, T, 0, top - .35, w, .35); }, clear = (k, w, top) => { wall(WALL)(k, w, top); hole(k, w / 2, 14.3, 15.6, w * .72, "", "#4c5a62", T, .12, 4); };
  board(S, [-16.1, -44], [-16.1, Z], 0, 13, bay, { n: 8 }); board(S, [16.3, Z], [16.3, -44], 0, 13, bay, { n: 8 }); board(S, [-8.3, -44], [-8.3, Z - .2], 12.5, 16.6, clear, { n: 9 }); board(S, [9.1, Z - .2], [9.1, -44], 12.5, 16.6, clear, { n: 9 });
  for (const [a, b] of [[-16.3, -8.3], [16.5, 9.1]]) S.P.push([grid([[V(a, 12.9, -44), V(a, 12.9, Z - .1)], [V(b, 14, -44), V(b, 14, Z - .1)]]), 0xa9a8a2]); S.P.push([box(-8.5, 9.3, 16.5, 16.8, -44, Z - .1), 0xb5b5af]);
  block(S, -23.7, 24.4, -61.2, -43.9, 0, 13.2, bay, { sides: bay, n: 2 }); S.P.push([box(-23.9, 24.6, 13, 13.4, -61.4, -43.7), 0xb5b5af], [walls(rect(-23.7, 24.4, -61.2, -43.9), -4, .2), 0xa9aaa6]);
  const big = (k, w, top) => { wall(WALL)(k, w, top); for (const s of [.25, .5, .75]) hole(k, w * s, 15, 17.6, 1.6, "", "#4c5a62", T, .16, 3); fill(k, T, 0, top - .4, w, .4); }; block(S, -8.6, 9.4, -61.4, -43.7, 13, 19.6, big); S.P.push([box(-8.9, 9.7, 19.4, 19.8, -61.7, -43.4), W], [post(.4, -52.55, 8.5, 19.8, 20.8, 32), W], [new THREE.SphereGeometry(8.3, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2).translate(.4, 20.8, -52.55), 0xd6d8da], [post(.4, -52.55, 1, 28.9, 31, 10), 0xb9bdc0], [spire(.4, -52.55, 1.1, 31, 32.3, 10), 0x9aa0a4]); cross(S, .4, -52.55, 32.1, 1.3, 0x666a6c);
  block(S, -16.1, 16.5, -79.9, -61.2, 0, 13.2, bay, { sides: bay, n: 4 }); S.P.push([box(-16.3, 16.7, 13, 13.4, -80.1, -61), 0xb5b5af], [walls(rect(-16.1, 16.5, -79.9, -61.2), -4, .2), 0xa9aaa6]);
  return S.done();
}

// Matriz de São Vicente de Paulo: empena larga de tijolo, grande óculo e duas torres.
function vicente(tile) {
  const brick = (k, w, top, y0 = 0) => { fill(k, "#b0764a", 0, -4, w, top + 5); for (let y = y0, j = 0; y < top; y += .3, j++) { fill(k, "rgba(90,52,30,.3)", 0, y, w, .05); for (let u = (j % 2) * .35; u < w; u += .7) { fill(k, "rgba(90,52,30,.22)", u, y, .05, .3); if ((u * 7 + j * 3 | 0) % 5 === 0) fill(k, "rgba(210,140,92,.35)", u, y, .7, .3); } } };
  const S = at("saovicente", [428.2, -2084.3], -1.8684), T = "#eee7d8", W = 0xeee8da, M = -2, Z = -2.5, body = [[-21.5, -35.2], [-21.5, -.1], [21.6, -.1], [21.6, -35.2]].map(([x, z]) => ({ x, y: -z })); foot(S, body, 0x8c7a66);
  // Empena central.
  board(S, [M - 10.2, Z], [M + 10.2, Z], 0, 10.6, (k, w, top) => { brick(k, w, top); const m = w / 2; disc(k, m, 6.2, 2.75, T); disc(k, m, 6.2, 2.45, "#3a3230"); k.strokeStyle = "#8b6a45"; k.lineWidth = .1; for (const d of [-1.6, -.8, 0, .8, 1.6]) { const h = Math.sqrt(2.45 ** 2 - d * d); k.beginPath(); k.moveTo(m + d, 6.2 - h); k.lineTo(m + d, 6.2 + h); k.moveTo(m - h, 6.2 + d); k.lineTo(m + h, 6.2 + d); k.stroke(); } fill(k, "#2d2522", m - 2.6, .3, 5.2, 2.6); }, { top: [[0, 6.9], [10.2, 10.6], [20.4, 6.9]] });
  for (const s of [-1, 1]) rake(S, s, M, 10.7, 11, .348, .48, Z - .3, Z + .45, W); cross(S, M, Z, 10.8, 2.6);
  S.P.push([box(M - 5.2, M + 5.2, 3.1, 3.9, Z, Z + 2.9), W]); board(S, [M - 5.2, Z + 2.93], [M + 5.2, Z + 2.93], 3.1, 3.9, (k, w) => { fill(k, "#efe9dc", 0, 0, w, 9); k.save(); k.translate(w / 2, 3.5); k.scale(1, -1); k.font = "700 .46px Overpass, system-ui, sans-serif"; k.fillStyle = "#8a6a34"; k.textAlign = "center"; k.textBaseline = "middle"; k.fillText("MATRIZ SÃO VICENTE DE PAULO", 0, 0); k.restore(); }); for (const s of [-1, 1]) S.P.push([box(M + s * 4.8 - .2, M + s * 4.8 + .2, 0, 3.1, Z + 2.3, Z + 2.7), W]);
  // Torres.
  const pair = (k, w, y) => { for (const s of [-1, 1]) hole(k, w / 2 + s * .62, y, y + 1.9, .72, "o", "#2f2a28", T, .14); };
  for (const x of [M - 8.4, M + 8.4]) { block(S, x - 2.2, x + 2.2, -9.2, -4.8, 0, 19, (k, w, top) => { brick(k, w, top); pair(k, w, 8.7); pair(k, w, 12.9); eye(k, w / 2, 17, .55, T, .2); }); cornice(S, x - 2.2, x + 2.2, -9.2, -4.8, 18.8, .5, .3, W); S.P.push([spire(x, -7, 2.9, 19.3, 20.2, 4), 0xa2583c]); S.P.push([post(x, -7, .12, 20, 21, 6), W]); }
  // Nave, galerias baixas de telha na frente e nas laterais.
  const nave = (k, w, top) => { brick(k, w, top); hole(k, w / 2, 4.7, 6.3, 1.5, "", "#3c3633", T, .15, 3); }; board(S, [M - 10, -35], [M - 10, Z], 0, 6.9, nave, { n: 8 }); board(S, [M + 10, Z], [M + 10, -35], 0, 6.9, nave, { n: 8 }); board(S, [M + 10, -35], [M - 10, -35], 0, 10.4, (k, w, top) => brick(k, w, top), { top: [[0, 6.9], [10, 10.4], [20, 6.9]] }); roof(S, tile, 0xb0764a, M - 10.5, M + 10.5, -35.2, Z - .1, 6.8, 10.4, false);
  const low = (k, w, top) => { brick(k, w, top); hole(k, w / 2, 1, 3, 1.5, "", "#3c3633", T, .15, 3); }; for (const [x0, x1] of [[-21.5, M - 10], [M + 10, 21.6]]) { const out = x0 < M ? x0 : x1, inn = x0 < M ? x1 : x0;
    board(S, [x0, -2.6], [x1, -2.6], 0, 4, low, { n: 4 }); board(S, [x1, -35.1], [x0, -35.1], 0, 4, low, { n: 3 }); board(S, x0 < M ? [out, -35.1] : [out, -2.6], x0 < M ? [out, -2.6] : [out, -35.1], 0, 4, low, { n: 9 });
    S.skin(tile, grid([[V(out + Math.sign(out) * .5, 3.95, -35.3), V(out + Math.sign(out) * .5, 3.95, -2.3)], [V(inn, 5.6, -35.3), V(inn, 5.6, -2.3)]], 2.4, 2.4), grid([[V(x0, 3.5, .2), V(x1, 3.5, .2)], [V(x0, 4.6, -2.6), V(x1, 4.6, -2.6)]], 2.4, 2.4)); S.P.push([box(x0, x1, 3.2, 3.5, -.2, .15), W]); for (let x = x0 + .6; x < x1; x += 3.4) S.P.push([box(x - .2, x + .2, 0, 3.3, -.35, .05), W]); }
  return S.done();
}

export function buildChurches() {
  const g = new THREE.Group(), tile = clay(); g.add(pequeno(tile), cristo(tile), carmo(tile), parangaba(tile), messejana(tile), navegantes(tile), coracao(), vicente(tile));
  return g;
}
