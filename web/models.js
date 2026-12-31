// Os modelos de carro. Cada função desenha um carro nas listas do kit e devolve suas medidas.
// Eixos: x = frente, y = altura, z = direita; a origem fica no chão, entre os dois eixos.
// Listas: paint (cor escolhida), seam (vincos, na mesma cor escurecida), chrome, trim (cor própria),
// glass, lamps (faróis), tails (lanternas) e back (ré).
import * as THREE from "./vendor/three.module.min.js";

const DARK = 0x16181b, TRIM = 0x24272b, SEAT = 0x34383e, AMBER = 0xe08a1e;
const V = (x, y, z) => new THREE.Vector3(x, y, z), P2 = ([x, y]) => new THREE.Vector2(x, y);
const box = (x, y, z, w, h, d) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const disc = (x, y, z, r, w, n = 18) => new THREE.CylinderGeometry(r, r, w, n).rotateZ(Math.PI / 2).translate(x, y, z); // virado para a frente
const ring = (x, y, z, r, t) => new THREE.TorusGeometry(r, t, 6, 20).rotateY(Math.PI / 2).translate(x, y, z);
const tube = (points, r, n = 24) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => V(...p))), n, r, 8);
const both = (fn) => [fn(1), fn(-1)]; // lado direito e lado esquerdo

// ------------------------------------------------------------------ peças

function rounded(To, q, r = .14) { // polígono de cantos arredondados
  const n = q.length, P = q.map(P2), out = new To();
  P.forEach((p, i) => {
    const s = p.clone().lerp(P[(i + n - 1) % n], r), e = p.clone().lerp(P[(i + 1) % n], r);
    if (i) out.lineTo(s.x, s.y); else out.moveTo(s.x, s.y);
    out.quadraticCurveTo(p.x, p.y, e.x, e.y);
  });
  out.closePath(); return out;
}

// Chapa vazada por janelas. at(u, v, ponto) leva o desenho plano ao lugar dele no carro.
function panel(outline, windows, at, r) {
  const map = (shape) => {
    const g = new THREE.ShapeGeometry(shape, 4).toNonIndexed(), p = g.attributes.position, o = V();
    g.deleteAttribute("uv"); g.deleteAttribute("normal");
    for (let i = 0; i < p.count; i++) { at(p.getX(i), p.getY(i), o); p.setXYZ(i, o.x, o.y, o.z); }
    g.computeVertexNormals(); return g;
  };
  const frame = new THREE.Shape(outline.map(P2));
  frame.holes = windows.map((w) => rounded(THREE.Path, w, r));
  return { frame: map(frame), glass: windows.map((w) => map(rounded(THREE.Shape, w, r))) };
}

function face([a, b, c, d], windows, r) { // quatro cantos (base a-b, topo d-c), janelas em frações da face
  const hi = V();
  return panel([[0, 0], [1, 0], [1, 1], [0, 1]], windows, (u, v, o) => o.lerpVectors(a, b, u).lerp(hi.lerpVectors(d, c, u), v), r);
}

function put(k, { frame, glass }, list = "paint", color) { k.add(list, frame, color); for (const g of glass) k.add("glass", g); }

// Perfil lateral com as caixas de roda abertas. arches: [x, y do eixo, raio], de trás para a frente.
function profile(x0, x1, sill, arches, top) {
  const q = [[x0, sill]];
  for (const [x, y, R] of arches) for (let i = 0, a = Math.asin((sill - y) / R); i <= 14; i++) { const t = Math.PI - a - (Math.PI - 2 * a) * i / 14; q.push([x + Math.cos(t) * R, y + Math.sin(t) * R]); }
  return new THREE.Shape([...q, [x1, sill], ...top].map(P2));
}
const slab = (shape, half, opt) => { // perfil com espessura, centrado; half não conta o chanfro
  return new THREE.ExtrudeGeometry(shape, { depth: half * 2, bevelEnabled: true, bevelSize: .06, bevelThickness: .08, bevelSegments: 3, ...opt }).translate(0, 0, -half);
};

function smooth(g) { // arredonda a luz entre faces vizinhas; quinas de mais de 45 graus continuam vivas
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, near = new Map(), a = V(), b = V(), c = V(), sum = V(), out = [], area = [];
  for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); area.push(b.cross(c).length()); }
  const key = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e4)).join();
  for (let i = 0; i < p.count; i++) { const k = key(i); if (near.has(k)) near.get(k).push(i); else near.set(k, [i]); }
  for (let i = 0; i < p.count; i++) {
    a.fromBufferAttribute(n, i); sum.set(0, 0, 0);
    if (Math.abs(a.z) > .93) { out.push(a.x, a.y, a.z); continue; } // a lateral é lisa
    for (const j of near.get(key(i))) if (b.fromBufferAttribute(n, j).dot(a) > .7) sum.addScaledVector(b, area[Math.floor(j / 3)]); // a face maior manda
    out.push(...sum.normalize());
  }
  n.array.set(out); return g;
}

