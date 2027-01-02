// Os veículos do trânsito (transito.js) na tela. Cada modelo é uma geometria só, repetida por instância: perto, o
// mesmo desenho dos carros do jogador; longe, uma versão de poucas faces. Luzes, setas e rodas saem do sombreador.
import * as THREE from "./vendor/three.module.min.js";
import { lit, night } from "./lamps.js";
import { MODELS } from "./models.js";
import { lin } from "./util.js";

// Que papel cada lista do modelo tem no sombreador.
const PART = { trim: 0, paint: 1, seam: 2, lamps: 3, tails: 4, back: 5, glass: 6, chrome: 7, left: 8, right: 9 };
const TONE = { lamps: 0xf2efe4, tails: 0x8f0f12, back: 0x9a9c9c, glass: 0x10161a, chrome: 0xb4b8bc, left: 0xb06a14, right: 0xb06a14 };
const DARK = 0x16181b, NEAR = 75;
const box = (x, y, z, w, h, d) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const wheel = (x, y, z, r, w) => [new THREE.CylinderGeometry(r, r, w, 14).rotateX(Math.PI / 2).translate(x, y, z), DARK, new THREE.CylinderGeometry(r * .6, r * .6, w + .02, 5).rotateX(Math.PI / 2).translate(x, y, z), 0xa9adb0];

function onibus(k) { // urbano de motor traseiro, com portas à direita
  const L = 5.9, S = 1.22;
  k.add("paint", box(0, 1.72, 0, L * 2, 2.6, S * 2)); k.add("trim", box(0, .42, 0, L * 2 - .3, .3, S * 2 - .1), DARK);
  k.add("trim", box(0, 3.1, 0, L * 2 - .5, .2, S * 2 - .3), 0xe4e4df); k.add("trim", box(-2.6, 3.26, 0, 2.4, .22, 1.5), 0xd8d8d2);
  for (const s of [1, -1]) {
    k.add("glass", box(0, 2.12, s * (S + .005), L * 2 - 1, .92, .02)); k.add("trim", box(0, 1.02, s * (S + .005), L * 2 - .1, .26, .02), 0x1d4fa0);
    for (let x = -4.4; x < 5; x += 1.5) k.add("trim", box(x, 2.12, s * (S + .012), .09, .94, .02), 0x202428);
    k.add("lamps", box(L + .01, .84, s * .88, .04, .2, .34)); k.add("tails", box(-L - .01, 1.05, s * 1.02, .04, .5, .2)); k.add("back", box(-L - .01, .72, s * 1.02, .04, .12, .2));
    k.add("trim", box(L + .22, 2.35, s * 1.32, .1, .42, .2), DARK);
  }
  for (const x of [4.7, .5, -4.6]) k.add("glass", box(x, 1.55, S + .02, 1.05, 2.1, .02));
  k.add("glass", box(L + .01, 1.95, 0, .03, 1.35, 2.2)); k.add("trim", box(L + .012, 2.82, 0, .03, .28, 1.9), 0x14171a); k.add("trim", box(L + .03, 2.82, 0, .02, .16, 1.3), 0xf0a020);
  k.add("glass", box(-L - .01, 2.3, 0, .03, .7, 1.9)); k.add("trim", box(-L - .012, 1.2, 0, .03, .7, 1.5), 0x202428);
  return { axles: [3.35, -2.9], track: 1.08, r: .48, tyre: 2.4, long: L, head: [L, .84, .88], stop: [-L, 1.05, 1.02] };
}

