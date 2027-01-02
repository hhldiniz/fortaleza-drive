// Trânsito simulado em volta do jogador. Os carros andam pela rede de ruas (rede.js), nas faixas da via, e obedecem
// ao que está na rua: semáforo, PARE, dê a preferência, conversão proibida, mão, velocidade e lombada.
// Peça = faixa de um arco ou ligação entre duas faixas num cruzamento. O caminho de um carro é uma lista de peças.
import { ISLAND, ONE, ROUND, bend, head, open, prioOf, shape, tail, wrap } from "./rede.js";
import { BUMP, SIGNAL, STOP, YIELD } from "./street.js";
import { eachSeg, onSeg } from "./util.js";
import { heightOf, roadOf } from "./world.js";

const LANE = 3.2, TURN = .6, FAR = 270, AHEAD = 110, BRAKE = 1.7; // metros, radianos, m/s²
const SHARE = [0, 0, .35, 1, 1.5, 2.2, 2.4]; // movimento por prioridade da via (estimado)
const RUSH = [.3, .25, .2, .2, .25, .4, .75, 1, 1, .9, .85, .9, .95, .9, .85, .85, .95, 1, 1, .95, .8, .65, .5, .4]; // e por hora (estimado)
const GREEN = 2, YELLOW = 1, RED = 0;

// O mesmo ciclo das lentes em street.js: 44 s, verde 18, amarelo 3.
const cycle = ({ x, y, phase }, t) => (((t + phase * 22 - (x + y) / 14) % 44) + 44) % 44;
export const light = (q, t) => { const s = cycle(q, t); return s < 18 ? GREEN : s < 21 ? YELLOW : RED; };

function measure(o) { // comprimentos acumulados e limites de velocidade nas curvas
  const p = o.pts, n = p.length / 2; o.cum = [0]; o.caps = [];
  for (let i = 1; i < n; i++) o.cum.push(o.cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]));
  o.len = Math.max(.01, o.cum[n - 1]); o.cars = [];
  for (let i = 1; i < n - 1; i++) {
    const t = Math.abs(wrap(Math.atan2(p[i * 2 + 3] - p[i * 2 + 1], p[i * 2 + 2] - p[i * 2]) - Math.atan2(p[i * 2 + 1] - p[i * 2 - 1], p[i * 2] - p[i * 2 - 2])));
    const reach = o.link ? (o.cum[i + 1] - o.cum[i - 1]) / 2 : Math.min(9, o.cum[i], o.len - o.cum[i]) + 2;
    if (t > .03) o.caps.push([o.cum[i], Math.max(2.8, Math.sqrt(2.6 * reach / t))]);
  }
  return o;
}

function spot(o, s, out) { // ponto na distância s da peça
  const c = o.cum, p = o.pts; let i = 1; while (i < c.length - 1 && c[i] < s) i++;
  const t = (s - c[i - 1]) / (c[i] - c[i - 1] || 1), j = i * 2;
  out.x = p[j - 2] + (p[j] - p[j - 2]) * t; out.y = p[j - 1] + (p[j + 1] - p[j - 1]) * t; out.z = o.z[i - 1] + (o.z[i] - o.z[i - 1]) * t;
  return out;
}

function aside(p, z, from, to, off) { // pedaço da linha, deslocado off metros para a direita
  const q = [], h = []; let s = 0;
  for (let i = 2; i < p.length; i += 2) {
    const d = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]), a = Math.max(0, (from - s) / d), b = Math.min(1, (to - s) / d), k = i / 2;
    if (d > .01 && b > a) for (const t of q.length ? [b] : [a, b]) { q.push([p[i - 2] + (p[i] - p[i - 2]) * t, p[i - 1] + (p[i + 1] - p[i - 1]) * t]); h.push(z[k - 1] + (z[k] - z[k - 1]) * t); }
    s += d;
  }
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 2.5; // ponta curta demais viraria para trás ao ser deslocada
  while (q.length > 2 && near(q[q.length - 1], q[q.length - 2])) { q.splice(-2, 1); h.splice(-2, 1); }
  while (q.length > 2 && near(q[0], q[1])) { q.splice(1, 1); h.splice(1, 1); }
  const pts = [];
  q.forEach(([x, y], i) => {
    const a = q[Math.max(0, i - 1)], b = q[i], c = q[Math.min(q.length - 1, i + 1)], dir = (m, n) => Math.atan2(n[1] - m[1], n[0] - m[0]);
    const g = i ? dir(a, b) : dir(b, c), e = i < q.length - 1 ? dir(b, c) : g, half = wrap(e - g) / 2, t = g + half, r = off / Math.max(.5, Math.cos(half));
    pts.push(x + Math.sin(t) * r, y - Math.cos(t) * r);
  });
  return { pts, z: h };
}

const A = {}, B = {};

export class Traffic {
  // env: net() dá a rede; world, H; player() dá o jogador; hour() a hora; fleet a frota; cap o máximo de carros.
  constructor(env) { Object.assign(this, env, { on: false, cars: [], roads: new Map(), ways: new Map(), held: new Map(), coming: new Map(), clock: 0, next: 0, id: 0, links: 0, pair: new Map(), rand: env.rand || Math.random }); }

