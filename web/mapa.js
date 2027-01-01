// Desenha o mapa da cidade em telas 2D: o mini mapa e o mapa grande usam a mesma pintura.
import { inRing, unpack } from "./util.js";
import { prioOf, shape } from "./rede.js";

const CELL = 1000, PAD = 420; // ruas em quadros de 1 km; um trecho pode passar da borda do seu quadro
const DAY = { sea: "#9cc9dc", land: "#ece7da", green: "#bcd3a0", wood: "#a5c48c", sand: "#f2e2b6", water: "#9cc9dc", paved: "#e2dccd", small: "#fff", main: "#fff", avenue: "#fbd98a", edge: "#b9b2a1", text: "#10223d", halo: "#f6f4ecdd", route: "#1453b5", casing: "#fff" };
const DARK = { sea: "#0f2436", land: "#1b2737", green: "#1f3a33", wood: "#1b3530", sand: "#39372f", water: "#0f2436", paved: "#243244", small: "#3a4a61", main: "#4a5d78", avenue: "#7a6a3e", edge: "#121b28", text: "#e9edf4", halo: "#121b28dd", route: "#ffc63a", casing: "#10223d" };
const KIND = ["sand", "green", "green", "wood", "wood", "paved", null, "water", "water"]; // pela ordem de ORDER, em tools/convert.py
// Classes de rua, da menor para a maior: [largura em metros, largura mínima em pixels, a partir de que escala (px/m) aparece, cor]
const ROADS = [[4, .7, .3, "small"], [7, 1, .1, "small"], [9, 1.3, .045, "main"], [12, 1.5, 0, "avenue"], [16, 2, 0, "avenue"]];
const rank = (prio) => prio === 0 ? 0 : prio < 3 ? 1 : prio === 3 ? 2 : prio < 6 ? 3 : 4;

