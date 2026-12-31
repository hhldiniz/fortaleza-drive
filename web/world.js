// O mundo em blocos de 500 m: baixa os que estão perto do carro, solta os que ficaram para trás.
import * as THREE from "./vendor/three.module.min.js";
import { attr, eachSeg, merge, onSeg } from "./util.js";
import { facadeMaterial } from "./facades.js";
import { buildSigns } from "./signs.js";
import { Lamps, lit } from "./lamps.js";
import { C, LAYERS, RAIL } from "./tile.js";
import { H } from "./relief.js";

const FAR = 4200; // até onde aparecem os prédios altos de blocos ainda não carregados
const MASK = { map: { value: null }, box: { value: new THREE.Vector4() } }; // blocos já carregados: ali o cenário de longe some

// ------------------------------------------------------------------ materiais

// Camada 0 é o terreno, que grava profundidade. As outras assentam nele e são puxadas um
// fio na direção da câmera, para o teste de profundidade só esconder o que está atrás do morro.
const PULL = "mvPosition.xyz *= .996; gl_Position = projectionMatrix * mvPosition;";

function groundMaterial(layer, far) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: !layer });
  m.onBeforeCompile = (sh) => { // granulado leve, só para dar noção de velocidade
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vPos;")
            .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPos = position.xz;")
      .replace("#include <project_vertex>", "#include <project_vertex>\n" + (layer ? PULL : ""));
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 vPos;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float fine = 1. - smoothstep(.05, .25, max(fwidth(vPos.x), fwidth(vPos.y)));
      diffuseColor.rgb *= 1. + (hash(floor(vPos * 7.)) - .5) * .12 * fine;`);
  };
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh) => {
    base(sh);
    if (!far) return;
    sh.uniforms.mask = MASK.map; sh.uniforms.mbox = MASK.box;
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D mask; uniform vec4 mbox;")
      .replace("#include <color_fragment>", "if (texture2D(mask, (vec2(vPos.x, -vPos.y) - mbox.xy) / mbox.zw).r > .5) discard;\n#include <color_fragment>");
  };
  m.customProgramCacheKey = () => `chao${+!!layer}${+!!far}`;
  return lit(m);
}

function treeGeometries() {
  const palm = [[new THREE.CylinderGeometry(.11, .2, 7, 5).translate(0, 3.5, 0), 0x8f7a60]];
  for (let i = 0; i < 9; i++) {
    const rise = i % 2 ? .75 : .2, P = [[0, 7, 0], [1.3, 7 + rise, 0], [2.7, 6.5 + rise, 0], [3.3, 5.5 + rise, 0]], W = [.1, .42, .34, .03];
    const v = [];
    for (let k = 0; k < 3; k++) {
      const a = P[k], b = P[k + 1], wa = W[k], wb = W[k + 1];
      v.push(a[0], a[1], wa, b[0], b[1], wb, b[0], b[1], -wb, a[0], a[1], wa, b[0], b[1], -wb, a[0], a[1], -wa);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals(); g.rotateY(i / 9 * Math.PI * 2);
    palm.push([g, i % 2 ? 0x6f9a3f : 0x5b8736]);
  }
  const leafy = [
    [new THREE.CylinderGeometry(.14, .22, 3, 5).translate(0, 1.5, 0), 0x73604b],
    [new THREE.IcosahedronGeometry(2.3, 1).scale(1, .78, 1).translate(0, 4.2, 0), 0x4f8240],
    [new THREE.IcosahedronGeometry(1.5, 1).scale(1, .8, 1).translate(1.1, 5.2, .5), 0x5c9048],
  ];
  return [merge(leafy), merge(palm)];
}

const ball = (g, [x, y, z, r]) => { g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r); return g; };

function flat(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", attr(m.p, 3));
  if (m.c) g.setAttribute("color", attr(m.c, 3, true));
  if (m.n) g.setAttribute("normal", attr(m.n, 3, m.n instanceof Int8Array));
  return g;
}

function walls(m) {
  const g = ball(new THREE.BufferGeometry(), m.ball);
  g.setAttribute("position", attr(m.p, 3)); g.setAttribute("normal", attr(m.n, 3, true)); g.setAttribute("color", attr(m.c, 3, true));
  g.setAttribute("fac", attr(m.f, 2)); g.setAttribute("sty", attr(m.s, 3)); g.setIndex(attr(m.i, 1));
  return g;
}

// Buraco no chão para trincheiras: marca no estêncil onde a abertura está visível, apaga a
// profundidade ali e só então desenha o que fica embaixo.
const HOLE = { stencilWrite: true, stencilRef: 1, colorWrite: false, depthWrite: false };
const holeMark = () => { const m = new THREE.MeshBasicMaterial({ ...HOLE, stencilZPass: THREE.ReplaceStencilOp }); m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n" + PULL); }; return m; };
const holeClear = () => {
  const m = new THREE.MeshBasicMaterial({ ...HOLE, stencilFunc: THREE.EqualStencilFunc, depthWrite: true, depthFunc: THREE.AlwaysDepth });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragDepth = 1.;"); };
  m.customProgramCacheKey = () => "fundo";
  return m;
};

function sea() { // mar e, um pouco acima, terra lisa até o horizonte, para além da grade de altitude
  const BIG = 40000, g = new THREE.PlaneGeometry(2 * BIG, 2 * BIG).rotateX(-Math.PI / 2), m = new THREE.Mesh(g, lit(new THREE.MeshLambertMaterial({ color: new THREE.Color().setRGB(...C.sea.map((v) => v / 255)) })));
  m.position.y = -.3; m.renderOrder = -10; m.receiveShadow = true;
  return m;
}

// ------------------------------------------------------------------ blocos

export class World {
  constructor(base, relief, renderer, radius) {
    this.base = base; this.radius = radius; this.size = base.tile;
    this.group = new THREE.Group(); this.known = new Set(base.tiles.map(([i, j]) => i + "_" + j));
    this.tiles = new Map(); this.wait = new Set(); this.ready = []; this.towers = new Map(); this.waiters = []; this.x = 0; this.y = 0; this.failed = 0;
    this.group.add(this.sea = sea());
    const is = base.tiles.map((t) => t[0]), js = base.tiles.map((t) => t[1]), i0 = Math.min(...is), j0 = Math.min(...js), w = Math.max(...is) - i0 + 1, h = Math.max(...js) - j0 + 1;
    this.mask = new THREE.DataTexture(new Uint8Array(w * h), w, h, THREE.RedFormat); this.mask.unpackAlignment = 1; this.mask.needsUpdate = true;
    this.cell = (i, j) => (j - j0) * w + i - i0;
    MASK.map.value = this.mask; MASK.box.value.set(i0 * this.size, j0 * this.size, w * this.size, h * this.size);
    this.mat = {
      ground: Array.from({ length: LAYERS }, (_, k) => groundMaterial(k, false)), wall: facadeMaterial(renderer),
      tree: lit(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })), extra: lit(new THREE.MeshLambertMaterial({ vertexColors: true })),
      deck: lit(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, shadowSide: THREE.BackSide })), mark: holeMark(), clear: holeClear(),
      pit: lit(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc }), { glow: "1.", own: "lampOn" }),
    };
    this.treeGeo = treeGeometries(); this.lamps = new Lamps();
    this.jobs = new Map(); this.id = 0;
    this.workers = [0, 1].map(() => {
      const w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
      w.load = 0;
      w.onmessage = ({ data }) => { const done = this.jobs.get(data.id); this.jobs.delete(data.id); w.load--; done(data); };
      w.onerror = (e) => { e.preventDefault?.(); this.broken = e.message || "o navegador não aceitou o carregador do mapa"; };
      w.postMessage({ setup: { relief, base: { coast: base.coast, areas: base.areas, roads: base.roads } } });
      return w;
    });
    this.send({ horizon: true }, ({ out }) => {
      const g = ball(flat(out), out.ball);
      for (const [at, n, k] of out.groups) g.addGroup(at, n, k);
      const m = new THREE.Mesh(g, [groundMaterial(0, true), groundMaterial(1, true)]);
      m.renderOrder = -9; this.group.add(m);
    });
  }

  send(msg, done) {
    const w = this.workers[this.workers[0].load <= this.workers[1].load ? 0 : 1];
    w.load++; this.jobs.set(++this.id, done); w.postMessage({ id: this.id, ...msg });
  }

  gap(i, j, x = this.x, y = this.y) { // distância do ponto à borda do bloco
    const s = this.size;
    return Math.hypot(Math.max(i * s - x, 0, x - (i + 1) * s), Math.max(j * s - y, 0, y - (j + 1) * s));
  }

  *around(x, y, r) { // blocos existentes a menos de r do ponto
    const s = this.size;
    for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
      for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++)
        if (this.known.has(i + "_" + j) && this.gap(i, j, x, y) <= r) yield [i, j, i + "_" + j];
  }

  covers(x, y, r) { for (const [, , k] of this.around(x, y, r)) if (!this.tiles.has(k)) return false; return true; }
  need(x, y, r) { return this.covers(x, y, r) ? null : new Promise((ok) => this.waiters.push({ x, y, r, ok })); }

  // Chamado a cada quadro com a posição do carro.
  update(x, y, now, hurry) {
    this.x = x; this.y = y;
    for (let n = hurry ? 3 : 1; n && this.ready.length; n--) this.mount(this.ready.shift());
    if (this.waiters.length) this.waiters = this.waiters.filter((w) => !this.covers(w.x, w.y, w.r) || w.ok());
    if (now < (this.next || 0) && !hurry) return;
    this.next = now + 200;

    for (const [k, t] of this.tiles) if (this.gap(t.i, t.j) > this.radius + 400) this.drop(k, t);
    const list = [];
    for (const [i, j, k] of this.around(x, y, this.radius)) if (!this.tiles.has(k) && !this.wait.has(k)) list.push([this.gap(i, j), i, j, k]);
    list.sort((a, b) => a[0] - b[0]);
    for (const [, i, j, k] of list) {
      if (this.wait.size >= 6) break;
      this.wait.add(k);
      this.send({ url: new URL(`./tiles/${k}.json.gz?v=${this.base.version}`, import.meta.url).href, x: i * this.size, y: j * this.size, size: this.size }, ({ out, error }) => {
        if (error) { this.failed++; console.warn(`bloco ${k}: ${error}`); setTimeout(() => this.wait.delete(k), 2500); return; }
        this.failed = 0;
        this.ready.push({ i, j, k, out });
      });
    }
    if (!list.length && !this.wait.size) this.raise();
    for (const t of this.tiles.values()) if (t.posts) { t.posts.visible = this.gap(t.i, t.j) < 420; t.halos.visible = this.lit; }
    for (const [k, m] of this.towers) m.visible = !this.tiles.has(k) && this.gap(m.userData.i, m.userData.j) < FAR;
  }

  raise() { // depois do que está perto, os prédios altos do resto da cidade
    if (this.raised) return;
    this.raised = true;
    for (const [[i, j], bld, paint] of this.base.towers) this.send({ far: { bld, paint }, x: i * this.size, y: j * this.size }, ({ out }) => {
      if (!out) return;
      const m = new THREE.Mesh(walls(out), this.mat.wall);
      m.position.set(i * this.size, 0, -j * this.size); m.userData = { i, j }; m.visible = false; m.updateMatrix(); m.matrixAutoUpdate = false;
      this.towers.set(i + "_" + j, m); this.group.add(m);
    });
    this.base.towers = null;
  }

  mount({ i, j, k, out }) {
    this.wait.delete(k);
    if (this.gap(i, j) > this.radius + 400) return; // o carro já foi embora
    const g = new THREE.Group(), t = { i, j, ox: i * this.size, oy: j * this.size, group: g, solid: out.solid, road: out.road, roads: out.roads };
    g.position.set(t.ox, 0, -t.oy);
    if (out.ground) {
      const geo = ball(flat(out.ground), out.ground.ball);
      for (const [at, n, layer] of out.ground.groups) geo.addGroup(at, n, layer);
      const m = new THREE.Mesh(geo, this.mat.ground);
      m.renderOrder = -5; m.receiveShadow = true; g.add(m);
    }
    const plain = (d, mat, order) => { const m = new THREE.Mesh(ball(flat(d), d.ball), mat); m.renderOrder = order; g.add(m); return m; };
    if (out.hole) { const m = plain(out.hole, this.mat.mark, -4), n = new THREE.Mesh(m.geometry, this.mat.clear); n.renderOrder = -3; g.add(n); }
    if (out.pit) plain(out.pit, this.mat.pit, -2);
    if (out.deck) { const m = plain(out.deck, this.mat.deck, 0); m.castShadow = m.receiveShadow = true; }
    if (out.mesh) { const m = new THREE.Mesh(walls(out.mesh), this.mat.wall); m.castShadow = m.receiveShadow = true; g.add(m); }
    if (out.extra) {
      const m = new THREE.Mesh(ball(flat(out.extra), out.extra.ball), this.mat.extra); m.castShadow = m.receiveShadow = true; g.add(m);
    }
    out.trees.forEach((list, kind) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(this.treeGeo[kind], this.mat.tree, 0);
      m.count = list.length / 16; m.instanceMatrix = new THREE.InstancedBufferAttribute(list, 16);
      m.castShadow = true; m.computeBoundingSphere(); g.add(m);
    });
    if (out.lamps) { Object.assign(t, this.lamps.build(out.lamps)); g.add(t.posts, t.halos); this.lamps.dirty = true; }
    if (out.signs) g.add(buildSigns(out.signs, this.base.pal, this.mat.extra, t.ox, t.oy));
    g.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
    this.tiles.set(k, t); this.group.add(g); this.cover(t, 255);
    const far = this.towers.get(k); if (far) far.visible = false;
  }

  drop(k, t) {
    this.tiles.delete(k); this.group.remove(t.group); this.cover(t, 0);
    t.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isPoints) { o.geometry.dispose(); this.lamps.dirty = true; }
      else if (o.isMesh) { o.geometry.dispose(); if (o.userData.own) { o.userData.own.dispose(); o.material.dispose(); } }
    });
  }

  cover(t, v) { this.mask.image.data[this.cell(t.i, t.j)] = v; this.mask.needsUpdate = true; }

  // Câmera abaixo do chão: o terreno não a encobre, então a trincheira aparece por inteiro.
  setUnder(on) { this.sea.visible = !on; this.mat.pit.stencilWrite = !on; this.mat.mark.visible = this.mat.clear.visible = !on; }

  // Piso sob o ponto, para quem está na altura z: { z, deck }. Entre a via elevada, o chão e
  // o túnel, vale o que está ao alcance das rodas.
  // Altura do piso sob um ponto, para quem está perto da altura z. As pistas elevadas entram
  // com peso que cai a zero na beira e nas pontas, para um trecho passar ao outro sem degrau.
  floor(x, y, z) {
    const clamp = (v) => Math.max(0, Math.min(1, v));
    let sum = 0, total = 0, near = 1.3, best = null;
    this.streets(x, y, 16, (s) => {
      const zz = heightOf(s, x, y), gap = Math.abs(zz - z);
      if (!(gap < 1.3)) return;
      const r = roadOf(s), dx = s.bx - s.ax, dy = s.by - s.ay, l = Math.hypot(dx, dy) || 1;
      const u = ((x - s.ax) * dx + (y - s.ay) * dy) / l, over = Math.max(0, -u, u - l), aside = Math.abs((x - s.ax) * dy - (y - s.ay) * dx) / l;
      const edge = r.w / 2 + r.walk + .3 - aside;
      if (edge <= 0 || over > 1 + aside * .3) return;
      if (gap < near) { near = gap; best = zz; }
      const w = clamp(edge) * clamp(1 - over / (1 + aside * .3)) * clamp(2 - gap / .25);
      sum += w; total += w * zz;
    });
    const g = H(x, y), ground = g < z + 1.3 && g > z - 1.3 ? clamp(1 - sum) : 0;
    if (sum + ground > 1e-3) return { z: (total + g * ground) / (sum + ground), deck: sum > 0 };
    if (best !== null) return { z: best, deck: true };
    if (g < z + 1.3) return { z: g, deck: false };
    return { z, deck: true }; // no fundo de uma trincheira, fora da pista
  }

  solids(x, y, r, fn) { for (const t of this.tiles.values()) eachSeg(t.solid, x, y, r, fn, t.ox, t.oy, t); }
  streets(x, y, r, fn) { for (const t of this.tiles.values()) eachSeg(t.road, x, y, r, fn, t.ox, t.oy, t); }
}

export const kindOf = (s) => s.t.solid.kind[s.k];
export const roadOf = (s) => s.t.roads[s.t.road.ref[s.k]];
export const heightOf = (s, x, y) => { // altitude da via no ponto; NaN se ela corre no chão
  const a = s.t.road.z0[s.k];
  if (a !== a) return a;
  const dx = s.bx - s.ax, dy = s.by - s.ay, l = dx * dx + dy * dy;
  return a + (s.t.road.z1[s.k] - a) * (l ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l)) : 0);
};
export const stops = (s, car) => { // este obstáculo segura um carro nesta altura?
  const kind = kindOf(s);
  if (kind >= RAIL) return car.z > s.t.solid.lo[s.k] && car.z < s.t.solid.hi[s.k];
  return !car.deck;
};
