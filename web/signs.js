// Letreiros com os nomes reais do OpenStreetMap. Os textos ficam em uma textura
// de um canal só por bloco; as cores vêm de cada vértice.
import * as THREE from "./vendor/three.module.min.js";
import { lin, merge } from "./util.js";
import { H } from "./relief.js";

const ROW = 48, FONT = '800 34px Overpass, system-ui, sans-serif';

export const signFont = () => document.fonts.load(FONT, "Ação").catch(() => {});
let paper = null; // tela reaproveitada por todos os blocos

export function buildSigns({ names, signs, totems, corners }, pal, poleMat, ox, oy) {
  const ids = [...new Set([...[...signs, ...totems].map((s) => s[0]), ...corners.flatMap((c) => c.slice(0, 2))])], W = ids.length > 40 ? 2048 : 1024;
  paper ||= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const g = paper, spot = new Map();
  g.font = FONT;
  let x = 0, y = 0;
  for (const id of ids) {
    const w = Math.min(W, Math.ceil(g.measureText(names[id]).width) + 28);
    if (x + w > W) { x = 0; y += ROW; }
    spot.set(id, { x, y, w }); x += w;
  }
  const tall = y + ROW;
  g.canvas.width = W; g.canvas.height = tall; // também limpa
  g.fillStyle = "#000"; g.fillRect(0, 0, W, tall);
  g.fillStyle = "#fff"; g.font = FONT; g.textAlign = "center"; g.textBaseline = "middle";
  for (const [id, s] of spot) g.fillText(names[id], s.x + s.w / 2, s.y + ROW / 2 + 3, s.w - 8);
  const d = g.getImageData(0, 0, W, tall).data, data = new Uint8Array(W * tall);
  for (let i = 0; i < data.length; i++) data[i] = d[i * 4];
  const tex = new THREE.DataTexture(data, W, tall, THREE.RedFormat);
  Object.assign(tex, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8, needsUpdate: true });
  tex.onUpdate = () => { tex.image.data = null; tex.onUpdate = null; };

  const P = [], T = [], B = [], F = [], I = [], poles = [];
  const add = (id, cx, cy, a, z, h, max, col) => { // painel centrado, virado para o ângulo a
    const s = spot.get(id), [bg, fg] = pal[col], b = lin(bg || "#ffffff"), f = lin(fg);
    z += H(cx + ox, cy + oy);
    let w = h * s.w / ROW;
    if (w > max) { h *= max / w; w = max; }
    const rx = -Math.sin(a) * w / 2, ry = Math.cos(a) * w / 2, v = P.length / 3;
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      P.push(cx + rx * i, z + h / 2 * j, -(cy + ry * i));
      T.push((s.x + (i + 1) / 2 * s.w) / W, (s.y + (1 - j) / 2 * ROW) / tall);
      B.push(b[0], b[1], b[2], bg ? 255 : 0); F.push(f[0], f[1], f[2]);
    }
    I.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };
  for (const [id, sx, sy, deg, z, h, max, col] of signs) add(id, sx / 10, sy / 10, deg * Math.PI / 1800, z / 10, h / 100, max / 10, col);
  for (const [id, sx, sy, deg, col] of totems) {
    const a = deg * Math.PI / 180, px = sx / 10, py = sy / 10;
    for (const k of [0, Math.PI]) add(id, px + Math.cos(a + k) * .16, py + Math.sin(a + k) * .16, a + k, 5.1, 1.5, 3.2, col);
    poles.push([new THREE.BoxGeometry(.3, 6.5, 3.4).rotateY(a).translate(px, 2.75 + H(px + ox, py + oy), -py), pal[col][0] || "#ffffff"]);
  }
  for (const [a, b, sx, sy, da, db] of corners) for (const [id, deg, z] of [[a, da, 3.12], [b, db, 2.72]]) { // placa azul ao longo de cada rua, lida dos dois lados
    const n = (deg + 90) * Math.PI / 180;
    for (const k of [0, Math.PI]) add(id, sx / 10 + Math.cos(n + k) * .04, sy / 10 + Math.sin(n + k) * .04, n + k, z, .36, 1.7, pal.length - 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("tc", new THREE.Float32BufferAttribute(T, 2));
  geo.setAttribute("bg", new THREE.BufferAttribute(new Uint8Array(B), 4, true));
  geo.setAttribute("fg", new THREE.BufferAttribute(new Uint8Array(F), 3, true));
  geo.setIndex(I);
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.smap = { value: tex };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 tc; attribute vec3 fg; attribute vec4 bg; varying vec2 vTc; varying vec3 vFg; varying vec4 vBg;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTc = tc; vFg = fg; vBg = bg;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D smap; varying vec2 vTc; varying vec3 vFg; varying vec4 vBg;")
      .replace("#include <color_fragment>", "float ink = texture(smap, vTc).r;\ndiffuseColor = vec4(mix(vBg.rgb, vFg, ink) * .92, max(vBg.a, ink));");
  };
  const mesh = new THREE.Mesh(geo, mat), group = new THREE.Group();
  mesh.userData.own = tex; mesh.renderOrder = 2; group.add(mesh);
  if (poles.length) { const p = new THREE.Mesh(merge(poles), poleMat); p.castShadow = true; group.add(p); }
  return group;
}