export class CityMap {
  constructor({ coast, areas, hoods }) {
    const line = unpack(coast), BIG = 40000, e = line[0], w = line[line.length - 1];
    this.coast = line; this.hoods = hoods; this.cells = new Map();
    const ring = (path, pts) => { pts.forEach((p, i) => i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)); path.closePath(); };
    const all = [...line, { x: -BIG, y: w.y + 9000 }, { x: -BIG, y: -BIG }, { x: BIG, y: -BIG }, { x: BIG, y: e.y - 20000 }]; // como em web/tile.js
    ring(this.land = new Path2D(), all); this.shore = all;
    this.areas = [];
    for (const [k, rings] of areas) {
      if (!KIND[k]) continue;
      const path = new Path2D(), pts = rings.map(unpack); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of pts) ring(path, r);
      for (const p of pts[0]) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      this.areas.push({ kind: KIND[k], path, x0, y0, x1, y1 });
    }
    this.names = hoods.map(({ name, ring: r }) => { let a = 0, x = 0, y = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const c = r[j].x * r[i].y - r[i].x * r[j].y; a += c; x += (r[j].x + r[i].x) * c; y += (r[j].y + r[i].y) * c; } return { name, x: x / (3 * a), y: y / (3 * a), size: Math.sqrt(Math.abs(a) / 2) }; });
  }

  setNet(net) { // chega depois, quando o worker termina de ler a rede
    this.net = net; this.edges = new Map();
    for (let e = 0; e < net.E; e++) {
      const a = net.a[e], b = net.b[e], k = `${Math.floor((net.x[a] + net.x[b]) / 2 / CELL)}_${Math.floor((net.y[a] + net.y[b]) / 2 / CELL)}`;
      if (!this.edges.has(k)) this.edges.set(k, [[], [], [], [], []]);
      this.edges.get(k)[rank(prioOf(net, e))].push(e);
    }
  }

  cell(key, c) { // caminho com as ruas de uma classe num quadro, montado só quando aparece
    const list = this.edges.get(key)?.[c]; if (!list?.length) return null;
    const id = key + "_" + c; let path = this.cells.get(id);
    if (!path) {
      this.cells.set(id, path = new Path2D());
      for (const e of list) { const p = shape(this.net, e * 2); path.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]); }
    }
    return path;
  }

  // view: { w, h (pixels da tela), x, y (ponto do mapa), px, py (onde ele cai), k (pixels por metro), turn (giro) }
  paint(g, view, { night = false, route = null, done = 0, goal = null, me = null, labels = false, dpr = 1 } = {}) {
    const { w, h, x, y, px, py, k, turn = 0 } = view, C = night ? DARK : DAY;
    const reach = Math.hypot(Math.max(px, w - px), Math.max(py, h - py)) / k;
    const x0 = turn ? x - reach : x - px / k, x1 = turn ? x + reach : x + (w - px) / k, y0 = turn ? y - reach : y - (h - py) / k, y1 = turn ? y + reach : y + py / k;
    const world = () => { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.translate(px, py); g.rotate(turn); g.scale(k, -k); g.translate(-x, -y); };
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.lineJoin = g.lineCap = "round";
    const shore = this.coast.some((p) => p.x > x0 - 400 && p.x < x1 + 400 && p.y > y0 - 400 && p.y < y1 + 400), dry = shore || inRing(x, y, this.shore);
    g.fillStyle = shore || !dry ? C.sea : C.land; g.fillRect(0, 0, w, h); world();
    if (shore) { g.fillStyle = C.land; g.fill(this.land); }
    for (const a of this.areas) if (a.x1 > x0 && a.x0 < x1 && a.y1 > y0 && a.y0 < y1 && (a.x1 - a.x0 + a.y1 - a.y0) * k > 6) { g.fillStyle = C[a.kind]; g.fill(a.path, "evenodd"); }
    if (this.net) {
      const keys = [];
      for (let i = Math.floor((x0 - PAD) / CELL); i <= Math.floor((x1 + PAD) / CELL); i++) for (let j = Math.floor((y0 - PAD) / CELL); j <= Math.floor((y1 + PAD) / CELL); j++) { const key = `${i}_${j}`; if (this.edges.has(key)) keys.push(key); }
      const shown = ROADS.map((r, c) => k >= r[2] ? keys.map((key) => this.cell(key, c)).filter(Boolean) : []), width = (c) => Math.max(ROADS[c][0], ROADS[c][1] / k);
      if (k > .08) { g.strokeStyle = C.edge; shown.forEach((paths, c) => { g.lineWidth = width(c) + 1.6 / k; for (const p of paths) g.stroke(p); }); }
      shown.forEach((paths, c) => { g.strokeStyle = C[ROADS[c][3]]; g.lineWidth = width(c); for (const p of paths) g.stroke(p); });
    }
    if (route) this.line(g, route, done, k, C);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = Math.cos(turn), n = Math.sin(turn), at = (X, Y) => { const dx = (X - x) * k, dy = -(Y - y) * k; return [px + dx * c - dy * n, py + dx * n + dy * c]; };
    if (labels) this.text(g, view, C, at, x0, y0, x1, y1);
    if (goal) pin(g, ...at(goal.x, goal.y), w, h);
    if (me) arrow(g, ...at(me.x, me.y), turn - me.a);
  }

  line(g, { pts, cum }, done, k, C) { // a rota, da posição atual em diante
    const draw = (col, width) => {
      g.strokeStyle = col; g.lineWidth = width; g.beginPath(); let on = false;
      for (let i = 1; i < cum.length; i++) {
        if (cum[i] < done) continue;
        if (!on) { const f = Math.max(0, Math.min(1, (done - cum[i - 1]) / (cum[i] - cum[i - 1] || 1))); g.moveTo(pts[i * 2 - 2] + (pts[i * 2] - pts[i * 2 - 2]) * f, pts[i * 2 - 1] + (pts[i * 2 + 1] - pts[i * 2 - 1]) * f); on = true; }
        g.lineTo(pts[i * 2], pts[i * 2 + 1]);
      }
      g.stroke();
    };
    const w = Math.max(8, 4.5 / k); draw(C.casing, w + 3 / k); draw(C.route, w);
  }

  text(g, { k }, C, at, x0, y0, x1, y1) { // bairros de longe, nomes de rua de perto, sem um por cima do outro
    const taken = [], room = (x, y, w, h) => { const b = [x - w / 2 - 4, y - h / 2 - 2, x + w / 2 + 4, y + h / 2 + 2]; if (taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) return false; taken.push(b); return true; };
    const write = (s, x, y, size, turn = 0) => { g.save(); g.translate(x, y); g.rotate(turn); g.font = `800 ${size}px Overpass, system-ui, sans-serif`; g.strokeStyle = C.halo; g.lineWidth = 4; g.strokeText(s, 0, 0); g.fillStyle = C.text; g.fillText(s, 0, 0); g.restore(); };
    g.textAlign = "center"; g.textBaseline = "middle"; g.font = "800 13px Overpass, system-ui, sans-serif";
    if (k < .35) {
      for (const n of [...this.names].sort((a, b) => b.size - a.size)) {
        if (n.x < x0 || n.x > x1 || n.y < y0 || n.y > y1) continue;
        const [x, y] = at(n.x, n.y), w = g.measureText(n.name).width;
        if (w < n.size * k * 1.9 && room(x, y, w, 14)) write(n.name, x, y, 13);
      }
      return;
    }
    if (!this.net) return;
    const { net } = this, best = new Map();
    for (let i = Math.floor((x0 - PAD) / CELL); i <= Math.floor((x1 + PAD) / CELL); i++) for (let j = Math.floor((y0 - PAD) / CELL); j <= Math.floor((y1 + PAD) / CELL); j++)
      for (const list of this.edges.get(`${i}_${j}`)?.slice(k < .7 ? 2 : 0) || []) for (const e of list) {
        if (!net.name[e]) continue;
        const a = net.a[e], b = net.b[e], x = (net.x[a] + net.x[b]) / 2, y = (net.y[a] + net.y[b]) / 2;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const key = `${net.name[e]}_${Math.floor(x * k / 420)}_${Math.floor(y * k / 420)}`, old = best.get(key);
        if (!old || net.len[e] > net.len[old]) best.set(key, e);
      }
    for (const e of [...best.values()].sort((a, b) => prioOf(net, b) - prioOf(net, a) || net.len[b] - net.len[a])) {
      const p = shape(net, e * 2), m = Math.max(0, Math.floor(p.length / 4) * 2 - 2), [ax, ay] = at(p[m], p[m + 1]), [bx, by] = at(p[m + 2], p[m + 3]), s = net.names[net.name[e]], w = g.measureText(s).width * 12 / 13;
      let t = Math.atan2(by - ay, bx - ax); if (Math.abs(t) > Math.PI / 2) t += Math.PI;
      if (room((ax + bx) / 2, (ay + by) / 2, Math.abs(Math.cos(t)) * w + 12, Math.abs(Math.sin(t)) * w + 12)) write(s, (ax + bx) / 2, (ay + by) / 2, 12, t);
    }
  }
}

