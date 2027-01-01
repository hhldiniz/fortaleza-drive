// A rede de ruas da cidade inteira (web/rede.bin.gz, feita por tools/rede.py), para o mapa e o GPS.
// Trecho = pedaço de rua entre dois cruzamentos. Arco = trecho * 2, ou + 1 se percorrido ao contrário.
import { eachSeg, indexSegs, onSeg } from "./util.js";

export const ONE = 1, ROUND = 16, ISLAND = 32; // bits de flag; a prioridade fica nos bits 1 a 3
export const prioOf = (net, e) => net.flag[e] >> 1 & 7;

export function decode(buf) { // roda no worker
  const size = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const { nos: N, trechos: E, pontos: P, proibidas } = head;
  let at = 4 + size;
  const take = (Type, n) => { const a = new Type(buf, at, n); at += a.byteLength; return a; };
  const sum = (d, k) => { const o = new Float32Array(d.length); let s = 0; for (let i = 0; i < d.length; i++) o[i] = (s += d[i]) * k; return o; };
  const x = sum(take(Int32Array, N), .1), y = sum(take(Int32Array, N), .1), da = take(Int32Array, E), db = take(Int32Array, E);
  const bans = take(Int32Array, proibidas * 2).slice(), d = take(Int16Array, P * 2), name = take(Uint16Array, E).slice(), count = take(Uint16Array, E), flag = take(Uint8Array, E).slice(), speed = take(Uint8Array, E).slice();
  const a = new Uint32Array(E), b = new Uint32Array(E), first = new Uint32Array(E + 1), mid = new Float32Array(P * 2), len = new Float32Array(E), turn = new Float32Array(E * 4);
  const segs = new Float32Array((E + P) * 4), ref = new Uint32Array(E + P);
  let n = 0, q = 0, prev = 0;
  for (let e = 0; e < E; e++) {
    a[e] = prev += da[e]; b[e] = a[e] + db[e]; first[e] = n;
    let px = x[a[e]], py = y[a[e]], l = 0;
    for (let i = 0; i <= count[e]; i++) {
      let qx = x[b[e]], qy = y[b[e]];
      if (i < count[e]) { qx = mid[n * 2] = px + d[n * 2] / 10; qy = mid[n * 2 + 1] = py + d[n * 2 + 1] / 10; n++; }
      segs.set([px, py, qx, qy], q * 4); ref[q++] = e; l += Math.hypot(qx - px, qy - py); px = qx; py = qy;
    }
    len[e] = l;
  }
  first[E] = n;
  const net = { N, E, x, y, a, b, name, flag, speed, first, mid, len, turn, bans, names: head.nomes, places: head.lugares, index: indexSegs(segs, 200), ref };
  for (let k = 0; k < E * 2; k++) { // rumo ao entrar no arco e ao sair dele, medido a 12 m da ponta
    const p = shape(net, k), last = p.length - 2, away = (i, m) => Math.hypot(p[m] - p[i], p[m + 1] - p[i + 1]) >= 12;
    let m = 2; while (m < last && !away(0, m)) m += 2;
    turn[k * 2] = Math.atan2(p[m + 1] - p[1], p[m] - p[0]);
    m = last - 2; while (m > 0 && !away(last, m)) m -= 2;
    turn[k * 2 + 1] = Math.atan2(p[last + 1] - p[m + 1], p[last] - p[m]);
  }
  // Arcos que saem de cada nó, mesmo os de contramão (quem anda a pé usa).
  const start = net.start = new Uint32Array(N + 1);
  for (let k = 0; k < E * 2; k++) start[tail(net, k) + 1]++;
  for (let v = 0; v < N; v++) start[v + 1] += start[v];
  const put = start.slice(); net.out = new Uint32Array(E * 2);
  for (let k = 0; k < E * 2; k++) net.out[put[tail(net, k)]++] = k;
  return net;
}

export const tail = (net, k) => k & 1 ? net.b[k >> 1] : net.a[k >> 1]; // nó de onde o arco sai
export const head = (net, k) => k & 1 ? net.a[k >> 1] : net.b[k >> 1]; // nó a que ele chega
export const open = (net, k, foot) => foot || !(k & 1 && net.flag[k >> 1] & ONE); // dá para seguir nesse sentido?
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const bend = (net, j, k) => wrap(net.turn[k * 2] - net.turn[j * 2 + 1]); // giro de um arco para o seguinte; positivo = esquerda

export function shape(net, k) { // pontos do arco: [x, y, x, y, ...]
  const e = k >> 1, p = [net.x[net.a[e]], net.y[net.a[e]]];
  for (let i = net.first[e] * 2; i < net.first[e + 1] * 2; i++) p.push(net.mid[i]);
  p.push(net.x[net.b[e]], net.y[net.b[e]]);
  if (!(k & 1)) return p;
  const r = []; for (let i = p.length - 2; i >= 0; i -= 2) r.push(p[i], p[i + 1]);
  return r;
}

// Trecho mais perto do ponto: { e, x, y, d, at }, com at = distância desde o começo do trecho.
// worse(e, dx, dy) soma metros a quem é menos provável; 1e6 descarta o trecho.
export function snap(net, x, y, worse, reach = 3000) {
  let best = null;
  for (let r = 60; r <= reach && !best; r *= 3) eachSeg(net.index, x, y, r, (s) => {
    const e = net.ref[s.k], q = onSeg(x, y, s);
    if (q.d > r) return;
    const l = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1, score = q.d + worse(e, (s.bx - s.ax) / l, (s.by - s.ay) / l);
    if (score >= 1e6) return;
    if (!best || score < best.score) best = { score, e, k: s.k, x: q.x, y: q.y, d: q.d, part: Math.hypot(q.x - s.ax, q.y - s.ay) };
  });
  if (!best) return null;
  best.at = best.part;
  for (let k = best.k - 1, g = net.index.seg; k >= 0 && net.ref[k] === best.e; k--) best.at += Math.hypot(g[k * 4 + 2] - g[k * 4], g[k * 4 + 3] - g[k * 4 + 1]);
  return best;
}
