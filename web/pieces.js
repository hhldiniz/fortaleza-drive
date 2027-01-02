// Peças comuns aos modelos feitos à mão (web/landmarks.js, web/sites.js e web/churches.js): sólidos, texturas desenhadas e tubos.
import * as THREE from "./vendor/three.module.min.js";
import { lit } from "./lamps.js";
import { merge } from "./util.js";

export const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
export const tri = (half, y0, y1, depth) => new THREE.ExtrudeGeometry(new THREE.Shape([[-half, y0], [half, y0], [0, y1]].map(([a, b]) => new THREE.Vector2(a, b))), { depth, bevelEnabled: false });
export const ridgeX = (x0, x1, half, y0, y1, z = 0) => tri(half, y0, y1, x1 - x0).rotateY(Math.PI / 2).translate(x0, 0, z); // cumeeira ao longo de x
export const ridgeZ = (z0, z1, half, y0, y1, x = 0) => tri(half, y0, y1, z1 - z0).translate(x, 0, z0);
export const spire = (x, z, r, y0, y1, n = 8) => new THREE.ConeGeometry(r, y1 - y0, n).rotateY(Math.PI / n).translate(x, (y0 + y1) / 2, z);
export const solid = (parts) => { const m = new THREE.Mesh(merge(parts), lit(new THREE.MeshLambertMaterial({ vertexColors: true }))); m.castShadow = m.receiveShadow = true; return m; };

export function canvas(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
export function plate(tex, w, h, x, y, z, ry) { // y = base
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lit(new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: .4 })));
  m.position.set(x, y + h / 2, z); m.rotation.y = ry; m.receiveShadow = true;
  return m;
}

export function textured(g, geo, map, more = {}) { // malha com textura repetida, vista dos dois lados
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const m = new THREE.Mesh(geo, lit(new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, ...more }))); m.castShadow = m.receiveShadow = true; g.add(m);
  return m;
}
export function join(list) { // geometrias com a mesma textura numa só
  const geo = new THREE.BufferGeometry(), all = list.map((x) => x.index ? x.toNonIndexed() : x);
  for (const [k, n] of [["position", 3], ["normal", 3], ["uv", 2]]) geo.setAttribute(k, new THREE.Float32BufferAttribute(all.flatMap((x) => [...x.attributes[k].array]), n));
  return geo;
}
export const noise = (x, y, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
export function tubes() { // junta tubos de três lados numa geometria
  const pos = [], nor = [], turn = Math.PI * 2 / 3;
  const bar = (a, b, r) => {
    const d = b.clone().sub(a).normalize(), u = new THREE.Vector3(Math.abs(d.y) > .9 ? 1 : 0, Math.abs(d.y) > .9 ? 0 : 1, 0).cross(d).normalize(), v = d.clone().cross(u);
    const e = [0, 1, 2].map((k) => u.clone().multiplyScalar(Math.cos(k * turn) * r).addScaledVector(v, Math.sin(k * turn) * r));
    for (let k = 0; k < 3; k++) { const p = e[k], q = e[(k + 1) % 3], n = p.clone().add(q).normalize(); for (const [m, w] of [[a, p], [a, q], [b, q], [a, p], [b, q], [b, p]]) { pos.push(m.x + w.x, m.y + w.y, m.z + w.z); nor.push(n.x, n.y, n.z); } }
  };
  const geometry = () => { const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); return geo; };
  return { bar, geometry };
}
export function pitch(P, L, W, y, tilt = 0) { // gramado de L x W m com as linhas de um campo de 105 x 68 m; as traves vão para P
  const px = 9, TURN = Math.PI * 2, lawn = new THREE.Mesh(new THREE.PlaneGeometry(L + 16, W + 16), lit(new THREE.MeshLambertMaterial({ map: canvas((L + 16) * px | 0, (W + 16) * px | 0, (k, w, h) => {
    k.fillStyle = "#4f8040"; k.fillRect(0, 0, w, h); k.translate(w / 2, h / 2); k.scale(px, px);
    for (let i = 0; i < 18; i++) for (let j = 0; j < 12; j++) { k.fillStyle = ["#4c7f3c", "#548a42", "#5c9449"][i % 2 + j % 2]; k.fillRect(-L / 2 + i * L / 18, -W / 2 + j * W / 12, L / 18 + .1, W / 12 + .1); }
    const A = 52.5, B = 34, ring = (x, r, a, b) => { k.beginPath(); k.arc(x, 0, r, a, b); k.stroke(); };
    k.strokeStyle = "#eef2ea"; k.lineWidth = .22; k.strokeRect(-A, -B, 2 * A, 2 * B); k.beginPath(); k.moveTo(0, -B); k.lineTo(0, B); k.stroke(); ring(0, 9.15, 0, TURN);
    for (const s of [-1, 1]) { k.strokeRect(s > 0 ? A - 16.5 : -A, -20.16, 16.5, 40.32); k.strokeRect(s > 0 ? A - 5.5 : -A, -9.16, 5.5, 18.32); const m = s > 0 ? Math.PI : 0; ring(s * (A - 11), 9.15, m - .926, m + .926); }
  }) })));
  lawn.rotation.set(-Math.PI / 2, 0, tilt); lawn.position.y = y; lawn.receiveShadow = true;
  for (const s of [-1, 1]) P.push([box(-.06, .06, 0, 2.44, -3.72, -3.6).translate(s * 52.5, y, 0).rotateY(tilt), 0xffffff], [box(-.06, .06, 0, 2.44, 3.6, 3.72).translate(s * 52.5, y, 0).rotateY(tilt), 0xffffff], [box(-.06, .06, 2.44, 2.56, -3.72, 3.72).translate(s * 52.5, y, 0).rotateY(tilt), 0xffffff]);
  return lawn;
}
