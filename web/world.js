// O mundo em blocos de 500 m: baixa os que estão perto do carro, solta os que ficaram para trás.
import * as THREE from "./vendor/three.module.min.js";
import { attr, eachSeg, lin, merge, unpack } from "./util.js";
import { facadeMaterial } from "./facades.js";
import { buildSigns } from "./signs.js";
import { AREA, C, Flat, LAYERS } from "./tile.js";

const FAR = 4200; // até onde aparecem os prédios altos de blocos ainda não carregados
const HOLE = { value: new THREE.Vector4(0, 0, 0, 0) }; // x, z e raio onde o mapa detalhado substitui o de longe

// ------------------------------------------------------------------ materiais

function groundMaterial(far) { // sem teste de profundidade: a ordem de desenho decide
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, depthTest: false, depthWrite: false });
  m.onBeforeCompile = (sh) => { // granulado leve, só para dar noção de velocidade
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vPos;")
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0., 1., 0.);")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPos = position.xz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 vPos;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float fine = 1. - smoothstep(.05, .25, max(fwidth(vPos.x), fwidth(vPos.y)));
      diffuseColor.rgb *= 1. + (hash(floor(vPos * 7.)) - .5) * .12 * fine;`);
  };
  if (far) {
    const grain = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      grain(sh); sh.uniforms.hole = HOLE;
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec4 hole;")
        .replace("#include <color_fragment>", "if (distance(vPos, hole.xy) < hole.z) discard;\n#include <color_fragment>");
    };
    m.customProgramCacheKey = () => "longe";
  }
  return m;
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
  g.setAttribute("position", attr(m.p, 3)); g.setAttribute("color", attr(m.c, 3, true));
  return g;
}

function walls(m) {
  const g = ball(new THREE.BufferGeometry(), m.ball);
  g.setAttribute("position", attr(m.p, 3)); g.setAttribute("normal", attr(m.n, 3, true)); g.setAttribute("color", attr(m.c, 3, true));
  g.setAttribute("fac", attr(m.f, 2)); g.setAttribute("sty", attr(m.s, 3)); g.setIndex(attr(m.i, 1));
  return g;
}

function backdrop(base) { // mar, terra, grandes áreas verdes e ruas vistas de longe: sempre na cena
  const near = new Flat(), far = new Flat(), BIG = 40000, coast = unpack(base.coast), V = (x, y) => new THREE.Vector2(x, y);
  near.quad(V(-BIG, -BIG), V(BIG, -BIG), V(BIG, BIG), V(-BIG, BIG), C.sea);
  near.ribbon(coast, 9, C.foam);
  const e = coast[0], w = coast[coast.length - 1]; // a costa segue para sudeste de um lado e para noroeste do outro
  near.poly([[...coast, V(-BIG, w.y + 9000), V(-BIG, -BIG), V(BIG, -BIG), V(BIG, e.y - 20000)]], C.land);
  for (const [k, rings] of base.areas) near.poly(rings.map(unpack), AREA[k]);
  for (const [w10, p] of base.roads) far.ribbon(unpack(p), w10 / 10, C.road);
  return [near, far].map((f, i) => {
    const m = new THREE.Mesh(ball(flat({ p: f.p.done(), c: f.c.done() }), [0, 0, 0, 6e4]), groundMaterial(i === 1));
    m.renderOrder = -8 + i; m.frustumCulled = false; m.receiveShadow = !i;
    return m;
  });
}

// ------------------------------------------------------------------ blocos

export class World {
  constructor(base, renderer, radius) {
    this.base = base; this.radius = radius; this.size = base.tile;
    this.group = new THREE.Group(); this.known = new Set(base.tiles.map(([i, j]) => i + "_" + j));
    this.tiles = new Map(); this.wait = new Set(); this.ready = []; this.towers = new Map(); this.waiters = []; this.x = 0; this.y = 0; this.failed = 0;
    this.group.add(...backdrop(base));
    this.mat = {
      ground: Array.from({ length: LAYERS }, () => groundMaterial(false)), wall: facadeMaterial(renderer),
      tree: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), extra: new THREE.MeshLambertMaterial({ vertexColors: true }),
    };
    this.treeGeo = treeGeometries();
    this.jobs = new Map(); this.id = 0;
    this.workers = [0, 1].map(() => {
      const w = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
      w.load = 0;
      w.onmessage = ({ data }) => { const done = this.jobs.get(data.id); this.jobs.delete(data.id); w.load--; done(data); };
      w.onerror = (e) => { e.preventDefault?.(); this.broken = e.message || "o navegador não aceitou o carregador do mapa"; };
      return w;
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
    HOLE.value.set(x, -y, this.radius, 0);
    if (now < (this.next || 0) && !hurry) return;
    this.next = now + 200;

    for (const [k, t] of this.tiles) if (this.gap(t.i, t.j) > this.radius + 400) this.drop(k, t);
    const list = [];
    for (const [i, j, k] of this.around(x, y, this.radius)) if (!this.tiles.has(k) && !this.wait.has(k)) list.push([this.gap(i, j), i, j, k]);
    list.sort((a, b) => a[0] - b[0]);
    for (const [, i, j, k] of list) {
      if (this.wait.size >= 6) break;
      this.wait.add(k);
      this.send({ url: new URL(`./tiles/${k}.json.gz?v=${this.base.version}`, import.meta.url).href }, ({ out, error }) => {
        if (error) { this.failed++; console.warn(`bloco ${k}: ${error}`); setTimeout(() => this.wait.delete(k), 2500); return; }
        this.failed = 0;
        this.ready.push({ i, j, k, out });
      });
    }
    if (!list.length && !this.wait.size) this.raise();
    for (const [k, m] of this.towers) m.visible = !this.tiles.has(k) && this.gap(m.userData.i, m.userData.j) < FAR;
  }

  raise() { // depois do que está perto, os prédios altos do resto da cidade
    if (this.raised) return;
    this.raised = true;
    for (const [[i, j], bld, paint] of this.base.towers) this.send({ far: { bld, paint } }, ({ out }) => {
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
    if (out.mesh) { const m = new THREE.Mesh(walls(out.mesh), this.mat.wall); m.castShadow = m.receiveShadow = true; g.add(m); }
    if (out.extra) {
      const geo = ball(flat(out.extra), out.extra.ball); geo.setAttribute("normal", attr(out.extra.n, 3));
      const m = new THREE.Mesh(geo, this.mat.extra); m.castShadow = m.receiveShadow = true; g.add(m);
    }
    out.trees.forEach((list, kind) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(this.treeGeo[kind], this.mat.tree, 0);
      m.count = list.length / 16; m.instanceMatrix = new THREE.InstancedBufferAttribute(list, 16);
      m.castShadow = true; m.computeBoundingSphere(); g.add(m);
    });
    if (out.signs) g.add(buildSigns(out.signs, this.base.pal, this.mat.extra));
    g.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
    this.tiles.set(k, t); this.group.add(g);
    const far = this.towers.get(k); if (far) far.visible = false;
  }

  drop(k, t) {
    this.tiles.delete(k); this.group.remove(t.group);
    t.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isMesh) { o.geometry.dispose(); if (o.userData.own) { o.userData.own.dispose(); o.material.dispose(); } }
    });
  }

  solids(x, y, r, fn) { for (const t of this.tiles.values()) eachSeg(t.solid, x, y, r, fn, t.ox, t.oy, t); }
  streets(x, y, r, fn) { for (const t of this.tiles.values()) eachSeg(t.road, x, y, r, fn, t.ox, t.oy, t); }
}

export const kindOf = (s) => s.t.solid.kind[s.k];
export const roadOf = (s) => s.t.roads[s.t.road.ref[s.k]];
