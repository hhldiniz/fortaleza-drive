// GPS: mini mapa, mapa grande com busca de destino e o guia que acompanha a rota.
import * as THREE from "./vendor/three.module.min.js";
import { CityMap } from "./mapa.js";
import { ISLAND, ONE, ROUND, bend, head, open, prioOf, shape, snap, wrap } from "./rede.js";
import { H } from "./relief.js";

const $ = (id) => document.getElementById(id);
const plain = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const km = (d) => d < 995 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : `${(d / 1000).toFixed(d < 9950 ? 1 : 0).replace(".", ",")} km`;
const minutes = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const into = (name) => !name ? "" : (/^(avenida|rua|travessa|praça|rodovia|via|ponte|alameda|vila|estrada|passagem|ladeira)\b/i.test(name) ? " na " : /^(viaduto|túnel|beco|largo|acesso|anel|parque|corredor|quarto)\b/i.test(name) ? " no " : " em ") + name;
const ICON = { // setas do guia, em 24 x 24
  straight: "M12 21V4M6 10l6-6 6 6", right: "M6 21v-8q0-4 4-4h9M14 4l5 5-5 5", left: "M18 21v-8q0-4-4-4H5M10 4L5 9l5 5", keepright: "M8 21v-7q0-2 2-4l6-6M9 4h7v7", keepleft: "M16 21v-7q0-2-2-4L8 4M15 4H8v7",
  uturn: "M18 21V9q0-5-5-5T8 9v9M3 13l5 5 5-5", round: "M12 21v-4M12 17a5.5 5.5 0 1 1 5.5-5.5M21 8l-3.5 3.5L14 8", arrive: "M6 21V4h12l-3 4 3 4H6",
};

// ------------------------------------------------------------------ rota

function build(net, { arcs, time }, from, to, foot) { // arcos -> linha com distâncias e manobras
  const pts = [], cum = [], ends = [];
  arcs.forEach((k, i) => {
    const p = shape(net, k), a = i ? 0 : from, b = i === arcs.length - 1 ? to : Infinity; let s = 0;
    const add = (x, y) => { const n = pts.length; if (n && Math.hypot(x - pts[n - 2], y - pts[n - 1]) < .05) return; cum.push(n ? cum[cum.length - 1] + Math.hypot(x - pts[n - 2], y - pts[n - 1]) : 0); pts.push(x, y); };
    for (let j = 2; j < p.length; j += 2) {
      const d = Math.hypot(p[j] - p[j - 2], p[j + 1] - p[j - 1]) || 1e-9, at = (t) => add(p[j - 2] + (p[j] - p[j - 2]) * (t - s) / d, p[j - 1] + (p[j + 1] - p[j - 1]) * (t - s) / d);
      if (s + d >= a && s <= b) { at(Math.max(a, s)); at(Math.min(b, s + d)); }
      s += d;
    }
    ends.push(cum[cum.length - 1] || 0);
  });
  return { pts, cum, arcs, time, length: cum[cum.length - 1] || 0, steps: steps(net, arcs, ends, foot) };
}

