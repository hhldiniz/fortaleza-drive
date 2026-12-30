// Letreiros com os nomes reais do OpenStreetMap. Os textos ficam em uma textura
// de um canal só; as cores vêm de cada vértice.
import * as THREE from "three";
import { lin, merge } from "./util.js";

const W = 2048, ROW = 48, FONT = '800 34px Overpass, system-ui, sans-serif';

export async function buildSigns(city) {
  await document.fonts.load(FONT, "Ação").catch(() => {});
  const ids = [...new Set([...city.signs, ...city.totems].map((s) => s[0]))];
  const cv = document.createElement("canvas"); cv.width = cv.height = W;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.font = FONT;
  const spot = new Map();
  let x = 0, y = 0, page = 0;
  for (const id of ids) {
    const w = Math.min(W, Math.ceil(g.measureText(city.names[id]).width) + 28);
    if (x + w > W) { x = 0; y += ROW; }
    if (y + ROW > W) { y = 0; page++; }
    spot.set(id, { x, y, w, page }); x += w;
  }
  const data = new Uint8Array(W * W * (page + 1));
  for (let k = 0; k <= page; k++) {
    g.fillStyle = "#000"; g.fillRect(0, 0, W, W);
    g.fillStyle = "#fff"; g.font = FONT; g.textAlign = "center"; g.textBaseline = "middle";
    for (const [id, s] of spot) if (s.page === k) g.fillText(city.names[id], s.x + s.w / 2, s.y + ROW / 2 + 3, s.w - 8);
    const d = g.getImageData(0, 0, W, W).data;
    for (let i = 0; i < W * W; i++) data[k * W * W + i] = d[i * 4];
  }
  const tex = new THREE.DataArrayTexture(data, W, W, page + 1);
  Object.assign(tex, { format: THREE.RedFormat, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
  tex.onUpdate = () => { tex.image.data = null; tex.onUpdate = null; };

  const P = [], T = [], B = [], F = [], I = [], poles = [];
  const add = (id, cx, cy, a, z, h, max, col) => { // painel centrado, virado para o ângulo a
    const s = spot.get(id), [bg, fg] = city.pal[col], b = lin(bg || "#ffffff"), f = lin(fg);
    let w = h * s.w / ROW;
    if (w > max) { h *= max / w; w = max; }
    const rx = -Math.sin(a) * w / 2, ry = Math.cos(a) * w / 2, v = P.length / 3;
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      P.push(cx + rx * i, z + h / 2 * j, -(cy + ry * i));
      T.push((s.x + (i + 1) / 2 * s.w) / W, (s.y + (1 - j) / 2 * ROW) / W, s.page);
      B.push(b[0], b[1], b[2], bg ? 255 : 0); F.push(f[0], f[1], f[2]);
    }
    I.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };
  for (const [id, sx, sy, deg, z, h, max, col] of city.signs) add(id, sx / 10, sy / 10, deg * Math.PI / 1800, z / 10, h / 100, max / 10, col);
  for (const [id, sx, sy, deg, col] of city.totems) {
    const a = deg * Math.PI / 180, px = sx / 10, py = sy / 10;
    for (const k of [0, Math.PI]) add(id, px + Math.cos(a + k) * .16, py + Math.sin(a + k) * .16, a + k, 5.1, 1.5, 3.2, col);
    poles.push([new THREE.BoxGeometry(.3, 6, 3.4).rotateY(a).translate(px, 3, -py), city.pal[col][0] || "#ffffff"]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("tc", new THREE.Float32BufferAttribute(T, 3));
  geo.setAttribute("bg", new THREE.BufferAttribute(new Uint8Array(B), 4, true));
  geo.setAttribute("fg", new THREE.BufferAttribute(new Uint8Array(F), 3, true));
  geo.setIndex(I);
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.smap = { value: tex };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 tc, fg; attribute vec4 bg; varying vec3 vTc, vFg; varying vec4 vBg;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTc = tc; vFg = fg; vBg = bg;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform highp sampler2DArray smap; varying vec3 vTc, vFg; varying vec4 vBg;")
      .replace("#include <color_fragment>", "float ink = texture(smap, vTc).r;\ndiffuseColor = vec4(mix(vBg.rgb, vFg, ink) * .92, max(vBg.a, ink));");
  };
  const mesh = new THREE.Mesh(geo, mat), group = new THREE.Group();
  mesh.frustumCulled = false; mesh.renderOrder = 2; group.add(mesh);
  if (poles.length) { const p = new THREE.Mesh(merge(poles), new THREE.MeshLambertMaterial({ vertexColors: true })); p.castShadow = true; group.add(p); }
  return group;
}