  toggle(on) { this.on = on; if (!on) this.clear(); }
  clear() { this.cars = []; this.held.clear(); for (const w of this.ways.values()) if (w.lanes) for (const l of w.lanes) { l.cars.length = 0; for (const k of l.out.values()) k.cars.length = 0; } this.fresh = true; }

  // ---------------------------------------------------------------- vias

  road(e) { // largura e altura do trecho, tiradas dos blocos já carregados
    const old = this.roads.get(e); if (old && (old.pts || this.clock < old.again)) return old.pts ? old : null;
    const net = this.net(), pts = shape(net, e * 2), prio = prioOf(net, e), one = net.flag[e] & ONE, z = [NaN], fail = (again) => { this.roads.set(e, { again }); return null; };
    if (prio < 2 || net.flag[e] & ISLAND) return fail(Infinity);
    let w = 0;
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1], l = Math.hypot(bx - ax, by - ay) || 1e-9, mx = (ax + bx) / 2, my = (ay + by) / 2;
      let best = 1.3, h = null;
      this.world.streets(mx, my, 2, (s) => {
        const r = roadOf(s), d = onSeg(mx, my, s).d, L = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1;
        if (!r.prio || d >= best || l > .5 && Math.abs(((s.bx - s.ax) * (bx - ax) + (s.by - s.ay) * (by - ay)) / (l * L)) < .94) return;
        best = d; w = Math.max(w, r.w); h = [heightOf(s, ax, ay), heightOf(s, bx, by)];
      });
      if (!h) return fail(this.clock + 3);
      if (i === 2) z[0] = h[0];
      z.push(h[1]);
    }
    if (w < (one ? 2.8 : 5.2)) return fail(Infinity); // dois carros não se cruzam ali
    const total = Math.max(1, Math.round((w - .6) / LANE)), n = one ? prio < 3 ? 1 : total : Math.max(1, total >> 1), r = { pts, z, w, one, prio, n };
    this.roads.set(e, r); return r;
  }

  recess(v, e, h, w) { // quanto a via se recolhe antes do cruzamento, até sair de cima das outras
    const net = this.net(); let m = 0;
    for (let i = net.start[v]; i < net.start[v + 1]; i++) {
      const o = net.out[i], p = prioOf(net, o >> 1), n = Math.abs(Math.sin(net.turn[o * 2] - h)), side = Math.max(0, Math.cos(net.turn[o * 2] - h));
      if (o >> 1 !== e && p && (n > .45 || side)) m = Math.max(m, Math.min(55, ((this.road(o >> 1)?.w ?? (p < 2 ? 4 : 7)) + side * w) / 2 / Math.max(.05, n) + 1));
    }
    return m || 4;
  }

  rules(k, r, p) { // semáforos, placas e lombadas à direita do arco: [{ kind, s, x, y, phase }]
    const out = [], x0 = Math.min(...p.filter((_, i) => !(i % 2))) - 9, x1 = Math.max(...p.filter((_, i) => !(i % 2))) + 9, y0 = Math.min(...p.filter((_, i) => i % 2)) - 9, y1 = Math.max(...p.filter((_, i) => i % 2)) + 9, S = this.world.size;
    for (const t of this.world.tiles.values()) {
      if (t.ox > x1 || t.ox + S < x0 || t.oy > y1 || t.oy + S < y0) continue;
      for (const [kind, x, y, a, extra] of t.rules) {
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        let s = 0, best = null;
        for (let i = 2; i < p.length; i += 2) {
          const q = { ax: p[i - 2], ay: p[i - 1], bx: p[i], by: p[i + 1] }, n = onSeg(x, y, q), l = Math.hypot(q.bx - q.ax, q.by - q.ay) || 1e-9;
          const right = ((x - q.ax) * (q.by - q.ay) - (y - q.ay) * (q.bx - q.ax)) / l;
          if (right > r.w / 2 - .6 && n.d < r.w / 2 + 2.2 && Math.cos(Math.atan2(q.by - q.ay, q.bx - q.ax) - a) > .8 && (!best || n.d < best.d)) best = { d: n.d, s: s + Math.hypot(n.x - q.ax, n.y - q.ay) };
          s += l;
        }
        if (best) out.push({ kind, s: best.s + (kind === SIGNAL ? -1.2 : kind === BUMP ? 2 : .5), x, y, phase: extra & 1 });
      }
    }
    return out.sort((a, b) => a.s - b.s);
  }

  way(k) { // as faixas de um arco, da direita para a esquerda
    const old = this.ways.get(k); if (old && (old.lanes || this.clock < old.again)) return old.lanes ? old : null;
    const net = this.net(), e = k >> 1, r = open(net, k) ? this.road(e) : null;
    if (!r) { this.ways.set(k, { again: this.clock + 3 }); return null; }
    const p = shape(net, k), z = k & 1 ? r.z.slice().reverse() : r.z, total = net.len[e];
    let a = this.recess(tail(net, k), e, net.turn[k * 2], r.w), b = this.recess(head(net, k), e, net.turn[k * 2 + 1] + Math.PI, r.w);
    const fit = Math.min(1, total * .8 / (a + b)); a *= fit; b *= fit;
    const rules = this.rules(k, r, p), w = { k, e, prio: r.prio, round: net.flag[e] & ROUND, n: r.n, limit: net.speed[e] / 3.6, name: net.name[e], signals: [], sig: null, halt: null, lanes: [] };
    for (const q of rules) {
      const back = Math.max(0, total - b - q.s); // até o fim da faixa, que nas curvas muda de uma para outra
      if (q.kind === SIGNAL) w.signals.push({ ...q, back });
      else if (q.kind !== BUMP && total - q.s < 22) w.halt = { ...q, back };
    }
    w.sig = w.signals.find((q) => q.back + b < 38) || null;
    if (!w.sig && total < 30) for (let j = 0, v = tail(net, k); j < 1; j++) { // pista curta no meio do cruzamento: vale o semáforo de antes
      for (let i = net.start[v]; i < net.start[v + 1]; i++) {
        const o = net.out[i] ^ 1; if (o >> 1 === e || !open(net, o) || Math.abs(bend(net, o, k)) > .5) continue;
        const s = this.road(o >> 1), q = s && this.rules(o, s, shape(net, o)).find((u) => u.kind === SIGNAL && net.len[o >> 1] - u.s < 30);
        if (q) w.sig = q;
      }
    }
    if (w.sig) w.halt = null;
    const wide = (r.one ? r.w : r.w / 2) / r.n;
    for (let i = 0; i < r.n; i++) {
      const off = r.w / 2 - wide * (i + .5), l = measure({ ...aside(p, z, a, total - b, off), w, i, off, out: new Map() });
      for (const q of rules) if (q.kind === BUMP) l.caps.push([Math.max(0, q.s - a), 6]);
      w.lanes.push(l);
    }
    this.ways.set(k, w); return w;
  }

  link(a, b) { // curva de uma faixa a outra, dentro do cruzamento
    const old = a.out.get(b); if (old) return old;
    const p = a.pts, q = b.pts, n = p.length, t0 = Math.atan2(p[n - 1] - p[n - 3], p[n - 2] - p[n - 4]), t1 = Math.atan2(q[3] - q[1], q[2] - q[0]);
    const x0 = p[n - 2], y0 = p[n - 1], x3 = q[0], y3 = q[1], d = Math.hypot(x3 - x0, y3 - y0), turn = wrap(t1 - t0), g = Math.abs(turn) > 2.5 ? Math.max(5, d) : d * (.34 + .05 * Math.abs(turn));
    const x1 = x0 + Math.cos(t0) * g, y1 = y0 + Math.sin(t0) * g, x2 = x3 - Math.cos(t1) * g, y2 = y3 - Math.sin(t1) * g, pts = [], z = [], N = 12;
    let za = a.z[a.z.length - 1], zb = b.z[0]; const flat = za !== za && zb !== zb;
    if (za !== za) za = this.H(x0, y0); if (zb !== zb) zb = this.H(x3, y3);
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t, c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t;
      pts.push(c0 * x0 + c1 * x1 + c2 * x2 + c3 * x3, c0 * y0 + c1 * y1 + c2 * y2 + c3 * y3); z.push(flat ? NaN : za + (zb - za) * t);
    }
    const l = measure({ link: true, id: ++this.links, pts, z, v: head(this.net(), a.w.k), from: a, to: b, turn });
    a.out.set(b, l); return l;
  }

  clash(a, b) { // dois caminhos do cruzamento se cortam ou se encostam?
    if (a.from === b.from) return false;
    if (a.to === b.to) return true;
    const key = a.id < b.id ? a.id * 1e6 + b.id : b.id * 1e6 + a.id, old = this.pair.get(key); if (old !== undefined) return old;
    let hit = false;
    for (let i = 0; i < a.pts.length && !hit; i += 2) for (let j = 2; j < b.pts.length; j += 2)
      if (onSeg(a.pts[i], a.pts[i + 1], { ax: b.pts[j - 2], ay: b.pts[j - 1], bx: b.pts[j], by: b.pts[j + 1] }).d < 2.5) { hit = true; break; }
    this.pair.set(key, hit); return hit;
  }

  // ---------------------------------------------------------------- caminho

  choose(c, lane) { // próxima ligação, pela faixa em que se está: da direita se vira à direita, da esquerda à esquerda
    const net = this.net(), { k, n } = lane.w, v = head(net, k), all = [];
    for (let i = net.start[v]; i < net.start[v + 1]; i++) {
      const o = net.out[i]; if (o === (k ^ 1) || !open(net, o) || this.bans.has(k * 262144 + o)) continue;
      const w = this.way(o); if (!w || w.prio < c.kind.min) continue;
      const t = bend(net, k, o), fits = Math.abs(t) < TURN || (t < 0 ? lane.i === 0 : lane.i === n - 1);
      all.push({ w, t, fits, score: (Math.abs(t) < TURN ? 3 : Math.abs(t) > 2.5 ? .05 : 1) * SHARE[w.prio] * (w.name && w.name === lane.w.name ? 2 : 1) });
    }
    let list = all.filter((o) => o.fits); if (!list.length) list = all;
    if (!list.length) { // beco: meia-volta, se a rua comporta
      const w = this.road(k >> 1).w >= 7 && !this.bans.has(k * 262144 + (k ^ 1)) && this.way(k ^ 1);
      return w ? this.link(lane, w.lanes[w.n - 1]) : null;
    }
    let pick = this.rand() * list.reduce((s, o) => s + o.score, 0), o = list[0];
    for (o of list) if ((pick -= o.score) <= 0) break;
    const m = o.w.n, L = o.w.lanes; let i;
    if (Math.abs(o.t) < TURN) { // em frente: a faixa que continua a minha
      const p = lane.pts, e = p.length, far = ({ pts: q }) => { const h = Math.atan2(q[3] - q[1], q[2] - q[0]); return Math.abs((q[0] - p[e - 2]) * Math.sin(h) - (q[1] - p[e - 1]) * Math.cos(h)); };
      i = m === n ? lane.i : L.reduce((b, l, q) => far(l) < far(L[b]) ? q : b, 0);
    } else i = o.t < 0 ? Math.min(lane.i, m - 1) : Math.max(0, m - n + lane.i);
    return this.link(lane, L[i]);
  }

  plan(c) { // mantém o caminho decidido por uns 110 m
    let far = -c.s; for (let i = c.i; i < c.path.length; i++) far += c.path[i].len;
    while (far < AHEAD) { const l = this.choose(c, c.path[c.path.length - 1]); if (!l) break; c.path.push(l, l.to); far += l.len + l.to.len; }
  }

  // ---------------------------------------------------------------- preferência

  rank({ from: { w }, to, turn }, t) { // quem passa primeiro; maior = preferência
    const r = w.sig ? light(w.sig, t) === GREEN ? 50 : 49 : w.round ? 40 : to.w.round ? 1 : w.halt ? w.halt.kind === STOP ? 2 : 3 : 10 + w.prio;
    return r - (Math.abs(turn) > 2.5 ? .8 : turn > TURN ? .5 : turn < -TURN ? .3 : 0);
  }

  before(o, c, l, clear, t) { // o outro passa antes de mim?
    const d = this.rank(o.link, t) - this.rank(l, t);
    if (d < -.05 || o.c.v < .5 && o.c.wait > 1.5) return false;
    if (d < .05) { // iguais: preferência de quem vem pela direita
      const a = l.from.w.k, b = o.link.from.w.k, n = this.net(), side = Math.sin(n.turn[b * 2 + 1] - n.turn[a * 2 + 1]);
      if (side < -.3 || side <= .3 && o.c.id > c.id) return false;
    }
    if (c.wait > 8 && o.c.v < 1.5 || c.wait > 25 && o.d > 10 + o.c.v * 1.5) return false; // esperou demais: entra na primeira brecha
    return o.d / Math.max(o.c.v, 2.5) < clear + .7;
  }

  ask(c, i, dist, t) { // pede para entrar no cruzamento; só entra se dá para sair dele
    const need = []; let last;
    for (let q = i; q < c.path.length; q += 2) { need.push(c.path[q]); last = c.path[q + 1]; if (last.len >= c.len + 2 || need.length > 3) break; const s = last.w.signals[0]; if (s && light(s, t) !== GREEN) return false; }
    let room = Infinity, pace = 9;
    for (const o of last.cars) if (o !== c && o.s - o.len / 2 < room) { room = o.s - o.len / 2; pace = o.v; }
    for (const g of this.held.get(need[need.length - 1].v) || []) if (g.c !== c && g.link.to === last && g.c.path[g.c.i] !== last) room -= g.c.len + 2;
    if (room < c.len + 1.5 && pace < 3) return false;
    const me = this.me; // não entra no cruzamento se o jogador está parado no caminho
    if (Math.abs(me.v) < .5 && Math.abs(me.z - c.z) < 3 && Math.hypot(me.x - c.x, me.y - c.y) < 45 && this.ahead(c, me, c.len / 2, Math.max(0, dist) + need.reduce((s, l) => s + l.len, 0) + c.len, (c.wide + me.wide) / 2 + (me.foot ? .5 : .3)) !== null) { c.shut = true; return false; }
    const D = need.reduce((s, l) => s + l.len, 0) + c.len + Math.max(0, dist), clear = Math.max((Math.sqrt(c.v * c.v + 2.8 * D) - c.v) / 1.4, D / 9);
    for (const l of need) {
      for (const h of this.held.values()) { // vale também o cruzamento vizinho, quando as curvas se encostam
        if (Math.hypot(h[0].link.pts[0] - l.pts[0], h[0].link.pts[1] - l.pts[1]) > 45) continue;
        for (const g of h) if (g.c !== c && g.link !== l && g.link.from !== l.to && g.link.to !== l.from && this.clash(g.link, l)) return false;
      }
      for (const o of this.coming.get(l.v) || []) if (o.c !== c && o.link !== l && this.clash(o.link, l) && this.before(o, c, l, clear, t)) return false;
      if (c.wait < 20 && this.crossing(l, clear)) return false;
    }
    for (const l of need) if (!c.grants.has(l)) { c.grants.add(l); if (!this.held.has(l.v)) this.held.set(l.v, []); this.held.get(l.v).push({ c, link: l }); }
    return true;
  }

  crossing(l, clear) { // o jogador vai passar por ali?
    const p = this.me; if (p.foot || Math.abs(p.v) < 1.5 || Math.hypot(p.x - l.pts[0], p.y - l.pts[1]) > 90) return false;
    for (let t = 0; t < Math.min(3.5, clear + .7); t += .25) {
      const x = p.x + Math.cos(p.a) * p.v * t, y = p.y + Math.sin(p.a) * p.v * t;
      for (let i = 0; i < l.pts.length; i += 4) if (Math.hypot(l.pts[i] - x, l.pts[i + 1] - y) < 2.3) return true;
    }
    return false;
  }

  release(c, l) { c.grants.delete(l); const h = this.held.get(l.v), i = h ? h.findIndex((g) => g.c === c && g.link === l) : -1; if (i >= 0) h.splice(i, 1); if (h && !h.length) this.held.delete(l.v); }

  // ---------------------------------------------------------------- motorista

  at(c, d, out) { // ponto do caminho a d metros do centro do carro
    let i = c.i, s = c.s + d;
    while (s < 0 && i > 0) s += c.path[--i].len;
    while (s > c.path[i].len && i < c.path.length - 1) s -= c.path[i++].len;
    spot(c.path[i], s, out);
    if (c.shift) { const p = c.path[i].pts, n = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1; out.x += (p[3] - p[1]) / n * c.shift; out.y -= (p[2] - p[0]) / n * c.shift; }
    return out;
  }

  front(c, t) { // primeiro cruzamento sem licença à frente, para os outros saberem que venho
    let d = -c.s - c.len / 2;
    for (let i = c.i; i < c.path.length && d < 100; i++) {
      const p = c.path[i];
      if (p.link) { if (!c.grants.has(p)) return { c, link: p, d: Math.max(0, d) }; }
      else for (const q of p.w.signals) if (d + p.len - q.back > -.5 && light(q, t) !== GREEN) return null; // vai parar antes
      d += p.len;
    }
    return null;
  }

  drive(c, t) {
    const v = c.v, half = c.len / 2, lane = c.path[c.i], free = lane.link ? lane.to.w.limit : lane.w.limit, v0 = Math.max(3, free * c.mood), sight = 14 + v * 3 + v * v / 4;
    let acc = c.kind.acc * (1 - (v / v0) ** 4), d = -c.s - half, stuck = false, lead = null; // d: da frente do carro ao começo da peça
    const reach = (gap, to = 0) => { // chegar a gap metros daqui na velocidade to
      if (gap < .05) { acc = Math.min(acc, (to - v) / this.dt); return; }
      const need = (v * v - to * to) / (2 * gap);
      acc = Math.min(acc, (Math.sqrt(to * to + 2 * BRAKE * gap) - v) * 3, need > BRAKE * .8 ? -need : Infinity);
    };
    const follow = (gap, vl) => { const s = 2 + Math.max(0, v * 1.2 + v * (v - vl) / 4); acc = Math.min(acc, c.kind.acc * (1 - (v / v0) ** 4 - (s / Math.max(.1, gap)) ** 2)); if (gap < .6) acc = Math.min(acc, -8); };
    for (let i = c.i; i < c.path.length && d < sight; i++) {
      const p = c.path[i];
      for (const [s, cap] of p.caps) if (d + s + half > 0 && cap < v0) reach(d + s, cap);
      if (!lead) {
        for (const o of p.cars) if (o !== c && (i > c.i || o.s > c.s || o.s === c.s && o.id < c.id) && (!lead || o.s < lead.o.s)) lead = { o, gap: d + o.s - o.len / 2 };
        if (!p.link && !lead) for (const l of p.out.values()) if (l !== c.path[i + 1]) for (const o of l.cars) { // quem saiu da minha faixa para outro lado e ainda ocupa o meu caminho
          const mine = c.path[i + 1], x = o.x - Math.cos(o.a) * o.len * .4, y = o.y - Math.sin(o.a) * o.len * .4, w = (c.wide + o.wide) / 2 + .1, j = mine ? mine.cum.findIndex((_, q) => Math.hypot(mine.pts[q * 2] - x, mine.pts[q * 2 + 1] - y) < w) : -1;
          const gap = d + p.len + (o.s < o.len / 2 ? o.s - o.len / 2 : j < 0 ? Infinity : mine.cum[j] - 1);
          if (gap < 1e4 && (!lead || gap < lead.gap)) lead = { o, gap };
        }
      }
      if (p.link) {
        if (!c.grants.has(p)) {
          if (d < v * v / 4.4 + v + 4 && !(t < c.pause) && this.ask(c, i, d, t)) c.wait = 0;
          else if (d < 3 && v < 1) stuck = true;
          if (!c.grants.has(p)) { reach(d - .4); break; }
        }
      } else {
        let halt = false;
        for (const q of p.w.signals) {
          const gap = d + p.len - q.back, on = light(q, t); if (gap < -.5 || on === GREEN || on === YELLOW && (gap < v * (21 - cycle(q, t)) * .8 || gap < v * v / 9)) continue;
          reach(gap - .3); halt = true; c.wait = 0;
          for (const l of [...c.grants]) if (c.path.indexOf(l) > i) this.release(c, l);
          break;
        }
        if (halt) break;
        if (p.w.halt?.kind === STOP && c.halted !== p) {
          const gap = d + p.len - p.w.halt.back;
          if (gap > -1) { reach(gap - .2); if (v < .25 && gap < 1.6) { c.halted = p; c.pause = t + .6 + this.rand(); } break; }
          c.halted = p;
        }
      }
      d += p.len;
    }
    if (lead) follow(lead.gap, lead.o.v);
    c.slow = lead && lead.gap < 16 && lead.o.v < v0 * .5 ? lead : null;

    // O que não está no meu caminho pela rede: o jogador e quem atravessa por outra peça.
    const me = this.me, ring = half + 42;
    c.guard = null; if (c.shut && stuck) c.block += this.dt;
    if (Math.hypot(me.x - c.x, me.y - c.y) < ring && Math.abs(me.z - c.z) < 3) {
      const gap = this.ahead(c, me, half, Math.min(40, sight), c.wide / 2 + me.wide / 2 + (me.foot ? .5 : .3));
      if (gap !== null) {
        follow(gap, Math.max(0, me.v * Math.cos(me.a - c.a))); stuck = false;
        if (gap < 9 && Math.abs(me.v) < .5) { c.slow = { o: me, gap }; if (!c.shut) c.block += this.dt; } else if (!c.shut) c.block = 0;
      } else if (!c.shut) c.block = 0;
      if (c.dodge && Math.abs(c.shift - c.dodge) > .4) acc = Math.min(acc, (1.2 - v) * 3); // sai devagar de trás dele
      if (c.dodge && (me.x - c.x) * Math.cos(c.a) + (me.y - c.y) * Math.sin(c.a) < -half - me.len / 2) c.dodge = 0;
    } else c.dodge = 0;
    if (c.block > 3.5) { // parado por ele: tenta passar ao lado; se não cabe, segue por outra rua
      c.block = 2.5;
      if (this.sidestep(c, t)) c.block = 0;
      else if (c.shut && !lane.link) { for (const l of [...c.grants]) if (c.path.indexOf(l) > c.i) this.release(c, l); c.path.length = c.i + 1; this.plan(c); }
    }
    c.shut = false;
    if (c.block > 2 && !lane.link) for (const l of [...c.grants]) if (c.path.indexOf(l) > c.i) this.release(c, l); // preso atrás do jogador: libera o cruzamento
    for (const o of this.cars) {
      if (o === c || o === lead?.o || Math.abs(o.x - c.x) > 22 || Math.abs(o.y - c.y) > 22 || Math.abs(o.z - c.z) > 3 || o.path[o.i] === lane) continue;
      const gap = this.ahead(c, o, half, 7 + v * .8, (c.wide + o.wide) / 2 - .1);
      if (gap === null || o.guard === c && c.id < o.id || c.jam > 4 && o.v < .3) continue; // parados um pelo outro: um deles passa rente
      c.guard = o; follow(gap, Math.max(0, o.v * Math.cos(o.a - c.a)) * .8);
    }
    c.jam = c.guard && v < .3 ? c.jam + this.dt : v > 2 || c.jam < 4 ? 0 : c.jam;
    c.wait = stuck ? c.wait + this.dt : c.v > 1 ? 0 : c.wait;
    if (c.stun > 0) { c.stun -= this.dt; acc = -8; }
    return Math.max(-8, acc);
  }

  ahead(c, o, half, far, wide) { // distância livre até o outro no caminho de c, ou null se não está nele
    const l = Math.max(0, o.len / 2 - o.wide / 2), s = { ax: o.x - Math.cos(o.a) * l, ay: o.y - Math.sin(o.a) * l, bx: o.x + Math.cos(o.a) * l, by: o.y + Math.sin(o.a) * l };
    const was = c.shift, go = c.dodge - was, slope = c.dodge ? .8 : .3; let gap = null; // conta o desvio que ele fará até lá
    for (let d = half * .6; d < half + far && gap === null; d += 1.2) {
      const k = Math.max(0, d - half) * slope; c.shift = Math.abs(go) <= k ? c.dodge : was + Math.sign(go) * k;
      this.at(c, d, A); if (onSeg(A.x, A.y, s).d < wide) gap = Math.max(0, d - half - .6);
    }
    c.shift = was; return gap;
  }

  sidestep(c, t) { // contorna o jogador parado no caminho, se cabe na rua e ninguém vem; no sinal fechado, espera
    let d = -c.s; for (let i = c.i; i < c.path.length && d < 60; i++) { const p = c.path[i]; if (!p.link) for (const q of p.w.signals) if (d + p.len - q.back > 0 && light(q, t) !== GREEN) return false; d += p.len; }
    const lane = c.path[c.i], r = lane.link ? null : this.road(lane.w.e), was = c.dodge, half = c.len / 2, me = this.me;
    for (const s of [-.8, .8, -1.1, 1.1, -1.6, 1.6, -2.4, 2.4, -3.2, 3.2]) {
      if (r && Math.abs(lane.off + s) > r.w / 2 - c.wide / 2 + (c.wide > 2.1 ? .8 : .3)) continue; // ônibus e caminhão sobem um pouco na guia
      c.dodge = s;
      const free = this.ahead(c, me, half, 12, (c.wide + me.wide) / 2 + (c.wide > 2.1 ? .35 : .45)) === null && this.cars.every((o) => o === c || Math.hypot(o.x - c.x, o.y - c.y) > 50 || this.ahead(c, o, 0, Math.cos(o.a - c.a) < 0 ? 40 : 14, (c.wide + o.wide) / 2) === null);
      if (free) return true;
      c.dodge = was;
    }
    return false;
  }

  change(c) { // ultrapassa trocando de faixa, se a do lado está livre
    const lane = c.path[c.i]; if (lane.link || lane.w.n < 2 || c.shift || c.s < c.len || lane.len - c.s < (c.slow?.o === this.me ? 12 : 30) || !c.slow || c.slow.gap < 4 + c.v * .5) return;
    for (const i of [lane.i + 1, lane.i - 1]) {
      const to = lane.w.lanes[i]; if (!to) continue;
      const s = c.s * to.len / lane.len;
      if (to.cars.some((o) => { const g = o.s - s, room = (o.len + c.len) / 2; return g > 0 ? g < room + 6 + c.v : -g < room + 4 + Math.max(0, o.v - c.v) * 3; })) continue;
      const q = { x: 0, y: 0, z: 0 }; spot(to, Math.min(to.len, s + c.slow.gap + 2), q);
      if (c.slow.o === this.me && Math.hypot(q.x - this.me.x, q.y - this.me.y) < 2.4) continue;
      lane.cars.splice(lane.cars.indexOf(c), 1); to.cars.push(c);
      for (const l of [...c.grants]) if (c.path.indexOf(l) > c.i) this.release(c, l);
      c.path.length = c.i; c.path.push(to); c.s = s; c.shift = lane.off - to.off; c.halted = null; c.turning = i > lane.i ? -1 : 1; this.plan(c); return;
    }
  }

  move(c, dt) {
    c.v = Math.max(0, c.v + c.acc * dt); c.s += c.v * dt; c.spin = (c.spin - c.v * dt / .31) % (Math.PI * 2);
    while (c.s > c.path[c.i].len) {
      if (c.i === c.path.length - 1) { c.s = c.path[c.i].len; c.v = 0; c.end = true; break; }
      const p = c.path[c.i]; p.cars.splice(p.cars.indexOf(c), 1); c.s -= p.len; c.path[++c.i].cars.push(c);
    }
    let back = c.s - c.len / 2 - .3;
    for (let i = c.i - 1; i >= 0; i--) { if (c.path[i].link && back >= 0 && c.grants.has(c.path[i])) this.release(c, c.path[i]); back += c.path[i].len; }
    if (c.i > 8) { c.path.splice(0, 2); c.i -= 2; }
    const go = c.dodge - c.shift, k = dt * (c.dodge ? Math.min(1, c.v) : Math.min(1.3, c.v * .3));
    if (go) { c.shift = Math.abs(go) <= k ? c.dodge : c.shift + Math.sign(go) * k; c.turning = c.shift === c.dodge ? 0 : Math.sign(go); }
    this.pose(c);
  }

  pose(c) {
    const f = this.at(c, c.base / 2, A), r = this.at(c, -c.base / 2, B), zf = f.z === f.z ? f.z : this.H(f.x, f.y), zr = r.z === r.z ? r.z : this.H(r.x, r.y);
    c.x = (f.x + r.x) / 2; c.y = (f.y + r.y) / 2; c.z = (zf + zr) / 2; c.a = Math.atan2(f.y - r.y, f.x - r.x) - Math.sign(c.dodge - c.shift) * Math.min(1, c.v) * .12; c.slope = Math.atan2(zf - zr, c.base);
    c.bank = 0; if (f.z !== f.z && r.z !== r.z) { const n = Math.sin(c.a) * .75, m = Math.cos(c.a) * .75; c.bank = Math.max(-.2, Math.min(.2, Math.atan((this.H(c.x - n, c.y + m) - this.H(c.x + n, c.y - m)) / 1.5))); }
    let blink = c.turning, d = -c.s;
    for (let i = c.i; !blink && i < c.path.length && d < 32; i++) { const p = c.path[i]; if (p.link && Math.abs(p.turn) > TURN) blink = p.turn > 0 ? -1 : 1; d += p.len; }
    c.blink = blink; c.brake = c.acc < -.7 || c.v < .1;
  }

  // ---------------------------------------------------------------- entrada e saída

  remove(c) {
    const p = c.path[c.i]; p.cars.splice(p.cars.indexOf(c), 1);
    for (const l of [...c.grants]) this.release(c, l);
    this.cars.splice(this.cars.indexOf(c), 1);
  }

  spawn(list, first) {
    const net = this.net(), me = this.me; let pick = this.rand() * list.sum, e = list[0];
    for (e of list) if ((pick -= e.w) <= 0) break;
    const k = e.e * 2 + (this.rand() < .5 ? 1 : 0), w = this.way(open(net, k) ? k : k ^ 1); if (!w) return;
    let roll = this.rand(), kind = this.fleet[0]; for (kind of this.fleet) if ((roll -= kind.share) <= 0) break;
    const lane = w.lanes[Math.floor(this.rand() * w.n)], room = lane.len - kind.len - 6; if (w.prio < kind.min || room < 1) return;
    const s = kind.len / 2 + 1 + this.rand() * room, q = spot(lane, s, {}), d = Math.hypot(q.x - me.x, q.y - me.y), behind = (q.x - me.x) * Math.cos(me.a) + (q.y - me.y) * Math.sin(me.a) < 0;
    if (d > FAR - 20 || d < (first ? 22 : behind ? 75 : 150) || lane.cars.some((o) => Math.abs(o.s - s) < (o.len + kind.len) / 2 + 9) || this.cars.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < (o.len + kind.len) / 2 - .5)) return;
    const c = { id: ++this.id, kind, len: kind.len, wide: kind.wide, base: kind.base, color: kind.colors[Math.floor(this.rand() * kind.colors.length)], path: [lane], i: 0, s, v: w.limit * .6, acc: 0, shift: 0, turning: 0, blink: 0, spin: 0,
      mood: .85 + this.rand() * .25, grants: new Set(), halted: null, pause: 0, wait: 0, stun: 0, still: 0, jam: 0, block: 0, shut: false, dodge: 0, guard: null, slow: null };
    lane.cars.push(c); this.cars.push(c); this.plan(c); this.pose(c);
    const sig = w.signals[0] || w.halt; if (sig) c.v = Math.min(c.v, Math.sqrt(2 * BRAKE * Math.max(0, lane.len - s - c.len / 2)));
  }

  refill() {
    const net = this.net(), me = this.me, seen = new Set(), list = []; let sum = 0;
    eachSeg(net.index, me.x, me.y, FAR - 20, (s) => {
      const e = net.ref[s.k]; if (seen.has(e)) return; seen.add(e);
      const p = prioOf(net, e); if (p < 2 || net.flag[e] & ISLAND || net.len[e] < 14) return;
      const w = net.len[e] * SHARE[p]; list.push({ e, w }); sum += w;
    });
    list.sum = sum;
    for (const c of [...this.cars]) {
      const d = Math.hypot(c.x - me.x, c.y - me.y);
      c.still = c.v < .3 ? c.still + .4 : 0;
      if (d > FAR || d > 90 && (c.end || c.still > 75) || d > 30 && c.end && c.still > 20) this.remove(c);
    }
    const want = Math.round(Math.min(this.cap, sum / 75) * RUSH[Math.floor(this.hour()) % 24]), first = this.fresh;
    for (let n = first ? want * 12 : 14; n-- && this.cars.length < want;) this.spawn(list, first);
    if (this.cars.length || !list.length) this.fresh = false;
    if (this.ways.size > 2500) this.prune();
  }

  prune() { // esquece as vias que ficaram para trás
    const used = new Set(); for (const c of this.cars) for (const p of c.path) if (!p.link) used.add(p.w);
    const gone = new Set();
    for (const [k, w] of this.ways) if (!used.has(w)) { this.ways.delete(k); for (const l of w.lanes || []) gone.add(l); }
    for (const w of this.ways.values()) for (const l of w.lanes || []) for (const to of l.out.keys()) if (gone.has(to)) l.out.delete(to);
    this.roads.clear(); this.pair.clear();
  }

  // Um passo. t: o relógio dos semáforos, em segundos.
  step(dt, t) {
    const net = this.net(), me = this.player(); if (!this.on || !net) return;
    if (this.known !== net) { this.known = net; this.bans = new Set(); for (let i = 0; i < net.bans.length; i += 2) this.bans.add(net.bans[i] * 262144 + net.bans[i + 1]); }
    if (!this.me || Math.hypot(me.x - this.me.x, me.y - this.me.y) > 200) this.clear();
    this.me = { ...me }; this.dt = dt; this.clock += dt;
    if (this.clock >= this.next) { this.next = this.clock + .4; this.refill(); for (const c of this.cars) if (c.slow) this.change(c); }
    this.coming.clear();
    for (const c of this.cars) { this.plan(c); const f = this.front(c, t); if (f) { if (!this.coming.has(f.link.v)) this.coming.set(f.link.v, []); this.coming.get(f.link.v).push(f); } }
    for (const c of this.cars) c.acc = this.drive(c, t);
    for (const c of this.cars) this.move(c, dt);
  }

  near(x, y, r, z, fn) { // carros que encostam num círculo: fn(carro, ponto mais perto, distância mínima)
    for (const c of this.cars) {
      if (Math.abs(c.x - x) > 9 || Math.abs(c.y - y) > 9 || Math.abs(c.z - z) > 2) continue;
      const l = (c.len - c.wide) / 2, n = Math.cos(c.a) * l, m = Math.sin(c.a) * l, q = onSeg(x, y, { ax: c.x - n, ay: c.y - m, bx: c.x + n, by: c.y + m });
      if (q.d < r + c.wide / 2 && q.d > 1e-6) fn(c, q, r + c.wide / 2);
    }
  }
}