function steps(net, arcs, ends, foot) {
  const out = [], name = (k) => net.names[net.name[k >> 1]], round = (k) => net.flag[k >> 1] & ROUND;
  const called = (i) => { for (let d = 0; i < arcs.length && d < 60; d += net.len[arcs[i++] >> 1]) if (name(arcs[i])) return name(arcs[i]); return ""; }; // alças curtas não têm nome: vale o da rua seguinte
  const exits = (k, skip) => { const v = head(net, k), r = []; for (let i = net.start[v]; i < net.start[v + 1]; i++) { const o = net.out[i]; if (o !== (k ^ 1) && o !== skip && open(net, o, foot) && (prioOf(net, o >> 1) || !prioOf(net, (skip ?? k) >> 1))) r.push(o); } return r; };
  for (let i = 1; i < arcs.length; i++) {
    const j = arcs[i - 1], k = arcs[i], at = ends[i - 1];
    if (round(k) && !round(j)) { // rotatória: conta as saídas até a da rota
      let n = 0, q = i;
      for (; q < arcs.length && round(arcs[q]); q++) if (q + 1 < arcs.length) { const leaves = exits(arcs[q]).some((o) => !round(o)); if (!round(arcs[q + 1]) || leaves) n++; }
      if (q < arcs.length) out.push({ kind: "round", at, text: `Na rotatória, pegue a ${n}ª saída${into(called(q)) && `,${into(called(q))}`}` });
      i = q; continue;
    }
    const d = bend(net, j, k), size = Math.abs(d), others = exits(j, k);
    if (k === (j ^ 1) || size > 2.6) { out.push({ kind: "uturn", at, turn: d, text: "Faça o retorno" + into(called(i)) }); continue; }
    if (!others.length) continue; // a rua só faz uma curva
    const side = d > 0 ? "left" : "right", word = d > 0 ? "esquerda" : "direita";
    if (size > .6) { out.push({ kind: side, at, turn: d, text: `Vire à ${word}${into(called(i))}` }); continue; }
    const rival = others.filter((o) => Math.abs(bend(net, j, o)) < .6 && prioOf(net, o >> 1)).sort((a, b) => Math.abs(bend(net, j, a)) - Math.abs(bend(net, j, b)))[0];
    if (rival === undefined) continue;
    const e = bend(net, j, rival), same = name(k) && name(k) === name(j);
    if (same ? Math.abs(e) >= size : Math.abs(e) > size + .05 && name(rival) !== name(j)) continue; // seguir em frente é o natural
    const left = d > e; out.push({ kind: left ? "keepleft" : "keepright", at, text: `Mantenha-se à ${left ? "esquerda" : "direita"}${same ? "" : into(called(i))}` });
  }
  for (let i = 1; i < out.length; i++) { // duas conversões seguidas para o mesmo lado são um retorno, ou uma só em dois tempos
    const a = out[i - 1], b = out[i];
    if (a.kind !== b.kind || a.kind !== "left" && a.kind !== "right") continue;
    const all = Math.abs(a.turn + b.turn), gap = b.at - a.at;
    if (gap < 20 && all < 2.2) out.splice(--i, 2, { ...b, at: a.at, turn: a.turn + b.turn });
    else if (gap < 40 && all > 2.5) out.splice(i - 1, 2, { kind: "uturn", at: a.at, turn: 3, text: b.text.replace(/^Vire à (esquerda|direita)/, "Faça o retorno") });
  }
  // Retorno feito aos poucos, em volta de uma praça ou por uma alça: a rua não muda, mas o rumo se inverte.
  const into0 = [], outof = []; let phi = 0;
  arcs.forEach((k, i) => {
    const p = shape(net, k); if (i) phi += bend(net, arcs[i - 1], k);
    into0.push(phi); let a = null;
    for (let j = 2; j < p.length; j += 2) { const b = Math.atan2(p[j + 1] - p[j - 1], p[j] - p[j - 2]); if (a !== null) phi += wrap(b - a); a = b; }
    outof.push(phi);
  });
  for (let i = 0; i < arcs.length - 1; i++) for (let q = i + 1; q < arcs.length && ends[q - 1] - ends[i] < 450; q++) {
    const d = into0[q] - outof[i], from = ends[i], to = ends[q - 1];
    if (Math.abs(d) < 2.7 || Math.abs(d) > 3.7) continue;
    if (!out.some((s) => s.at > from - 25 && s.at < to + 25)) { out.push({ kind: "uturn", at: from, turn: d, text: "Contorne e volte" + (into(called(q)).replace(/^ (na|no|em) /, (_, w) => ({ na: " pela ", no: " pelo ", em: " por " })[w])) }); i = q; }
    break;
  }
  return out.sort((a, b) => a.at - b.at);
}

