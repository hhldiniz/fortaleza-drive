// Vias fora do chão: viadutos, rampas em aterro, trincheiras e túneis.
import { H } from "./relief.js";
import { Buf, lin } from "./util.js";

export const EMBANK = 0, BRIDGE = 1, CUT = 2, TUNNEL = 3; // iguais a tools/relevo.py
const ROOM = 5.3, CURB = .9, THICK = .3, SLAB = 1.1; // vão do túnel, mureta, espessura e laje, em metros
const CONCRETE = lin(0xb4b0a6), WALL = lin(0xa09c93), UNDER = lin(0x8f8c85), LAMP = [255, 250, 225];
const dark = (c, k) => c.map((v) => v * k);

export class Solid { // malha de quadriláteros com normal pela ordem dos pontos
  constructor() { this.p = new Buf(Float32Array); this.n = new Buf(Int8Array); this.c = new Buf(Uint8Array); }
  tri(a, b, c, col) { // pontos [leste, norte, altura]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    if (l < 1e-6) return;
    for (const q of [a, b, c]) { this.p.push(q[0], q[2], -q[1]); this.n.push(x / l * 127, z / l * 127, -y / l * 127); this.c.push(col[0], col[1], col[2]); }
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
}

export function unpackDeck([p, z, f, ends = []]) { // ends: em cada ponta, para onde segue a via elevada vizinha e a meia largura dela
  const pts = [], zs = [];
  let x = 0, y = 0, h = 0;
  for (let i = 0; i < z.length; i++) { x += p[i * 2]; y += p[i * 2 + 1]; h += z[i]; pts.push({ x: x / 10, y: y / 10 }); zs.push(h / 100); }
  return { p: pts, z: zs, f, ends: ends.map((d) => d && { x: d[0] / 10, y: d[1] / 10, e: d[2] / 10 }) };
}

export function sides(pts, ends = []) { // para cada ponto, vetor lateral que mantém a largura nas curvas; com ends, também de uma via à outra
  const next = (p, d) => d ? { x: p.x + d.x, y: p.y + d.y } : p;
  return pts.map((p, i) => {
    const a = i ? pts[i - 1] : next(p, ends[0]), b = i + 1 < pts.length ? pts[i + 1] : next(p, ends[1]);
    let ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y;
    const ul = Math.hypot(ux, uy), vl = Math.hypot(vx, vy);
    if (ul) { ux /= ul; uy /= ul; } else { ux = vx / vl; uy = vy / vl; }
    if (vl) { vx /= vl; vy /= vl; } else { vx = ux; vy = uy; }
    let nx = -(uy + vy), ny = ux + vx;
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    const k = 1 / Math.max(.5, nx * -uy + ny * ux);
    return { x: nx * k, y: ny * k };
  });
}

// Desenha a via em out.deck (à luz do dia) e out.pit (abaixo do chão), marca em out.hole o
// buraco no terreno e registra em rail(ax, ay, bx, by, lo, hi) o que segura um carro na altura lo..hi.
export function buildDeck(d, w, walk, road, side, out, rail, ox, oy) {
  const S = sides(d.p, d.ends), h = w / 2, e = h + walk, ground = (x, y) => H(x + ox, y + oy);
  const at = (i, o, z) => [d.p[i].x + S[i].x * o, d.p[i].y + S[i].y * o, z];
  for (let i = 0; i + 1 < d.p.length; i++) {
    const j = i + 1, type = d.f[i] & 3, za = d.z[i], zb = d.z[j], pit = type >= CUT, m = pit ? out.pit : out.deck, k = type === TUNNEL ? .55 : 1;
    const strip = (o0, o1, dz, col, M = m) => M.quad(at(i, o0, za + dz), at(i, o1, za + dz), at(j, o1, zb + dz), at(j, o0, zb + dz), col);
    if (pit) { // forro sob a pista: fecha a fresta entre pistas vizinhas e entre trechos
      const l = Math.hypot(d.p[j].x - d.p[i].x, d.p[j].y - d.p[i].y) || 1, ux = (d.p[j].x - d.p[i].x) / l * .6, uy = (d.p[j].y - d.p[i].y) / l * .6;
      const o0 = d.f[i] & 4 ? e : e + 1.5, o1 = d.f[i] & 8 ? -e : -e - 1.5, end = (q, o, z, s) => { const v = at(q, o, z - .06); return [v[0] + ux * s, v[1] + uy * s, v[2]]; };
      m.quad(end(i, o0, za, -1), end(i, o1, za, -1), end(j, o1, zb, 1), end(j, o0, zb, 1), dark(side, k * .9));
    }
    if (!pit) for (const [q, z, to] of [[i, za, !i && d.ends[0]], [j, zb, j + 1 === d.p.length && d.ends[1]]]) if (to) {
      // tira sob a emenda com a via vizinha: as larguras diferem, e por entre os vértices escaparia um ponto ou outro do fundo
      const l = Math.hypot(d.p[j].x - d.p[i].x, d.p[j].y - d.p[i].y) || 1, ux = (d.p[j].x - d.p[i].x) / l * .3, uy = (d.p[j].y - d.p[i].y) / l * .3, E = Math.min(e, to.e), B = Math.min(h, E);
      const end = (o, t) => { const v = at(q, o, z - .04); return [v[0] + ux * t, v[1] + uy * t, v[2]]; };
      for (const [o0, o1, col] of [[B, -B, road], [E, B, side], [-B, -E, side]]) m.quad(end(o0, -1), end(o1, -1), end(o1, 1), end(o0, 1), col);
    }
    strip(h, -h, 0, dark(road, k));
    if (walk) { strip(e, h, 0, dark(side, k)); strip(-h, -e, 0, dark(side, k)); }
    if (type === BRIDGE) strip(-e - THICK, e + THICK, -SLAB, UNDER);
    if (type === TUNNEL) {
      strip(-e, e, ROOM, dark(CONCRETE, .5));
      const mid = (t, o) => { const a = at(i, o, za + ROOM - .05), b = at(j, o, zb + ROOM - .05); return a.map((v, q) => v + (b[q] - v) * t); };
      for (const o of [-h * .5, h * .5]) m.quad(mid(.35, o - .25), mid(.35, o + .25), mid(.65, o + .25), mid(.65, o - .25), LAMP);
      for (const [q, near, open] of [[i, d.f[i - 1], d.f[i] & 16], [j, d.f[j], d.f[i] & 32]]) { // boca do túnel: testa de concreto e mureta por cima
        if (near !== undefined && (near & 3) === TUNNEL) continue;
        const a = at(q, e, 0), b = at(q, -e, 0), ga = ground(a[0], a[1]), gb = ground(b[0], b[1]), top = d.z[q] + ROOM;
        if (Math.min(ga, gb) < top) continue;
        m.quad([a[0], a[1], top], [b[0], b[1], top], [b[0], b[1], gb], [a[0], a[1], ga], CONCRETE);
        if (open) continue; // uma rua passa rente à boca
        out.deck.quad([a[0], a[1], ga - .3], [b[0], b[1], gb - .3], [b[0], b[1], gb + CURB], [a[0], a[1], ga + CURB], CONCRETE);
        rail(a[0], a[1], b[0], b[1], Math.min(ga, gb) - 1.5, Math.max(ga, gb) + 1.5);
      }
    }
    for (const [sg, bit] of [[1, 4], [-1, 8]]) {
      const guard = d.f[i] & bit, a = at(i, sg * e, 0), b = at(j, sg * e, 0), ga = ground(a[0], a[1]), gb = ground(b[0], b[1]);
      const wall = (M, o, a0, b0, a1, b1, col) => { // face vertical ao longo do trecho, na distância o do eixo
        const p = at(i, sg * o, a0), q = at(j, sg * o, b0), r = at(j, sg * o, b1), s = at(i, sg * o, a1);
        M.quad(p, q, r, s, col);
      };
      const parapet = (a0, b0, a1, b1) => { // mureta: dentro, topo e fora; a1/b1 = pé do lado de fora
        wall(out.deck, e, a0, b0, a0 + CURB, b0 + CURB, CONCRETE);
        out.deck.quad(at(i, sg * e, a0 + CURB), at(j, sg * e, b0 + CURB), at(j, sg * (e + THICK), b0 + CURB), at(i, sg * (e + THICK), a0 + CURB), CONCRETE);
        wall(out.deck, e + THICK, a1, b1, a0 + CURB, b0 + CURB, CONCRETE);
      };
      const lo = Math.min(za, zb), hi = Math.max(za, zb);
      if (type === BRIDGE || type === EMBANK) {
        const fa = type === BRIDGE ? za - SLAB : Math.min(ga, za) - .6, fb = type === BRIDGE ? zb - SLAB : Math.min(gb, zb) - .6;
        if (guard) {
          parapet(za, zb, fa, fb);
          rail(a[0], a[1], b[0], b[1], type === EMBANK || lo - Math.max(ga, gb) < 3.6 ? -1e4 : lo - 1.3, hi + 1.5);
        } else wall(out.deck, e, fa, fb, za, zb, WALL);
      } else if (type === CUT) {
        if (guard || ga - za < .8) wall(m, e, za, zb, Math.max(ga, za), Math.max(gb, zb), WALL);
        if (guard) { parapet(ga - .05, gb - .05, ga - .3, gb - .3); rail(a[0], a[1], b[0], b[1], -1e4, Math.max(ga, gb) + 1.5); }
      } else if (guard) {
        wall(m, e, za, zb, za + ROOM, zb + ROOM, dark(WALL, .6));
        rail(a[0], a[1], b[0], b[1], lo - 1, hi + 2);
      }
    }
    if (type === CUT) out.hole.quad(xy(at(i, e, 0)), xy(at(i, -e, 0)), xy(at(j, -e, 0)), xy(at(j, e, 0)), WALL);
  }
}
const xy = ([x, y]) => ({ x, y });

export function onDeck(d, x, y) { // altura da via no ponto e tipo do trecho
  let best = Infinity, z = 0, type = 0;
  for (let i = 0; i + 1 < d.p.length; i++) {
    const a = d.p[i], b = d.p[i + 1], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0, q = Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
    if (q < best) { best = q; z = d.z[i] + (d.z[i + 1] - d.z[i]) * t; type = d.f[i] & 3; }
  }
  return { z, type };
}