function pin(g, x, y, w, h) { // destino; fora da tela, encosta na borda
  const m = 11, cx = Math.max(m, Math.min(w - m, x)), cy = Math.max(m + 12, Math.min(h - m, y));
  g.save(); g.translate(cx, cy);
  if (cx === x && cy === y) { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(-4, -9, -10, -13, -10, -20); g.arc(0, -20, 10, Math.PI, 0); g.bezierCurveTo(10, -13, 4, -9, 0, 0); g.translate(0, -20); }
  else { g.beginPath(); g.arc(0, 0, 8, 0, 7); }
  g.fillStyle = "#c01a22"; g.strokeStyle = "#fff"; g.lineWidth = 2; g.fill(); g.stroke();
  g.beginPath(); g.arc(0, 0, 3.5, 0, 7); g.fillStyle = "#fff"; g.fill(); g.restore();
}

function arrow(g, x, y, a) { // quem dirige ou anda; a = rumo na tela
  g.save(); g.translate(x, y); g.rotate(a);
  g.beginPath(); g.moveTo(12, 0); g.lineTo(-8, 8.5); g.lineTo(-4, 0); g.lineTo(-8, -8.5); g.closePath();
  g.fillStyle = "#f0552b"; g.strokeStyle = "#fff"; g.lineWidth = 2.5; g.stroke(); g.fill(); g.restore();
}