// Cabine: colunas na cor do carro, vidros vazados entre elas e teto.
function cabin(k, { y0, y1, F0, F1, B0, B1, W0, W1, side, rear = [[.08, .2], [.92, .2], [.9, .9], [.1, .9]] }) {
  put(k, face([V(F0, y0, -W0), V(F0, y0, W0), V(F1, y1, W1), V(F1, y1, -W1)], [[[.05, .06], [.95, .06], [.945, .95], [.055, .95]]]));
  put(k, face([V(B0, y0, W0), V(B0, y0, -W0), V(B1, y1, -W1), V(B1, y1, W1)], [rear]));
  for (const s of [1, -1]) put(k, face([V(F0, y0, s * W0), V(B0, y0, s * W0), V(B1, y1, s * W1), V(F1, y1, s * W1)], side));
  const roof = new THREE.Shape([[F1, -W1], [F1, W1], [B1, W1], [B1, -W1]].map(P2));
  k.add("paint", new THREE.ExtrudeGeometry(roof, { depth: .004, bevelEnabled: true, bevelSize: .008, bevelThickness: .016, bevelSegments: 3 }).rotateX(Math.PI / 2).translate(0, y1 + .014, 0));
}

function inside(k, { F0, B0, y0, W0, rows }) { // painel, volante e bancos
  k.add("trim", box((F0 + B0) / 2, y0 + .013, 0, F0 - B0 - .08, .008, W0 * 2 - .06), 0x101214);
  k.add("trim", box(F0 - .3, y0 + .05, 0, .3, .08, W0 * 2 - .22), 0x1d2024);
  k.add("trim", new THREE.TorusGeometry(.17, .016, 6, 18).rotateY(Math.PI / 2).rotateZ(-.45).translate(F0 - .56, y0 + .08, -W0 * .45), 0x0c0d0f);
  for (const [x, h] of rows) for (const s of [-.45, .45]) {
    k.add("trim", box(x, y0 + .01 + h / 2, s * W0, .12, h, W0 * .6), SEAT); k.add("trim", box(x - .02, y0 + .07 + h, s * W0, .08, .12, .24), SEAT);
  }
}

function mirror(k, x, y, z) { // z com sinal
  const s = Math.sign(z);
  k.add("trim", box(x - .02, y - .045, z - s * .11, .05, .03, .16), DARK);
  k.add("paint", new THREE.SphereGeometry(.1, 10, 7).scale(.75, .75, 1.05).translate(x, y, z));
  k.add("glass", new THREE.PlaneGeometry(.17, .11).rotateY(-Math.PI / 2 - s * .18).translate(x - .08, y, z));
}

function flank(k, S, { seams, handles, strip, sill, mirror: m }) { // lateral: portas, maçanetas, friso, soleira e retrovisor
  for (const s of [1, -1]) {
    for (const [x, a, b] of seams) k.add("seam", box(x, (a + b) / 2, s * S, .012, b - a, .006));
    for (const [x, y] of handles) k.add("trim", box(x, y, s * (S + .008), .15, .025, .03), TRIM);
    if (strip) k.add("trim", box(strip[0], strip[1], s * (S + .005), strip[2], .055, .02), TRIM);
    k.add("trim", box(sill[0], sill[1], s * (S - .04), sill[2], .08, .1), TRIM);
    mirror(k, m[0], m[1], s * (S + .09));
  }
}

function wipers(k, x, y) { for (const s of [-.35, .22]) k.add("trim", new THREE.BoxGeometry(.014, .014, .55).rotateX(.05).translate(x, y, s), DARK); }
function pipe(k, x, y, z) { k.add("trim", disc(x, y, z, .03, .16, 10), 0x8b8f93); }
function aerial(k, x, y) { k.add("trim", new THREE.CylinderGeometry(.005, .008, .34, 5).translate(0, .17, 0).rotateZ(.75).translate(x, y, 0), DARK); }

