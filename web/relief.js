// Altitude do terreno: uma grade única para a cidade, usada pela página e pelos workers.
// Cada célula vira dois triângulos (diagonal sudoeste–nordeste), iguais aos do desenho.
let R = { x0: 0, y0: 0, nx: 2, ny: 2, g: 25, h: new Float32Array(4) };

export function decodeRelief([x0, y0, nx, ny, g, unit], bytes) { // desfaz Terrain.pack
  const h = new Int32Array(nx * ny);
  for (let k = 0, i = 0; k < h.length; k++) {
    let d = 0, s = 0, b;
    do { b = bytes[i++]; d |= (b & 127) << s; s += 7; } while (b > 127);
    d = d & 1 ? -(d + 1) / 2 : d / 2;
    const left = k % nx ? h[k - 1] : 0, up = k >= nx ? h[k - nx] : 0;
    h[k] = d + left + up - (k % nx && k >= nx ? h[k - nx - 1] : 0);
  }
  return { x0, y0, nx, ny, g, h: Float32Array.from(h, (v) => v * unit) };
}
export const setRelief = (r) => { R = r; };
export const reliefBox = () => [R.x0, R.y0, R.x0 + (R.nx - 1) * R.g, R.y0 + (R.ny - 1) * R.g];

// Altitude em (x, y). m > 1 usa só um a cada m nós: a versão grossa, para ver de longe.
export function H(x, y, m = 1) {
  const g = R.g * m, nx = Math.floor((R.nx - 1) / m), ny = Math.floor((R.ny - 1) / m);
  let u = (x - R.x0) / g, v = (y - R.y0) / g;
  u = u < 0 ? 0 : u > nx - 1e-6 ? nx - 1e-6 : u; v = v < 0 ? 0 : v > ny - 1e-6 ? ny - 1e-6 : v;
  const i = Math.floor(u), j = Math.floor(v), k = (j * R.nx + i) * m, h = R.h, up = R.nx * m;
  u -= i; v -= j;
  const a = h[k], d = h[k + up + m];
  if (u > v) { const b = h[k + m]; return a + (b - a) * u + (d - b) * v; }
  const c = h[k + up];
  return a + (d - c) * u + (c - a) * v;
}

const cut = (P, a, b, c) => { // parte do polígono em que a·x + b·y >= c
  const out = [], n = P.length;
  let px = P[n - 2], py = P[n - 1], pd = a * px + b * py - c;
  for (let i = 0; i < n; i += 2) {
    const x = P[i], y = P[i + 1], d = a * x + b * y - c;
    if (d >= 0 !== pd >= 0) { const t = pd / (pd - d); out.push(px + (x - px) * t, py + (y - py) * t); }
    if (d >= 0) out.push(x, y);
    px = x; py = y; pd = d;
  }
  return out;
};

// Recorta um polígono convexo [x, y, ...] pelos triângulos da grade e chama emit para cada
// pedaço, que assim assenta exatamente no terreno. box limita a área: [x0, y0, x1, y1].
export function drape(P, emit, m = 1, box = null) {
  const g = R.g * m, E = 1e-7;
  if (box) {
    P = cut(P, 1, 0, box[0]); if (P.length > 4) P = cut(P, -1, 0, -box[2]);
    if (P.length > 4) P = cut(P, 0, 1, box[1]); if (P.length > 4) P = cut(P, 0, -1, -box[3]);
    if (P.length < 6) return;
  }
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); }
  const i0 = Math.floor((x0 - R.x0) / g + E), i1 = Math.max(i0, Math.ceil((x1 - R.x0) / g - E) - 1);
  for (let i = i0; i <= i1; i++) {
    const X = R.x0 + i * g;
    let A = P;
    if (i > i0) A = cut(A, 1, 0, X);
    if (i < i1 && A.length > 4) A = cut(A, -1, 0, -X - g);
    if (A.length < 6) continue;
    let y0 = Infinity, y1 = -Infinity;
    for (let k = 1; k < A.length; k += 2) { y0 = Math.min(y0, A[k]); y1 = Math.max(y1, A[k]); }
    const j0 = Math.floor((y0 - R.y0) / g + E), j1 = Math.max(j0, Math.ceil((y1 - R.y0) / g - E) - 1);
    for (let j = j0; j <= j1; j++) {
      const Y = R.y0 + j * g;
      let B = A;
      if (j > j0) B = cut(B, 0, 1, Y);
      if (j < j1 && B.length > 4) B = cut(B, 0, -1, -Y - g);
      if (B.length < 6) continue;
      let lo = 0, hi = 0; // de que lado da diagonal x - y = X - Y
      for (let k = 0; k < B.length; k += 2) { const d = B[k] - B[k + 1] - X + Y; if (d < -1e-6) lo = 1; else if (d > 1e-6) hi = 1; }
      if (lo && hi) {
        const a = cut(B, 1, -1, X - Y), b = cut(B, -1, 1, Y - X);
        if (a.length > 4) emit(a);
        if (b.length > 4) emit(b);
      } else emit(B);
    }
  }
}