function moto(k) { // com quem pilota, de capacete
  const tilt = (g, a, x, y) => g.rotateZ(a).translate(x, y, 0);
  k.add("paint", box(.18, .86, 0, .46, .22, .26)); k.add("trim", box(-.28, .86, 0, .62, .1, .24), DARK); k.add("trim", box(0, .5, 0, .46, .34, .24), 0x3a3e43);
  k.add("paint", box(-.62, .8, 0, .3, .12, .2)); k.add("trim", tilt(new THREE.BoxGeometry(.07, .72, .14), .42, .56, .62), 0x8b8f93); k.add("trim", box(.42, 1.06, 0, .05, .05, .72), DARK);
  k.add("lamps", box(.58, .92, 0, .08, .17, .17)); k.add("tails", box(-.79, .84, 0, .05, .08, .16));
  k.add("trim", tilt(new THREE.BoxGeometry(.24, .58, .4), -.16, -.16, 1.2), 0x3b4a63); k.add("trim", new THREE.SphereGeometry(.155, 10, 8).translate(-.06, 1.63, 0), 0x1c1e22); k.add("glass", box(.07, 1.63, 0, .06, .1, .2));
  for (const s of [1, -1]) { k.add("trim", tilt(new THREE.BoxGeometry(.52, .13, .14), .12, .06, .9).translate(0, 0, s * .17), 0x28303c); k.add("trim", box(.24, .62, s * .19, .13, .5, .12), 0x28303c); k.add("trim", tilt(new THREE.BoxGeometry(.56, .1, .1), -.5, .14, 1.22).translate(0, 0, s * .26), 0x8a6248); }
  return { axles: [.66, -.64], track: 0, r: .3, tyre: .5, long: .95, head: [.6, .92, .0], stop: [-.8, .84, 0], flash: .2 };
}

function caminhao(k) { // entrega urbana, com baú
  k.add("paint", box(2.15, 1.45, 0, 1.5, 1.7, 2)); k.add("trim", box(0, .55, 0, 5.6, .24, 1), DARK); k.add("trim", box(-.75, 1.85, 0, 4, 2.2, 2.14), 0xe6e6e1);
  k.add("glass", box(2.91, 1.78, 0, .02, .74, 1.8)); k.add("trim", box(2.92, .98, 0, .03, .3, 1.3), DARK); k.add("trim", box(-2.76, .6, 0, .06, .16, 2), DARK);
  for (const s of [1, -1]) { k.add("glass", box(2.3, 1.78, s * 1.01, .9, .66, .02)); k.add("lamps", box(2.92, .8, s * .8, .03, .18, .28)); k.add("tails", box(-2.79, .78, s * .85, .03, .16, .3)); k.add("trim", box(2.95, 1.8, s * 1.15, .08, .36, .18), DARK); }
  return { axles: [2.1, -1.65], track: .86, r: .38, tyre: 2, long: 2.95, head: [2.92, .8, .8], stop: [-2.8, .78, .85] };
}

// share: parte da frota (estimada); min: menor prioridade de via em que o veículo anda.
const PAINT = [[0xeceeec, 7], [0xb9bdc0, 5], [0x1d1f22, 5], [0x6c7176, 3], [0xa51d20, 2], [0x1f4b8f, 2], [0x6d5a42, 1], [0xd9b02c, 1]].flatMap(([c, n]) => Array(n).fill(c));
const row = (id, name, share, wide, acc, min = 2, colors = PAINT) => ({ id, name, share, wide, acc, min, colors });
export const FLEET = [
  row("hatch", "hatch", .36, 1.72, 1.8), row("seda", "sedã", .2, 1.74, 1.8), row("suv", "SUV", .13, 1.82, 1.8), row("picape", "picape", .06, 1.82, 1.7), row("besouro", "fusca", .015, 1.6, 1.4), row("bugue", "bugue", .015, 1.6, 1.7, 2, [0xd8412f, 0xe0a81c, 0x2b7fb8]),
  row("moto", "moto", .14, .8, 2.3, 2, [0xb01c20, 0x1b1d20, 0x1f4b8f, 0xd8d8d4]), row("onibus", "ônibus", .05, 2.5, 1.1, 4, [0xf0f0ec]), row("caminhao", "caminhão", .03, 2.1, 1.2, 3, [0xeceeec, 0x2a5c9c, 0xa51d20]),
];
const OWN = { onibus, moto, caminhao };

function build(parts) { // [[geometria, cor, papel, eixo da roda], ...]
  const p = [], n = [], c = [], a = [], r = [];
  for (const [geo, hex, part, axle] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo, col = lin(hex), m = g.attributes.position.count; if (!g.attributes.normal) g.computeVertexNormals();
    for (const v of g.attributes.position.array) p.push(v); for (const v of g.attributes.normal.array) n.push(v);
    for (let i = 0; i < m; i++) { c.push(...col); a.push(part); r.push(...axle || [0, 0, 0]); }
    geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(c), 3, true)); g.setAttribute("part", new THREE.Float32BufferAttribute(a, 1)); g.setAttribute("axle", new THREE.Float32BufferAttribute(r, 3));
  return g;
}

