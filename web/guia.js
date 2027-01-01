// Worker do GPS: baixa a rede de ruas uma vez e calcula rotas sem travar o jogo.
import { ISLAND, bend, decode, head, open, prioOf } from "./rede.js";

let net, banned, cost, from, mark, round = 0;

const TOP = 20; // m/s: nenhum trecho é mais rápido que isso, então a estimativa nunca passa do custo real

function turnCost(j, k) { // segundos perdidos na conversão
  if (k === (j ^ 1)) return 90; // meia-volta na própria rua
  const t = bend(net, j, k), d = Math.abs(t);
  return d > 2.6 ? 30 : d > .6 ? t > 0 ? 7 : 4 : 0;
}

class Heap {
  constructor() { this.k = []; this.f = []; }
  push(f, k) {
    let i = this.k.length; this.k.push(k); this.f.push(f);
    while (i) { const p = i - 1 >> 1; if (this.f[p] <= f) break; this.k[i] = this.k[p]; this.f[i] = this.f[p]; i = p; }
    this.k[i] = k; this.f[i] = f;
  }
  pop() {
    const top = this.k[0], f = this.f.pop(), k = this.k.pop(), n = this.k.length;
    if (!n) return top;
    let i = 0;
    for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && this.f[c + 1] < this.f[c]) c++; if (this.f[c] >= f) break; this.k[i] = this.k[c]; this.f[i] = this.f[c]; i = c; }
    this.k[i] = k; this.f[i] = f;
    return top;
  }
}

// A* sobre arcos, para poder cobrar e proibir conversões. starts: [arco, posição nele, custo extra]; ends: [arco, posição].
function route(starts, ends, goal, foot, strict) {
  const pace = (k) => foot ? prioOf(net, k >> 1) === 6 ? 1.2 : 1.9 : net.speed[k >> 1] / 3.6, top = foot ? 1.9 : TOP;
  const ahead = (k) => { const v = head(net, k); return Math.hypot(net.x[v] - goal[0], net.y[v] - goal[1]) / top; };
  const heap = new Heap(), end = new Map(ends); round++;
  let best = Infinity, last = -1, direct = -1;
  const visit = (k, c, j) => { if (mark[k] === round && cost[k] <= c) return; mark[k] = round; cost[k] = c; from[k] = j; heap.push(c + ahead(k), k); };
  for (const [k, at, extra] of starts) {
    if (end.has(k) && end.get(k) >= at) { const c = extra + (end.get(k) - at) / pace(k); if (c < best) { best = c; direct = k; } }
    visit(k, extra + (net.len[k >> 1] - at) / pace(k), -1);
  }
  while (heap.k.length && heap.f[0] < best) {
    const f = heap.f[0], j = heap.pop(), v = head(net, j);
    if (f > cost[j] + ahead(j) + 1e-6) continue; // já saiu por um caminho melhor
    for (let i = net.start[v]; i < net.start[v + 1]; i++) {
      const k = net.out[i];
      if (!open(net, k, foot) || !foot && net.flag[k >> 1] & ISLAND || strict && !foot && banned.has(j * net.E * 2 + k)) continue;
      const c = cost[j] + (foot ? 0 : turnCost(j, k));
      if (end.has(k)) { const t = c + end.get(k) / pace(k); if (t < best) { best = t; last = j; direct = k; } }
      visit(k, c + net.len[k >> 1] / pace(k), j);
    }
  }
  if (direct < 0) return null;
  const arcs = [direct], seen = new Set();
  for (let j = last; j >= 0 && !seen.has(j); j = from[j]) { arcs.push(j); seen.add(j); }
  return { arcs: arcs.reverse(), time: best };
}

onmessage = async ({ data }) => {
  const { id } = data;
  try {
    if (data.url) {
      const res = await fetch(data.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      net = decode(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      banned = new Set(); for (let i = 0; i < net.bans.length; i += 2) banned.add(net.bans[i] * net.E * 2 + net.bans[i + 1]);
      cost = new Float64Array(net.E * 2); from = new Int32Array(net.E * 2); mark = new Uint32Array(net.E * 2);
      postMessage({ id, out: net }); // vai uma cópia; a daqui continua servindo às rotas
      return;
    }
    const { starts, ends, goal, foot } = data;
    postMessage({ id, out: route(starts, ends, goal, foot, true) || route(starts, ends, goal, foot, false) });
  } catch (e) {
    postMessage({ id, error: String(e.message || e) });
  }
};
