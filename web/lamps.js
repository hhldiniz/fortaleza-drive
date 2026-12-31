// Postes de luz. São milhares, então a luz no chão não vem de luzes de verdade: as manchas dos
// postes em volta do carro são desenhadas numa textura vista de cima, e cada material a consulta.
import * as THREE from "./vendor/three.module.min.js";
import { merge } from "./util.js";

const SIZE = 1024, SPAN = 1024, REACH = 21, HEAD = 8, ARM = 1.9; // texels e metros
const HOT = 0xffffff; // branco puro no modelo = luminária, que brilha
export const night = { map: { value: null }, box: { value: new THREE.Vector3() }, on: { value: 0 }, awake: { value: 0 }, inside: { value: 0 } };

const LIGHT = `
  uniform sampler2D lampMap; uniform vec3 lampBox; uniform float lampOn, awake, inside;
  vec3 lampLight(vec3 n, vec3 toEye) {
    if (lampOn <= 0.) return vec3(0.);
    vec3 w = cameraPosition - toEye * mat3(viewMatrix);
    vec2 uv = (w.xz - lampBox.xy) / lampBox.z, e = abs(uv - .5);
    vec4 t = texture2D(lampMap, uv);
    float above = w.y - t.g / max(t.r, 1e-3); // altura sobre o pé do poste: não ilumina o alto dos prédios nem o túnel embaixo
    float k = smoothstep(-6., -2., above) * (1. - smoothstep(4., 11., above)) * (1. - smoothstep(.44, .5, max(e.x, e.y)));
    return vec3(1., .80, .52) * lampOn * k * t.r * (.55 + .45 * dot(n, viewMatrix[1].xyz));
  }`;

// Faz um material Lambert ou Phong receber a luz dos postes. glow: branco puro do modelo brilha;
// own: luz própria, em GLSL (túneis e trincheiras; o carro, quando está dentro de um túnel).
export function lit(m, { glow = "", own = "" } = {}) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (sh, r) => {
    before.call(m, sh, r);
    Object.assign(sh.uniforms, { lampMap: night.map, lampBox: night.box, lampOn: night.on, awake: night.awake, inside: night.inside });
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n" + LIGHT)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse += (lampLight(normal, vViewPosition)${own && ` + vec3(1., .82, .58) * ${own} * .9`}) * BRDF_Lambert(diffuseColor.rgb) * 3.14159;
        ${glow && `if (min(vColor.r, vColor.g) > .94) totalEmissiveRadiance += vec3(1., .9, .72) * ${glow};`}`);
  };
  m.customProgramCacheKey = () => key + "|poste" + glow + own;
  return m;
}

function post() { // braço para +x
  const arm = new THREE.CylinderGeometry(.035, .05, 1.8, 4).rotateZ(-Math.PI / 2 + .28).translate(.87, HEAD - .28, 0);
  return merge([
    [new THREE.CylinderGeometry(.09, .16, HEAD, 6).translate(0, HEAD / 2 - .2, 0), 0x9a968c], [arm, 0x8a8d8f],
    [new THREE.BoxGeometry(.7, .09, .26).translate(ARM, HEAD + .03, 0), 0x6d7174], [new THREE.BoxGeometry(.6, .03, .22).translate(ARM, HEAD - .03, 0), HOT],
  ]);
}

export class Lamps {
  constructor() {
    this.geo = post();
    this.mat = lit(new THREE.MeshLambertMaterial({ vertexColors: true }), { glow: "lampOn * 1.5" });
    // Brilho da luminária: um ponto por poste, visto de longe.
    this.halo = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { on: night.on, px: { value: 720 } },
      vertexShader: `uniform float px; varying float vA;
        void main() { vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; float s = px * 1.5 / max(1., -p.z);
          gl_PointSize = clamp(s, 2.5, 90.); vA = min(1., s / 2.5) * exp(p.z / 900.); }`,
      fragmentShader: `uniform float on; varying float vA;
        void main() { float r = length(gl_PointCoord - .5) * 2.; float a = max(0., 1. - r); gl_FragColor = vec4(vec3(1., .82, .55) * (a * a * a * 1.1 + a * .12) * vA * on, 1.);\n#include <colorspace_fragment>\n}`,
    });
    this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, depthBuffer: false });
    night.map.value = this.rt.texture; night.box.value.set(0, 0, SPAN);
    const g = this.spots = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { box: night.box },
      vertexShader: `uniform vec3 box; attribute vec3 at; varying vec2 vP; varying float vH;
        void main() { vP = position.xy; vH = at.y; vec2 p = (at.xz + position.xy * ${REACH}. - box.xy) / box.z; gl_Position = vec4(p * 2. - 1., 0., 1.); }`,
      fragmentShader: `varying vec2 vP; varying float vH;
        void main() { float d = length(vP) * ${REACH}. / 7.5, i = pow(1. + d * d, -1.5) * smoothstep(1., .55, length(vP)) * 2.4; gl_FragColor = vec4(i, i * vH, 0., 1.); }`,
    }));
    m.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(m); this.eye = new THREE.Camera(); this.dirty = true;
  }

  build(list) { // list: x, altura, z e ângulo do braço de cada poste, no bloco
    const n = list.length / 4, M = new Float32Array(n * 16), P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const [x, y, z, a] = list.subarray(i * 4, i * 4 + 4), c = Math.cos(a), s = Math.sin(a);
      M.set([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x, y, z, 1], i * 16);
      P.set([x + c * ARM, y + HEAD - .1, z - s * ARM], i * 3);
    }
    const posts = new THREE.InstancedMesh(this.geo, this.mat, 0), g = new THREE.BufferGeometry();
    posts.count = n; posts.instanceMatrix = new THREE.InstancedBufferAttribute(M, 16); posts.castShadow = true; posts.computeBoundingSphere();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3));
    const halos = new THREE.Points(g, this.halo); halos.renderOrder = 5;
    return { posts, halos };
  }

  // Refaz a textura quando o carro se afasta do centro ou um bloco entra ou sai.
  update(renderer, tiles, x, y) {
    if (!(night.on.value > 0)) { this.dirty = true; return; }
    const box = night.box.value, far = Math.max(Math.abs(x - box.x - SPAN / 2), Math.abs(-y - box.y - SPAN / 2)) > 90;
    if (!this.dirty && !far) return;
    this.dirty = false;
    const step = SPAN / SIZE * 8; // centro em passos fixos, para as manchas não tremerem
    box.set(Math.round((x - SPAN / 2) / step) * step, Math.round((-y - SPAN / 2) / step) * step, SPAN);
    const at = [];
    for (const t of tiles.values()) {
      const P = t.halos?.geometry.attributes.position.array;
      for (let i = 0; P && i < P.length; i += 3) {
        const wx = P[i] + t.ox, wz = P[i + 2] - t.oy;
        if (wx > box.x - REACH && wx < box.x + SPAN + REACH && wz > box.y - REACH && wz < box.y + SPAN + REACH) at.push(wx, P[i + 1] - HEAD, wz);
      }
    }
    this.spots.dispose();
    this.spots.setAttribute("at", new THREE.InstancedBufferAttribute(new Float32Array(at.length ? at : [0, -1e3, 0]), 3)); this.spots.instanceCount = Math.max(1, at.length / 3);
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(this.scene, this.eye); renderer.setRenderTarget(null);
  }
}