function dress(id) { // as duas geometrias de um modelo e suas medidas
  const near = [], far = [], put = (list, geo, color) => near.push([geo, color ?? TONE[list] ?? 0xffffff, PART[list]]), own = OWN[id];
  const size = (own || MODELS[id][1])({ add: put }), { head, stop, axles, track, r, tyre } = size;
  for (const x of axles) for (const s of track ? [1, -1] : [0]) {
    const [tire, black, hub, grey] = wheel(x, r, s * track, r, .2 * tyre); near.push([tire, black, 0, [x, r, 1]], [hub, grey, 0, [x, r, 1]]);
    far.push([new THREE.CylinderGeometry(r, r, .2 * tyre, 7).rotateX(Math.PI / 2).translate(x, r, s * track), DARK, 0]);
  }
  for (const s of [1, -1]) { const z = s * (size.flash || head[2] + .1), part = s > 0 ? "right" : "left"; near.push([box(head[0] - .01, head[1] - .14, z, .07, .06, .12), TONE.left, PART[part]], [box(stop[0] + .07, stop[1] - .14, s * (size.flash || stop[2]), .07, .06, .12), TONE.left, PART[part]]); }
  if (own) for (const [geo, color, part] of near.slice(0)) { if (geo.attributes.position.count < 30 && part < 8) far.push([geo.clone(), color, part]); }
  else {
    const { long, high } = size, S = track + .1, low = r + .08, belt = high * .64, open = id === "bugue";
    far.push([box(0, (low + belt) / 2, 0, long * 2 - .1, belt - low, S * 2), 0xffffff, 1]);
    if (!open) { const c = new THREE.CylinderGeometry(.707, 1, 1, 4, 1).rotateY(Math.PI / 4).scale(long * .56 * 1.414 / 1.414, high - belt, S * .98); far.push([c.translate(-long * .12, (high + belt) / 2, 0), TONE.glass, 6], [box(-long * .12, high - .02, 0, long * .56, .05, S * 1.2), 0xffffff, 1]); }
    for (const s of [1, -1]) far.push([box(long - .04, head[1], s * head[2], .06, .14, .3), TONE.lamps, 3], [box(-long + .04, stop[1], s * stop[2], .06, .18, .26), TONE.tails, 4]);
  }
  return { near: build(near), far: build(far), size };
}

function paintwork() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float part; attribute vec3 axle, tint; attribute vec4 state; varying float vPart; varying vec4 vState;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vPart = part; vState = state;
        if (axle.z > .5) { vec2 q = transformed.xy - axle.xy; float c = cos(state.w), s = sin(state.w); transformed.xy = axle.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y); }`)
      .replace("#include <color_vertex>", "#include <color_vertex>\n if (part > .5 && part < 2.5) vColor.rgb *= tint * (part > 1.5 ? .27 : 1.);");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vPart; varying vec4 vState;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        int k = int(vPart + .5); // state: freio, seta (-1 esquerda, 1 direita), luzes acesas, giro da roda
        if (k == 3) totalEmissiveRadiance += vec3(1., .96, .86) * (.25 + .9 * vState.z);
        else if (k == 4) totalEmissiveRadiance += vec3(1., .06, .04) * (vState.x > .5 ? .95 : .35 * vState.z);
        else if (k == 8 && vState.y < -.5 || k == 9 && vState.y > .5) totalEmissiveRadiance += vec3(1., .5, .06);
        else if (k == 6) diffuseColor.rgb += vec3(.34, .42, .5) * pow(1. - abs(dot(normal, normalize(vViewPosition))), 3.);`);
  };
  m.customProgramCacheKey = () => "frota";
  return lit(m);
}

function halos(max) { // clarão dos faróis e das lanternas, à noite
  const g = new THREE.BufferGeometry(), at = new THREE.BufferAttribute(new Float32Array(max * 3), 3), tone = new THREE.BufferAttribute(new Float32Array(max * 4), 4);
  for (const a of [at, tone]) a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute("position", at); g.setAttribute("tone", tone);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { px: { value: 900 } },
    vertexShader: "uniform float px; attribute vec4 tone; varying vec3 vC; void main() { vec4 p = modelViewMatrix * vec4(position, 1.); vC = tone.rgb; gl_Position = projectionMatrix * p; gl_PointSize = min(90., tone.a * px / max(1., -p.z)); }",
    fragmentShader: "varying vec3 vC; void main() { float r = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vC * pow(max(0., 1. - r), 2.6), 1.); }",
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 5; p.visible = false;
  return { p, at, tone };
}