function cladding(k, S, arches, sill) { // moldura preta em volta das rodas
  for (const [x, y, R] of arches) {
    const a = Math.asin((sill - y) / R), s = new THREE.Shape();
    s.absarc(x, y, R + .075, a, Math.PI - a, false); s.absarc(x, y, R - .005, Math.PI - a, a, true); s.closePath();
    for (const z of [S - .01, -S - .02]) k.add("trim", new THREE.ExtrudeGeometry(s, { depth: .03, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, z), TRIM);
  }
}

function blockLamp(k, x, y, z, h, w, lean = 0) { // farol retangular com moldura escura
  const at = (g) => g.rotateZ(lean).translate(x, y, 0);
  k.add("trim", at(box(-.03, 0, z, .09, h + .04, w + .04)), DARK);
  k.add("lamps", at(box(.014, 0, z, .02, h, w)));
}
function roundLamp(k, x, y, z, r) { k.add("lamps", disc(x, y, z, r, .02)); k.add("chrome", ring(x + .004, y, z, r + .01, .013)); }

const fender = (x, y, z, R, t, wide, a0, a1) => // para-lama solto, em arco sobre a roda
  new THREE.TorusGeometry(R, t, 12, 26, a1 - a0).rotateZ(a0).scale(1, 1, wide).translate(x, y, z);

// ------------------------------------------------------------------ modelos

function hatch(k) {
  const S = .85, c = { y0: 1, y1: 1.46, F0: .98, F1: .28, B0: -1.8, B1: -1.42, W0: .76, W1: .6 };
  k.add("paint", slab(profile(-1.82, 1.8, .3, [[-1.2, .3, .43], [1.22, .3, .43]],
    [[1.86, .4], [1.86, .6], [1.8, .74], [1.7, .81], [1.35, .88], [.98, .93], [-1.76, .95], [-1.86, .84], [-1.89, .56], [-1.87, .38]]), .77));
  k.add("trim", box(0, .5, 0, 3.44, .5, 1.22), DARK); // assoalho e fundo das caixas de roda
  cabin(k, { ...c, side: [[[.06, .08], [.4, .08], [.275, .9], [.045, .9]], [[.435, .08], [.725, .08], [.74, .9], [.325, .9]], [[.76, .1], [.885, .1], [.875, .84], [.79, .88]]] });
  inside(k, { ...c, rows: [[-.2, .2], [-1.05, .14]] });
  // Frente: grade, para-choque, limpadores e vincos do capô.
  k.add("trim", box(1.9, .63, 0, .06, .1, .8), DARK); k.add("chrome", box(1.925, .63, 0, .02, .018, .8));
  k.add("trim", box(1.91, .43, 0, .05, .13, 1), DARK); k.add("trim", box(1.85, .29, 0, .16, .07, 1.5), TRIM);
  k.add("chrome", disc(1.94, .63, 0, .04, .02, 14)); wipers(k, .955, 1.035);
  // Traseira: tampa, para-choque, limpador, escapamento e antena.
  k.add("trim", box(-1.9, .31, 0, .12, .09, 1.45), TRIM); k.add("seam", box(-1.952, .505, 0, .008, .01, 1.36));
  k.add("trim", box(-1.945, .765, 0, .02, .035, .3), DARK);
  k.add("trim", new THREE.BoxGeometry(.012, .012, .42).rotateX(.12).translate(-1.75, 1.12, .1), DARK);
  pipe(k, -1.93, .27, .45); aerial(k, -1.25, c.y1 + .05);
  flank(k, S, { seams: [[.74, .34, .93], [-.2, .34, .93], [-.98, .76, .93]], handles: [[-.06, .86], [-.84, .86]], strip: [.01, .55, 1.44], sill: [.01, .27, 1.5], mirror: [.76, 1.08] });
  for (const s of [1, -1]) {
    k.add("seam", new THREE.BoxGeometry(.66, .006, .01).rotateZ(-.135).translate(1.33, .952, s * .6));
    k.add("seam", box(-1.942, .72, s * .52, .008, .42, .01));
    const lean = (g) => g.rotateZ(.38).translate(1.878, .695, 0); // acompanha a inclinação da frente
    k.add("trim", lean(box(-.03, 0, s * .6, .09, .165, .38)), DARK);
    for (const [z, r] of [[.67, .064], [.52, .052]]) {
      k.add("lamps", lean(disc(.016, 0, s * z, r, .02, 16))); k.add("chrome", lean(ring(.018, 0, s * z, r + .008, .009)));
    }
    k.add("trim", lean(box(-.045, 0, s * .8, .09, .1, .035)), AMBER); // seta
    k.add("tails", box(-1.9, .83, s * .69, .12, .17, .23)); k.add("back", box(-1.9, .705, s * .69, .115, .07, .23));
  }
  k.add("tails", box(-1.455, 1.445, 0, .03, .022, .3));
  return { axles: [1.22, -1.2], track: .74, r: .31, tyre: 1, long: 1.95, high: 1.48, reach: 1.08, plates: [[1.945, .43], [-1.96, .62]], head: [1.93, .7, .6], stop: [-2, .83, .69] };
}

function seda(k) {
  const S = .86, c = { y0: 1, y1: 1.43, F0: 1.02, F1: .32, B0: -1.7, B1: -.98, W0: .76, W1: .6 }, arches = [[-1.32, .3, .44], [1.34, .3, .44]];
  k.add("paint", slab(profile(-2.12, 2.06, .28, arches,
    [[2.12, .38], [2.13, .56], [2.06, .7], [1.94, .77], [1.5, .86], [1.02, .93], [-1.45, .95], [-1.7, .98], [-2.1, .985], [-2.16, .92], [-2.17, .56], [-2.15, .36]]), .78));
  k.add("trim", box(0, .5, 0, 3.9, .48, 1.22), DARK);
  cabin(k, { ...c, rear: [[.07, .14], [.93, .14], [.92, .92], [.08, .92]],
    side: [[[.06, .08], [.455, .08], [.42, .9], [.045, .9]], [[.49, .08], [.79, .08], [.93, .88], [.455, .9]]] });
  inside(k, { ...c, rows: [[-.12, .2], [-.98, .14]] });
  // Frente baixa e larga, com friso cromado de farol a farol.
  k.add("trim", box(2.17, .58, 0, .06, .15, .86), DARK); for (const y of [.545, .58, .615]) k.add("chrome", box(2.2, y, 0, .012, .01, .84));
  k.add("chrome", box(2.165, .672, 0, .05, .018, 1.3)); k.add("chrome", disc(2.21, .6, 0, .05, .02));
  k.add("trim", box(2.17, .37, 0, .06, .1, 1.24), DARK); wipers(k, 1, 1.035);
  // Traseira: porta-malas destacado e lanternas horizontais.
  k.add("seam", box(-2.232, .52, 0, .008, .01, 1.4)); k.add("seam", box(-1.74, 1.041, 0, .01, .008, 1.3));
  k.add("chrome", box(-2.236, .765, 0, .02, .03, .62)); k.add("trim", box(-2.19, .31, 0, .12, .1, 1.3), TRIM);
  aerial(k, -.8, c.y1 + .04);
  flank(k, S, { seams: [[.8, .32, .95], [-.3, .32, .95], [-.98, .76, .95]], handles: [[-.14, .86], [-.84, .86]], sill: [.01, .26, 1.6], mirror: [.8, 1.08] });
  for (const s of [1, -1]) {
    pipe(k, -2.23, .27, s * .5);
    k.add("chrome", box(-.32, 1.018, s * .772, 2.6, .02, .014)); // friso na base das janelas
    k.add("seam", new THREE.BoxGeometry(.9, .006, .01).rotateZ(-.16).translate(1.5, .925, s * .55));
    blockLamp(k, 2.14, .655, s * .62, .075, .34, .3); k.add("trim", box(2.08, .62, s * .83, .12, .07, .04), AMBER);
    k.add("tails", box(-2.18, .84, s * .6, .12, .13, .46)); k.add("back", box(-2.18, .745, s * .55, .115, .05, .3));
    k.add("seam", box(-2.232, .74, s * .36, .008, .42, .01));
  }
  k.add("tails", box(-1.62, 1.07, 0, .03, .022, .34));
  return { axles: [1.34, -1.32], track: .75, r: .32, tyre: 1.05, long: 2.24, high: 1.46, reach: 1.36, plates: [[2.215, .38], [-2.24, .64]], head: [2.2, .66, .62], stop: [-2.28, .84, .6] };
}

function suv(k) {
  const S = .9, c = { y0: 1.17, y1: 1.67, F0: 1, F1: .44, B0: -1.98, B1: -1.8, W0: .81, W1: .68 }, sill = .42, arches = [[-1.3, .36, .47], [1.32, .36, .47]];
  k.add("paint", slab(profile(-2.02, 1.96, sill, arches,
    [[2, .5], [2.02, .84], [1.96, .98], [1.84, 1.04], [1.4, 1.09], [1, 1.1], [-1.94, 1.12], [-2.03, 1.02], [-2.05, .7], [-2.04, .5]]), .82));
  k.add("trim", box(0, .6, 0, 3.7, .5, 1.24), DARK);
  cabin(k, { ...c, rear: [[.08, .16], [.92, .16], [.91, .88], [.09, .88]],
    side: [[[.06, .08], [.375, .08], [.285, .9], [.045, .9]], [[.405, .08], [.685, .08], [.665, .9], [.315, .9]], [[.715, .1], [.93, .1], [.93, .88], [.695, .9]]] });
  inside(k, { ...c, rows: [[-.12, .24], [-1, .2]] });
  cladding(k, S, arches, sill);
  // Frente alta, com grade de barras verticais e protetor.
  k.add("trim", box(2.05, .87, 0, .07, .2, .84), DARK); for (let i = -3; i <= 3; i++) k.add("chrome", box(2.09, .87, i * .11, .02, .17, .03));
  k.add("trim", box(2.05, .54, 0, .12, .2, 1.66), TRIM); k.add("chrome", box(2.1, .46, 0, .06, .07, .7)); wipers(k, .985, 1.2);
  // Traseira: estepe na tampa, lanternas em pé.
  k.add("trim", box(-2.07, .5, 0, .12, .18, 1.68), TRIM); k.add("chrome", box(-2.12, .425, 0, .05, .05, .6));
  k.add("trim", disc(-2.19, .95, 0, .31, .18, 28), DARK); k.add("paint", disc(-2.285, .95, 0, .245, .02, 28)); k.add("chrome", ring(-2.286, .95, 0, .255, .01));
  k.add("trim", new THREE.BoxGeometry(.012, .012, .46).rotateX(.1).translate(-1.98, 1.26, .12), DARK);
  pipe(k, -2.08, .38, .5); aerial(k, -1.6, c.y1 + .03);
  flank(k, S, { seams: [[.72, .46, 1.12], [-.22, .46, 1.12], [-1.04, .86, 1.12]], handles: [[-.08, 1.02], [-.92, 1.02]], strip: [.01, .66, 1.5], sill: [.01, .4, 1.66], mirror: [.78, 1.27] });
  for (const s of [1, -1]) {
    k.add("trim", tube([[.3, 1.7, s * .6], [.18, 1.755, s * .61], [-1.55, 1.755, s * .61], [-1.7, 1.7, s * .6]], .018), 0x9da2a6); // bagageiro
    k.add("seam", new THREE.BoxGeometry(.7, .006, .01).rotateZ(-.06).translate(1.42, 1.152, s * .58));
    blockLamp(k, 2.06, .88, s * .66, .14, .26); k.add("trim", box(2, .88, s * .86, .1, .12, .07), AMBER);
    k.add("lamps", disc(2.115, .56, s * .62, .05, .02));
    k.add("tails", box(-2.06, .96, s * .79, .12, .3, .17)); k.add("back", box(-2.06, .77, s * .79, .115, .07, .17));
  }
  k.add("tails", box(-1.835, 1.65, 0, .03, .024, .4));
  return { axles: [1.32, -1.3], track: .76, r: .36, tyre: 1.15, long: 2.28, high: 1.76, reach: 1.24, plates: [[2.125, .56], [-2.15, .53]], head: [2.12, .88, .66], stop: [-2.16, .96, .79] };
}

function picape(k) {
  const S = .9, c = { y0: 1.17, y1: 1.66, F0: 1.18, F1: .62, B0: -.72, B1: -.62, W0: .81, W1: .67 }, sill = .44, R = .48;
  const front = [1.6, .37, R], rear = [-1.5, .37, R], T = -2.46;
  k.add("paint", slab(profile(-.74, 2.22, sill, [front], [[2.27, .52], [2.29, .86], [2.24, 1], [2.12, 1.06], [1.65, 1.1], [1.18, 1.11], [-.74, 1.11]]), .82));
  k.add("trim", box(.75, .62, 0, 2.7, .5, 1.24), DARK); k.add("trim", box(-1.6, .56, 0, 1.7, .3, 1.1), DARK);
  cabin(k, { ...c, rear: [[.1, .16], [.9, .16], [.89, .86], [.11, .86]],
    side: [[[.07, .08], [.535, .08], [.46, .9], [.055, .9]], [[.575, .08], [.93, .08], [.92, .9], [.505, .9]]] });
  inside(k, { ...c, rows: [[.1, .24], [-.52, .18]] });
  cladding(k, S, [front, rear], sill);
  // Caçamba aberta: duas laterais, tampa, fundo e caixas de roda.
  const flankShape = profile(T + .03, -.85, sill, [rear], [[-.85, 1.14], [T + .03, 1.14]]);
  for (const s of [1, -1]) {
    k.add("paint", slab(flankShape, .03, { bevelSize: .025, bevelThickness: .025, bevelSegments: 2 }).translate(0, 0, s * (S - .055)));
    k.add("trim", box((T - .82) / 2, 1.172, s * (S - .055), -T - .84, .018, .1), TRIM); // borda
    k.add("trim", box(-1.5, .84, s * .7, .98, .18, .24), 0x1b1d20);
  }
  k.add("trim", box((T - .82) / 2, .76, 0, -T - .84, .04, 1.62), 0x1b1d20);
  k.add("paint", box(-.85, .92, 0, .05, .46, 1.62)); k.add("paint", box(T, .87, 0, .07, .58, 1.62)); k.add("trim", box(T, 1.168, 0, .09, .02, 1.62), TRIM);
  k.add("trim", box(T - .045, 1.03, 0, .02, .05, .26), DARK); k.add("seam", box(T - .037, .92, 0, .006, .012, 1.2)); k.add("seam", box(T - .037, .72, 0, .006, .012, 1.2));
  k.add("chrome", box(T - .06, .5, 0, .16, .15, 1.66)); k.add("trim", box(T - .06, .578, 0, .15, .012, 1.3), DARK);
  // Santantônio atrás da cabine.
  k.add("trim", tube([[-.98, 1.16, -.76], [-.96, 1.5, -.7], [-.95, 1.6, -.6], [-.95, 1.6, .6], [-.96, 1.5, .7], [-.98, 1.16, .76]], .03, 40), DARK);
  // Frente: grade larga com barra cromada.
  k.add("trim", box(2.32, .88, 0, .07, .24, .92), DARK); for (const y of [.83, .93]) k.add("chrome", box(2.36, y, 0, .02, .035, .9));
  k.add("chrome", disc(2.365, .88, 0, .065, .03)); k.add("chrome", box(2.33, .57, 0, .14, .16, 1.68)); k.add("trim", box(2.31, .455, 0, .12, .08, 1.5), TRIM);
  wipers(k, 1.165, 1.2); pipe(k, T - .04, .4, .55); aerial(k, .5, c.y1 + .03);
  flank(k, S, { seams: [[.98, .48, 1.13], [.1, .48, 1.13], [-.7, .48, 1.13]], handles: [[.24, 1.02], [-.56, 1.02]], sill: [.02, .4, 1.8], mirror: [.98, 1.29] });
  for (const s of [1, -1]) {
    k.add("trim", box(.1, .33, s * .9, 1.7, .04, .14), DARK); // estribo
    k.add("seam", new THREE.BoxGeometry(.8, .006, .01).rotateZ(-.06).translate(1.68, 1.163, s * .56));
    blockLamp(k, 2.33, .89, s * .68, .17, .24); k.add("trim", box(2.27, .89, s * .87, .1, .15, .06), AMBER);
    k.add("tails", box(T, .99, s * .84, .1, .26, .14)); k.add("back", box(T, .82, s * .84, .1, .07, .14));
  }
  k.add("tails", box(-.665, 1.645, 0, .03, .024, .36));
  return { axles: [1.6, -1.5], track: .76, r: .37, tyre: 1.2, long: 2.56, high: 1.72, reach: 1.62, plates: [[2.405, .57], [T - .145, .5]], head: [2.4, .89, .68], stop: [T - .1, .99, .84] };
}

function besouro(k) {
  // Corpo estreito e arredondado, para-lamas soltos e estribos.
  const arches = [[-1.2, .33, .42], [1.2, .33, .42]];
  const taper = (g) => { // afina o bico e a traseira, vistos de cima
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) * (1 - .4 * Math.max(0, x - .78) - .27 * Math.max(0, -.78 - x))); }
    return smooth(g);
  };
  k.add("paint", taper(slab(profile(-1.72, 1.66, .3, arches,
    [[1.76, .42], [1.8, .56], [1.77, .7], [1.67, .82], [1.5, .91], [1.25, .975], [.86, 1.02], [.78, 1.02], [-.78, 1.02], [-1.2, 1.02], [-1.42, .94], [-1.62, .81], [-1.75, .64], [-1.79, .46]]), .46,
  { bevelSize: .14, bevelOffset: -.14, bevelThickness: .18, bevelSegments: 6 })));
  k.add("trim", box(0, .45, 0, 3, .36, .6), DARK);
  // Cabine em arco: teto e traseira são uma curva só, com vidro na frente e a janelinha atrás.
  const y0 = 1, line = [[.86, y0], [.56, 1.39], [.42, 1.465], [.2, 1.505], [-.05, 1.515], [-.3, 1.5], [-.52, 1.45], [-.72, 1.37], [-1.02, 1.2], [-1.2, 1.06], [-1.26, y0]];
  const wide = (x, y) => .648 - .13 * (Math.max(0, y - y0) / .515) ** 1.4 - .15 * Math.max(0, (-.55 - x) / .71) ** 1.6;
  const quad = ([[x0, h0], [x1, h1]]) => [V(x0, h0, -wide(x0, h0)), V(x0, h0, wide(x0, h0)), V(x1, h1, wide(x1, h1)), V(x1, h1, -wide(x1, h1))];
  put(k, face(quad([line[0], line[1]]), [[[.06, .1], [.94, .1], [.93, .93], [.07, .93]]], .2));
  put(k, face(quad([line[8], line[7]]), [[[.2, .08], [.8, .08], [.77, .92], [.23, .92]]], .3));
  k.add("paint", strip(line.slice(1, 8), wide)); k.add("paint", strip(line.slice(8), wide));
  for (const s of [1, -1]) {
    put(k, panel([...line, [-1.26, .92], [-1.05, .92], [-.8, .92], [-.55, .92], [0, .92], [.86, .92]], [[[.7, 1.07], [-.2, 1.07], [-.2, 1.42], [.48, 1.4]], [[-.29, 1.07], [-.84, 1.07], [-.7, 1.28], [-.5, 1.39], [-.29, 1.42]]], (x, y, o) => o.set(x, y, s * wide(x, y))));
    k.add("paint", tube(line.slice(0, -1).map(([x, y]) => [x, y, s * wide(x, y)]), .022, 40)); // calha do teto, que arredonda a quina
  }
  inside(k, { F0: .84, B0: -.75, y0, W0: .56, rows: [[-.2, .2], [-.74, .12]] });
  wipers(k, .87, 1.035);
  for (const s of [1, -1]) {
    k.add("paint", fender(1.2, .33, s * .66, .4, .115, 1.35, -.12, Math.PI + .3)); k.add("paint", fender(-1.2, .33, s * .66, .4, .125, 1.3, -.3, Math.PI + .12));
    k.add("paint", box(0, .65, s * .6365, 1.56, .64, .014)); // portas
    k.add("trim", box(0, .3, s * .73, 1.72, .045, .24), DARK); k.add("chrome", box(0, .315, s * .853, 1.6, .02, .012));
    k.add("chrome", box(.1, .955, s * .654, 1.4, .014, .012)); // friso da cintura
    k.add("seam", box(.74, .67, s * .65, .012, .6, .006)); k.add("seam", box(-.24, .67, s * .65, .012, .6, .006));
    k.add("chrome", box(-.12, .87, s * .655, .13, .024, .03));
    // Faróis redondos na ponta dos para-lamas; lanternas ovais atrás.
    k.add("paint", new THREE.SphereGeometry(.125, 16, 12).scale(1.5, 1, 1).translate(1.4, .68, s * .64)); k.add("paint", disc(1.54, .68, s * .64, .1, .13)); roundLamp(k, 1.61, .68, s * .64, .088);
    k.add("trim", new THREE.SphereGeometry(.035, 8, 6).scale(1.6, 1, 1).translate(1.28, .87, s * .67), AMBER);
    k.add("chrome", new THREE.SphereGeometry(.09, 12, 10).scale(1, 1.3, .9).translate(-1.58, .67, s * .66)); k.add("tails", new THREE.SphereGeometry(.082, 12, 10).scale(1, 1.3, .9).translate(-1.61, .68, s * .66));
    k.add("back", new THREE.SphereGeometry(.05, 10, 8).scale(1, .7, 1).translate(-1.655, .605, s * .66));
    k.add("trim", box(.74, 1.08, s * .7, .02, .02, .16), DARK); k.add("chrome", new THREE.SphereGeometry(.07, 12, 8).scale(.4, 1, 1).translate(.74, 1.1, s * .81));
    k.add("glass", new THREE.CircleGeometry(.058, 14).rotateY(-Math.PI / 2 - s * .18).translate(.71, 1.1, s * .81));
    for (const x of [1.93, -1.93]) { // garras do para-choque
      k.add("chrome", new THREE.CapsuleGeometry(.03, .16, 4, 8).translate(x + Math.sign(x) * .02, .46, s * .34)); k.add("trim", box(x - Math.sign(x) * .12, .42, s * .34, .26, .05, .04), DARK);
    }
    pipe(k, -1.88, .3, s * .2);
  }
  for (const x of [1, -1]) k.add("chrome", tube([[x * 1.72, .44, -.82], [x * 1.88, .44, -.7], [x * 1.94, .44, -.4], [x * 1.95, .44, 0], [x * 1.94, .44, .4], [x * 1.88, .44, .7], [x * 1.72, .44, .82]], .038, 40));
  k.add("chrome", tube([[1.735, .79, 0], [1.6, .89, 0], [1.27, .987, 0], [1, 1.02, 0]], .009)); k.add("chrome", disc(1.735, .8, 0, .04, .03));
  for (let i = -4; i <= 4; i++) k.add("trim", new THREE.BoxGeometry(.14, .012, .024).rotateZ(.64).translate(-1.335, .985, i * .06), DARK); // respiros do motor
  k.add("tails", box(-1.03, 1.175, 0, .03, .02, .16));
  return { axles: [1.2, -1.2], track: .67, r: .33, tyre: .85, hub: true, long: 1.98, high: 1.53, reach: 1.06, plates: [[1.985, .4], [-1.8, .6]], head: [1.66, .68, .64], stop: [-1.72, .68, .66] };
}