// ------------------------------------------------------------------ guia e telas

export class Gps {
  // car: posição viva; env: { foot(), night(), street(), hoodAt(x, y), spots: [{ name, sub, x, y, road }], say(texto), scene, url, open(), close() }
  constructor(base, car, env) {
    Object.assign(this, { car, env, map: new CityMap(base), net: null, active: null, plan: null, off: 0, paused: 0, tries: 0, jobs: new Map(), id: 0 });
    this.worker = new Worker(new URL("./guia.js", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }) => { const j = this.jobs.get(data.id); this.jobs.delete(data.id); data.error ? j.no(new Error(data.error)) : j.ok(data.out); };
    this.worker.onerror = (e) => { e.preventDefault?.(); for (const j of this.jobs.values()) j.no(new Error(e.message || "o navegador não abriu o GPS")); this.jobs.clear(); };
    this.view = { x: 0, y: 0, k: .5 };
    this.beacon = new THREE.Group(); this.beacon.visible = false;
    const red = new THREE.MeshBasicMaterial({ color: 0xd3202a, fog: false }), ray = new THREE.MeshBasicMaterial({ color: 0xff4a3d, transparent: true, opacity: .28, depthWrite: false, fog: false });
    this.beacon.add(new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.6, 16).rotateX(Math.PI).translate(0, 5, 0), red), new THREE.Mesh(new THREE.SphereGeometry(1.25, 16, 10).translate(0, 6.9, 0), red), new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, 70, 10, 1, true).translate(0, 42, 0), ray));
    env.scene.add(this.beacon);
    this.ui();
    this.ready = this.load();
  }

  ask(msg) { return new Promise((ok, no) => { this.jobs.set(++this.id, { ok, no }); this.worker.postMessage({ id: this.id, ...msg }); }); }

  async load() {
    try { this.net = await this.ask({ url: this.env.url }); this.map.setNet(this.net); this.stale = true; if (this.env.isOpen()) { this.find(); this.redraw(); } return true; }
    catch (e) { console.warn("GPS: " + e.message); this.broken = true; if (this.env.isOpen()) this.find(); return false; }
  }

  async route(goal) { // rota de onde se está até goal: { name, sub, x, y }
    if (!await this.ready) return null;
    const { net, car } = this, foot = this.env.foot(), c = Math.cos(car.a), n = Math.sin(car.a), street = this.env.street();
    const s = snap(net, car.x, car.y, (e, dx, dy) => foot ? 0 : net.flag[e] & ISLAND ? 1e6 : Math.abs(dx * n - dy * c) * 8 + (net.flag[e] & ONE && dx * c + dy * n < 0 ? 12 : 0) + (prioOf(net, e) ? 0 : 5) + (street && net.names[net.name[e]] === street ? 0 : 4));
    const near = (e) => !foot && net.flag[e] & ISLAND ? 1e6 : prioOf(net, e) ? 0 : 12;
    const t = goal.road && snap(net, goal.x, goal.y, (e) => net.names[net.name[e]] === goal.road ? near(e) : 1e6, 640) || snap(net, goal.x, goal.y, near);
    if (!s || !t) return null;
    const along = s.k >= 0 && (() => { const g = net.index.seg, k = s.k * 4; return (g[k + 2] - g[k]) * c + (g[k + 3] - g[k + 1]) * n >= 0; })();
    const arcs = (q, extra) => [0, 1].filter((r) => open(net, q.e * 2 + r, foot)).map((r) => [q.e * 2 + r, r ? net.len[q.e] - q.at : q.at, extra(r)]);
    const starts = arcs(s, (r) => foot || !r === along ? 0 : 25), ends = arcs(t, () => 0).map(([k, at]) => [k, at]); // sair de ré na rua custa 25 s
    const out = await this.ask({ starts, ends, goal: [t.x, t.y], foot });
    if (!out) return null;
    const first = starts.find(([k]) => k === out.arcs[0]), last = ends.find(([k]) => k === out.arcs[out.arcs.length - 1]);
    const r = build(net, out, first[1], last[1], foot);
    return { ...r, goal, foot, stop: { x: t.x, y: t.y }, done: 0, step: 0, seg: 1 };
  }

  start(r) { this.active = r; this.plan = null; this.off = 0; this.beacon.visible = true; this.beacon.position.set(r.stop.x, H(r.stop.x, r.stop.y), -r.stop.y); this.guide(); this.stale = true; }
  stop() { this.active = this.plan = null; this.beacon.visible = false; $("guide").hidden = true; this.stale = true; $("minihint").hidden = false; }

  async again(why) { // saiu da rota, trocou de lugar ou de transporte
    const r = this.active; if (!r || this.busy) return;
    this.busy = true; if (why) { $("gdist").textContent = "Recalculando"; $("gtext").textContent = why; $("gthen").textContent = ""; }
    const now = await this.route(r.goal).catch(() => null);
    this.busy = false; this.off = 0;
    if (this.active !== r) return;
    if (now) { this.tries = 0; this.start(now); } else if (++this.tries > 2) { this.stop(); this.env.say("Não achei um caminho daqui"); }
  }

  // Chamado a cada quadro enquanto se dirige ou anda.
  update(dt, now) {
    const r = this.active;
    if (r && !this.busy) {
      this.beat = (this.beat || 0) + dt;
      if (this.beat > .2) { this.follow(r, this.beat); this.beat = 0; }
    }
    if (this.beacon.visible) { const d = Math.hypot(this.car.x - this.beacon.position.x, this.car.y + this.beacon.position.z); this.beacon.scale.setScalar(Math.max(r?.foot ? .5 : 1, Math.min(3, d / 90))); this.beacon.rotation.y = now / 900; }
  }

  follow(r, dt) {
    const { car } = this, { pts, cum } = r; let best = Infinity, at = 0, seg = r.seg, dot = 1;
    for (let i = Math.max(1, r.seg - 4); i < cum.length && cum[i - 1] < r.done + 160; i++) { // só perto de onde se estava: a rota pode passar duas vezes no mesmo lugar
      const ax = pts[i * 2 - 2], ay = pts[i * 2 - 1], dx = pts[i * 2] - ax, dy = pts[i * 2 + 1] - ay, l = Math.hypot(dx, dy) || 1e-9, t = Math.max(0, Math.min(1, ((car.x - ax) * dx + (car.y - ay) * dy) / (l * l)));
      const d = Math.hypot(car.x - ax - dx * t, car.y - ay - dy * t);
      if (d < best - .01) { best = d; at = cum[i - 1] + l * t; seg = i; dot = (dx * Math.cos(car.a) + dy * Math.sin(car.a)) / l; }
    }
    if (r.length - at < 18 && best < 30 || Math.hypot(car.x - r.stop.x, car.y - r.stop.y) < 10) { this.stop(); this.env.say("Você chegou: " + r.goal.name); return; }
    const astray = best > 32 || !r.foot && dot < -.4 && car.v > 3;
    this.off = astray ? this.off + dt : 0;
    if (best > 400 || this.off > 1.6) { this.again("saindo da rota"); return; }
    if (!astray) { r.done = at; r.seg = seg; }
    r.back = !r.foot && dot < -.4;
    this.guide();
  }

  guide() { // a próxima manobra, em palavras
    const r = this.active, box = $("guide"); if (!r) return;
    while (r.step < r.steps.length && r.steps[r.step].at < r.done - 2) r.step++;
    while (r.step && r.steps[r.step - 1].at > r.done + 2) r.step--;
    const s = r.steps[r.step], next = r.steps[r.step + 1], left = r.length - r.done, d = (s ? s.at : r.length) - r.done, far = d > 1200;
    const put = (id, t) => { if ($(id).textContent !== t) $(id).textContent = t; };
    put("gdist", r.back || d < 15 ? "Agora" : km(d));
    put("gtext", r.back ? "Dê meia-volta" : far ? "Siga em frente" : s ? s.text : "Seu destino: " + r.goal.name);
    put("gthen", !r.back && !far && s && next && next.at - s.at < 90 ? "Depois, " + next.text[0].toLowerCase() + next.text.slice(1) : "");
    put("gleft", `${km(left)}, ${minutes(r.time * left / (r.length || 1))}`);
    const icon = ICON[r.back ? "uturn" : far ? "straight" : s ? s.kind : "arrive"]; if ($("gicon").getAttribute("d") !== icon) $("gicon").setAttribute("d", icon);
    if (box.hidden) { box.hidden = false; $("minihint").hidden = true; }
  }

  mini(now) { // o rumo de quem dirige fica para cima
    const { car } = this, moved = this.shown && Math.hypot(car.x - this.shown.x, car.y - this.shown.y) + Math.abs(wrap(car.a - this.shown.a)) * 20;
    if (!this.stale && this.shown && (now - this.shown.t < 60 || moved < .15 && now - this.shown.t < 1000)) return;
    const c = $("minimap"), w = c.clientWidth, h = c.clientHeight; if (!w) return;
    const dpr = Math.min(2, devicePixelRatio), g = this.pen ||= c.getContext("2d");
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    this.stale = false; this.shown = { x: car.x, y: car.y, a: car.a, t: now };
    const r = this.active, k = w / (this.env.foot() ? 220 : 420);
    this.map.paint(g, { w, h, x: car.x, y: car.y, px: w / 2, py: h * .64, k, turn: car.a - Math.PI / 2 }, { night: this.env.night(), route: r, done: r?.done, goal: r?.stop, me: car, dpr });
  }

  // ---------------------------------------------------------------- mapa grande

  ui() {
    const c = $("bigmap"), fingers = new Map(); let drag = 0, tap = null, span = 0;
    const spot = (e) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); fingers.set(e.pointerId, spot(e)); drag = 0; tap = fingers.size === 1 ? spot(e) : null; span = 0; $("search").blur(); });
    c.addEventListener("pointermove", (e) => {
      const old = fingers.get(e.pointerId); if (!old) return;
      const p = spot(e); fingers.set(e.pointerId, p);
      if (fingers.size === 1) { drag += Math.hypot(p[0] - old[0], p[1] - old[1]); if (drag > 6) { tap = null; this.view.x -= (p[0] - old[0]) / this.view.k; this.view.y += (p[1] - old[1]) / this.view.k; } }
      else {
        const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (span) { this.zoom(d / span, ...m); this.view.x -= (p[0] - old[0]) / 2 / this.view.k; this.view.y += (p[1] - old[1]) / 2 / this.view.k; }
        span = d;
      }
      this.redraw();
    });
    const lift = (e) => { if (e.type === "pointerup" && tap && fingers.size === 1) this.choose(this.named(...this.ground(...tap))); fingers.delete(e.pointerId); tap = null; span = 0; };
    c.addEventListener("pointerup", lift); c.addEventListener("pointercancel", lift);
    c.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * .006), ...spot(e)); this.redraw(); }, { passive: false });
    const middle = (f) => () => { this.zoom(f, c.clientWidth / 2, c.clientHeight / 2); this.redraw(); };
    $("closer").onclick = middle(1.7); $("wider").onclick = middle(1 / 1.7);
    $("locate").onclick = () => { Object.assign(this.view, { x: this.car.x, y: this.car.y, k: Math.max(.5, this.view.k) }); this.redraw(); };
    $("search").oninput = () => this.find();
    $("lookup").onsubmit = (e) => { e.preventDefault(); $("results").querySelector("button")?.click(); };
    $("gstart").onclick = () => { if (this.plan?.pts) { this.start(this.plan); this.env.close(); } };
    $("gquit").onclick = $("gstop").onclick = () => { this.stop(); this.card(); this.redraw(); this.env.focus(); };
    addEventListener("resize", () => { this.stale = true; if (this.env.isOpen()) this.redraw(); });
  }

  opened() { // o mapa grande acabou de abrir
    this.plan = null; $("search").value = ""; Object.assign(this.view, { x: this.car.x, y: this.car.y, k: .5 });
    this.find(); if (this.active) this.fit(this.active); this.redraw();
  }

  zoom(f, sx, sy) { const [x, y] = this.ground(sx, sy), v = this.view; v.k = Math.max(.012, Math.min(4, v.k * f)); const [x2, y2] = this.ground(sx, sy); v.x += x - x2; v.y += y - y2; }
  ground(sx, sy) { const c = $("bigmap"), { x, y, k } = this.view; return [x + (sx - c.clientWidth / 2) / k, y - (sy - c.clientHeight / 2) / k]; }

  fit({ pts }) { // enquadra a rota no espaço livre entre a busca e o cartão
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    const c = $("bigmap"), top = 110, low = c.clientHeight - $("trip").offsetTop + 24, k = Math.max(.012, Math.min(1.5, (c.clientWidth - 90) / (x1 - x0 + 1), (c.clientHeight - top - low) / (y1 - y0 + 1)));
    this.view = { k, x: (x0 + x1) / 2, y: (y0 + y1) / 2 - (low - top) / 2 / k };
  }

  redraw() {
    if (this.queued) return;
    this.queued = requestAnimationFrame(() => {
      this.queued = 0; const c = $("bigmap"), w = c.clientWidth, h = c.clientHeight, dpr = Math.min(2, devicePixelRatio); if (!w) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const r = this.plan?.pts ? this.plan : this.plan ? null : this.active, goal = this.plan?.stop || this.plan?.goal || this.active?.stop;
      this.map.paint(c.getContext("2d"), { w, h, ...this.view, px: w / 2, py: h / 2 }, { night: this.env.night(), route: r, done: r?.done, goal, me: this.car, labels: true, dpr });
    });
  }

  named(x, y) { // ponto tocado no mapa: leva o nome da rua mais próxima
    const q = this.net && snap(this.net, x, y, (e) => this.net.name[e] ? 0 : 25, 600), name = q && this.net.names[this.net.name[q.e]];
    return { name: name || "Ponto no mapa", sub: this.env.hoodAt(x, y)?.name || "", x, y };
  }

  async choose(goal) {
    const plan = this.plan = { goal }; $("search").value = ""; this.find(true); this.redraw();
    const r = await this.route(goal).catch(() => null);
    if (this.plan !== plan) return;
    if (r) this.plan = r; else plan.failed = true;
    this.card(); if (r) this.fit(r); this.redraw(); if (r) $("gstart").focus({ preventScroll: true });
  }

  card() {
    const p = this.plan, r = p || this.active; $("trip").hidden = !r || !$("results").hidden; if (!r) return; // a lista da busca fica com o espaço do cartão
    $("tname").textContent = r.goal.name; $("tsub").textContent = r.goal.sub || "";
    $("tinfo").textContent = p?.failed ? (this.broken ? "O mapa de ruas não carregou." : "Não há caminho até lá.") : r.pts ? `${km(r.length - r.done)}, cerca de ${minutes(r.time * (r.length - r.done) / (r.length || 1))}${r.foot ? " a pé" : ""}` : "Calculando a rota…";
    $("gstart").hidden = !p || !!p.failed; $("gstart").disabled = !p?.pts; $("gquit").hidden = !this.active;
  }

  // ---------------------------------------------------------------- busca

  index() {
    if (this.list) return this.list;
    const { net, env } = this, list = [], add = (o, w) => { const key = plain(o.name); list.push({ ...o, key, words: plain(o.name + " " + (o.sub || "")).split(" "), bare: key.replace(/^(avenida|rua|travessa|praca|rodovia|via|alameda|vila|estrada|escola|hospital|shopping) /, ""), w }); };
    for (const s of env.spots) add(s, 0);
    for (const h of this.map.names) add({ name: h.name, sub: "Bairro", x: h.x, y: h.y }, .15);
    for (const [name, sub, x, y] of net.places) add({ name, sub, x: x / 10, y: y / 10, hood: true }, .5);
    const top = new Uint8Array(net.names.length); // avenidas antes de ruas com o mesmo nome
    for (let e = 0; e < net.E; e++) top[net.name[e]] = Math.max(top[net.name[e]], prioOf(net, e));
    net.names.forEach((name, i) => { if (name) add({ name, street: i }, .5 - top[i] * .08); });
    return this.list = list;
  }

  streets({ street, name }) { // uma rua comprida ou um nome repetido: uma opção por bairro, nos trechos maiores
    const { net } = this, by = new Map();
    for (let e = 0; e < net.E; e++) if (net.name[e] === street && !(net.flag[e] & ISLAND)) {
      const x = (net.x[net.a[e]] + net.x[net.b[e]]) / 2, y = (net.y[net.a[e]] + net.y[net.b[e]]) / 2, sub = this.env.hoodAt(x, y)?.name || "Fortaleza";
      if (!by.has(sub)) by.set(sub, { sub, l: 0, x: 0, y: 0, at: [] });
      const b = by.get(sub); b.l += net.len[e]; b.x += x * net.len[e]; b.y += y * net.len[e]; b.at.push([x, y]);
    }
    return [...by.values()].sort((a, b) => b.l - a.l).slice(0, 3).map((b) => { const near = b.at.sort((p, q) => Math.hypot(p[0] - b.x / b.l, p[1] - b.y / b.l) - Math.hypot(q[0] - b.x / b.l, q[1] - b.y / b.l))[0]; return { name, sub: b.sub, x: near[0], y: near[1], road: name }; });
  }

  find(hide) {
    const box = $("results"), q = plain($("search").value), { car } = this; box.replaceChildren(); box.hidden = !!hide || !!(this.plan || this.active) && !q; this.card();
    if (box.hidden) return;
    const note = (t) => { const p = document.createElement("p"); p.textContent = t; box.append(p); };
    if (!this.net) return note(this.broken ? "O mapa de ruas não carregou. Recarregue a página para tentar de novo." : "Carregando o mapa de ruas…");
    const far = (o) => Math.hypot(o.x - car.x, o.y - car.y); let found;
    if (!q) found = [...this.env.spots].sort((a, b) => far(a) - far(b));
    else {
      const t = q.split(" "), hits = [];
      for (const o of this.index()) if (t.every((a) => o.words.some((b) => b.startsWith(a)))) hits.push([(o.key === q || o.bare === q ? 0 : o.key.startsWith(q) || o.bare.startsWith(q) ? 1 : 2) + o.w + (o.street === undefined ? far(o) / 6e4 : .1) + o.name.length / 400, o]);
      found = hits.sort((a, b) => a[0] - b[0]).slice(0, 12).flatMap(([, o]) => o.street === undefined ? [o.hood ? { ...o, sub: [o.sub, this.env.hoodAt(o.x, o.y)?.name].filter(Boolean).join(", ") } : o] : this.streets(o)).slice(0, 12);
    }
    for (const o of found) {
      const b = document.createElement("button"), s = document.createElement("span"), d = document.createElement("em"); b.type = "button"; b.append(o.name, d, s); s.textContent = o.sub || ""; d.textContent = km(far(o));
      b.onclick = () => this.choose({ name: o.name, sub: o.sub, x: o.x, y: o.y, road: o.road }); box.append(b);
    }
    if (!found.length) note("Nada com esse nome. Tente outra palavra ou toque no mapa.");
  }
}