// Mede a frota (o trânsito precisa saber o tamanho de cada um) e prepara as malhas; só na primeira vez que liga.
export class Fleet {
  constructor(scene, cap) {
    this.cap = cap; this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    const mat = paintwork(); this.kinds = new Map();
    for (const kind of FLEET) {
      const { near, far, size } = dress(kind.id), set = {};
      kind.len = size.long * 2 + .05; kind.base = size.axles[0] - size.axles[1]; kind.head = size.head; kind.stop = size.stop; kind.mid = (size.axles[0] + size.axles[1]) / 2;
      for (const [name, g] of [["near", near], ["far", far]]) {
        const geo = new THREE.InstancedBufferGeometry().copy(g), extra = (size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size); a.setUsage(THREE.DynamicDrawUsage); return a; };
        geo.setAttribute("tint", extra(3)); geo.setAttribute("state", extra(4));
        const m = new THREE.InstancedMesh(geo, mat, cap); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; m.frustumCulled = false; m.receiveShadow = true; m.castShadow = name === "near";
        this.group.add(m); set[name] = m;
      }
      this.kinds.set(kind, set);
    }
    this.halo = halos(cap * 4); this.group.add(this.halo.p);
  }

  draw(cars, camera, lights, height, now) {
    const e = new THREE.Euler(0, 0, 0, "YZX"), q = new THREE.Quaternion(), at = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), m = new THREE.Matrix4(), v = new THREE.Vector3(), tone = this.tone ||= new Map(), on = lights > .25 ? 1 : 0;
    for (const s of this.kinds.values()) s.near.count = s.far.count = 0;
    let h = 0; const flash = now % 800 < 420;
    for (const c of cars) {
      const s = this.kinds.get(c.kind), d = camera.position.distanceTo(at.set(c.x, c.z, -c.y)), g = s[d < NEAR ? "near" : "far"], i = g.count++;
      e.set(-c.bank, c.a, c.slope); q.setFromEuler(e); at.set(c.x - Math.cos(c.a) * c.kind.mid, c.z, -(c.y - Math.sin(c.a) * c.kind.mid)); m.compose(at, q, one); g.setMatrixAt(i, m);
      if (!tone.has(c.color)) tone.set(c.color, new THREE.Color(c.color)); tone.get(c.color).toArray(g.geometry.attributes.tint.array, i * 3);
      g.geometry.attributes.state.array.set([c.brake ? 1 : 0, flash ? c.blink : 0, on, c.spin], i * 4);
      if (!on) continue;
      const front = ((camera.position.x - c.x) * Math.cos(c.a) - (camera.position.z + c.y) * Math.sin(c.a)) / Math.max(1, d), lamp = front > 0 ? c.kind.head : c.kind.stop, k = Math.min(1, Math.abs(front) * 1.4) * lights;
      for (const side of lamp[2] ? [1, -1] : [1]) {
        v.set(lamp[0] + (front > 0 ? .08 : -.08), lamp[1], lamp[2] * side).applyMatrix4(m).toArray(this.halo.at.array, h * 3);
        this.halo.tone.array.set(front > 0 ? [k, k * .93, k * .78, 1.5] : [c.brake ? k : k * .45, k * .05, k * .03, c.brake ? 1.3 : .9], h++ * 4);
      }
    }
    for (const s of this.kinds.values()) for (const g of [s.near, s.far]) { g.visible = g.count > 0; if (g.count) { g.instanceMatrix.needsUpdate = true; g.geometry.attributes.tint.needsUpdate = g.geometry.attributes.state.needsUpdate = true; } }
    this.halo.p.visible = h > 0; this.halo.p.geometry.setDrawRange(0, h); this.halo.p.material.uniforms.px.value = height; if (h) this.halo.at.needsUpdate = this.halo.tone.needsUpdate = true;
  }
}