function strip(line, wide) { // superfície curva atravessada, de normais suaves
  const p = [], n = [], q = [], N = line.map((_, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[1] - a[1]) / d, (a[0] - b[0]) / d]; // a linha anda da frente para trás: a normal aponta para fora
  });
  line.forEach(([x, y], i) => { for (const s of [-1, 1]) { p.push(x, y, s * wide(x, y)); n.push(...N[i], 0); } if (i) { const a = i * 2 - 2; q.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } });
  const g = new THREE.BufferGeometry(); g.setIndex(q);
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
  return g;
}

function bugue(k) {
  // Banheira de fibra, sem portas nem teto.
  k.add("paint", smooth(slab(profile(-1.36, 1.42, .3, [[-1.08, .34, .44], [1.1, .34, .42]],
    [[1.54, .42], [1.58, .54], [1.5, .68], [1.3, .78], [1, .86], [.62, .9], [.5, .86], [.4, .62], [.25, .54], [-.72, .54], [-.88, .62], [-.98, .82], [-1.1, .87], [-1.38, .85], [-1.46, .74], [-1.46, .5]]), .5,
  { bevelSize: .06, bevelOffset: -.06, bevelThickness: .1, bevelSegments: 5 })));
  k.add("trim", box(0, .4, 0, 2.7, .22, .9), DARK); k.add("trim", box(-.25, .55, 0, 1.02, .012, 1.02), 0x1b1d20);
  // Para-brisa em pé, com moldura preta.
  put(k, face([V(.6, .88, -.56), V(.6, .88, .56), V(.4, 1.34, .53), V(.4, 1.34, -.53)], [[[.035, .06], [.965, .06], [.965, .94], [.035, .94]]], .08), "trim", DARK);
  k.add("trim", tube([[.6, .86, -.57], [.4, 1.33, -.54], [.39, 1.355, -.5], [.39, 1.355, .5], [.4, 1.33, .54], [.6, .86, .57]], .018, 50), DARK);
  k.add("trim", box(.42, .8, 0, .12, .12, 1.04), 0x1d2024);
  k.add("trim", new THREE.TorusGeometry(.17, .016, 6, 18).rotateY(Math.PI / 2).rotateZ(-.45).translate(.24, .9, -.27), 0x0c0d0f);
  k.add("trim", new THREE.CylinderGeometry(.014, .014, .22, 6).rotateZ(Math.PI / 2 - .45).translate(.33, .85, -.27), DARK);
  for (const s of [-.27, .27]) { // bancos em concha
    k.add("trim", box(-.08, .62, s, .46, .13, .42), 0x2b2f35); k.add("trim", new THREE.BoxGeometry(.12, .56, .42).rotateZ(.2).translate(-.36, .88, s), 0x2b2f35);
    k.add("trim", new THREE.BoxGeometry(.09, .15, .24).rotateZ(.2).translate(-.43, 1.2, s), 0x2b2f35);
  }
  k.add("trim", box(-.72, .7, 0, .24, .12, .96), 0x2b2f35); k.add("trim", new THREE.BoxGeometry(.09, .3, .96).rotateZ(.15).translate(-.88, .88, 0), 0x2b2f35);
  // Santantônio com duas escoras.
  k.add("chrome", tube([[-.56, .56, -.53], [-.58, 1.2, -.53], [-.58, 1.37, -.42], [-.58, 1.4, -.2], [-.58, 1.4, .2], [-.58, 1.37, .42], [-.58, 1.2, .53], [-.56, .56, .53]], .028, 60));
  // Motor à mostra, com escapamento duplo.
  k.add("trim", box(-1.6, .56, 0, .26, .3, .46), 0x3a3e43); k.add("chrome", new THREE.CylinderGeometry(.12, .12, .1, 18).rotateZ(Math.PI / 2).translate(-1.76, .6, 0));
  k.add("trim", new THREE.CylinderGeometry(.09, .1, .1, 14).translate(-1.6, .78, 0), DARK);
  for (const s of [1, -1]) {
    k.add("paint", fender(1.1, .34, s * .68, .4, .085, 1.9, -.05, Math.PI - .1)); k.add("paint", fender(-1.08, .34, s * .7, .42, .09, 2.1, .1, Math.PI + .02));
    k.add("chrome", tube([[-.58, 1.3, s * .47], [-.95, 1.08, s * .48], [-1.22, .84, s * .46]], .02));
    k.add("chrome", tube([[-1.5, .5, s * .24], [-1.66, .42, s * .34], [-1.84, .46, s * .38], [-1.96, .52, s * .38]], .032));
    k.add("chrome", tube([[.66, .4, s * .62], [.4, .36, s * .72], [-.4, .36, s * .72], [-.62, .4, s * .62]], .03)); // estribo em tubo
    // Faróis redondos sobre o capô.
    k.add("chrome", new THREE.SphereGeometry(.11, 16, 12).scale(1.1, 1, 1).translate(1.36, .86, s * .37)); roundLamp(k, 1.478, .86, s * .37, .085);
    k.add("trim", box(1.36, .76, s * .37, .05, .1, .05), DARK);
    k.add("trim", new THREE.SphereGeometry(.035, 8, 6).translate(1.42, .69, s * .66), AMBER);
    k.add("tails", disc(-1.485, .72, s * .4, .06, .06)); k.add("back", disc(-1.48, .59, s * .4, .038, .05)); k.add("chrome", ring(-1.512, .72, s * .4, .064, .009));
    k.add("trim", box(.55, 1.02, s * .6, .02, .02, .12), DARK); k.add("trim", new THREE.SphereGeometry(.07, 10, 8).scale(.5, .8, 1.1).translate(.55, 1.04, s * .7), DARK);
    k.add("glass", new THREE.PlaneGeometry(.12, .08).rotateY(-Math.PI / 2 - s * .18).translate(.51, 1.04, s * .7));
  }
  k.add("chrome", tube([[1.5, .5, -.5], [1.68, .5, -.42], [1.71, .5, 0], [1.68, .5, .42], [1.5, .5, .5]], .028)); k.add("chrome", tube([[1.5, .38, -.4], [1.69, .4, -.3], [1.71, .4, 0], [1.69, .4, .3], [1.5, .38, .4]], .02));
  return { axles: [1.1, -1.08], track: .7, r: .34, tyre: 1.45, long: 1.98, high: 1.43, reach: .98, plates: [[1.745, .47], [-1.83, .6]], head: [1.52, .86, .37], stop: [-1.58, .72, .4] };
}

export const MODELS = { hatch: ["Hatch", hatch], seda: ["Sedã", seda], suv: ["SUV", suv], picape: ["Picape", picape], besouro: ["Besouro", besouro], bugue: ["Bugue", bugue] };

export const COLORS = [
  ["Laranja", "#e4552d"], ["Vermelho", "#b3141c"], ["Vinho", "#5a1220"], ["Amarelo", "#f2b61c"], ["Verde", "#1f6b45"], ["Turquesa", "#2a9d9a"],
  ["Azul", "#1b4fa3"], ["Azul-claro", "#8fb9d6"], ["Areia", "#cdb98f"], ["Branco", "#f1f1ec"], ["Prata", "#a9aeb3"], ["Preto", "#17191c"],
];
